/*
 * Reads Google Classroom's To-do page (classroom.google.com/a/not-turned-in/all).
 * Classroom has no data feed a student can use, so this works from what is on
 * screen: the assignment links (they contain the class and assignment ids) and
 * the text around them. Pure functions, so the logic can be tested without a browser.
 */
(function (root) {
  "use strict";

  const DAY = 86400000;
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const WEEKDAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  const MONTH_RX = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  const WEEKDAY_RX = "(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)";
  // 11:59 PM, 23:59, 5pm. A bare number is never a time.
  const TIME_RX = /(?:\bat\s+)?\b(?:(\d{1,2}):(\d{2})\s*([ap])?\.?m?\b\.?|(\d{1,2})\s*([ap])\.?m\b\.?)/;

  function clean(s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); }

  /* ---------- Which page, which assignment ---------- */

  // The To-do tabs: Assigned (to-do), Missing, Done. "/all" is every class; a class id means one class only.
  function pageInfo(pathname) {
    const m = /\/a\/(not-turned-in|missing|turned-in)(?:\/([^/?#]*))?/.exec(String(pathname || ""));
    if (!m) return null;
    return { kind: { "not-turned-in": "assigned", "missing": "missing", "turned-in": "done" }[m[1]], partial: !!m[2] && m[2] !== "all" };
  }

  // "https://classroom.google.com/u/1/..." -> "https://classroom.google.com/u/1" (the account number matters)
  function baseOf(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== "https:" || u.hostname !== "classroom.google.com") return null;
      const m = /^\/u\/(\d+)(?=\/|$)/.exec(u.pathname);
      return u.origin + (m ? "/u/" + m[1] : "");
    } catch (e) { return null; }
  }

  function parseAssignmentUrl(href) {
    const base = baseOf(href);
    if (!base) return null;
    const m = /\/c\/([^/?#]+)\/(a|qa|sa)\/([^/?#]+)/.exec(new URL(href).pathname);
    if (!m) return null;
    return { base: base, course: m[1], id: m[3], url: base + "/c/" + m[1] + "/" + m[2] + "/" + m[3] + "/details" };
  }

  /* ---------- Due dates written in words ---------- */

  function to24(h, ap) {
    if (h < 1 || h > 12) return 99; // not a real 12-hour time
    if (ap === "p") return h === 12 ? 12 : h + 12;
    return h === 12 ? 0 : h;
  }

  function takeTime(s) {
    const m = TIME_RX.exec(s);
    if (!m) return { rest: s, time: null };
    let h, min;
    if (m[1] !== undefined) { h = +m[1]; min = +m[2]; if (m[3]) h = to24(h, m[3]); }
    else { h = to24(+m[4], m[5]); min = 0; }
    if (h > 23 || min > 59) return { rest: s, time: null };
    return { rest: (s.slice(0, m.index) + " " + s.slice(m.index + m[0].length)).trim(), time: { h: h, m: min } };
  }

  function valid(y, mo, d) {
    const x = new Date(y, mo, d);
    return x.getFullYear() === y && x.getMonth() === mo && x.getDate() === d ? { y: y, mo: mo, d: d } : null;
  }

  function addDays(now, n) {
    const d = new Date(now);
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    return { y: x.getFullYear(), mo: x.getMonth(), d: x.getDate() };
  }

  // No year given: take the year that puts the date closest to now.
  function nearestYear(mo, d, now) {
    const cy = new Date(now).getFullYear();
    let best = null;
    let gap = Infinity;
    [cy - 1, cy, cy + 1].forEach(function (y) {
      const v = valid(y, mo, d);
      const g = v ? Math.abs(new Date(y, mo, d, 12).getTime() - now) : Infinity;
      if (g < gap) { best = v; gap = g; }
    });
    return best;
  }

  function parseDay(s, now) {
    let m;
    if (s === "today" || s === "tonight") return addDays(now, 0);
    if (s === "tomorrow") return addDays(now, 1);
    if (s === "yesterday") return addDays(now, -1);
    if ((m = new RegExp("^" + WEEKDAY_RX + "\\.?$").exec(s))) {
      return addDays(now, (WEEKDAYS[m[1].slice(0, 3)] - new Date(now).getDay() + 7) % 7);
    }
    s = s.replace(new RegExp("^" + WEEKDAY_RX + "\\.?\\s+(?=\\S)"), ""); // "fri nov 6" -> "nov 6"
    if ((m = new RegExp("^" + MONTH_RX + "\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+(\\d{4}))?$").exec(s))) {
      const mo = MONTHS[m[1].slice(0, 3)];
      return m[3] ? valid(+m[3], mo, +m[2]) : nearestYear(mo, +m[2], now);
    }
    if ((m = new RegExp("^(\\d{1,2})(?:st|nd|rd|th)?\\s+" + MONTH_RX + "\\.?(?:\\s+(\\d{4}))?$").exec(s))) {
      const mo = MONTHS[m[2].slice(0, 3)];
      return m[3] ? valid(+m[3], mo, +m[1]) : nearestYear(mo, +m[1], now);
    }
    if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(s))) { // month first, as in the US
      if (!m[3]) return nearestYear(+m[1] - 1, +m[2], now);
      return valid(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1] - 1, +m[2]);
    }
    if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) return valid(+m[1], +m[2] - 1, +m[3]);
    return null;
  }

  // "Due Nov 6, 11:59 PM" -> { ms, allDay:false }; "Due tomorrow" -> end of that day, allDay:true;
  // "11:59 PM" alone -> { timeOnly, h, m }; anything else -> null. The whole text has to be a date.
  function parseDueText(text, now) {
    let s = clean(text).toLowerCase().replace(/^due\b[:\s]*/, "").replace(/^(on|by)\s+/, "");
    if (!s) return null;
    const t = takeTime(s);
    const dateStr = clean(t.rest.replace(/\bat\b/g, " ").replace(/,/g, " "));
    if (!dateStr) return t.time ? { timeOnly: true, h: t.time.h, m: t.time.m } : null;
    const day = parseDay(dateStr, now);
    if (!day) return null;
    if (t.time) return { ms: new Date(day.y, day.mo, day.d, t.time.h, t.time.m).getTime(), allDay: false };
    return { ms: new Date(day.y, day.mo, day.d, 23, 59).getTime(), allDay: true }; // Classroom's default is 11:59 PM
  }

  function fromIso(iso) {
    const s = clean(iso);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return parseDueText(s, Date.now());
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? { ms: ms, allDay: false } : null;
  }

  // The best due date among a row's lines. A date on one line and a time on another are combined.
  // header is the heading above the row ("Tomorrow", "Friday, Nov 6"): used only when the row has no date of its own.
  function dueFromLines(lines, now, header) {
    let dateRes = null;
    let timeRes = null;
    const isDue = function (l) { return /^due\b/i.test(l); };
    const ordered = lines.filter(isDue).concat(lines.filter(function (l) { return !isDue(l); }));
    for (let i = 0; i < ordered.length; i++) {
      if (/^(posted|edited|assigned|turned in|returned|graded|reviewed)\b/i.test(ordered[i])) continue;
      const r = parseDueText(ordered[i], now);
      if (!r) continue;
      if (r.timeOnly) { if (!timeRes) timeRes = r; continue; }
      if (r.allDay === false) return r;
      if (!dateRes) dateRes = r;
    }
    if (!dateRes && header) {
      const h = parseDueText(header, now);
      if (h && !h.timeOnly) dateRes = h;
    }
    if (dateRes && timeRes) {
      const d = new Date(dateRes.ms);
      return { ms: new Date(d.getFullYear(), d.getMonth(), d.getDate(), timeRes.h, timeRes.m).getTime(), allDay: false };
    }
    return dateRes;
  }

  /* ---------- Rows -> assignments ---------- */

  // Google's icons are text in the page ("assignment", "more_vert"); they are not titles.
  const ICONS = ["assignment", "quiz", "help", "description", "book", "check", "done", "schedule", "event", "info",
                 "warning", "error", "star", "flag", "link", "folder", "menu", "close", "edit", "add", "search", "settings", "apps", "home"];
  function isIconText(l) { return ICONS.indexOf(l) !== -1 || /^[a-z]+(?:_[a-z]+)+$/.test(l); }

  function isNoise(l) {
    return /^(assignment|question|quiz assignment|material|assigned|missing|done|turned in|assigned late|done late|returned|graded|reviewed)$/i.test(l) ||
      /^(no due date|this week|next week|earlier|earlier this week|later)$/i.test(l) ||
      /^\d+(\.\d+)?\s*(points?|pts?)$/i.test(l) ||
      /^(posted|edited|assigned|turned in|returned|graded|reviewed)\b.*\d/i.test(l) ||
      /^\d+\s*(comments?|replies)$/i.test(l);
  }

  const LABEL_PREFIX = /^(assignment|question|quiz assignment)\s*:\s*/i;

  // Screen-reader labels often read "Assignment: Lab 3, Chemistry, Due Nov 6, 11:59 PM". Only the "Due ..." part
  // is used: commas also sit inside dates ("Posted Tuesday, Oct 27"), so a label can't be cut at every comma.
  function dueInLabel(label, now) {
    const s = clean(label);
    const i = s.search(/\bdue\b/i);
    if (i === -1) return "";
    const parts = s.slice(i).split(",");
    for (let k = parts.length; k >= 1; k--) {
      const candidate = parts.slice(0, k).join(",").trim();
      const r = parseDueText(candidate, now);
      if (r && !r.timeOnly) return candidate;
    }
    return "";
  }

  // row = { href, label, rowLabel, lines: [text lines of the row], iso: "<time datetime>" or "" }
  function readRow(row, now) {
    const lines = (row.lines || []).map(clean).filter(function (l) { return l && !isIconText(l); });
    const extra = [row.label, row.rowLabel].map(function (l) { return dueInLabel(l, now); }).filter(Boolean);
    // With an explicit "Due ..." line, other date-looking lines are only dates if they are a bare time
    // (a title can be "Nov 5"); without one, any date-looking line is the due date.
    const hasDue = lines.some(function (l) { return /^due\b/i.test(l); });
    const isDateLine = function (l) {
      if (/^due\b/i.test(l)) return true;
      const r = parseDueText(l, now);
      return !!r && (!hasDue || !!r.timeOnly);
    };
    // Screen-reader text often repeats the title ("Assignment: Lab report 3"): drop the label and the repeat.
    const seenText = new Set();
    const texts = lines.map(function (l) { return clean(l.replace(LABEL_PREFIX, "")); }).filter(function (l) {
      if (!l || isNoise(l) || isDateLine(l)) return false;
      const k = l.toLowerCase();
      if (seenText.has(k)) return false;
      seenText.add(k);
      return true;
    });

    let title = texts[0] || "";
    let course = texts[1] && texts[1] !== title ? texts[1] : "";
    if (!title) { // no readable text in the row: fall back to its accessibility label
      const parts = clean(row.label).replace(LABEL_PREFIX, "").split(/,\s*/);
      title = parts[0] || "";
      course = parts[1] && !isDateLine(parts[1]) && !isNoise(parts[1]) ? parts[1] : "";
    }
    if (!title) return null;

    const others = lines.filter(function (l, i) { return i !== lines.indexOf(title); }).concat(extra);
    const due = (row.iso && fromIso(row.iso)) || dueFromLines(others, now, row.header);
    return { title: title.slice(0, 200), course: course.slice(0, 80), due: due };
  }

  // -> { items: [{ uid, title, course, due, allDay, url, done }], total, noDate }
  function extract(rows, now) {
    const seen = new Set();
    const items = [];
    let total = 0;
    let noDate = 0;
    (rows || []).forEach(function (row) {
      const ref = row && row.href ? parseAssignmentUrl(row.href) : null;
      if (!ref) return;
      const uid = ref.course + ":" + ref.id;
      if (seen.has(uid)) return;
      seen.add(uid);
      total++;
      const r = readRow(row, now);
      if (!r || !r.due) { noDate++; return; }
      items.push({ uid: uid, title: r.title, course: r.course, due: r.due.ms, allDay: !!r.due.allDay, url: ref.url, done: false });
    });
    return { items: items, total: total, noDate: noDate };
  }

  // A few rows as plain text (the first two, then some from further down the list), so a page that can't be
  // read can be looked at later. The first piece of each is its position in the list.
  function sampleOf(rows) {
    const list = rows || [];
    const n = list.length;
    const picks = [];
    [0, 1, Math.floor(n / 2), n - 2, n - 1].forEach(function (i) { if (i >= 0 && i < n && picks.indexOf(i) === -1) picks.push(i); });
    return picks.map(function (i) {
      const r = list[i] || {};
      const lines = (r.lines || []).map(clean).filter(Boolean).slice(0, 8).map(function (l) { return l.slice(0, 100); });
      const more = [];
      if (r.header) more.push("[heading above] " + clean(r.header).slice(0, 60));
      if (r.iso) more.push("[time attribute] " + clean(r.iso).slice(0, 40));
      if (r.label) more.push("[link label] " + clean(r.label).slice(0, 100));
      if (r.rowLabel) more.push("[row label] " + clean(r.rowLabel).slice(0, 100));
      return ["#" + (i + 1) + " of " + n].concat(lines, more);
    });
  }

  // The visible text of the list area, line breaks kept, for the debug info.
  function cleanRegion(text) {
    // [^\S\n] is any whitespace except a line break (it covers the non-breaking spaces dates sometimes use)
    return typeof text === "string" ? text.replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 5000) : "";
  }

  function isEmptyState(text) {
    return /no (?:missing |upcoming |assigned )?(?:work|assignments?)\b|nothing (?:due|missing)|all caught up|woohoo/i.test(String(text || ""));
  }

  /* ---------- Storing a snapshot ---------- */

  // snap = { kind: "assigned" | "missing" | "done", partial, empty, items }
  // A complete list replaces what we had from that tab, but only over the dates it covers, so a list that
  // was cut short never deletes what it didn't reach (an empty list counts only if the page said so).
  // The To-do list is soonest first, so for it "covered" means everything up to the last assignment shown.
  // A one-class list only adds and updates. The "done" list removes what you've turned in.
  function mergeSnapshot(prev, snap, now) {
    const incoming = new Map();
    snap.items.forEach(function (it) { incoming.set(it.uid, it); });
    const dues = snap.items.map(function (it) { return it.due; });
    const lo = Math.min.apply(null, dues);
    const hi = Math.max.apply(null, dues);
    const empty = !!snap.empty && !dues.length;
    const covered = function (p) {
      if (empty) return true;
      if (!dues.length) return false;
      return p.due <= hi && (snap.kind === "assigned" || p.due >= lo);
    };
    const keep = (prev || []).filter(function (p) {
      if (incoming.has(p.uid)) return false;
      if (snap.kind === "done" || snap.partial || p.src !== snap.kind) return true;
      return !covered(p);
    });
    const fresh = snap.kind === "done" ? [] : snap.items.map(function (it) { return Object.assign({}, it, { src: snap.kind }); });
    return keep.concat(fresh)
      .filter(function (it) { return it.due >= now - 30 * DAY; })
      .sort(function (a, b) { return a.due - b.due; })
      .slice(0, 500);
  }

  // Everything the page script sends is checked again here before it is stored.
  function cleanSnapshot(msg) {
    if (!msg || ["assigned", "missing", "done"].indexOf(msg.kind) === -1 || !Array.isArray(msg.items)) return null;
    const items = [];
    msg.items.slice(0, 300).forEach(function (it) {
      if (!it || typeof it.uid !== "string" || !/^[\w-]+:[\w-]+$/.test(it.uid)) return;
      const due = Number(it.due);
      const title = clean(it.title).slice(0, 200);
      if (!title || !Number.isFinite(due) || due <= 0) return;
      const url = String(it.url || "");
      items.push({
        uid: it.uid, title: title, course: clean(it.course).slice(0, 80), due: due, allDay: !!it.allDay,
        url: /^https:\/\/classroom\.google\.com\//.test(url) ? url.slice(0, 500) : "", done: false
      });
    });
    const count = function (v) { v = Math.round(Number(v)); return Number.isFinite(v) && v >= 0 ? Math.min(v, 100000) : 0; };
    const d = msg.diag && typeof msg.diag === "object" ? msg.diag : {};
    return {
      kind: msg.kind, partial: !!msg.partial, empty: !!msg.empty, items: items,
      total: count(msg.total), noDate: count(msg.noDate),
      diag: { links: count(d.links), courseLinks: count(d.courseLinks), assignLinks: count(d.assignLinks), lang: clean(d.lang).slice(0, 20) },
      base: /^https:\/\/classroom\.google\.com(\/u\/\d+)?$/.test(String(msg.base)) ? msg.base : "https://classroom.google.com",
      sample: Array.isArray(msg.sample)
        ? msg.sample.slice(0, 5).map(function (r) { return Array.isArray(r) ? r.slice(0, 14).map(function (l) { return clean(l).slice(0, 120); }) : []; })
        : [],
      region: cleanRegion(msg.region)
    };
  }

  const api = {
    pageInfo: pageInfo, baseOf: baseOf, parseAssignmentUrl: parseAssignmentUrl,
    parseDueText: parseDueText, dueFromLines: dueFromLines, extract: extract, sampleOf: sampleOf, cleanRegion: cleanRegion,
    isEmptyState: isEmptyState, mergeSnapshot: mergeSnapshot, cleanSnapshot: cleanSnapshot
  };
  root.FocusClassroom = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
