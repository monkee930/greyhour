/*
 * Runs on every web page (shared.js is loaded first).
 *  - If the page is on the blocklist while blocking is active, it sends the tab to blocked.html.
 *  - If greyscale is on (always, or during focus sessions), it turns the page grey.
 * It re-checks when settings change or when a timer/schedule boundary passes,
 * so you don't have to reload tabs.
 */
(function () {
  "use strict";

  const S = self.FocusShared;
  // Only what decides blocking and greyscale. Reading everything on every page load would drag
  // stats and homework data along for nothing.
  const KEYS = ["focusOn", "endTime", "pomodoro", "schedule", "schedSkipUntil", "sites", "presets", "grey"];
  if (!S || (location.protocol !== "http:" && location.protocol !== "https:")) return;

  const host = location.hostname.replace(/^www\./, "").toLowerCase();
  if (!host) return;

  const STYLE_ID = "focus-mode-grey";
  let timer = null;
  let redirected = false;

  // Adds or removes the grey filter. It goes on the root element, so it covers the whole page
  // (images and video included) without changing how fixed-position parts are laid out.
  function setGrey(on) {
    const existing = document.getElementById(STYLE_ID);
    if (!on) {
      if (existing) existing.remove();
      return;
    }
    if (existing) return;
    const root = document.documentElement;
    if (!root) { // very early in the load: try again as soon as the page has a root
      document.addEventListener("readystatechange", evaluate, { once: true });
      return;
    }
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = "html { filter: grayscale(1) !important; }";
    root.appendChild(style);
  }

  function evaluate() {
    if (redirected) return;
    try {
      chrome.storage.local.get(KEYS, function (items) {
        if (chrome.runtime.lastError || redirected) return;
        const settings = S.withDefaults(items);
        const now = Date.now();
        clearTimeout(timer);

        const grey = S.greyState(settings, now);
        let next = grey.nextChange;

        if (S.isBlockedHost(host, settings)) {
          const state = S.getState(settings, now);
          if (state.active) {
            redirected = true;
            location.replace(chrome.runtime.getURL("blocked.html") + "?u=" + encodeURIComponent(location.href));
            return;
          }
          if (state.nextChange) next = next ? Math.min(next, state.nextChange) : state.nextChange;
        }

        setGrey(grey.on);
        // Check again when something is due to change (a session starts or ends, a break begins).
        if (next) timer = setTimeout(evaluate, Math.max(500, next - Date.now() + 250));
      });
    } catch (e) {
      // The extension was reloaded or updated. Refresh this tab to reconnect.
    }
  }

  evaluate();

  try {
    chrome.storage.local; // throws if the extension context is gone
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local") return;
      // Stats, homework and the like never change what is blocked or grey.
      if (!Object.keys(changes).some(function (k) { return KEYS.indexOf(k) !== -1; })) return;
      evaluate();
    });
  } catch (e) { /* see above */ }
})();
