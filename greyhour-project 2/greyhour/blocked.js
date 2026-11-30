/*
 * The page people see instead of a blocked site. It shows a live countdown and
 * sends you back to the site on its own when blocking ends.
 */
(function () {
  "use strict";

  const S = self.FocusShared;
  const HW = self.FocusHW;
  const $ = function (id) { return document.getElementById(id); };

  // The address we came from is passed in ?u=... (only ever http/https).
  let original = null;
  try {
    const u = new URL(new URLSearchParams(location.search).get("u"));
    if (u.protocol === "http:" || u.protocol === "https:") original = u;
  } catch (e) { /* no valid address was passed */ }

  $("site").textContent = original ? original.hostname.replace(/^www\./, "") : "This site";
  $("back").textContent = history.length > 1 ? "Go back" : "Close tab";

  const REASON_TEXT = {
    timer: "your timer",
    pomodoro: "your Pomodoro round",
    schedule: "your schedule",
    always: "always-on mode"
  };

  let settings = S.withDefaults({});
  let raw = {}; // everything in storage, for the homework line
  let leaving = false;

  // A gentle reminder of what you should be doing instead.
  function renderNext(now) {
    const next = HW.nextDue(HW.allItems(HW.withHwDefaults(raw)), now);
    $("hwNext").textContent = next ? "Next due: " + next.title + HW.SEP + HW.fmtRelative(next.due, now) : "";
  }

  function leave() {
    if (leaving) return;
    leaving = true;
    if (original) {
      location.replace(original.href);
      return;
    }
    $("clock").textContent = "";
    $("detail").textContent = "Nothing is blocked right now. You can close this tab.";
  }

  function render() {
    if (leaving) return;
    const now = Date.now();
    const state = S.getState(settings, now);
    if (!state.active) { leave(); return; }

    let clock = "ON";
    let detail = "Focus mode is always on.";
    if (state.mode === "pomodoro") {
      clock = S.fmtClock(state.endsAt - now);
      if (state.phase === "focus") {
        detail = "Focus round " + state.round + " of " + state.rounds;
      } else {
        detail = "Break time, but this site stays blocked by " +
          state.reasons.map(function (r) { return REASON_TEXT[r]; }).join(" and ") + ".";
      }
    } else if (state.mode === "timer") {
      clock = S.fmtClock(state.endsAt - now);
      detail = "Focus session in progress";
    } else if (state.mode === "schedule") {
      clock = S.fmtClock(state.endsAt - now);
      detail = "Scheduled focus time until " +
        new Date(state.endsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    }
    $("clock").textContent = clock;
    $("detail").textContent = detail;
    renderNext(now);
  }

  chrome.storage.local.get(null, function (items) {
    raw = items;
    settings = S.withDefaults(items);
    // Only count it if blocking is really on (not when someone opens this page by hand).
    if (S.getState(settings).active) {
      chrome.runtime.sendMessage({ type: "blocked" }, function (res) {
        void chrome.runtime.lastError;
        if (res && res.today) $("count").textContent = "Blocked today: " + res.today;
      });
    }
    render();
    setInterval(render, 1000);
  });

  // Stopping a session (popup or shortcut) sends you straight back.
  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== "local") return;
    const patch = {};
    Object.keys(changes).forEach(function (k) { patch[k] = changes[k].newValue; });
    Object.assign(raw, patch);
    settings = S.withDefaults(Object.assign({}, settings, patch));
    render();
  });

  document.addEventListener("visibilitychange", render);

  $("back").addEventListener("click", function () {
    if (history.length > 1) {
      history.back();
    } else {
      chrome.tabs.getCurrent(function (tab) { if (tab) chrome.tabs.remove(tab.id); });
    }
  });
})();
