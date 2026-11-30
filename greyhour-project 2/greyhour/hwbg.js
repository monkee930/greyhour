/*
 * Homework part of the background worker. It is loaded at the end of
 * background.js, which provides enqueue() and readSettings().
 *   - downloads the calendar feeds every 30 minutes
 *   - sends a notification when something is due soon (only if allowed)
 *   - starts a focus session by itself (only if turned on)
 * Feed links stay on this computer; they are only used to download the calendar.
 */
(function () {
  "use strict";

  const FS = self.FocusShared;
  const HW = self.FocusHW;
  const DAY = 86400000;
  const SYNC_EVERY_MIN = 30;

  async function readHw() {
    return HW.withHwDefaults(await chrome.storage.local.get(HW.KEYS));
  }

  /* ---------- Downloading feeds ---------- */

  function friendlyError(e) {
    if (e && e.status) {
      return (e.status === 404 || e.status === 410 ? "Link not found" : "The site refused the link") +
        " (HTTP " + e.status + "). Copy a fresh calendar link.";
    }
    const msg = String((e && e.message) || e);
    if (/not a calendar/.test(msg)) return "That link isn't a calendar feed (.ics).";
    if (/too large/.test(msg)) return "That calendar is too large.";
    if (e && e.name === "AbortError") return "The site took too long to answer.";
    return "Couldn't reach the feed. Check the link, or allow access when Chrome asks.";
  }

  async function fetchFeed(url) {
    const ctl = new AbortController();
    const timer = setTimeout(function () { ctl.abort(); }, 20000);
    try {
      const res = await fetch(url, { cache: "no-store", credentials: "omit", signal: ctl.signal });
      if (!res.ok) { const err = new Error("HTTP " + res.status); err.status = res.status; throw err; }
      const text = await res.text();
      if (text.length > 5e6) throw new Error("too large");
      if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("not a calendar");
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  // opts: { id } for one feed, { staleOnly: true } for feeds that missed their last refresh
  async function doSync(opts) {
    const hw = await readHw();
    const cutoff = Date.now() - (SYNC_EVERY_MIN + 5) * 60000;
    const feeds = hw.feeds.filter(function (f) {
      if (f.kind === "classroom" || !f.url) return false; // Google Classroom isn't downloaded (see classroom-bg.js)
      return f.enabled !== false && (!opts.id || f.id === opts.id) && (!opts.staleOnly || !(f.lastSync > cutoff));
    });
    for (const feed of feeds) {
      const now = Date.now();
      let items = null;
      let error = "";
      try { items = HW.buildFeedItems(await fetchFeed(feed.url), now); }
      catch (e) { error = friendlyError(e); }

      await enqueue(async function () {
        const cur = await readHw();
        const f = cur.feeds.find(function (x) { return x.id === feed.id; });
        if (!f) return; // removed while we were downloading
        f.lastSync = now;
        if (items) {
          f.lastOk = now; f.error = ""; f.count = items.length;
          cur.feedItems[f.id] = items;
        } else {
          f.error = error; // keep the old items so a hiccup doesn't empty the list
        }
        await chrome.storage.local.set({ hwFeeds: cur.feeds, hwFeedItems: cur.feedItems });
      });
    }
  }

  // One sync at a time, in order.
  let syncChain = Promise.resolve();
  function syncFeeds(opts) {
    syncChain = syncChain
      .then(function () { return doSync(opts || {}); })
      .catch(function (e) { console.warn("Greyhour sync:", e); });
    return syncChain;
  }

  /* ---------- Notifications (an optional permission) ---------- */

  let hooked = false;
  function hookNotifications() {
    if (hooked || !chrome.notifications) return;
    hooked = true;
    chrome.notifications.onClicked.addListener(function (id) {
      if (id.indexOf("hw-") !== 0) return;
      chrome.tabs.create({ url: chrome.runtime.getURL("homework.html") });
      chrome.notifications.clear(id);
    });
    chrome.notifications.onButtonClicked.addListener(function (id, index) {
      if (id.indexOf("hw-") !== 0 || index !== 0) return;
      enqueue(async function () {
        const hw = await readHw();
        const now = Date.now();
        // Never replace a session that is already running (that could shorten it).
        if (FS.isManualSessionRunning(await readSettings(), now)) return;
        await chrome.storage.local.set(HW.sessionPatch(hw.settings.sessionMin, now));
      });
      chrome.notifications.clear(id);
    });
  }

  // Returns true if a notification was really sent.
  function notify(id, title, message, buttons) {
    hookNotifications();
    if (!chrome.notifications) return false;
    try {
      chrome.notifications.create(id, {
        type: "basic", iconUrl: "icons/icon128.png", title: title, message: message, priority: 1,
        buttons: (buttons || []).map(function (t) { return { title: t }; })
      }, function () { void chrome.runtime.lastError; });
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------- Suggest / notify / auto-start ---------- */

  async function hwCheck() {
    return enqueue(async function () {
      const now = Date.now();
      const hw = await readHw();
      if (!hw.settings.notify && !hw.settings.auto) return;

      const s = await readSettings();
      const state = FS.getState(s, now);
      const d = HW.decide(hw, { active: state.active, manual: FS.isManualSessionRunning(s, now) }, now);
      if (!d.notify.length && !d.autoStart && !d.handled.length) return;

      const next = {
        notified: HW.pruneMap(hw.state.notified, now, 7 * DAY),
        autoItems: HW.pruneMap(hw.state.autoItems, now, 7 * DAY),
        autoLast: hw.state.autoLast
      };
      const patch = {};
      const sent = [];
      let changed = false;

      d.handled.forEach(function (it) { next.autoItems[it.key] = now; changed = true; });

      if (d.autoStart) {
        const it = d.autoStart;
        const mins = hw.settings.sessionMin;
        Object.assign(patch, HW.sessionPatch(mins, now));
        next.autoItems[it.key] = now;
        next.autoLast = now;
        changed = true;
        if (hw.settings.notify && notify("hw-auto-" + now, "Focus session started", mins + " min - " + HW.describe([it], now))) {
          sent.push(it.key);
        }
      }

      const rest = d.notify.filter(function (it) { return sent.indexOf(it.key) === -1; });
      if (rest.length && notify("hw-soon-" + now, "Homework due soon", HW.describe(rest, now),
                                ["Start " + hw.settings.sessionMin + " min focus"])) {
        rest.forEach(function (it) { sent.push(it.key); });
      }
      sent.forEach(function (k) { next.notified[k] = now; changed = true; });

      if (!changed) return;
      patch.hwState = next;
      await chrome.storage.local.set(patch);
    });
  }

  /* ---------- Wiring ---------- */

  hookNotifications();
  chrome.permissions.onAdded.addListener(hookNotifications); // notifications were just allowed

  chrome.alarms.get("hwsync").then(function (a) {
    if (!a) chrome.alarms.create("hwsync", { periodInMinutes: SYNC_EVERY_MIN });
  });

  chrome.alarms.onAlarm.addListener(function (alarm) {
    if (alarm.name === "hwsync") {
      syncFeeds({});
    } else if (alarm.name === "tick") {
      hwCheck();
      syncFeeds({ staleOnly: true });
    }
  });

  // Reacts at once when homework or its settings change (hwState is our own bookkeeping).
  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== "local") return;
    const relevant = Object.keys(changes).some(function (k) { return k.indexOf("hw") === 0 && k !== "hwState" && k !== "hwClassroom"; });
    if (relevant) hwCheck();
  });

  // The Homework page asks for a sync (after adding a feed, or "Sync now").
  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || msg.type !== "hw-sync" || sender.id !== chrome.runtime.id) return;
    syncFeeds({ id: msg.id }).then(function () { sendResponse({ ok: true }); });
    return true;
  });
})();
