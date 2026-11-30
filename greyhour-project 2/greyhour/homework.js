/*
 * The Homework page: add assignments, see what's due, mark things done,
 * and change the reminder settings. homework-feeds.js handles the calendar
 * feeds section and plugs into the shared "page" object below.
 */
(function () {
  "use strict";

  const HW = self.FocusHW;
  const DAY = 86400000;
  const $ = function (id) { return document.getElementById(id); };
  const BUCKETS = [["overdue", "Overdue"], ["today", "Today"], ["tomorrow", "Tomorrow"], ["week", "This week"], ["later", "Later"]];

  const page = { raw: {}, hooks: [] };
  self.HWPage = page;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  page.data = function () { return HW.withHwDefaults(page.raw); };

  // Save to storage and keep our own copy in step.
  page.write = function (patch) {
    Object.assign(page.raw, patch);
    chrome.storage.local.set(patch);
    page.render();
  };

  page.msg = function (id, text, isError) {
    const p = $(id);
    p.textContent = text || "";
    p.hidden = !text;
    p.classList.toggle("error", !!isError);
  };

  page.render = function () {
    renderList();
    renderSettings();
    page.hooks.forEach(function (fn) { fn(); });
  };

  /* ---------- The list ---------- */

  function row(it, now) {
    const li = el("li", "item" + (it.done ? " done" : ""));

    const box = el("input");
    box.type = "checkbox";
    box.checked = it.done;
    box.setAttribute("aria-label", "Done: " + it.title);
    box.addEventListener("change", function () { toggleDone(it.key, box.checked); });

    const title = it.url ? el("a", "title", it.title) : el("span", "title", it.title);
    if (it.url) { title.href = it.url; title.target = "_blank"; title.rel = "noopener noreferrer"; }
    const late = !it.done && it.due < now;
    const when = HW.fmtDue(it.due, now, it.allDay) + (it.done ? "" : HW.SEP + HW.fmtRelative(it.due, now));
    const body = el("div", "body");
    body.append(title, el("div", "meta", [it.course, it.source].filter(Boolean).join(HW.SEP)), el("div", "when" + (late ? " late" : ""), when));

    const actions = el("div", "actions");
    if (!it.done && it.due >= now) {
      const focus = el("button", "mini", "Focus");
      focus.type = "button";
      focus.title = "Start a focus session now";
      focus.addEventListener("click", startSession);
      actions.append(focus);
    }
    if (it.manual) {
      const del = el("button", "mini quiet", "Delete");
      del.type = "button";
      del.addEventListener("click", function () { removeManual(it); });
      actions.append(del);
    }
    li.append(box, body, actions);
    return li;
  }

  function group(label, items, now) {
    const sec = el("section", "group");
    const ul = el("ul", "items");
    items.forEach(function (it) { ul.append(row(it, now)); });
    sec.append(el("h3", null, label), ul);
    return sec;
  }

  function renderList() {
    const now = Date.now();
    const all = HW.allItems(page.data());
    const open = all.filter(function (it) { return !it.done && it.due >= now - HW.OVERDUE_KEEP; });
    const done = $("showDone").checked ? all.filter(function (it) { return it.done && it.due >= now - 14 * DAY; }) : [];

    const groups = $("groups");
    groups.textContent = "";
    BUCKETS.forEach(function (b) {
      const items = open.filter(function (it) { return HW.bucketOf(it.due, now) === b[0]; });
      if (items.length) groups.append(group(b[1], items, now));
    });
    if (done.length) groups.append(group("Completed", done, now));
    $("emptyMsg").hidden = open.length + done.length > 0;
  }

  function toggleDone(key, done) {
    const map = Object.assign({}, page.data().done);
    if (done) map[key] = Date.now(); else delete map[key];
    page.write({ hwDone: map });
  }

  function removeManual(it) {
    const hw = page.data();
    const map = Object.assign({}, hw.done);
    delete map[it.key];
    page.write({
      hwManual: hw.manual.filter(function (m) { return "m:" + m.id !== it.key; }),
      hwDone: map
    });
  }

  function startSession() {
    // Never replace a session that is already running (that could shorten it).
    if (self.FocusShared.isManualSessionRunning(page.raw, Date.now())) {
      page.msg("listMsg", "A focus session is already running. You can stop it from the Greyhour popup.", true);
      return;
    }
    const mins = page.data().settings.sessionMin;
    page.write(HW.sessionPatch(mins, Date.now()));
    page.msg("listMsg", "Focus session started for " + mins + " minutes. Your blocked sites are off limits.", false);
  }

  $("showDone").addEventListener("change", renderList);

  /* ---------- Adding an assignment ---------- */

  function toLocalInput(ts) {
    const d = new Date(ts);
    const p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  $("addForm").addEventListener("submit", function (e) {
    e.preventDefault();
    const item = HW.makeManual($("aTitle").value, $("aCourse").value, new Date($("aDue").value).getTime(), Date.now());
    if (!item) { page.msg("addMsg", "Add a name and a due date.", true); return; }
    page.write({ hwManual: page.data().manual.concat(item) });
    $("aTitle").value = "";
    $("aCourse").value = ""; // the date stays, handy when adding several
    page.msg("addMsg", "Added.", false);
    $("aTitle").focus();
  });

  /* ---------- Reminder settings ---------- */

  function renderSettings() {
    const s = page.data().settings;
    $("sSuggest").checked = s.suggest;
    $("sNotify").checked = s.notify;
    $("sAuto").checked = s.auto;
    $("sAutoH").value = s.autoHours;
    $("sSoon").value = s.soonHours;
    $("sMin").value = s.sessionMin;
  }

  function saveSettings(patch) {
    page.write({ hwSettings: HW.cleanSettings(Object.assign({}, page.data().settings, patch)) });
  }

  $("sSuggest").addEventListener("change", function () { saveSettings({ suggest: $("sSuggest").checked }); });
  $("sAuto").addEventListener("change", function () { saveSettings({ auto: $("sAuto").checked }); });
  $("sAutoH").addEventListener("change", function () { saveSettings({ autoHours: $("sAutoH").value }); });
  $("sSoon").addEventListener("change", function () { saveSettings({ soonHours: $("sSoon").value }); });
  $("sMin").addEventListener("change", function () { saveSettings({ sessionMin: $("sMin").value }); });

  // Notifications are an optional permission, so ask while the person is clicking.
  $("sNotify").addEventListener("change", function () {
    if (!$("sNotify").checked) { page.msg("setMsg", "", false); saveSettings({ notify: false }); return; }
    chrome.permissions.request({ permissions: ["notifications"] }, function (granted) {
      void chrome.runtime.lastError;
      if (!granted) {
        $("sNotify").checked = false;
        page.msg("setMsg", "Chrome didn't allow notifications, so reminders stay off.", true);
        return;
      }
      page.msg("setMsg", "", false);
      saveSettings({ notify: true });
    });
  });

  /* ---------- Start up ---------- */

  chrome.storage.local.get(null, function (items) {
    page.raw = items;
    $("aDue").value = toLocalInput(new Date().setHours(23, 59, 0, 0) + DAY); // default: tomorrow 11:59 PM
    page.render();
  });

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== "local") return;
    Object.keys(changes).forEach(function (k) { page.raw[k] = changes[k].newValue; });
    page.render();
  });

  setInterval(renderList, 30000); // keep "in 2h" fresh
})();
