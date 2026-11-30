(function () {
  "use strict";

  const S = self.FocusShared;
  // "" means no counter is set up (config.js): nothing is ever sent, so the popup shows nothing about it.
  const COUNTER_URL = S.counterUrl(self.FocusConfig);
  const $ = function (id) { return document.getElementById(id); };

  let settings = S.withDefaults({});
  let currentHost = null;
  let dotsKey = "";

  // [day number (0 = Sunday), letter, full name]
  const DAYS = [[1, "M", "Monday"], [2, "T", "Tuesday"], [3, "W", "Wednesday"], [4, "T", "Thursday"],
                [5, "F", "Friday"], [6, "S", "Saturday"], [0, "S", "Sunday"]];

  const REASON_TEXT = {
    timer: "your timer",
    pomodoro: "your Pomodoro",
    schedule: "your schedule",
    always: "always-on mode"
  };

  // Save to storage and keep our local copy in step. No checks: used for starting and stopping.
  function write(patch) {
    Object.assign(settings, patch);
    chrome.storage.local.set(patch);
    renderStatus();
  }

  let noticeTimer = 0;
  function tell(text) {
    const n = $("notice");
    n.textContent = text;
    n.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () { n.hidden = true; }, 6000);
  }

  // Settings edits. While friction protects a running session, an edit that would unblock
  // something is refused (stopping goes through the Stop button, which asks you to wait).
  // Returns true if it was saved.
  function apply(patch) {
    const lock = S.editLock(settings, patch, Date.now());
    if (lock) {
      tell(lock === "friction"
        ? "These settings are locked while a session is running. Stop the session first."
        : "Can't unblock sites while a session is running. Stop the session first (it may ask you to wait).");
      fillForms();
      renderBlockThis();
      return false;
    }
    write(patch);
    return true;
  }

  /* ---------- Building the form ---------- */

  function buildDays() {
    DAYS.forEach(function (d) {
      const label = document.createElement("label");
      label.className = "day";
      label.title = d[2];
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = String(d[0]);
      const span = document.createElement("span");
      span.textContent = d[1];
      label.append(input, span);
      $("days").append(label);
      input.addEventListener("change", saveSchedule);
    });
  }

  function buildPresets() {
    Object.keys(S.PRESETS).forEach(function (id) {
      const label = document.createElement("label");
      label.className = "chip";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.dataset.preset = id;
      const span = document.createElement("span");
      span.textContent = S.PRESETS[id].label;
      label.append(input, span);
      $("presets").append(label);
      input.addEventListener("change", savePresets);
    });
  }

  function fillForms() {
    $("toggle").checked = settings.focusOn;
    $("schedOn").checked = settings.schedule.enabled;
    document.querySelectorAll("#days input").forEach(function (i) {
      i.checked = settings.schedule.days.indexOf(Number(i.value)) !== -1;
    });
    $("schedStart").value = settings.schedule.start;
    $("schedEnd").value = settings.schedule.end;
    $("pFocus").value = settings.pomoConfig.focusMin;
    $("pShort").value = settings.pomoConfig.shortMin;
    $("pLong").value = settings.pomoConfig.longMin;
    $("pRounds").value = settings.pomoConfig.rounds;
    document.querySelectorAll("#presets input").forEach(function (i) {
      i.checked = settings.presets.indexOf(i.dataset.preset) !== -1;
    });
    $("sites").value = settings.sites.join("\n");
    $("greyMode").value = settings.grey;
    $("frMode").value = settings.friction.mode;
    $("frWaitSec").value = settings.friction.waitSec;
    $("frWaitField").hidden = settings.friction.mode !== "wait";
    updateScheduleNote();
  }

  /* ---------- Status card ---------- */

  function fmtWhen(ts, now) {
    const d = new Date(ts);
    const n = new Date(now);
    const startOf = function (x) { return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); };
    const diff = Math.round((startOf(d) - startOf(n)) / 86400000);
    const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (diff === 0) return "today " + time;
    if (diff === 1) return "tomorrow " + time;
    return d.toLocaleDateString([], { weekday: "short" }) + " " + time;
  }

  function renderDots(state) {
    const box = $("dots");
    if (state.mode !== "pomodoro") {
      if (dotsKey !== "") { box.textContent = ""; dotsKey = ""; }
      return;
    }
    const resting = state.phase !== "focus";
    const key = state.rounds + ":" + state.round + ":" + resting;
    if (key === dotsKey) return;
    dotsKey = key;
    box.textContent = "";
    for (let r = 1; r <= state.rounds; r++) {
      const dot = document.createElement("span");
      dot.className = "dot";
      if (r < state.round || (r === state.round && resting)) dot.classList.add("done");
      if (r === state.round) {
        dot.classList.add("current");
        if (resting) dot.classList.add("rest");
      }
      box.append(dot);
    }
  }

  function renderStatus() {
    const now = Date.now();
    const state = S.getState(settings, now);
    $("badge").textContent = state.active ? "Blocking" : "Off";
    $("badge").classList.toggle("on", state.active);

    let time = "--:--";
    let text = "Pick a session length to start";

    if (state.mode === "pomodoro") {
      time = S.fmtClock(state.endsAt - now);
      if (state.phase === "focus") {
        text = "Focus - round " + state.round + " of " + state.rounds;
      } else {
        const label = state.phase === "long" ? "Long break" : "Short break";
        const others = state.reasons.map(function (r) { return REASON_TEXT[r]; });
        text = others.length ? label + " - still blocked by " + others.join(" and ")
                             : label + " - sites are unblocked";
      }
    } else if (state.mode === "timer") {
      time = S.fmtClock(state.endsAt - now);
      text = "Focus session - sites are blocked";
    } else if (state.mode === "schedule") {
      time = S.fmtClock(state.endsAt - now);
      text = "Scheduled focus until " +
        new Date(state.endsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    } else if (state.mode === "always") {
      time = "ON";
      text = "Always-on mode";
    } else if (state.nextStart) {
      text = (settings.schedSkipUntil > now ? "Skipped today's scheduled session. " : "") +
        "Next scheduled session: " + fmtWhen(state.nextStart, now);
    }

    $("time").textContent = time;
    $("status").textContent = text;

    // Stop ends what you started; with only a schedule running it skips that session instead.
    const target = S.stopTarget(settings, now);
    $("stop").disabled = !target;
    $("stop").textContent = target === "schedule" ? "Skip this scheduled session" : "Stop";
    // A running session can't be replaced by a new one (that could be a shorter one).
    const running = S.isManualSessionRunning(settings, now);
    document.querySelectorAll("button[data-min]").forEach(function (b) {
      b.disabled = running;
      b.title = running ? "Stop the current session first" : "";
    });
    $("pomo").disabled = running;
    $("pomo").title = running ? "Stop the current session first" : "";
    $("toggle").checked = settings.focusOn;

    renderDots(state);
    renderFriction(now);
  }

  /* ---------- Stopping early: the wait / type-a-sentence card ---------- */

  let frKey = "";

  function renderFriction(now) {
    const info = S.requestInfo(settings, now);
    const open = info.state !== "none";
    $("friction").hidden = !open;
    $("stop").hidden = open;
    if (!open) { frKey = ""; return; }

    const r = info.request;
    const skipping = r.target === "schedule";
    const key = r.at + ":" + r.mode;
    const fresh = key !== frKey;
    frKey = key;
    if (fresh) {
      $("frInput").value = "";
      $("frSentence").textContent = r.sentence;
    }

    $("frTitle").textContent = skipping ? "Skip this scheduled session?" : "Stop your session early?";
    $("frWaitBox").hidden = r.mode !== "wait";
    $("frTypeBox").hidden = r.mode !== "type";

    if (r.mode === "wait") {
      const total = r.waitSec * 1000;
      $("frBar").style.width = Math.round(Math.min(1, Math.max(0, 1 - info.waitMs / total)) * 100) + "%";
      $("frInfo").textContent = info.state === "waiting"
        ? "Take a breath. You can stop in " + Math.ceil(info.waitMs / 1000) + "s."
        : "You can stop now. This stays open for " + S.fmtClock(info.leftMs) + ".";
    } else {
      $("frInfo").textContent = "Type this sentence to stop (pasting is turned off):";
    }

    $("frConfirm").textContent = skipping ? "Skip it" : "Stop now";
    $("frConfirm").disabled = !S.canConfirm(settings, $("frInput").value, now).ok;
    // Keyboard users land on the safe choice (wait mode) or in the box (type mode).
    if (fresh) (r.mode === "type" ? $("frInput") : $("frKeep")).focus();
  }

  // "Stop" was pressed (or Always-on was switched off): stop at once if that's free right now,
  // otherwise start the wait / sentence.
  function requestStop() {
    const now = Date.now();
    if (!S.stopTarget(settings, now)) return;
    if (S.requestInfo(settings, now).state !== "none") { renderFriction(now); return; }
    const req = S.newStopRequest(settings, now);
    if (!req) { write(S.stopPatchFor(settings, now)); return; }
    write({ stopRequest: req, frictionStats: S.bumpFrictionStats(settings.frictionStats, "asked", now) });
  }

  function keepGoing() {
    write({ stopRequest: null, frictionStats: S.bumpFrictionStats(settings.frictionStats, "kept", Date.now()) });
  }

  function confirmStop() {
    const now = Date.now();
    if (!S.canConfirm(settings, $("frInput").value, now).ok) { renderFriction(now); return; }
    const patch = S.stopPatchFor(settings, now);
    patch.frictionStats = S.bumpFrictionStats(settings.frictionStats, "stopped", now);
    write(patch);
  }

  /* ---------- Stats ---------- */

  function renderStats() {
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      days.push({
        label: d.toLocaleDateString([], { weekday: "narrow" }),
        count: settings.stats[S.dayKey(d)] || 0
      });
    }
    const max = Math.max.apply(null, [1].concat(days.map(function (d) { return d.count; })));
    $("today").textContent = days[6].count;
    $("week").textContent = days.reduce(function (sum, d) { return sum + d.count; }, 0);
    $("total").textContent = Object.keys(settings.stats).reduce(function (sum, k) { return sum + settings.stats[k]; }, 0);

    renderShare();

    const fs = settings.frictionStats;
    $("frStats").textContent = fs.asked
      ? "You asked to stop " + fs.asked + (fs.asked === 1 ? " time: " : " times: ") +
        fs.kept + " kept going, " + fs.stopped + " stopped."
      : "No stop attempts yet.";

    const chart = $("chart");
    chart.textContent = "";
    days.forEach(function (d) {
      const wrap = document.createElement("div");
      wrap.className = "bar-wrap";
      const bar = document.createElement("div");
      bar.className = "bar";
      bar.style.height = (d.count / max) * 80 + "%";
      bar.title = d.count + " blocked";
      const label = document.createElement("span");
      label.textContent = d.label;
      wrap.append(bar, label);
      chart.append(wrap);
    });
  }

  /* ---------- Timer, Pomodoro, always-on ---------- */

  document.querySelectorAll("button[data-min]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      if (S.isManualSessionRunning(settings, Date.now())) return;
      write(S.startTimerPatch(btn.dataset.min));
    });
  });

  $("pomo").addEventListener("click", function () {
    if (S.isManualSessionRunning(settings, Date.now())) return;
    write(S.startPomodoroPatch(settings.pomoConfig));
  });

  $("stop").addEventListener("click", requestStop);
  $("frKeep").addEventListener("click", keepGoing);
  $("frConfirm").addEventListener("click", confirmStop);
  $("frInput").addEventListener("input", function () { renderFriction(Date.now()); });
  $("frInput").addEventListener("keydown", function (e) { if (e.key === "Enter") confirmStop(); });
  // The point of typing is to type: no pasting or dropping the sentence in.
  function refuse(e) { e.preventDefault(); }
  $("frInput").addEventListener("paste", refuse);
  $("frInput").addEventListener("drop", refuse);

  $("toggle").addEventListener("change", function () {
    if ($("toggle").checked) {
      write(S.startAlwaysPatch(settings, Date.now()));
    } else {
      // Switching it off is stopping: keep it on until the stop goes through.
      $("toggle").checked = true;
      requestStop();
    }
  });

  /* ---------- Pomodoro settings ---------- */

  function savePomoConfig() {
    const cfg = S.cleanPomo({
      focusMin: $("pFocus").value,
      shortMin: $("pShort").value,
      longMin: $("pLong").value,
      rounds: $("pRounds").value
    });
    $("pFocus").value = cfg.focusMin;
    $("pShort").value = cfg.shortMin;
    $("pLong").value = cfg.longMin;
    $("pRounds").value = cfg.rounds;
    apply({ pomoConfig: cfg });
  }
  ["pFocus", "pShort", "pLong", "pRounds"].forEach(function (id) {
    $(id).addEventListener("change", savePomoConfig);
  });

  /* ---------- Anonymous block counter: the first-run notice and the Privacy panel ---------- */

  function renderShare() {
    $("privacyBox").hidden = !COUNTER_URL;
    $("shareNotice").hidden = !(COUNTER_URL && settings.share && !settings.shareNoticeSeen);
    if (!COUNTER_URL) return;
    $("shareToggle").checked = settings.share;
    $("shareStats").textContent = !settings.share
      ? "Sharing is off. Nothing is sent."
      : "Sent so far: " + settings.sentTotal + ". Waiting to send: " + settings.pending +
        (settings.pending ? " (the message will be " + S.counterPayload(Math.min(S.COUNTER.MAX_BATCH, settings.pending)) + ")." : ".");
  }

  $("shareOk").addEventListener("click", function () {
    write({ shareNoticeSeen: true });
    renderShare();
  });
  $("shareOff").addEventListener("click", function () {
    write(S.shareOffPatch());
    renderShare();
  });
  $("shareToggle").addEventListener("change", function () {
    // Switching it back on is a choice too, so the notice counts as seen.
    write($("shareToggle").checked ? { share: true, shareNoticeSeen: true } : S.shareOffPatch());
    renderShare();
  });

  /* ---------- Greyscale ---------- */

  // Not a blocking setting, so it is never locked by "stopping early" friction.
  $("greyMode").addEventListener("change", function () {
    write({ grey: S.cleanGrey($("greyMode").value) });
  });

  /* ---------- Stopping early: settings ---------- */

  function saveFriction() {
    const cfg = S.cleanFriction({ mode: $("frMode").value, waitSec: $("frWaitSec").value });
    $("frWaitSec").value = cfg.waitSec;
    $("frWaitField").hidden = cfg.mode !== "wait";
    apply({ friction: cfg });
  }
  ["frMode", "frWaitSec"].forEach(function (id) {
    $(id).addEventListener("change", saveFriction);
  });

  /* ---------- Schedule ---------- */

  function updateScheduleNote() {
    const sch = settings.schedule;
    const a = S.parseHM(sch.start);
    const b = S.parseHM(sch.end);
    let msg = "";
    if (sch.enabled) {
      if (!sch.days.length) msg = "Pick at least one day.";
      else if (a === null || b === null) msg = "Set a start and end time.";
      else if (a === b) msg = "Start and end can't be the same time.";
      else if (b < a) msg = "Runs overnight into the next morning.";
    }
    $("schedNote").textContent = msg;
  }

  function saveSchedule() {
    const days = [];
    document.querySelectorAll("#days input:checked").forEach(function (i) { days.push(Number(i.value)); });
    apply({
      schedule: {
        enabled: $("schedOn").checked,
        days: days,
        start: $("schedStart").value,
        end: $("schedEnd").value
      }
    });
    updateScheduleNote();
  }
  ["schedOn", "schedStart", "schedEnd"].forEach(function (id) {
    $(id).addEventListener("change", saveSchedule);
  });

  /* ---------- Blocked sites: presets, custom list, "block this site" ---------- */

  function savePresets() {
    const ids = [];
    document.querySelectorAll("#presets input:checked").forEach(function (i) { ids.push(i.dataset.preset); });
    apply({ presets: ids });
    renderBlockThis();
  }

  function saveSites(list) {
    $("sites").value = list.join("\n");
    const ok = apply({ sites: list });
    renderBlockThis();
    return ok;
  }

  $("save").addEventListener("click", function () {
    if (!saveSites(S.parseSiteList($("sites").value))) return;
    $("save").textContent = "Saved!";
    setTimeout(function () { $("save").textContent = "Save sites"; }, 1200);
  });

  function renderBlockThis() {
    const box = $("blockThis");
    if (!currentHost) { box.hidden = true; return; }
    box.hidden = false;
    const already = S.isBlockedHost(currentHost, settings);
    $("blockBtn").textContent = already ? currentHost + " is already blocked" : "Block " + currentHost;
    $("blockBtn").disabled = already;
  }

  $("blockBtn").addEventListener("click", function () {
    // Keep anything typed into the box but not saved yet.
    const list = S.parseSiteList($("sites").value);
    if (list.indexOf(currentHost) === -1) list.push(currentHost);
    saveSites(list);
  });

  function initBlockThis() {
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      void chrome.runtime.lastError;
      try {
        const u = new URL(tabs && tabs[0] && tabs[0].url);
        if (u.protocol === "http:" || u.protocol === "https:") {
          currentHost = u.hostname.replace(/^www\./, "").toLowerCase();
        }
      } catch (e) { /* not a normal web page (new tab, settings, ...) */ }
      renderBlockThis();
    });
  }

  /* ---------- Shortcut hint ---------- */

  chrome.commands.getAll(function (commands) {
    const cmd = (commands || []).filter(function (c) { return c.name === "toggle-focus"; })[0];
    $("shortcut").textContent = cmd && cmd.shortcut ? cmd.shortcut : "not set";
  });

  $("changeShortcut").addEventListener("click", function (e) {
    e.preventDefault();
    chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
  });

  /* ---------- Start up ---------- */

  buildDays();
  buildPresets();

  chrome.storage.local.get(null, function (items) {
    settings = S.withDefaults(items);
    fillForms();
    renderStatus();
    renderStats();
    initBlockThis();
  });

  // Keep the popup in step with changes made elsewhere (shortcut, blocked page counts...).
  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== "local") return;
    const patch = {};
    Object.keys(changes).forEach(function (k) { patch[k] = changes[k].newValue; });
    settings = S.withDefaults(Object.assign({}, settings, patch));
    renderStatus();
    renderStats();
  });

  setInterval(renderStatus, 1000);
})();
