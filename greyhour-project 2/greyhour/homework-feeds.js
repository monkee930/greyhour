/*
 * The "School calendar" section of the Homework page: connect a calendar
 * link (asking Chrome for access to just that site), show each feed's status,
 * sync, pause and remove. The actual download happens in the background worker.
 */
(function () {
  "use strict";

  const HW = self.FocusHW;
  const page = self.HWPage;
  const $ = function (id) { return document.getElementById(id); };

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function sync(id, done) {
    chrome.runtime.sendMessage({ type: "hw-sync", id: id }, function () {
      void chrome.runtime.lastError;
      if (done) done();
    });
  }

  function statusOf(f, now) {
    if (f.error) return { text: f.error, bad: true };
    if (f.enabled === false) return { text: "Paused", bad: false };
    if (!f.lastSync) return { text: "Downloading your assignments...", bad: false };
    const n = f.count || 0;
    return { text: "Synced " + HW.fmtAgo(f.lastOk || f.lastSync, now) + HW.SEP + n + (n === 1 ? " item" : " items"), bad: false };
  }

  function renderFeeds() {
    const now = Date.now();
    const hw = page.data();
    const ul = $("feeds");
    ul.textContent = "";
    // Google Classroom has its own box above (homework-classroom.js); this list is calendar links only.
    const feeds = hw.feeds.filter(function (f) { return f.kind !== "classroom"; });
    $("noFeeds").hidden = feeds.length > 0;

    feeds.forEach(function (f) {
      const li = el("li", "feed" + (f.enabled === false ? " paused" : ""));
      let host = "";
      try { host = new URL(f.url).hostname; } catch (e) { /* shown without a host */ }
      const info = el("div");
      const name = el("div");
      name.append(el("span", "name", f.name), el("span", "host", host));
      const st = statusOf(f, now);
      info.append(name, el("div", "status" + (st.bad ? " bad" : ""), st.text));

      const actions = el("div", "actions");
      const syncBtn = el("button", "mini", "Sync now");
      syncBtn.type = "button";
      syncBtn.disabled = f.enabled === false;
      syncBtn.addEventListener("click", function () {
        syncBtn.disabled = true;
        syncBtn.textContent = "Syncing...";
        sync(f.id, page.render);
      });
      const pause = el("button", "mini quiet", f.enabled === false ? "Resume" : "Pause");
      pause.type = "button";
      pause.addEventListener("click", function () { setEnabled(f, f.enabled === false); });
      const remove = el("button", "mini quiet", "Remove");
      remove.type = "button";
      remove.addEventListener("click", function () { removeFeed(f); });
      actions.append(syncBtn, pause, remove);

      li.append(info, actions);
      ul.append(li);
    });
  }

  function setEnabled(feed, on) {
    const feeds = page.data().feeds.map(function (f) {
      return f.id === feed.id ? Object.assign({}, f, { enabled: on }) : f;
    });
    page.write({ hwFeeds: feeds });
    if (on) sync(feed.id);
  }

  function removeFeed(feed) {
    const hw = page.data();
    const items = Object.assign({}, hw.feedItems);
    delete items[feed.id];
    const done = {};
    Object.keys(hw.done).forEach(function (k) {
      if (k.indexOf("f:" + feed.id + ":") !== 0) done[k] = hw.done[k];
    });
    page.write({
      hwFeeds: hw.feeds.filter(function (f) { return f.id !== feed.id; }),
      hwFeedItems: items,
      hwDone: done
    });
  }

  $("feedForm").addEventListener("submit", function (e) {
    e.preventDefault();
    const url = HW.normalizeFeedUrl($("fUrl").value);
    if (!url) {
      page.msg("feedMsg", "That doesn't look like a calendar link. It should start with https:// or webcal://", true);
      return;
    }
    if (page.data().feeds.some(function (f) { return f.url === url; })) {
      page.msg("feedMsg", "That calendar is already connected.", true);
      return;
    }
    const name = ($("fName").value.trim() || HW.guessFeedName(url)).slice(0, 40);

    // Ask Chrome for access to just this site. This has to happen right here,
    // inside the click, before anything else is awaited.
    chrome.permissions.request({ origins: [HW.originPattern(url)] }, function (granted) {
      void chrome.runtime.lastError;
      if (!granted) {
        page.msg("feedMsg", "Without access to that site Greyhour can't download the calendar. Try again and choose Allow.", true);
        return;
      }
      const feed = { id: HW.newId("f"), name: name, url: url, enabled: true, addedAt: Date.now(), lastSync: 0, lastOk: 0, error: "", count: 0 };
      page.write({ hwFeeds: page.data().feeds.concat(feed) });
      $("fUrl").value = "";
      $("fName").value = "";
      page.msg("feedMsg", "Connected. Downloading your assignments...", false);
      sync(feed.id, function () { page.msg("feedMsg", "", false); });
    });
  });

  page.hooks.push(renderFeeds);
  setInterval(renderFeeds, 30000); // keep "synced 5 min ago" fresh
})();
