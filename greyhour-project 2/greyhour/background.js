/*
 * Background service worker.
 *  - keeps the toolbar badge countdown up to date
 *  - handles the keyboard shortcut
 *  - counts blocked pages (one place, one at a time, so counts stay exact)
 *  - optionally sends an anonymous block count to the developer (only if config.js has a
 *    COUNTER_URL, and the person hasn't switched it off)
 */
importScripts("shared.js", "config.js");
const S = self.FocusShared;

// "" (the default) means nothing is ever sent. See config.js and ../counter-server/SETUP.md.
const COUNTER_URL = S.counterUrl(self.FocusConfig);

// Run async jobs one after another so two tabs can't overwrite each other's counts.
let queue = Promise.resolve();
function enqueue(job) {
  queue = queue.then(job).catch(function (err) { console.warn("Greyhour:", err); });
  return queue;
}

async function readSettings() {
  return S.withDefaults(await chrome.storage.local.get(null));
}

/* ---------- Badge ---------- */

async function refreshBadge() {
  const now = Date.now();
  const settings = await readSettings();
  const state = S.getState(settings, now);
  // While a "stop?" request is pending the badge says so ("wait", "OK?", "type").
  const badge = S.stopBadge(settings, now) || S.badgeFor(state, now);
  await chrome.action.setBadgeText({ text: badge.text });
  await chrome.action.setBadgeBackgroundColor({ color: badge.color });
  // Wake up again exactly when the next session / break / schedule / request change happens.
  const next = [state.nextChange, S.requestNextChange(settings, now)].filter(Boolean);
  if (next.length) chrome.alarms.create("boundary", { when: Math.min.apply(null, next) + 500 });
  else chrome.alarms.clear("boundary");
}

async function ensureAlarms() {
  if (!(await chrome.alarms.get("tick"))) chrome.alarms.create("tick", { periodInMinutes: 1 });
  if (COUNTER_URL && !(await chrome.alarms.get("flush"))) chrome.alarms.create("flush", { periodInMinutes: S.COUNTER.EVERY_MIN });
}

function init() {
  ensureAlarms();
  refreshBadge();
}

chrome.runtime.onInstalled.addListener(init);
chrome.runtime.onStartup.addListener(function () {
  init();
  // Report what was counted last time (a short browsing session may end before the hourly alarm).
  if (COUNTER_URL) chrome.alarms.create("flush-soon", { delayInMinutes: 1 });
});
init();

chrome.alarms.onAlarm.addListener(function (alarm) {
  if (alarm.name === "flush" || alarm.name === "flush-soon") flush();
  else refreshBadge();
});

chrome.storage.onChanged.addListener(function (changes, area) {
  if (area === "local") refreshBadge();
});

/* ---------- Keyboard shortcut ---------- */

// Idle: start a timer. Running: stop it, but through the same friction as the Stop button
// (first press asks, a second press after the wait stops; in "type" mode the popup does it).
chrome.commands.onCommand.addListener(function (command) {
  if (command !== "toggle-focus") return;
  enqueue(async function () {
    const settings = await readSettings();
    const now = Date.now();
    const act = S.shortcutAction(settings, now);
    if (act.type === "start") {
      await chrome.storage.local.set(act.patch);
    } else if (act.type === "stop") {
      const patch = act.patch;
      if (act.confirmed) patch.frictionStats = S.bumpFrictionStats(settings.frictionStats, "stopped", now);
      await chrome.storage.local.set(patch);
    } else if (act.type === "request") {
      await chrome.storage.local.set({
        stopRequest: act.request,
        frictionStats: S.bumpFrictionStats(settings.frictionStats, "asked", now)
      });
      await showPopup();
    } else {
      await showPopup();
    }
  });
});

// Show the countdown / sentence box. Needs Chrome 127+ and a focused window; if it
// can't open, the toolbar badge ("wait", "OK?", "type") still tells you what is going on.
async function showPopup() {
  try {
    await chrome.action.openPopup();
  } catch (e) { /* not available right now */ }
}

/* ---------- Counting blocks ---------- */

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || msg.type !== "blocked") return;
  enqueue(async function () {
    const key = S.dayKey(new Date());
    const data = await chrome.storage.local.get(["stats", "pending", "share"]);
    const stats = data.stats || {};
    stats[key] = (stats[key] || 0) + 1;
    const patch = { stats: stats };
    // Just a number in local storage; nothing leaves the computer until flush() sends it.
    if (COUNTER_URL && data.share !== false) patch.pending = S.bumpPending(data.pending);
    await chrome.storage.local.set(patch);
    sendResponse({ today: stats[key] });
  });
  return true; // keep the message channel open for the async reply
});

/* ---------- Optional anonymous counter (only a number is ever sent) ---------- */

// Sends {"count": N} (see S.counterPayload) and nothing else: no cookies, no referrer, no ID.
// The waiting count is only reduced once the server answers {"ok":true}.
async function flush() {
  if (!COUNTER_URL) return;
  const n = S.uploadSize(await readSettings(), COUNTER_URL);
  if (!n) return;
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, 30000);
  try {
    const res = await fetch(COUNTER_URL, {
      method: "POST",
      // text/plain keeps this a "simple" request, so it needs no CORS preflight.
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: S.counterPayload(n),
      credentials: "omit",
      cache: "no-store",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      signal: ctl.signal
    });
    if (!S.counterReplyOk(res.ok, await res.text())) return;
    await enqueue(async function () {
      await chrome.storage.local.set(S.uploadedPatch(await readSettings(), n, Date.now()));
    });
  } catch (e) {
    // Offline, server down or too slow: keep the count and try again at the next alarm.
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Homework (calendar feeds, Google Classroom, reminders, auto-start) ---------- */
// Must stay at the end: these files use enqueue() and readSettings() from above.
importScripts("ics.js", "hwcore.js", "classroom-parse.js", "hwbg.js", "classroom-bg.js");
