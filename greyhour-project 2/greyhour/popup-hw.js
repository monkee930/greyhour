/*
 * The homework card in the popup: the next few assignments (tick them off),
 * and a "start a focus session" suggestion when something is due soon.
 */
(function () {
  "use strict";

  const S = self.FocusShared;
  const HW = self.FocusHW;
  const $ = function (id) { return document.getElementById(id); };
  const SHOWN = 3;

  let raw = {};

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function render() {
    const now = Date.now();
    const hw = HW.withHwDefaults(raw);
    const all = HW.allItems(hw);
    const open = HW.upcoming(all, now);
    const configured = hw.feeds.length > 0 || hw.manual.length > 0;

    // Suggestion: only when nothing is already blocking and something is due soon
    const focus = S.withDefaults(raw);
    const busy = S.getState(focus, now).active || S.isManualSessionRunning(focus, now);
    const soon = HW.dueSoon(all, now, hw.settings.soonHours);
    const box = $("hwSuggest");
    if (hw.settings.suggest && soon.length && !busy) {
      box.hidden = false;
      $("hwSuggestTitle").textContent = soon[0].title;
      $("hwSuggestWhen").textContent = "Due " + HW.fmtRelative(soon[0].due, now) +
        (soon.length > 1 ? HW.SEP + "+" + (soon.length - 1) + " more due soon" : "");
      $("hwStart").textContent = "Start " + hw.settings.sessionMin + " min";
    } else {
      box.hidden = true;
    }

    // The next few assignments
    const ul = $("hwList");
    ul.textContent = "";
    open.slice(0, SHOWN).forEach(function (it) {
      const li = el("li");
      const box2 = el("input");
      box2.type = "checkbox";
      box2.setAttribute("aria-label", "Done: " + it.title);
      box2.addEventListener("change", function () { markDone(it.key); });
      const text = el("div", "t");
      const late = it.due < now;
      text.append(el("b", null, it.title),
                  el("span", late ? "late" : null, HW.fmtDue(it.due, now, it.allDay) + HW.SEP + HW.fmtRelative(it.due, now)));
      li.append(box2, text);
      ul.append(li);
    });

    const note = $("hwEmpty");
    if (!open.length) {
      note.hidden = false;
      note.textContent = configured ? "Nothing due. Nice." : "Connect your school calendar or add assignments to see them here.";
    } else if (open.length > SHOWN) {
      note.hidden = false;
      note.textContent = "+" + (open.length - SHOWN) + " more";
    } else {
      note.hidden = true;
    }
    $("hwOpen").textContent = configured ? "Open homework page" : "Set up homework";
  }

  function markDone(key) {
    const done = Object.assign({}, HW.withHwDefaults(raw).done);
    done[key] = Date.now();
    raw.hwDone = done;
    chrome.storage.local.set({ hwDone: done });
    render();
  }

  $("hwStart").addEventListener("click", function () {
    // Never replace a session that is already running (that could shorten it).
    if (S.isManualSessionRunning(S.withDefaults(raw), Date.now())) { render(); return; }
    const patch = HW.sessionPatch(HW.withHwDefaults(raw).settings.sessionMin, Date.now());
    Object.assign(raw, patch);
    chrome.storage.local.set(patch);
    render();
  });

  $("hwOpen").addEventListener("click", function () {
    chrome.tabs.create({ url: chrome.runtime.getURL("homework.html") });
    window.close();
  });

  chrome.storage.local.get(null, function (items) {
    raw = items;
    render();
  });

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== "local") return;
    Object.keys(changes).forEach(function (k) { raw[k] = changes[k].newValue; });
    render();
  });

  setInterval(render, 30000);
})();
