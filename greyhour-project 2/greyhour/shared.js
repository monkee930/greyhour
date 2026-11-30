/*
 * Shared logic for the popup, the content script, the blocked page and the
 * background worker. Everything in here is a plain function of
 * (settings, current time), which keeps it easy to test.
 */
(function (root) {
  "use strict";

  /* ---------- Blocklist presets ---------- */

  const PRESETS = {
    social: {
      label: "Social media",
      sites: ["instagram.com", "tiktok.com", "facebook.com", "twitter.com", "x.com", "snapchat.com",
              "reddit.com", "pinterest.com", "tumblr.com", "threads.net", "bsky.app"]
    },
    video: {
      label: "Video & streaming",
      sites: ["youtube.com", "youtu.be", "twitch.tv", "netflix.com", "hulu.com", "disneyplus.com",
              "primevideo.com", "max.com", "vimeo.com", "crunchyroll.com"]
    },
    games: {
      label: "Games",
      sites: ["roblox.com", "steampowered.com", "epicgames.com", "minecraft.net", "poki.com",
              "crazygames.com", "coolmathgames.com", "miniclip.com", "y8.com", "itch.io"]
    },
    news: {
      label: "News",
      sites: ["cnn.com", "foxnews.com", "nytimes.com", "bbc.com", "theguardian.com",
              "washingtonpost.com", "buzzfeed.com", "news.google.com", "news.ycombinator.com"]
    }
  };

  const DEFAULTS = {
    pomoConfig: { focusMin: 25, shortMin: 5, longMin: 15, rounds: 4 },
    schedule: { enabled: false, days: [1, 2, 3, 4, 5], start: "19:00", end: "22:00" },
    presets: ["social", "video"],
    friction: { mode: "wait", waitSec: 30 },
    grey: "off"
  };

  // Friction: how hard it is to quit a session early.
  const FRICTION = {
    GRACE_MS: 60000,    // stopping within a minute of starting is free (accidental clicks)
    CONFIRM_MS: 120000, // once the wait is over, "Stop now" stays available this long
    MIN_WAIT: 5,
    MAX_WAIT: 300
  };

  // The anonymous block counter (only used when config.js has a COUNTER_URL).
  const COUNTER = {
    MAX_BATCH: 1000,      // most blocks sent in one upload (the server refuses more)
    MAX_PENDING: 1000000, // stop counting up past this, just in case
    EVERY_MIN: 60         // how often an upload is attempted
  };

  // Typed-sentence mode picks one of these (ASCII only, on purpose).
  const SENTENCES = [
    "I am choosing to stop focusing right now.",
    "I said I would focus and I am quitting anyway.",
    "Whatever I skip now, my future self has to finish.",
    "I am giving up on my focus session early.",
    "This can wait, but I am stopping my session anyway.",
    "I chose to focus, and now I am choosing to quit."
  ];

  /* ---------- Settings ---------- */

  function cleanPomo(c) {
    const n = function (v, lo, hi, d) {
      v = Math.round(Number(v));
      return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
    };
    c = c || {};
    return {
      focusMin: n(c.focusMin, 1, 180, 25),
      shortMin: n(c.shortMin, 1, 60, 5),
      longMin: n(c.longMin, 1, 120, 15),
      rounds: n(c.rounds, 1, 12, 4)
    };
  }

  function cleanFriction(f) {
    f = f && typeof f === "object" ? f : {};
    const mode = f.mode === "off" || f.mode === "type" || f.mode === "wait" ? f.mode : DEFAULTS.friction.mode;
    let w = Math.round(Number(f.waitSec));
    w = Number.isFinite(w) ? Math.min(FRICTION.MAX_WAIT, Math.max(FRICTION.MIN_WAIT, w)) : DEFAULTS.friction.waitSec;
    return { mode: mode, waitSec: w };
  }

  // Greyscale: "off", "focus" (only while blocking is on) or "always". Anything else means off.
  function cleanGrey(v) {
    return v === "focus" || v === "always" ? v : DEFAULTS.grey;
  }

  // A pending "I want to stop" request. Anything odd is treated as no request at all.
  function cleanRequest(r) {
    if (!r || typeof r !== "object") return null;
    const at = Number(r.at);
    if (!Number.isFinite(at) || at <= 0) return null;
    if (r.mode !== "wait" && r.mode !== "type") return null;
    if (r.target !== "manual" && r.target !== "schedule") return null;
    const w = Math.round(Number(r.waitSec));
    return {
      at: at,
      target: r.target,
      mode: r.mode,
      waitSec: Number.isFinite(w) ? Math.min(FRICTION.MAX_WAIT, Math.max(FRICTION.MIN_WAIT, w)) : DEFAULTS.friction.waitSec,
      sentence: typeof r.sentence === "string" ? r.sentence.slice(0, 200) : ""
    };
  }

  // A whole number, 0 or more (anything else becomes 0).
  function wholeNumber(v) {
    v = Math.round(Number(v));
    return Number.isFinite(v) && v > 0 ? v : 0;
  }

  function cleanFrictionStats(s) {
    s = s && typeof s === "object" ? s : {};
    return { asked: wholeNumber(s.asked), kept: wholeNumber(s.kept), stopped: wholeNumber(s.stopped), since: wholeNumber(s.since) };
  }

  // Fills in anything missing so the rest of the code never has to check.
  function withDefaults(items) {
    const i = items || {};
    const schedule = Object.assign({}, DEFAULTS.schedule, i.schedule || {});
    schedule.enabled = !!schedule.enabled;
    schedule.days = Array.isArray(schedule.days)
      ? schedule.days.map(Number)
      : DEFAULTS.schedule.days.slice();
    return {
      focusOn: !!i.focusOn,
      endTime: Number(i.endTime) || 0,
      lastMinutes: Number(i.lastMinutes) > 0 ? Math.round(Number(i.lastMinutes)) : 25,
      pomodoro: i.pomodoro && typeof i.pomodoro === "object" ? i.pomodoro : null,
      pomoConfig: cleanPomo(i.pomoConfig || DEFAULTS.pomoConfig),
      schedule: schedule,
      schedSkipUntil: Number(i.schedSkipUntil) || 0,
      sites: Array.isArray(i.sites) ? i.sites : [],
      presets: Array.isArray(i.presets) ? i.presets : DEFAULTS.presets.slice(),
      stats: i.stats && typeof i.stats === "object" ? i.stats : {},
      friction: cleanFriction(i.friction),
      grey: cleanGrey(i.grey),
      sessionStart: Number(i.sessionStart) || 0,
      stopRequest: cleanRequest(i.stopRequest),
      frictionStats: cleanFrictionStats(i.frictionStats),
      // Anonymous counter: on unless switched off; nothing is sent until the notice was seen.
      share: i.share !== false,
      shareNoticeSeen: i.shareNoticeSeen === true,
      pending: Math.min(COUNTER.MAX_PENDING, wholeNumber(i.pending)),
      sentTotal: wholeNumber(i.sentTotal),
      lastSent: wholeNumber(i.lastSent)
    };
  }

  function dayKey(d) {
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  /* ---------- Sites ---------- */

  // "https://www.YouTube.com/watch?v=1" -> "youtube.com" (or null if it isn't a site)
  function normalizeSite(input) {
    let s = String(input || "").trim().toLowerCase();
    if (!s) return null;
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
    s = s.split(/[/?#]/)[0];
    s = s.replace(/^.*@/, "").replace(/:\d+$/, "");
    s = s.replace(/^www\./, "").replace(/\.$/, "");
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : null;
  }

  function parseSiteList(text) {
    const seen = new Set();
    const out = [];
    String(text || "").split(/[\s,;]+/).forEach(function (part) {
      const site = normalizeSite(part);
      if (site && !seen.has(site)) { seen.add(site); out.push(site); }
    });
    return out;
  }

  // Every blocked domain: enabled presets plus the person's own list.
  function blockedSites(settings) {
    const set = new Set();
    settings.presets.forEach(function (id) {
      if (PRESETS[id]) PRESETS[id].sites.forEach(function (d) { set.add(d); });
    });
    settings.sites.forEach(function (d) {
      const n = normalizeSite(d);
      if (n) set.add(n);
    });
    return Array.from(set);
  }

  // "youtube.com" also covers m.youtube.com, but not notyoutube.com
  function matchesHost(host, sites) {
    return sites.some(function (s) { return host === s || host.endsWith("." + s); });
  }

  function isBlockedHost(host, settings) {
    return matchesHost(host, blockedSites(settings));
  }

  /* ---------- Schedule ---------- */

  function parseHM(str) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || ""));
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    return h > 23 || min > 59 ? null : h * 60 + min;
  }

  // Is the schedule running right now, when does it end, when does it next start?
  // A window like 22:00-06:00 runs overnight and belongs to the day it starts on.
  function scheduleInfo(sch, now) {
    const info = { active: false, endsAt: null, nextStart: null, boundaries: [] };
    if (!sch || !sch.enabled || !sch.days || !sch.days.length) return info;
    const a = parseHM(sch.start);
    const b = parseHM(sch.end);
    if (a === null || b === null || a === b) return info;
    const overnight = b < a;
    const base = new Date(now);
    // Start from yesterday (an overnight window may still be running) and look a week ahead.
    for (let off = -1; off <= 7; off++) {
      const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + off);
      if (sch.days.indexOf(day.getDay()) === -1) continue;
      const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(),
                             Math.floor(a / 60), a % 60).getTime();
      const end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + (overnight ? 1 : 0),
                           Math.floor(b / 60), b % 60).getTime();
      if (now >= start && now < end) { info.active = true; info.endsAt = end; }
      if (start > now) {
        info.boundaries.push(start);
        if (info.nextStart === null || start < info.nextStart) info.nextStart = start;
      }
      if (end > now) info.boundaries.push(end);
    }
    return info;
  }

  /* ---------- Pomodoro ---------- */

  // The cycle is: focus, short break, focus, short break ... focus, long break, repeat.
  // The phase is worked out from the start time, so nothing has to "tick" in the background.
  function pomodoroPhase(p, now) {
    const cfg = cleanPomo(p);
    const startedAt = Number(p && p.startedAt) || now;
    const f = cfg.focusMin * 60000;
    const sb = cfg.shortMin * 60000;
    const lb = cfg.longMin * 60000;
    const n = cfg.rounds;
    const cycle = n * f + (n - 1) * sb + lb;
    const elapsed = Math.max(0, now - startedAt);
    const cycleNumber = Math.floor(elapsed / cycle) + 1;
    let t = elapsed % cycle;
    let offset = startedAt + (cycleNumber - 1) * cycle;
    for (let r = 1; r <= n; r++) {
      if (t < f) {
        return { phase: "focus", round: r, rounds: n, cycle: cycleNumber, endsAt: offset + f };
      }
      t -= f;
      offset += f;
      const last = r === n;
      const brk = last ? lb : sb;
      if (t < brk) {
        return { phase: last ? "long" : "short", round: r, rounds: n, cycle: cycleNumber, endsAt: offset + brk };
      }
      t -= brk;
      offset += brk;
    }
    return { phase: "focus", round: 1, rounds: n, cycle: cycleNumber, endsAt: offset + f };
  }

  /* ---------- Overall state ---------- */

  // Blocking is on if ANY of these is true: a timer, a Pomodoro focus round,
  // the schedule, or "always on". "mode" is just what the popup and badge display.
  function getState(input, now) {
    now = now == null ? Date.now() : now;
    const s = withDefaults(input);
    const sched = scheduleInfo(s.schedule, now);
    // "Skip this scheduled session" (after friction) switches the current window off.
    const schedOn = sched.active && now >= s.schedSkipUntil;
    const pomo = s.pomodoro ? pomodoroPhase(s.pomodoro, now) : null;
    const timerOn = s.endTime > now;

    const reasons = [];
    const changes = sched.boundaries.slice();
    if (timerOn) { reasons.push("timer"); changes.push(s.endTime); }
    if (pomo) {
      changes.push(pomo.endsAt);
      if (pomo.phase === "focus") reasons.push("pomodoro");
    }
    if (schedOn) reasons.push("schedule");
    if (s.focusOn) reasons.push("always");

    let mode = "off";
    let endsAt = null;
    if (pomo) { mode = "pomodoro"; endsAt = pomo.endsAt; }
    else if (timerOn) { mode = "timer"; endsAt = s.endTime; }
    else if (schedOn) { mode = "schedule"; endsAt = sched.endsAt; }
    else if (s.focusOn) { mode = "always"; }

    const future = changes.filter(function (t) { return t > now; });
    return {
      active: reasons.length > 0,
      mode: mode,
      reasons: reasons,
      endsAt: endsAt,
      phase: pomo ? pomo.phase : null,
      round: pomo ? pomo.round : null,
      rounds: pomo ? pomo.rounds : null,
      nextStart: sched.nextStart,
      nextChange: future.length ? Math.min.apply(null, future) : null
    };
  }

  // Should web pages be shown in greyscale right now? "focus" follows blocking (timer, Pomodoro
  // focus rounds, schedule, always on), so colour comes back during breaks and when a session ends.
  // nextChange: when to look again (null = nothing is due to change).
  function greyState(input, now) {
    now = now == null ? Date.now() : now;
    const s = withDefaults(input);
    if (s.grey === "always") return { on: true, nextChange: null };
    if (s.grey !== "focus") return { on: false, nextChange: null };
    const st = getState(s, now);
    return { on: st.active, nextChange: st.nextChange };
  }

  /* ---------- Display helpers ---------- */

  function fmtClock(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = function (n) { return String(n).padStart(2, "0"); };
    return h > 0 ? h + ":" + pad(m) + ":" + pad(s) : m + ":" + pad(s);
  }

  // Text and colour for the toolbar icon.
  function badgeFor(state, now) {
    now = now == null ? Date.now() : now;
    const FOCUS = "#6366f1";
    if (state.mode === "off") return { text: "", color: FOCUS };
    if (state.mode === "always") return { text: "ON", color: FOCUS };
    const ms = Math.max(0, (state.endsAt || now) - now);
    const mins = Math.max(1, Math.ceil(ms / 60000));
    const text = mins >= 100 ? Math.ceil(ms / 3600000) + "h" : mins + "m";
    let color = FOCUS;
    if (state.mode === "schedule") color = "#f59e0b";
    if (state.mode === "pomodoro" && state.phase !== "focus") color = "#22c55e";
    return { text: text, color: color };
  }

  /* ---------- Storage patches (what to save when something starts or stops) ---------- */

  // Every start also stamps "sessionStart" (for the free-stop grace period) and clears any
  // half-finished stop request from an earlier session.
  function startTimerPatch(minutes, now) {
    const m = Math.max(1, Math.round(Number(minutes)) || 25);
    now = now == null ? Date.now() : now;
    return { endTime: now + m * 60000, pomodoro: null, lastMinutes: m, sessionStart: now, stopRequest: null };
  }

  // The settings are copied into the session so changing them mid-session can't scramble the phases.
  function startPomodoroPatch(config, now) {
    now = now == null ? Date.now() : now;
    const session = Object.assign({ startedAt: now }, cleanPomo(config));
    return { pomodoro: session, endTime: 0, sessionStart: now, stopRequest: null };
  }

  // "Always on". If something manual is already running, the grace period must not restart,
  // or "start, then stop for free" would be a way round the friction.
  function startAlwaysPatch(input, now) {
    now = now == null ? Date.now() : now;
    if (isManualSessionRunning(input, now)) return { focusOn: true };
    return { focusOn: true, sessionStart: now, stopRequest: null };
  }

  function stopPatch() {
    return { endTime: 0, pomodoro: null, focusOn: false };
  }

  // A timer, a Pomodoro or "always on" -- things a person started themselves.
  function isManualSessionRunning(input, now) {
    now = now == null ? Date.now() : now;
    const s = withDefaults(input);
    return s.focusOn || s.endTime > now || !!s.pomodoro;
  }

  /* ---------- Friction (a speed bump before quitting early) ---------- */

  // What would "Stop" end right now? A session you started ("manual"), else a scheduled one.
  function stopTarget(input, now) {
    now = now == null ? Date.now() : now;
    const s = withDefaults(input);
    if (isManualSessionRunning(s, now)) return "manual";
    const sched = scheduleInfo(s.schedule, now);
    if (sched.active && now >= s.schedSkipUntil) return "schedule";
    return null;
  }

  // Did a manual session start within the last minute? (The accidental-click window.)
  function inGrace(input, now) {
    now = now == null ? Date.now() : now;
    const s = withDefaults(input);
    return stopTarget(s, now) === "manual" && s.sessionStart > 0 &&
      now >= s.sessionStart && now - s.sessionStart < FRICTION.GRACE_MS;
  }

  // null = stopping is free right now (or there is nothing to stop); otherwise what to ask for.
  function stopFriction(input, now) {
    now = now == null ? Date.now() : now;
    const s = withDefaults(input);
    const target = stopTarget(s, now);
    if (!target || s.friction.mode === "off" || inGrace(s, now)) return null;
    return { target: target, mode: s.friction.mode, waitSec: s.friction.waitSec };
  }

  function pickSentence(seed) {
    return SENTENCES[Math.abs(Math.floor(Number(seed) || 0)) % SENTENCES.length];
  }

  // The pending request, copied from the settings at that moment so editing them mid-wait changes nothing.
  function newStopRequest(input, now) {
    now = now == null ? Date.now() : now;
    const f = stopFriction(input, now);
    if (!f) return null;
    return {
      at: now, target: f.target, mode: f.mode, waitSec: f.waitSec,
      sentence: f.mode === "type" ? pickSentence(now) : ""
    };
  }

  // state: "none" (no request, an old one, or one for a session that is gone),
  //        "waiting" (the wait isn't over) or "ready" (it can be confirmed).
  function requestInfo(input, now) {
    now = now == null ? Date.now() : now;
    const s = withDefaults(input);
    const r = s.stopRequest;
    const none = { state: "none", request: null, readyAt: 0, expiresAt: 0, waitMs: 0, leftMs: 0 };
    if (!r || now < r.at || r.target !== stopTarget(s, now)) return none;
    const readyAt = r.mode === "wait" ? r.at + r.waitSec * 1000 : r.at;
    const expiresAt = readyAt + FRICTION.CONFIRM_MS;
    if (now >= expiresAt) return none;
    return {
      state: now < readyAt ? "waiting" : "ready",
      request: r, readyAt: readyAt, expiresAt: expiresAt,
      waitMs: Math.max(0, readyAt - now), leftMs: Math.max(0, expiresAt - now)
    };
  }

  function typedMatches(sentence, typed) {
    const norm = function (x) { return String(x == null ? "" : x).trim().replace(/\s+/g, " ").toLowerCase(); };
    return norm(sentence) !== "" && norm(sentence) === norm(typed);
  }

  // Can the pending request be confirmed right now? ("typed" is what is in the text box.)
  function canConfirm(input, typed, now) {
    const info = requestInfo(input, now);
    if (info.state === "none") return { ok: false, reason: "no-request" };
    if (info.state === "waiting") return { ok: false, reason: "wait" };
    if (info.request.mode === "type" && !typedMatches(info.request.sentence, typed)) return { ok: false, reason: "typed" };
    return { ok: true, reason: "" };
  }

  // What to save when a stop goes through: end what you started, or skip this scheduled window.
  function stopPatchFor(input, now) {
    now = now == null ? Date.now() : now;
    const s = withDefaults(input);
    const target = stopTarget(s, now);
    if (target === "manual") return Object.assign(stopPatch(), { sessionStart: 0, stopRequest: null });
    if (target === "schedule") return { schedSkipUntil: scheduleInfo(s.schedule, now).endsAt, stopRequest: null };
    return { stopRequest: null };
  }

  // The sites that are really blocked at this moment.
  function blockedNow(s, now) {
    return getState(s, now).active ? blockedSites(s) : [];
  }

  // While friction protects a session, edits that would unblock something (or switch friction off)
  // are refused. Returns null (fine) or "loosen" / "friction". Adding sites is always fine.
  function editLock(input, patch, now) {
    now = now == null ? Date.now() : now;
    const s = withDefaults(input);
    if (s.friction.mode === "off" || !stopTarget(s, now)) return null;
    const after = withDefaults(Object.assign({}, s, patch));
    if (after.friction.mode !== s.friction.mode || after.friction.waitSec !== s.friction.waitSec) return "friction";
    const keep = new Set(blockedNow(after, now));
    return blockedNow(s, now).some(function (h) { return !keep.has(h); }) ? "loosen" : null;
  }

  function bumpFrictionStats(stats, key, now) {
    const out = cleanFrictionStats(stats);
    if (key === "asked" || key === "kept" || key === "stopped") out[key] += 1;
    if (!out.since) out.since = now == null ? Date.now() : now;
    return out;
  }

  // The toolbar badge while a stop request is pending (null = nothing special to show).
  function stopBadge(input, now) {
    const info = requestInfo(input, now);
    if (info.state === "waiting") return { text: "wait", color: "#f59e0b" };
    if (info.state === "ready") return { text: info.request.mode === "type" ? "type" : "OK?", color: "#ef4444" };
    return null;
  }

  // When the request next changes (the wait ends, or it lapses), so the badge can update then.
  function requestNextChange(input, now) {
    const info = requestInfo(input, now);
    if (info.state === "waiting") return info.readyAt;
    if (info.state === "ready") return info.expiresAt;
    return null;
  }

  /* ---------- The anonymous block counter ---------- */

  // The address from config.js, or "" (= nothing is ever sent). https only, no user:password.
  function counterUrl(config) {
    const raw = config && typeof config.COUNTER_URL === "string" ? config.COUNTER_URL.trim() : "";
    if (!raw || raw.length > 2048) return "";
    try {
      const u = new URL(raw);
      return u.protocol === "https:" && !u.username && !u.password ? u.href : "";
    } catch (e) {
      return "";
    }
  }

  // The one and only thing ever sent: a number of blocked pages. (The popup shows this too.)
  function counterPayload(n) {
    return JSON.stringify({ count: wholeNumber(n) });
  }

  // One more blocked page waiting to be reported.
  function bumpPending(pending) {
    return Math.min(COUNTER.MAX_PENDING, wholeNumber(pending) + 1);
  }

  // How many blocks to send now. 0 means "send nothing": no counter set up, the person turned
  // sharing off, they haven't seen the notice yet, or there is nothing waiting.
  function uploadSize(input, url) {
    const s = withDefaults(input);
    if (!url || !s.share || !s.shareNoticeSeen) return 0;
    return Math.min(COUNTER.MAX_BATCH, s.pending);
  }

  // The server's answer counts only if it is JSON that says ok:true. A Google sign-in page or an
  // error page (which can still be "200 OK") must not make us forget blocks that weren't recorded.
  function counterReplyOk(httpOk, text) {
    if (!httpOk) return false;
    try {
      const body = JSON.parse(text);
      return !!body && body.ok === true;
    } catch (e) {
      return false;
    }
  }

  // What to save once the server confirmed it recorded `sent` blocks. Only what was sent is
  // subtracted: more blocks may have arrived while the request was on its way.
  function uploadedPatch(input, sent, now) {
    const s = withDefaults(input);
    sent = wholeNumber(sent);
    return {
      pending: Math.max(0, s.pending - sent),
      sentTotal: s.sentTotal + sent,
      lastSent: now == null ? Date.now() : now
    };
  }

  // Turning sharing off also throws away the count that was waiting to be sent.
  function shareOffPatch() {
    return { share: false, shareNoticeSeen: true, pending: 0 };
  }

  // What the keyboard shortcut should do right now.
  function shortcutAction(input, now) {
    now = now == null ? Date.now() : now;
    const s = withDefaults(input);
    if (!isManualSessionRunning(s, now)) return { type: "start", patch: startTimerPatch(s.lastMinutes, now) };
    if (!stopFriction(s, now)) return { type: "stop", confirmed: false, patch: stopPatchFor(s, now) };
    const info = requestInfo(s, now);
    if (info.state === "none") return { type: "request", request: newStopRequest(s, now) };
    if (info.state === "ready" && info.request.mode === "wait") {
      return { type: "stop", confirmed: true, patch: stopPatchFor(s, now) };
    }
    return { type: "show" }; // still waiting, or a sentence has to be typed in the popup
  }

  const api = {
    PRESETS: PRESETS, DEFAULTS: DEFAULTS, FRICTION: FRICTION, SENTENCES: SENTENCES, COUNTER: COUNTER,
    counterUrl: counterUrl, counterPayload: counterPayload, bumpPending: bumpPending,
    uploadSize: uploadSize, counterReplyOk: counterReplyOk, uploadedPatch: uploadedPatch, shareOffPatch: shareOffPatch,
    withDefaults: withDefaults, cleanPomo: cleanPomo, dayKey: dayKey,
    cleanFriction: cleanFriction, cleanRequest: cleanRequest, cleanFrictionStats: cleanFrictionStats,
    normalizeSite: normalizeSite, parseSiteList: parseSiteList, blockedSites: blockedSites,
    matchesHost: matchesHost, isBlockedHost: isBlockedHost,
    parseHM: parseHM, scheduleInfo: scheduleInfo, pomodoroPhase: pomodoroPhase,
    getState: getState, cleanGrey: cleanGrey, greyState: greyState, fmtClock: fmtClock, badgeFor: badgeFor,
    startTimerPatch: startTimerPatch, startPomodoroPatch: startPomodoroPatch, startAlwaysPatch: startAlwaysPatch,
    stopPatch: stopPatch, isManualSessionRunning: isManualSessionRunning,
    stopTarget: stopTarget, inGrace: inGrace, stopFriction: stopFriction, pickSentence: pickSentence,
    newStopRequest: newStopRequest, requestInfo: requestInfo, typedMatches: typedMatches,
    canConfirm: canConfirm, stopPatchFor: stopPatchFor, editLock: editLock,
    bumpFrictionStats: bumpFrictionStats, stopBadge: stopBadge, requestNextChange: requestNextChange,
    shortcutAction: shortcutAction
  };

  root.FocusShared = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
