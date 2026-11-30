/*
 * Homework logic shared by the popup, the Homework page, the blocked page and
 * the background worker. Pure functions of (stored data, current time), so it
 * can be tested without a browser.
 *
 * Storage keys used:
 *   hwFeeds      [{ id, name, url, enabled, lastSync, lastOk, error, count }]
 *   hwManual     [{ id, title, course, due, createdAt }]
 *   hwFeedItems  { feedId: [{ uid, title, course, due, allDay, url, done }] }
 *   hwDone       { itemKey: timestamp }   (marked finished by the person)
 *   hwSettings   { suggest, notify, auto, soonHours, autoHours, sessionMin }
 *   hwState      { notified: {key: ts}, autoItems: {key: ts}, autoLast: ts }
 *   hwClassroom  { enabled, base, lastOk, lastAttempt, count, total, noDate, error, sample, diag }
 *                (the Google Classroom reader; its assignments are kept in hwFeedItems.classroom)
 */
(function (root) {
  "use strict";

  const MIN = 60000;
  const HOUR = 3600000;
  const DAY = 86400000;
  const OVERDUE_KEEP = 3 * DAY;         // overdue work stays on the list this long
  const AUTO_GAP = 2 * HOUR;            // after an automatic start, wait this long before another
  const AUTO_ITEM_COOLDOWN = 4 * HOUR;  // never auto-start for the same assignment twice within this time
  const KEYS = ["hwFeeds", "hwManual", "hwFeedItems", "hwDone", "hwSettings", "hwState", "hwClassroom"];
  // A middle dot between two pieces of text. Built from its code so this file stays plain ASCII.
  const SEP = " " + String.fromCharCode(183) + " ";

  function num(v, lo, hi, d) {
    v = Math.round(Number(v));
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  }
  function obj(v) { return v && typeof v === "object" && !Array.isArray(v) ? v : {}; }

  /* ---------- Settings and stored data ---------- */

  function cleanSettings(s) {
    s = s || {};
    return {
      suggest: s.suggest !== false,          // show a "start a session" suggestion in the popup
      notify: !!s.notify,                    // desktop notification when something is due soon
      auto: !!s.auto,                        // start a focus session by itself
      soonHours: num(s.soonHours, 1, 168, 24),
      autoHours: num(s.autoHours, 1, 48, 3),
      sessionMin: num(s.sessionMin, 5, 180, 45)
    };
  }

  // The Google Classroom reader's status, with everything checked and filled in.
  function cleanClassroom(c) {
    c = obj(c);
    const n = function (v) { v = Math.round(Number(v)); return Number.isFinite(v) && v >= 0 ? v : 0; };
    const d = obj(c.diag);
    return {
      enabled: c.enabled === true,
      base: /^https:\/\/classroom\.google\.com(\/u\/\d+)?$/.test(String(c.base)) ? c.base : "",
      lastOk: n(c.lastOk), lastAttempt: n(c.lastAttempt),
      count: n(c.count), total: n(c.total), noDate: n(c.noDate),
      error: typeof c.error === "string" ? c.error.slice(0, 400) : "",
      sample: Array.isArray(c.sample)
        ? c.sample.slice(0, 5).map(function (r) { return Array.isArray(r) ? r.slice(0, 14).map(function (l) { return String(l).slice(0, 120); }) : []; })
        : [],
      region: typeof c.region === "string" ? c.region.slice(0, 5000) : "",
      diag: { links: n(d.links), courseLinks: n(d.courseLinks), assignLinks: n(d.assignLinks), lang: String(d.lang || "").slice(0, 20) }
    };
  }

  // Fills in anything missing so the rest of the code never has to check.
  function withHwDefaults(items) {
    const i = items || {};
    const st = obj(i.hwState);
    return {
      classroom: cleanClassroom(i.hwClassroom),
      feeds: Array.isArray(i.hwFeeds) ? i.hwFeeds : [],
      manual: Array.isArray(i.hwManual) ? i.hwManual : [],
      feedItems: obj(i.hwFeedItems),
      done: obj(i.hwDone),
      settings: cleanSettings(i.hwSettings),
      state: { notified: obj(st.notified), autoItems: obj(st.autoItems), autoLast: Number(st.autoLast) || 0 }
    };
  }

  /* ---------- The combined list ---------- */

  function listItems(hw) {
    const out = [];
    hw.manual.forEach(function (m) {
      const key = "m:" + m.id;
      out.push({
        key: key, source: "Added by you", feedId: null, manual: true,
        title: String(m.title || ""), course: String(m.course || ""), due: Number(m.due),
        allDay: false, url: "", done: !!hw.done[key]
      });
    });
    hw.feeds.forEach(function (f) {
      if (f.enabled === false) return;
      (hw.feedItems[f.id] || []).forEach(function (it) {
        const key = "f:" + f.id + ":" + it.uid;
        out.push({
          key: key, source: f.name || "Calendar", feedId: f.id, manual: false,
          title: it.title, course: it.course || "", due: it.due,
          allDay: !!it.allDay, url: it.url || "", done: !!(hw.done[key] || it.done)
        });
      });
    });
    return out.filter(function (it) { return it.title && Number.isFinite(it.due); });
  }

  // The same assignment can arrive from two places (Canvas and Google Calendar, say).
  // Hide the copy when title and due time match and the classes don't contradict.
  function dedupe(list) {
    const byKey = new Map();
    const out = [];
    list.forEach(function (it) {
      const k = it.title.trim().toLowerCase() + "|" + Math.round(it.due / MIN);
      const group = byKey.get(k) || [];
      const twin = group.find(function (o) {
        return o.feedId !== it.feedId && (!o.course || !it.course || o.course.toLowerCase() === it.course.toLowerCase());
      });
      if (twin) { if (it.done) twin.done = true; return; }
      group.push(it);
      byKey.set(k, group);
      out.push(it);
    });
    return out;
  }

  function byDue(a, b) { return a.due - b.due || a.title.localeCompare(b.title); }

  function allItems(hw) { return dedupe(listItems(hw)).sort(byDue); }

  function upcoming(list, now) {
    return list.filter(function (it) { return !it.done && it.due >= now - OVERDUE_KEEP; });
  }

  function dueSoon(list, now, hours) {
    const end = now + hours * HOUR;
    return list.filter(function (it) { return !it.done && it.due >= now && it.due <= end; });
  }

  function nextDue(list, now) {
    return list.find(function (it) { return !it.done && it.due >= now; }) || null;
  }

  /* ---------- Display helpers ---------- */

  function startOfDay(ts) {
    const d = new Date(ts);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }
  function dayDiff(ts, now) { return Math.round((startOfDay(ts) - startOfDay(now)) / DAY); }

  function bucketOf(due, now) {
    if (due < now) return "overdue";
    const d = dayDiff(due, now);
    if (d <= 0) return "today";
    if (d === 1) return "tomorrow";
    if (d < 7) return "week";
    return "later";
  }

  function fmtTime(ts) {
    return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }

  // "Today 11:59 PM", "Tomorrow", "Fri 3:00 PM", "Nov 12 8:00 AM"
  function fmtDue(due, now, allDay) {
    const diff = dayDiff(due, now);
    const d = new Date(due);
    let label;
    if (diff === 0) label = "Today";
    else if (diff === 1) label = "Tomorrow";
    else if (diff === -1) label = "Yesterday";
    else if (diff > 1 && diff < 7) label = d.toLocaleDateString([], { weekday: "short" });
    else label = d.toLocaleDateString([], { month: "short", day: "numeric" });
    return allDay ? label : label + " " + fmtTime(due);
  }

  function span(ms) {
    const m = Math.round(ms / MIN);
    if (m < 60) return Math.max(1, m) + "m";
    const h = Math.floor(m / 60);
    const rm = m % 60;
    if (h < 6) return rm ? h + "h " + rm + "m" : h + "h";
    if (h < 48) return h + "h";
    const d = Math.floor(h / 24);
    if (d < 14) return d + (d === 1 ? " day" : " days");
    return Math.floor(d / 7) + " weeks";
  }

  function fmtRelative(due, now) {
    return due >= now ? "in " + span(due - now) : span(now - due) + " overdue";
  }

  function fmtAgo(ts, now) {
    if (!ts) return "never";
    const m = Math.floor((now - ts) / MIN);
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    const h = Math.floor(m / 60);
    return h < 48 ? h + " h ago" : Math.floor(h / 24) + " days ago";
  }

  function describe(items, now) {
    if (items.length === 1) return items[0].title + " is due " + fmtRelative(items[0].due, now);
    return items.length + " assignments due soon, starting with " + items[0].title;
  }

  /* ---------- What should happen right now? ---------- */

  // ctx = { active: blocking is on right now, manual: a timer/Pomodoro/always-on is running }
  // Returns the items to suggest, the ones to notify about, (maybe) one to auto-start for,
  // and "handled" items: due soon while you were already focusing, so they must not start
  // a session the moment you stop.
  function decide(hw, ctx, now) {
    const st = hw.settings;
    const soon = dueSoon(allItems(hw), now, st.soonHours);
    const out = { soon: soon, notify: [], autoStart: null, handled: [] };
    const inAutoWindow = function (it) { return it.due - now <= st.autoHours * HOUR; };
    if (st.notify) out.notify = soon.filter(function (it) { return !hw.state.notified[it.key]; });
    if (st.auto) {
      if (ctx.active || ctx.manual) {
        out.handled = soon.filter(function (it) { return inAutoWindow(it) && !hw.state.autoItems[it.key]; });
      } else if (!hw.state.autoLast || now - hw.state.autoLast >= AUTO_GAP) {
        out.autoStart = soon.find(function (it) {
          const last = hw.state.autoItems[it.key];
          return inAutoWindow(it) && !(last && now - last < AUTO_ITEM_COOLDOWN);
        }) || null;
      }
    }
    return out;
  }

  // A timer session started for homework. It leaves "lastMinutes" (the keyboard shortcut's length) alone.
  // "sessionStart" and "stopRequest" are the same bookkeeping a normal start does (see shared.js).
  function sessionPatch(minutes, now) {
    const m = Math.max(1, Math.round(Number(minutes)) || 45);
    now = now == null ? Date.now() : now;
    return { endTime: now + m * MIN, pomodoro: null, sessionStart: now, stopRequest: null };
  }

  function pruneMap(map, now, maxAge) {
    const out = {};
    Object.keys(map).forEach(function (k) { if (now - Number(map[k]) < maxAge) out[k] = map[k]; });
    return out;
  }

  /* ---------- Creating things ---------- */

  function newId(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function makeManual(title, course, due, now) {
    const t = String(title || "").replace(/\s+/g, " ").trim().slice(0, 120);
    const d = Number(due);
    if (!t || !Number.isFinite(d) || d <= 0) return null;
    return { id: newId("m"), title: t, course: String(course || "").trim().slice(0, 60), due: d, createdAt: now || Date.now() };
  }

  // Calendar links are shared as webcal://; we only fetch over https.
  function normalizeFeedUrl(input) {
    const s = String(input || "").trim().replace(/^webcals?:\/\//i, "https://");
    try {
      const u = new URL(s);
      return u.protocol === "https:" ? u.href : null;
    } catch (e) { return null; }
  }

  function originPattern(url) { return new URL(url).origin + "/*"; }

  function guessFeedName(url) {
    let h = "";
    try { h = new URL(url).hostname.toLowerCase(); } catch (e) { return "Calendar"; }
    if (/instructure\.com$|(^|\.)canvas\./.test(h)) return "Canvas";
    if (/schoology\.com$/.test(h)) return "Schoology";
    if (/google\.com$/.test(h)) return "Google Calendar";
    return h.replace(/^www\./, "");
  }

  // Keep what's recent or coming up, so a whole-semester feed stays small.
  function buildFeedItems(text, now, ics) {
    const parser = ics || root.FocusICS;
    const from = now - 14 * DAY;
    const to = now + 200 * DAY;
    return parser.parse(text)
      .filter(function (it) { return it.due >= from && it.due <= to; })
      .sort(function (a, b) { return a.due - b.due; })
      .slice(0, 500);
  }

  const api = {
    KEYS: KEYS, SEP: SEP, AUTO_GAP: AUTO_GAP, AUTO_ITEM_COOLDOWN: AUTO_ITEM_COOLDOWN, OVERDUE_KEEP: OVERDUE_KEEP,
    cleanSettings: cleanSettings, cleanClassroom: cleanClassroom, withHwDefaults: withHwDefaults,
    listItems: listItems, dedupe: dedupe, allItems: allItems, upcoming: upcoming, dueSoon: dueSoon, nextDue: nextDue,
    bucketOf: bucketOf, fmtDue: fmtDue, fmtRelative: fmtRelative, fmtAgo: fmtAgo, describe: describe,
    decide: decide, sessionPatch: sessionPatch, pruneMap: pruneMap,
    newId: newId, makeManual: makeManual, normalizeFeedUrl: normalizeFeedUrl, originPattern: originPattern,
    guessFeedName: guessFeedName, buildFeedItems: buildFeedItems
  };

  root.FocusHW = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
