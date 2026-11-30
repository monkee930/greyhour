/*
 * Google Classroom part of the background worker (loaded at the end of background.js,
 * which provides enqueue()).
 *   - stores the To-do snapshots that classroom.js reads off the page, next to the calendar feeds
 *   - "Connect" and "Update now" open the To-do page in a tab, wait for the snapshot, then close the tab
 * This code never contacts Google itself: the page is opened in a tab exactly as if you had opened it.
 */
(function () {
  "use strict";

  const C = self.FocusClassroom;
  const HW = self.FocusHW;
  const ID = "classroom";
  const DEFAULT_BASE = "https://classroom.google.com";
  const TODO = "/a/not-turned-in/all";
  const WAIT_MIN = 0.75; // how long a tab we opened gets to show the list (45 seconds)

  async function readHw() {
    return HW.withHwDefaults(await chrome.storage.local.get(HW.KEYS));
  }

  // Which tab we opened and when. Kept in session storage so it survives the worker going to sleep.
  let memory = null; // fallback for a Chrome without storage.session
  const hasSession = !!(chrome.storage && chrome.storage.session);
  async function getRefresh() {
    if (!hasSession) return memory;
    return (await chrome.storage.session.get("clsRefresh")).clsRefresh || null;
  }
  async function setRefresh(value) {
    if (!hasSession) { memory = value; return; }
    if (value) await chrome.storage.session.set({ clsRefresh: value });
    else await chrome.storage.session.remove("clsRefresh");
  }

  // The tab we opened is finished with. True if it was ours.
  async function takeRefresh(tabId) {
    const r = await getRefresh();
    if (!r || r.tabId !== tabId) return false;
    await setRefresh(null);
    chrome.alarms.clear("clsTimeout");
    return true;
  }

  async function removeTab(id) { try { await chrome.tabs.remove(id); } catch (e) { /* already closed */ } }
  async function showTab(id) { try { await chrome.tabs.update(id, { active: true }); } catch (e) { /* already closed */ } }

  async function saveStatus(hw, patch) {
    await chrome.storage.local.set({ hwClassroom: Object.assign({}, hw.classroom, patch) });
  }

  function unreadableMessage(snap) {
    const n = snap.total;
    if (!n) return "Couldn't find any assignments on that page. If you are signed in and can see them there, press \"Copy debug info\" and send it to the developer.";
    let m = "Found " + n + " assignment" + (n === 1 ? "" : "s") + " on that page, but couldn't read a due date from any of them.";
    if (snap.diag.lang && !/^en\b/i.test(snap.diag.lang)) m += " Classroom isn't set to English, which isn't understood yet.";
    return m + " If they do have due dates, press \"Copy debug info\" and send it to the developer.";
  }

  /* ---------- A snapshot arrives from the page ---------- */

  function onSnapshot(raw, tabId) {
    return enqueue(async function () {
      const snap = C.cleanSnapshot(raw);
      if (!snap) return;
      const now = Date.now();
      const hw = await readHw();
      const st = hw.classroom;
      if (!st.enabled) return; // the reader is off: ignore whatever arrives

      // The Done tab only tells us what you have turned in, so those can come off the list.
      if (snap.kind === "done") {
        const prev = hw.feedItems[ID] || [];
        const merged = C.mergeSnapshot(prev, snap, now);
        if (merged.length === prev.length) return;
        const items = Object.assign({}, hw.feedItems);
        items[ID] = merged;
        await chrome.storage.local.set({ hwFeedItems: items, hwClassroom: Object.assign({}, st, { count: merged.length }) });
        return;
      }

      const next = Object.assign({}, st, {
        base: snap.base, lastAttempt: now, total: snap.total, noDate: snap.noDate, sample: snap.sample, region: snap.region, diag: snap.diag
      });
      const patch = { hwClassroom: next };
      let readable = true;

      if (!snap.items.length && !snap.empty) {
        // Assignments were there but none could be read. Don't touch the list; say so.
        readable = false;
        next.error = unreadableMessage(snap);
      } else {
        const items = Object.assign({}, hw.feedItems);
        items[ID] = C.mergeSnapshot(items[ID] || [], snap, now);
        patch.hwFeedItems = items;
        if (!hw.feeds.some(function (f) { return f.id === ID; })) {
          patch.hwFeeds = hw.feeds.concat({ id: ID, name: "Google Classroom", kind: "classroom", enabled: true });
        }
        next.count = items[ID].length;
        next.lastOk = now;
        next.error = "";
      }
      await chrome.storage.local.set(patch);

      // If this came from a tab we opened: done, so close it. If it couldn't be read, show it instead.
      if (tabId != null && (await takeRefresh(tabId))) {
        if (readable) await removeTab(tabId); else await showTab(tabId);
      }
    });
  }

  /* ---------- Opening the To-do page ("Connect", "Update now") ---------- */

  async function openTodo(active) {
    const r = await getRefresh();
    if (r && Date.now() - r.startedAt < WAIT_MIN * 60000 + 5000) return { ok: false, busy: true };
    const hw = await readHw();
    const base = C.baseOf(hw.classroom.base + "/") || DEFAULT_BASE; // keeps /u/1 for a second Google account
    const tab = await chrome.tabs.create({ url: base + TODO, active: !!active });
    await setRefresh({ tabId: tab.id, startedAt: Date.now() });
    chrome.alarms.create("clsTimeout", { delayInMinutes: WAIT_MIN });
    return { ok: true };
  }

  // The tab never showed a list: bring it forward (it may need a sign-in) and say what happened.
  function onTimeout() {
    return enqueue(async function () {
      const r = await getRefresh();
      if (!r) return;
      await setRefresh(null);
      await showTab(r.tabId);
      const hw = await readHw();
      if (hw.classroom.lastAttempt >= r.startedAt) return; // something did arrive; its message is already shown
      await saveStatus(hw, {
        lastAttempt: Date.now(),
        error: "Classroom didn't show a to-do list in time. If it asks you to sign in, do that: the list is read as soon as it appears."
      });
    });
  }

  chrome.alarms.onAlarm.addListener(function (alarm) {
    if (alarm.name === "clsTimeout") onTimeout();
  });

  chrome.tabs.onRemoved.addListener(function (tabId) {
    enqueue(async function () {
      const r = await getRefresh();
      if (!r || r.tabId !== tabId) return;
      await setRefresh(null);
      chrome.alarms.clear("clsTimeout");
      await saveStatus(await readHw(), { lastAttempt: Date.now(), error: "The Classroom tab was closed before your list was read." });
    });
  });

  /* ---------- Turning it off removes everything it stored ---------- */

  function disconnect() {
    return enqueue(async function () {
      const hw = await readHw();
      const r = await getRefresh();
      if (r) { await setRefresh(null); chrome.alarms.clear("clsTimeout"); await removeTab(r.tabId); }
      const items = Object.assign({}, hw.feedItems);
      delete items[ID];
      const done = Object.assign({}, hw.done);
      Object.keys(done).forEach(function (k) { if (k.indexOf("f:" + ID + ":") === 0) delete done[k]; });
      await chrome.storage.local.set({
        hwClassroom: { enabled: false },
        hwFeeds: hw.feeds.filter(function (f) { return f.id !== ID; }),
        hwFeedItems: items,
        hwDone: done
      });
    });
  }

  /* ---------- Messages ---------- */

  // Only our own pages (the Homework page) may start or stop the reader.
  function fromOurPages(sender) {
    return typeof sender.url === "string" && sender.url.indexOf(chrome.runtime.getURL("")) === 0;
  }

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || typeof msg.type !== "string" || sender.id !== chrome.runtime.id) return;
    const fail = function () { sendResponse({ ok: false }); };

    if (msg.type === "classroom-snapshot") {
      // Only our script, running on a Classroom page, may report what it read.
      if (!sender.tab || !C.baseOf(sender.url || "")) return;
      onSnapshot(msg, sender.tab.id).then(function () { sendResponse({ ok: true }); });
      return true;
    }
    if (!fromOurPages(sender)) return;

    if (msg.type === "classroom-connect") {
      enqueue(async function () { await saveStatus(await readHw(), { enabled: true, error: "" }); })
        .then(function () { return openTodo(true); }).then(sendResponse, fail);
      return true;
    }
    if (msg.type === "classroom-refresh") {
      readHw().then(function (hw) { return hw.classroom.enabled ? openTodo(false) : { ok: false, off: true }; })
        .then(sendResponse, fail);
      return true;
    }
    if (msg.type === "classroom-disconnect") {
      disconnect().then(function () { sendResponse({ ok: true }); });
      return true;
    }
  });
})();
