/*
 * Runs on classroom.google.com. It does nothing until the Classroom reader is
 * turned on from the Homework page. On a To-do page it reads what is shown
 * (assignment name, class, due date) and hands that to the extension. The
 * extension keeps it on this computer; nothing is sent anywhere else.
 */
(function () {
  "use strict";

  const C = self.FocusClassroom;
  if (!C || !self.chrome || !chrome.storage || !chrome.runtime) return;

  const QUIET_MS = 1500;          // let the page settle before reading it
  const MAX_WAIT_MS = 6000;       // but not forever on a page that keeps changing
  const HEARTBEAT_MS = 5 * 60000; // re-send an unchanged list now and then, so "updated" stays fresh
  const NOTHING_MS = 12000;       // a To-do page with no assignments on it this long after we first looked is worth reporting
  const LINKS = 'a[href*="/c/"]';
  const LIST_BREAK = "main, [role=main], [role=list], ul, ol, table, tbody";
  const ROW_TAGS = "li, [role=listitem], [role=row], tr";
  // Line breaks, and " . " between two facts on one line (a middle dot or bullet, or a bar). Built from
  // character codes so this file stays plain ASCII.
  const SPLIT = new RegExp("\\n|\\s[" + String.fromCharCode(183, 8226) + "|]\\s");

  let enabled = false;
  let observer = null;
  let timer = 0;
  let poll = 0;
  let firstChange = 0;
  let lastSig = "";
  let lastSent = 0;
  let sawTodoSince = 0;   // when we first looked at a To-do page that had no rows yet
  let nothingSent = false;

  /* ---------- Finding the rows ---------- */

  function uidOf(a) {
    const ref = C.parseAssignmentUrl(a.href);
    return ref ? ref.course + ":" + ref.id : "";
  }

  // The smallest container that holds this assignment's link and no other assignment's.
  function rowFor(a, uid) {
    let el = a;
    for (let i = 0; i < 10; i++) {
      const p = el.parentElement;
      if (!p || p === document.body || p === document.documentElement) break;
      if (p.matches(LIST_BREAK)) break;
      const others = Array.from(p.querySelectorAll(LINKS)).some(function (x) {
        const u = uidOf(x);
        return u && u !== uid;
      });
      if (others || (p.innerText || "").length > 400) break;
      el = p;
      if (el.matches(ROW_TAGS)) break;
    }
    return el;
  }

  function linesOf(el) {
    const text = typeof el.innerText === "string" ? el.innerText : el.textContent || "";
    return text.split(SPLIT).map(function (l) { return l.replace(/\s+/g, " ").trim(); }).filter(Boolean);
  }

  // The nearest short, link-free text above a row: "Tomorrow", "Friday, Nov 6", "This week". Some layouts put
  // the day in a heading and only the time in the row.
  function headerFor(el) {
    let node = el;
    for (let depth = 0; node && node !== document.body && depth < 8; depth++, node = node.parentElement) {
      let sib = node.previousElementSibling;
      for (let n = 0; sib && n < 60; n++, sib = sib.previousElementSibling) {
        if (sib.matches(LINKS) || sib.querySelector(LINKS)) continue; // another row: look further up
        const text = linesOf(sib).join(" ");
        if (text && text.length <= 40) return text;
      }
    }
    return "";
  }

  function findRows() {
    const seen = new Set();
    const rows = [];
    Array.from(document.querySelectorAll(LINKS)).forEach(function (a) {
      const uid = uidOf(a);
      if (!uid || seen.has(uid)) return;
      seen.add(uid);
      const el = rowFor(a, uid);
      const t = el.querySelector("time[datetime]");
      rows.push({
        el: el,
        href: a.href,
        label: a.getAttribute("aria-label") || "",
        rowLabel: el.getAttribute("aria-label") || "",
        lines: linesOf(el),
        header: headerFor(el),
        iso: t ? t.getAttribute("datetime") || "" : ""
      });
    });
    return rows;
  }

  // The visible text of the list area (the smallest element holding every row), for the debug info.
  function regionText(rows) {
    let box = null;
    if (rows.length) {
      box = rows[0].el.parentElement;
      while (box && box !== document.body && !rows.every(function (r) { return box.contains(r.el); })) box = box.parentElement;
      // one level further up, so a heading above a single list is included too
      if (box && box.parentElement && box.parentElement !== document.documentElement) box = box.parentElement;
    }
    box = box || document.querySelector("main, [role=main]") || document.body;
    return C.cleanRegion(typeof box.innerText === "string" ? box.innerText : box.textContent || "");
  }

  /* ---------- Reading and sending ---------- */

  function report(info, base, rows, ex, empty) {
    try {
      chrome.runtime.sendMessage({
        type: "classroom-snapshot", kind: info.kind, partial: info.partial, base: base, empty: empty,
        items: ex.items, total: ex.total, noDate: ex.noDate, sample: C.sampleOf(rows), region: regionText(rows),
        diag: {
          links: document.querySelectorAll("a").length,
          courseLinks: document.querySelectorAll(LINKS).length,
          assignLinks: Array.from(document.querySelectorAll(LINKS)).filter(function (a) { return C.parseAssignmentUrl(a.href); }).length,
          lang: document.documentElement.lang || ""
        }
      }, function () { void chrome.runtime.lastError; });
    } catch (e) { stop(); }
  }

  function scan() {
    if (!enabled) return;
    if (!chrome.runtime.id) { stop(); return; } // the extension was reloaded; this copy is orphaned
    const info = C.pageInfo(location.pathname);
    const base = C.baseOf(location.href);
    if (!info || !base) return;
    const now = Date.now();
    if (!sawTodoSince) sawTodoSince = now;

    const rows = findRows();
    const empty = !rows.length && C.isEmptyState(document.body ? document.body.innerText : "");
    if (!rows.length && !empty) {
      // Still nothing after a while: say so once, with what the page does contain, so it can be looked into.
      if (!nothingSent && now - sawTodoSince > NOTHING_MS) {
        nothingSent = true;
        report(info, base, rows, { items: [], total: 0, noDate: 0 }, false);
      }
      return;
    }
    nothingSent = false;

    const ex = C.extract(rows, now);
    const sig = JSON.stringify([info.kind, info.partial, empty, ex.total, ex.noDate, ex.items.map(function (i) { return [i.uid, i.due]; })]);
    if (sig === lastSig && now - lastSent < HEARTBEAT_MS) return;
    lastSig = sig;
    lastSent = now;
    report(info, base, rows, ex, empty);
  }

  /* ---------- Watching the page (Classroom changes without reloading) ---------- */

  function schedule() {
    if (!enabled) return;
    if (!C.pageInfo(location.pathname)) { sawTodoSince = 0; nothingSent = false; return; }
    const t = Date.now();
    if (!firstChange) firstChange = t;
    clearTimeout(timer);
    timer = setTimeout(function () { firstChange = 0; scan(); }, Math.max(0, Math.min(QUIET_MS, firstChange + MAX_WAIT_MS - t)));
  }

  function start() {
    if (observer) return;
    observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    poll = setInterval(schedule, 30000);
    schedule();
  }

  function stop() {
    if (observer) observer.disconnect();
    observer = null;
    clearInterval(poll);
    clearTimeout(timer);
    firstChange = 0;
    lastSig = "";
    lastSent = 0;
    sawTodoSince = 0;
    nothingSent = false;
  }

  function apply(value) {
    const on = !!(value && value.enabled);
    if (on === enabled) return;
    enabled = on;
    if (on) start(); else stop();
  }

  try {
    chrome.storage.local.get("hwClassroom", function (r) {
      void chrome.runtime.lastError;
      apply(r && r.hwClassroom);
    });
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area === "local" && changes.hwClassroom) apply(changes.hwClassroom.newValue);
    });
  } catch (e) { /* the extension was reloaded while this page was open */ }
})();
