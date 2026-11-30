/*
 * Minimal iCalendar (.ics) reader for assignment feeds (Canvas, Schoology,
 * Google Calendar and anything else that exports an iCal link).
 * Pure functions with no browser APIs, so they are easy to test.
 */
(function (root) {
  "use strict";

  // Undo line folding ("\r\n" + one space/tab continues the previous line).
  function unfold(text) {
    return String(text || "").replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  }

  function unescapeText(s) {
    return String(s).replace(/\\([nN,;\\])/g, function (m, c) { return c === "n" || c === "N" ? "\n" : c; });
  }

  // "DTSTART;TZID=America/New_York:20261105T235900" -> { name, params, value }
  function parseLine(line) {
    let inQuote = false;
    let idx = -1;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') inQuote = !inQuote;
      else if (ch === ":" && !inQuote) { idx = i; break; }
    }
    if (idx < 1) return null;
    const parts = line.slice(0, idx).split(";");
    const params = {};
    parts.slice(1).forEach(function (p) {
      const eq = p.indexOf("=");
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
    });
    return { name: parts[0].toUpperCase(), params: params, value: line.slice(idx + 1) };
  }

  // How far ahead of UTC a named time zone is at a given moment (ms).
  function zoneOffset(tz, utcMs) {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit"
    });
    const p = {};
    fmt.formatToParts(new Date(utcMs)).forEach(function (x) { p[x.type] = x.value; });
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return asUtc - Math.floor(utcMs / 1000) * 1000;
  }

  // Wall-clock time in a named zone -> UTC milliseconds. Throws for an unknown zone.
  function zonedToUtc(y, mo, d, h, mi, s, tz) {
    const guess = Date.UTC(y, mo - 1, d, h, mi, s);
    const off = zoneOffset(tz, guess);
    let t = guess - off;
    const off2 = zoneOffset(tz, t);
    if (off2 !== off) t = guess - off2;
    return t;
  }

  // Handles 20261105 (all day), 20261105T235900Z (UTC), TZID=... and floating local times.
  // An all-day date counts as due at the end of that day (23:59 local).
  function parseDate(value, params) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(value || "").trim());
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    if (m[4] === undefined) return { ms: new Date(y, mo - 1, d, 23, 59, 0).getTime(), allDay: true };
    const h = +m[4], mi = +m[5], s = +(m[6] || 0);
    if (m[7]) return { ms: Date.UTC(y, mo - 1, d, h, mi, s), allDay: false };
    const tz = params && params.TZID;
    if (tz) {
      try { return { ms: zonedToUtc(y, mo, d, h, mi, s, tz), allDay: false }; }
      catch (e) { /* zone name we can't read (e.g. a Windows name): use local time */ }
    }
    return { ms: new Date(y, mo - 1, d, h, mi, s).getTime(), allDay: false };
  }

  function toItem(c) {
    const P = c.props;
    const val = function (name) { return P[name] ? P[name].value : ""; };
    if (/^CANCELLED$/i.test(val("STATUS").trim())) return null;
    if (P.RRULE) return null; // repeating series (class meetings and the like) are not homework
    const dueProp = (c.type === "VTODO" && P.DUE) || P.DTSTART || P.DUE;
    if (!dueProp) return null;
    const when = parseDate(dueProp.value, dueProp.params);
    if (!when) return null;

    let title = unescapeText(val("SUMMARY")).replace(/\s+/g, " ").trim();
    if (!title) return null;
    // Canvas writes "Assignment name [COURSE CODE]"
    let course = "";
    const m = /^(.*\S)\s*\[([^\[\]]+)\]$/.exec(title);
    if (m) { title = m[1]; course = m[2].trim(); }

    let url = val("URL").trim();
    if (!/^https?:\/\//i.test(url)) url = "";
    return {
      uid: val("UID").trim() || title + "|" + when.ms,
      title: title.slice(0, 200),
      course: course.slice(0, 80),
      due: when.ms,
      allDay: when.allDay,
      url: url.slice(0, 500),
      done: /^COMPLETED$/i.test(val("STATUS").trim()) || !!P.COMPLETED || val("PERCENT-COMPLETE").trim() === "100"
    };
  }

  // Text of a .ics file -> list of { uid, title, course, due, allDay, url, done }
  function parse(text) {
    const items = [];
    let cur = null;
    let nested = 0; // inside a VALARM etc.; its lines are not part of the event
    unfold(text).forEach(function (line) {
      if (!line) return;
      const up = line.toUpperCase();
      if (!cur) {
        if (up === "BEGIN:VEVENT" || up === "BEGIN:VTODO") cur = { type: up.slice(6), props: {} };
        return;
      }
      if (nested === 0 && (up === "END:VEVENT" || up === "END:VTODO")) {
        const item = toItem(cur);
        if (item) items.push(item);
        cur = null;
        return;
      }
      if (up.indexOf("BEGIN:") === 0) { nested++; return; }
      if (up.indexOf("END:") === 0) { if (nested > 0) nested--; return; }
      if (nested > 0) return;
      const p = parseLine(line);
      if (p && !(p.name in cur.props)) cur.props[p.name] = p; // keep the first one
    });
    return items;
  }

  const api = { parse: parse, parseDate: parseDate, parseLine: parseLine, unfold: unfold, zonedToUtc: zonedToUtc };
  root.FocusICS = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
