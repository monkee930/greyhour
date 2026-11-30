/*
 * The "Google Classroom" box on the Homework page: turn the reader on (Connect),
 * see when it last read your To-do page, update it, copy debug info, turn it off.
 * The work itself happens in classroom.js (on the Classroom page) and classroom-bg.js.
 */
(function () {
  "use strict";

  const HW = self.FocusHW;
  const page = self.HWPage;
  const $ = function (id) { return document.getElementById(id); };
  const WAIT_MS = 60000;

  let pendingSince = 0; // we opened the To-do page and are waiting for it to report
  let pendingTimer = 0;

  function openCount(now) {
    return HW.allItems(page.data()).filter(function (it) {
      return it.feedId === "classroom" && !it.done && it.due >= now - HW.OVERDUE_KEEP;
    }).length;
  }

  function statusOf(c, now) {
    if (pendingSince && c.lastAttempt < pendingSince && now - pendingSince < WAIT_MS) {
      return { text: "Reading your Classroom To-do page...", bad: false, waiting: true };
    }
    if (c.error) {
      return { text: c.error + (c.lastOk ? " Last good update: " + HW.fmtAgo(c.lastOk, now) + "." : ""), bad: true, waiting: false };
    }
    if (!c.lastOk) {
      return { text: "Connected. Open your Classroom To-do page, or press Update now, to load your assignments.", bad: false, waiting: false };
    }
    const n = openCount(now);
    const parts = ["Updated " + HW.fmtAgo(c.lastOk, now), n + (n === 1 ? " assignment" : " assignments") + " on your list"];
    if (c.noDate) parts.push(c.noDate + " without a due date skipped");
    return { text: parts.join(HW.SEP), bad: false, waiting: false };
  }

  function render() {
    const now = Date.now();
    const c = page.data().classroom;
    $("clsOff").hidden = c.enabled;
    $("clsOn").hidden = !c.enabled;
    if (!c.enabled) { pendingSince = 0; return; }
    if (pendingSince && c.lastAttempt >= pendingSince) { pendingSince = 0; page.msg("clsMsg", "", false); }
    const st = statusOf(c, now);
    const status = $("clsStatus");
    status.textContent = st.text;
    status.classList.toggle("bad", st.bad);
    $("clsUpdate").disabled = st.waiting;
    $("clsUpdate").textContent = st.waiting ? "Updating..." : "Update now";
  }

  // The background worker opened (or refused to open) the To-do page.
  function started(res, text) {
    if (res.busy) { page.msg("clsMsg", "Still reading your To-do page. Give it a few seconds.", false); return; }
    if (!res.ok) { page.msg("clsMsg", "Couldn't open Classroom. Try again.", true); return; }
    pendingSince = Date.now();
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(render, WAIT_MS + 1000);
    page.msg("clsMsg", text, false);
    render();
  }

  function ask(type, text) {
    chrome.runtime.sendMessage({ type: type }, function (res) {
      void chrome.runtime.lastError;
      started(res || {}, text);
    });
  }

  $("clsConnect").addEventListener("click", function () { ask("classroom-connect", "Connected. Classroom is opening in a new tab..."); });
  $("clsUpdate").addEventListener("click", function () { ask("classroom-refresh", "Opening Classroom in the background..."); });

  $("clsDisconnect").addEventListener("click", function () {
    chrome.runtime.sendMessage({ type: "classroom-disconnect" }, function (res) {
      void chrome.runtime.lastError;
      const ok = !!(res && res.ok);
      pendingSince = 0;
      page.msg("clsMsg", ok ? "Disconnected. Everything it saved was removed." : "Couldn't disconnect. Try again.", !ok);
    });
  });

  /* ---------- Debug info: what the reader saw, to send to the developer if it misreads the page ---------- */

  function debugText(c) {
    const when = function (t) { return t ? new Date(t).toISOString() : "never"; };
    const chromeVersion = /Chrome\/(\d+)/.exec(navigator.userAgent);
    const lines = [
      "Greyhour " + chrome.runtime.getManifest().version + " - Google Classroom debug info",
      "Chrome: " + (chromeVersion ? chromeVersion[1] : "unknown") + ", page language: " + (c.diag.lang || "unknown"),
      "Links on the page: " + c.diag.links + ", links containing /c/: " + c.diag.courseLinks + ", links to assignments: " + c.diag.assignLinks,
      "Assignments seen: " + c.total + ", without a readable due date: " + c.noDate + ", kept: " + c.count,
      "Last attempt: " + when(c.lastAttempt) + ", last good read: " + when(c.lastOk)
    ];
    if (c.error) lines.push("Message: " + c.error);
    lines.push("Some rows as the reader saw them (pieces of text in each row, separated by |):");
    if (!c.sample.length) lines.push("(none)");
    c.sample.forEach(function (row) { lines.push(row.join(" | ")); });
    lines.push("");
    lines.push("Text of the list area on the page:");
    lines.push(c.region || "(none)");
    return lines.join("\n");
  }

  function copy(text) {
    return Promise.resolve().then(function () {
      if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
      throw new Error("no clipboard");
    }).catch(function () {
      const box = document.createElement("textarea");
      box.value = text;
      box.setAttribute("readonly", "");
      box.style.cssText = "position:fixed;opacity:0";
      document.body.append(box);
      box.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      box.remove();
      if (!ok) throw new Error("copy failed");
    });
  }

  $("clsDebug").addEventListener("click", function () {
    copy(debugText(page.data().classroom)).then(function () {
      page.msg("clsMsg", "Copied. It includes the names of the assignments and classes on that page; delete anything you'd rather not share.", false);
    }, function () {
      page.msg("clsMsg", "Couldn't copy to the clipboard.", true);
    });
  });

  page.hooks.push(render);
  setInterval(render, 30000); // keep "updated 5 min ago" fresh
})();
