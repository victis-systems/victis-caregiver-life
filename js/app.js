/*
 * Caregiver Life: the screens. Plain JavaScript, no build step. The only libraries are the two QR ones in lib/.
 *
 * Tabs: Today (doses due, appointments, quick notes), Log (everything written down, by who), Hand off (give the log to
 * the next family member as QR codes, a printed sheet or a file, with a fill-in-the-blank shift write-up, or receive
 * one), More (people, medicines, About card, backup, look, help).
 * Everything lives on the phone in localStorage. There is no server and no account. The only network call is Report
 * a bug on More (js/victis-report-bug.js), only when the person taps Send.
 */
(function () {
  "use strict";
  var VC = window.VictisCare, U = VC.util, L = VC.log, S = VC.summary, I = VC.ice, C = VC.care, Y = VC.sync, Q = VC.qr, H = VC.handoff, W = VC.writeup;
  var APP = "Caregiver Life";
  var VERSION = "1.1.0";
  var store = VC.store.createStore("victis-caregiver-life", undefined, C.blank);

  var ui = {
    tab: "today", sheet: null, flash: null, busy: {}, logDays: 14, logFilter: "all",
    ho: "give", range: "since", word: "",
    qr: null, // { parts, i, auto, locked } while the codes are on screen
    scan: null, // { col, status, error, needWord } while receiving
    incoming: null, // a hand-off read and waiting to be added
    result: null, // what the last receive added
    wuDraft: null, // { personId, choices, texts } a shift write-up closed before it was saved
  };
  var scanner = null, scanVideo = null, qrTimer = null;

  // ---- Look: light or dark, and text size ---------------------------------------------------------------------
  var THEMES = [{ id: "auto", label: "Follow my phone" }, { id: "dark", label: "Dark" }, { id: "light", label: "Light" }];
  var SIZES = [{ id: "normal", label: "Normal", aria: "Normal text" }, { id: "large", label: "Large", aria: "Large text" }, { id: "xl", label: "Extra large", aria: "Extra large text" }];
  function applyLook() {
    var s = data().settings, root = document.documentElement;
    var theme = s.theme || "dark", size = s.textSize || "normal";
    root.setAttribute("data-theme", theme);
    root.setAttribute("data-size", size);
    var light = theme === "light" || (theme === "auto" && window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", light ? "#f6f8fb" : "#0A0A0F");
  }
  function choiceChips(name, list, current, attr) {
    attr = attr || "data-look";
    return '<div class="chips" role="group" aria-label="' + e(name) + '">' + list.map(function (c) {
      var on = c.id === current;
      return '<button class="chip' + (on ? " on" : "") + '" ' + attr + '="' + e(attr === "data-look" ? name + ":" + c.id : c.id) + '" aria-pressed="' + on + '"' + (c.aria ? ' aria-label="' + e(c.aria) + '"' : "") + ">" + e(c.label) + "</button>";
    }).join("") + "</div>";
  }

  function data() { return store.data; }
  /** The person being looked after on screen right now. */
  function pid() {
    var d = data();
    if (d.activePerson && C.byId(d.people, d.activePerson)) return d.activePerson;
    d.activePerson = d.people.length ? d.people[0].id : "";
    return d.activePerson;
  }
  function pname() { return C.personName(data(), pid()) || "them"; }
  function myName() { return data().settings.myName || ""; }
  function save() {
    if (!store.save()) toast("Couldn't save on this phone. Is its storage full?");
  }
  var e = U.esc;

  // ---- Small helpers ----------------------------------------------------------------------------------------
  var toastTimer = null, toastUndo = null;
  /** A short note at the bottom. With undo, it stays a little longer and has an Undo button. */
  function toast(text, undo) {
    var t = document.getElementById("toast");
    t.innerHTML = "<span>" + e(text) + "</span>" + (undo ? '<button type="button" data-act="undo">Undo</button>' : "");
    toastUndo = undo || null;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; toastUndo = null; }, undo ? 7000 : 3200);
  }
  function hideToast() { var t = document.getElementById("toast"); t.hidden = true; toastUndo = null; clearTimeout(toastTimer); }
  /**
   * Inside Victis Dev every app is a tab on one site and they all share one storage, so "Delete everything" is
   * never offered there. window.__victisDevTab (true or false) overrides the check for tests.
   */
  function isDevTab() {
    if (typeof window.__victisDevTab === "boolean") return window.__victisDevTab;
    return location.hostname === "dev.victis.systems" && location.pathname.indexOf("/apps/") === 0;
  }
  /** Keeps an undo copy before a big delete. Returns it, or null after telling the person it couldn't be kept. */
  function keepUndo(label, from) {
    try { return store.snapshot(label, from); } catch (err) { toast(err.message); return null; }
  }
  // ---- Delete protection (js/victis-delete-guard.js, the _kits/delete-guard kit) -------------------------------
  // Derek, 2026-12-08: "Add it to all apps". Before anything is deleted: the delete PIN when one is set, then a copy
  // in Recently deleted for 30 days, on this phone only. If the copy can't be kept, nothing is deleted. The undo copy
  // above stays exactly as it was; this sits beside it.
  function G() { return window.VictisDeleteGuard || null; }
  /**
   * Asks the delete PIN (when one is set), then keeps `payload` in Recently deleted. Resolves { id } when the delete
   * may go ahead (id is the Recently deleted copy, or null when nothing needed keeping), or null when it mustn't.
   */
  function guardDelete(what, kind, label, payload, action) {
    var g = G();
    if (!g) return Promise.resolve({ id: null });
    return g.allow({ what: what, action: action }).then(function (ok) {
      if (!ok) return null;
      if (!kind) return { id: null };
      try { return { id: g.keep({ kind: kind, label: label, data: payload }) }; } catch (err) { toast(err.message); return null; }
    });
  }
  /** Drops a Recently deleted copy when the delete didn't happen after all (or Undo put it back). */
  function unkeep(gd) { var g = G(); if (g && gd && gd.id) { try { g.remove(gd.id); } catch (err) { /* it goes on its own after 30 days */ } } }
  function copyOf(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  var ENTRY_WORDS = { note: "Note", symptom: "Symptom", mood: "Mood", question: "Question", med: "Dose" };
  function entryLabel(x) {
    var bits = x.kind === "symptom" || x.kind === "med" ? [x.name, x.kind === "med" ? x.status : ""] : [x.text];
    var what = bits.filter(Boolean).join(", ").slice(0, 80);
    return (ENTRY_WORDS[x.kind] || "Entry") + (what ? ": " + what : "") + " (" + (C.personName(data(), x.personId) || "someone") + ", " + U.fmtDay(x.at) + ")";
  }
  function personOf(id) { var p = C.byId(data().people, id); return p ? { id: p.id, name: p.name } : null; }
  /** Everything removing one person deletes, in the same shape as the whole data, for Recently deleted. */
  function personBundle(d, id) {
    var mine = function (x) { return x.personId === id; }, ice = {};
    if (d.ice[id]) ice[id] = d.ice[id];
    return copyOf({ people: d.people.filter(function (p) { return p.id === id; }), entries: d.entries.filter(mine), meds: d.meds.filter(mine), visits: d.visits.filter(mine), handoffs: (d.handoffs || []).filter(mine), writeups: (d.writeups || []).filter(mine), ice: ice });
  }
  /** Puts things back by id; what's already here is left alone. fresh: a new updatedAt, so it wins the next hand-off over the delete. */
  function putBack(d, list, items, fresh) {
    if (!Array.isArray(d[list])) d[list] = [];
    (items || []).forEach(function (x) {
      if (!x || typeof x.id !== "string" || C.byId(d[list], x.id)) return;
      x = copyOf(x);
      if (fresh) x.updatedAt = new Date().toISOString();
      d[list].push(x);
      d.deleted = (d.deleted || []).filter(function (z) { return z.id !== x.id; });
    });
  }
  /** A person who was removed since comes back too, so what's brought back has someone to belong to. */
  function needPerson(d, who) {
    if (!who || !who.id || C.byId(d.people, who.id)) return;
    d.people.push({ id: who.id, name: who.name || "Someone", updatedAt: new Date().toISOString() });
    if (!d.activePerson) d.activePerson = who.id;
  }
  /** Brings back one thing from Recently deleted. True once it's back (then it leaves Recently deleted). */
  function restoreDeleted(item) {
    var d = data(), x = item.data || {};
    try {
      if (item.kind === "entry" || item.kind === "appt" || item.kind === "writeup") {
        var list = { entry: "entries", appt: "visits", writeup: "writeups" }[item.kind], it = x[item.kind];
        if (!it || !it.id) return false;
        needPerson(d, x.person);
        putBack(d, list, [it], true);
      } else if (item.kind === "handoff") {
        (x.items || []).forEach(function (h) { needPerson(d, h.person); putBack(d, h.list, [h.item], true); });
      } else if (item.kind === "person" || item.kind === "everything") {
        if (!store.hasContent()) {
          // Nothing here now (after Delete everything): it all comes back as it was. How the app looks stays as it is.
          var keepSettings = copyOf(d.settings);
          store.restore(JSON.stringify({ kind: "victis-care-backup", app: APP, data: x }), APP);
          d = data();
          Object.keys(keepSettings).forEach(function (k) { d.settings[k] = keepSettings[k]; });
          d.settings.welcomed = true;
        } else {
          (x.people || []).forEach(function (p) { if (p && p.id && !C.byId(d.people, p.id)) d.people.push(copyOf(p)); });
          ["entries", "meds", "visits", "writeups", "handoffs"].forEach(function (k) { putBack(d, k, x[k], false); });
          Object.keys(x.ice || {}).forEach(function (k) { if (!d.ice[k] || I.isEmpty(d.ice[k])) d.ice[k] = copyOf(x.ice[k]); });
          (x.deleted || []).forEach(function (z) {
            var live = ["entries", "meds", "visits", "writeups"].some(function (k) { return C.byId(d[k] || [], z.id); });
            if (z && z.id && !live && !C.isDeleted(d, z.id)) d.deleted.push(copyOf(z));
          });
        }
        if (!d.activePerson || !C.byId(d.people, d.activePerson)) d.activePerson = d.people.length ? d.people[0].id : "";
      } else return false;
    } catch (err) { toast(err.message); return false; }
    if (!store.save()) { toast("Couldn't save on this phone. Is its storage full?"); return false; }
    ui.result = null;
    render();
    return true;
  }
  if (G()) G().init({ app: "victis-caregiver-life", name: APP, restore: restoreDeleted });

  /** Brings back the undo copy taken at `at` (an ISO time). */
  function bringBack(at) {
    var list = store.undoList(), i = -1;
    list.forEach(function (x, j) { if (x.at === at && i < 0) i = j; });
    if (i < 0) throw new Error("That undo copy isn't on this phone any more.");
    store.undo(i);
    ui.result = null;
    applyLook();
  }
  function native(plugin, method, args) {
    var cap = window.Capacitor;
    if (!cap || typeof cap.nativePromise !== "function" || !(cap.isNativePlatform && cap.isNativePlatform())) return null;
    return cap.nativePromise(plugin, method, args || {});
  }
  function download(name, mime, content) {
    var blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
  function flashHtml(place) {
    var f = ui.flash;
    if (!f || f.place !== place) return "";
    return '<div class="' + (f.kind === "error" ? "error" : "notice") + '" role="alert">' + e(f.text) + "</div>";
  }
  function setFlash(place, kind, text) { ui.flash = { place: place, kind: kind, text: text }; }
  function fileSafe(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "person"; }
  function entry(id) { return data().entries.filter(function (x) { return x.id === id; })[0] || null; }
  function medName(m) { return m.dose ? m.name + " " + m.dose : m.name; }
  function byWords(x) { return x && x.by ? " by " + x.by : ""; }
  /** Deletes a log entry, remembering the delete so the next hand-off carries it. Returns an undo. */
  function deleteEntry(id) {
    var d = data(), at = -1, gone = null;
    d.entries.forEach(function (x, i) { if (x.id === id) { at = i; gone = x; } });
    if (!gone) return null;
    L.remove(d, id);
    C.markDeleted(d, id);
    return function () {
      d.entries.splice(Math.max(0, at), 0, gone);
      d.deleted = d.deleted.filter(function (x) { return x.id !== id; });
    };
  }

  // ---- Render -----------------------------------------------------------------------------------------------
  var TAB_NAMES = { today: "Today", log: "Log", handoff: "Hand off", more: "More" };
  function welcomed() { return !!data().settings.welcomed; }
  // The first screen (the welcome, then Today) ends with this plain link. The phone's browser opens it; nothing is fetched.
  var CREATED_BY = '<p class="made-by"><a href="https://victis.systems" target="_blank" rel="noopener noreferrer">Created by Victis Systems</a></p>';
  function render() {
    var app = document.getElementById("app");
    var hadSheet = !document.getElementById("sheet").hidden;
    var nav = document.getElementById("nav");
    applyLook();
    if (!welcomed()) {
      app.innerHTML = viewWelcome() + CREATED_BY;
      nav.hidden = true;
      document.title = "Welcome · " + APP;
    } else if (ui.qr) {
      app.innerHTML = viewQr();
      nav.hidden = true;
      document.title = "Hand-off codes · " + APP;
      drawQr();
    } else if (ui.scan) {
      app.innerHTML = viewScan();
      nav.hidden = true;
      document.title = "Receive a hand-off · " + APP;
      placeVideo();
    } else {
      nav.hidden = false;
      app.innerHTML = ui.tab === "log" ? viewLog() : ui.tab === "handoff" ? viewHandoff() : ui.tab === "more" ? viewMore() : viewToday() + CREATED_BY;
      document.title = TAB_NAMES[ui.tab] + " · " + APP;
    }
    document.querySelectorAll("#nav button").forEach(function (b) {
      var on = b.getAttribute("data-tab") === ui.tab;
      b.classList.toggle("on", on);
      b.setAttribute("aria-current", on ? "page" : "false");
    });
    var sh = document.getElementById("sheet");
    if (ui.sheet) {
      sh.innerHTML = '<div class="sheet-back" data-act="close-sheet"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' + viewSheet() + "</div></div>";
      sh.hidden = false;
      if (!hadSheet) { var st = document.getElementById("sheet-title"); if (st) st.focus(); }
    } else {
      sh.innerHTML = "";
      sh.hidden = true;
    }
  }
  function head(title, topic) {
    return '<div class="head"><h1 tabindex="-1" id="tab-title">' + e(title) + '</h1><button class="help-link" data-help="' + topic + '" aria-label="Help with ' + e(title) + '">? Help</button></div>';
  }
  /** Who's on screen, with a way to switch when the family looks after more than one person. */
  function personBar() {
    var d = data();
    if (d.people.length < 2) return "";
    return '<div class="filters" role="group" aria-label="Who you\'re looking after">' + d.people.map(function (p) {
      var on = p.id === pid();
      return '<button class="chip' + (on ? " on" : "") + '" data-person="' + e(p.id) + '" aria-pressed="' + on + '">' + e(p.name) + "</button>";
    }).join("") + "</div>";
  }

  // ---- Welcome ----------------------------------------------------------------------------------------------
  function viewWelcome() {
    var s = data().settings, undo = store.undoList()[0];
    return '<div class="welcome"><h1 class="hello" tabindex="-1" id="welcome-title">Welcome to Caregiver Life</h1>' +
      '<p class="soft">One care log for the family, handed from one person to the next.</p>' +
      (undo ? '<div class="card small" id="welcome-undo"><p style="margin-top:0">Deleted by mistake? A copy of what was deleted (' + e(undo.label) + ", " + e(U.fmtDay(undo.at)) +
        ') is kept on this phone for 30 days.</p><button class="btn" data-undo="0">Bring back what was deleted</button></div>' : "") +
      "<ol>" +
      '<li><span class="i" aria-hidden="true">💊</span><span><b>Medicines on time, never twice</b>Tap Given, Missed or Refused. It warns you if a dose was already given.</span></li>' +
      '<li><span class="i" aria-hidden="true">📝</span><span><b>Notes and appointments</b>Eating, sleep, a fall, what the doctor said, all in one place.</span></li>' +
      '<li><span class="i" aria-hidden="true">🔁</span><span><b>Hand it to the next person</b>They scan a few codes from your phone, or you print one sheet. No account, no server.</span></li>' +
      "</ol>" +
      '<label for="w-me">Your first name</label><input type="text" id="w-me" maxlength="40" autocomplete="given-name" value="' + e(s.myName || "") + '" placeholder="Like Sam" />' +
      '<p class="faint">So the family can see who gave each dose. It goes along with the hand-offs you give.</p>' +
      '<label for="w-person">Who are you looking after?</label><input type="text" id="w-person" maxlength="60" placeholder="Like Mom, or Dad" />' +
      flashHtml("welcome") +
      "<h2>Text size</h2>" + choiceChips("Text size", SIZES, s.textSize || "normal") +
      '<p class="small soft">Everything stays on this phone. No ads, no tracking, and it works without the internet.</p>' +
      '<div class="row stack" style="margin-top:18px"><button class="btn primary big" data-welcome="start">Start the care log</button>' +
      '<button class="btn big" data-welcome="receive">Someone is handing me their log</button></div>' +
      "</div>";
  }

  // ---- Help -----------------------------------------------------------------------------------------------------
  var HELP = [
    { id: "today", q: "What's on the Today screen?", a: "<p>Today's medicines in time order, what's coming up, and buttons to write things down. A dose turns orange when it's more than an hour late and nobody has marked it.</p>" },
    { id: "doses", q: "How do I mark a medicine?", a: "<ol><li>Find it on Today.</li><li>Tap Given once it's taken, Missed if it was skipped, or Refused if they wouldn't take it.</li><li>Tapped the wrong one? Tap Undo at the bottom, or tap the dose to change it.</li></ol><p>For medicines given only when needed, tap Give now. If a dose was given recently, the app tells you when and by who before you give another.</p>" },
    { id: "meds", q: "How do I add or change a medicine?", a: "<p>Under More, tap Add a medicine. Type the name and dose, and the times it's given. Tick Only when needed for pain relief and the like, and say how many hours apart doses must be. Copy the times from the pharmacy label or the doctor's list. This app doesn't decide doses.</p>" },
    { id: "log", q: "How do I write a note?", a: "<p>Tap Note on Today, pick what it's about (eating, sleep, a fall and so on) and type it. Tick \"The next person needs to know this\" and it goes at the top of the hand-off. Symptoms, mood and questions for the doctor work the same way.</p>" },
    { id: "appt", q: "How do appointments work?", a: "<p>Tap Appointment and fill in when and who it's with. Afterwards, the app asks how it went: write down what the doctor said, so the next person knows. Before the appointment, open it and tap Print a page for the doctor.</p>" },
    { id: "give", q: "How do I hand the log to the next person?", a: "<ol><li>Both of you need Caregiver Life. Open Hand off.</li><li>On your phone, tap Show the codes. On theirs, tap Receive, then Scan with the camera.</li><li>Hold their phone over yours. The codes change by themselves; keep going until it says it has them all.</li></ol><p>Not together? Print the hand-off sheet: the codes are on it, and it's readable without a phone. Or save it as a file and send it the way your family shares files.</p>" },
    { id: "lock", q: "What does the lock word do?", a: "<p>It locks the codes, the printed sheet's codes and the file, so only someone who knows the word can add them to a phone. The printed words on the sheet aren't locked. Tell the next person the word out loud, not on the same paper. If it's forgotten, hand off again without one.</p>" },
    { id: "receive", q: "What happens when I receive a hand-off?", a: "<p>Nothing on your phone is lost. New notes, doses and appointments are added. If both phones changed the same thing, the newer change wins. If the other phone deleted something, it's deleted here too. You see what was added once it's done.</p>" },
    { id: "people", q: "Can I look after more than one person?", a: "<p>Yes. Under More, add them. The names show at the top so you can switch. Each hand-off is about one person.</p>" },
    { id: "about", q: "What is the About card?", a: "<p>What anyone helping should know: allergies, conditions, medicines, the doctor and who to call. It goes on every hand-off and the doctor's page.</p>" },
    { id: "writeup", q: "What is the shift write-up?", a: "<p>When you go off shift, tap Write the shift hand-off. Tap the buttons that fit (like Ate well or Slept poorly) and fill in any blanks you want. What the app already knows from the log, like doses given or refused and what's due next, is filled in for you; change it if it's not right. Skip anything that doesn't apply.</p><p>The app then writes it up in plain sentences for the next person. It goes on the printed hand-off sheet and with the codes and the file, and you can copy it into a message. It's written on this phone from what you filled in. Nothing is sent anywhere, and it never decides doses or gives medical advice.</p>" },
    { id: "backup", q: "How do I keep the log safe?", a: "<p>Every hand-off leaves a copy on another phone. You can also save a backup under More now and then. It holds health notes, so treat it like a medical record.</p><p>If you tap Delete everything or remove a person, a copy stays on this phone only for 30 days. Bring it back under More, in Bring back what was deleted, or clear it there.</p><p>Everything you delete, from one note or dose to a whole person, also waits in Recently deleted under More for 30 days. You can also set a delete PIN there, so nothing is deleted without it.</p>" },
    { id: "text", q: "Can I make the text bigger?", a: "<p>Yes. Under More, then Look, pick Large or Extra large. You can also pick light or dark there.</p>" },
  ];
  function helpList(open) {
    return HELP.map(function (x) {
      return '<details class="help" data-helpid="' + x.id + '"' + (x.id === open ? " open" : "") + "><summary>" + e(x.q) + "</summary>" + x.a + "</details>";
    }).join("");
  }

  // ---- Today ------------------------------------------------------------------------------------------------
  var ADD = [
    { kind: "note", label: "Note", icon: "📝" },
    { kind: "appt", label: "Appointment", icon: "📅" },
    { kind: "symptom", label: "Symptom", icon: "🤒" },
    { kind: "mood", label: "Mood", icon: "🙂" },
    { kind: "question", label: "For the doctor", icon: "❓" },
    { kind: "med", label: "Other dose", icon: "💊" },
  ];
  var STATE_WORDS = { done: "Given", missed: "Missed", refused: "Refused", late: "Late", due: "Due now", later: "" };
  function viewToday() {
    var d = data(), p = pid(), now = new Date(), h = head("Today", "today") + personBar();
    if (!p) return h + '<p class="soft">Add the person you look after.</p><button class="btn primary big" data-act="person-add">Add someone</button>' +
      '<p class="soft small">Or, if someone is handing you their log, <button class="link" data-act="go-receive">receive it</button>.</p>';
    h += '<p class="soft">Looking after <b>' + e(pname()) + "</b> · " + e(U.fmtDay(now)) + "</p>";
    h += flashHtml("today");
    // The last shift's write-up, when someone else wrote it in the last day: the first thing the next person reads.
    var wu = W.latest(d, p, now.getTime() - 86400000);
    if (wu && wu.by && wu.by !== myName()) {
      h += '<details class="card writeup-today" open><summary><b>From ' + e(wu.by) + "'s shift</b> · " + e(U.fmtDay(wu.at) + " " + U.fmtTime(wu.at)) + "</summary>" + writeupHtml(wu) + "</details>";
    }

    C.needsOutcome(d, p, now).slice(-2).forEach(function (a) {
      h += '<button class="banner" data-appt="' + e(a.id) + '"><b>How did the appointment with ' + e(a.with) + " go?</b>" + e(U.fmtDay(a.at)) + ". Write down what the doctor said, so the next person knows.</button>";
    });

    var doses = C.dosesToday(d, p, now);
    var asNeeded = C.medsOf(d, p).filter(function (m) { return m.asNeeded || !(m.times && m.times.length); });
    h += "<h2>Medicines today</h2>";
    if (!doses.length && !asNeeded.length) {
      h += '<div class="card"><p class="small" style="margin-top:0">Add ' + e(pname()) + "'s medicines and their times, and they show here each day with Given, Missed and Refused buttons.</p>" +
        '<button class="btn primary" data-act="med-new">Add a medicine</button></div>';
    }
    doses.forEach(function (s) {
      var x = s.entry;
      h += '<div class="dose st-' + s.state + '"><div class="dose-top"><span class="dose-time">' + e(C.fmtClock(s.time)) + "</span>" +
        '<span class="dose-name">' + e(medName(s.med)) + "</span>" +
        (STATE_WORDS[s.state] ? '<span class="dose-state">' + e(STATE_WORDS[s.state]) + "</span>" : "") + "</div>";
      if (s.med.instructions) h += '<div class="faint">' + e(s.med.instructions) + "</div>";
      if (x) {
        h += '<button class="link" data-edit="' + e(x.id) + '">' + e((x.status === "given" ? "Given " : x.status === "refused" ? "Refused " : "Missed ") + U.fmtTime(x.at) + byWords(x)) + " · change</button>";
      } else {
        var key = e(s.med.id) + "|" + e(s.time);
        h += '<div class="row dose-btns"><button class="btn primary" data-dose="' + key + '|given">Given</button>' +
          '<button class="btn" data-dose="' + key + '|missed">Missed</button>' +
          '<button class="btn" data-dose="' + key + '|refused">Refused</button></div>';
      }
      h += "</div>";
    });
    if (asNeeded.length) {
      h += "<h3>Only when needed</h3>";
      asNeeded.forEach(function (m) {
        var last = C.lastGiven(d, m.id);
        h += '<div class="dose"><div class="dose-top"><span class="dose-name">' + e(medName(m)) + "</span></div>" +
          '<div class="faint">' + (last ? "Last given " + e(U.fmtDay(last.at) + " " + U.fmtTime(last.at) + byWords(last)) : "Not given yet") +
          (m.minHours ? " · at least " + e(m.minHours) + " hours apart" : "") + "</div>" +
          '<div class="row dose-btns"><button class="btn" data-dose="' + e(m.id) + '||given">Give now</button></div></div>';
      });
    }

    var next = C.upcoming(d, p, now, 7);
    h += "<h2>Coming up</h2>";
    h += next.length ? next.map(apptRow).join("") : '<p class="soft small">No appointments in the next week.</p>';

    h += "<h2>Write something down</h2>";
    h += '<div class="add-grid">' + ADD.map(function (a) {
      return '<button class="add" data-add="' + a.kind + '"><span class="i" aria-hidden="true">' + a.icon + "</span>" + e(a.label) + "</button>";
    }).join("") + "</div>";
    h += '<button class="btn big wide" data-act="writeup-open">Going off shift? Write the hand-off</button>';

    var last = C.lastHandoff(d, p);
    h += '<p class="faint">' + (last ? "Last hand-off: " + (last.dir === "got" ? "received" : "given") + (last.other ? (last.dir === "got" ? " from " : " to ") + e(last.other) : "") + " " + e(U.fmtDay(last.at) + " " + U.fmtTime(last.at)) + "." : "No hand-offs yet.") +
      ' <button class="link" data-tab="handoff">Hand off</button></p>';
    return h;
  }

  // ---- Log --------------------------------------------------------------------------------------------------
  var FILTERS = [{ id: "all", label: "All" }, { id: "med", label: "Medicines" }, { id: "note", label: "Notes" }, { id: "appt", label: "Appointments" }, { id: "symptom", label: "Symptoms" }, { id: "mood", label: "Mood" }, { id: "question", label: "For the doctor" }];
  function entryText(x) {
    if (x.kind === "symptom") return { t: x.name + " · " + x.severity + "/10", x: x.note || "" };
    if (x.kind === "mood") return { t: "Mood: " + L.MOODS[x.mood], x: x.note || "" };
    if (x.kind === "med") return { t: (x.status === "given" ? "Gave " : x.status === "refused" ? "Refused: " : "Missed: ") + medName(x), x: x.note || "" };
    if (x.kind === "question") return { t: (x.status === "asked" ? "Asked: " : "For the doctor: ") + x.text, x: x.answer ? "Answer: " + x.answer : "" };
    return { t: (x.important ? "⚠ " : "") + (x.tag ? H.TAG_WORDS[x.tag] + ": " : "") + x.text, x: "" };
  }
  function entryRow(x) {
    var t = entryText(x);
    return '<button class="entry k-' + x.kind + (x.important ? " important" : "") + '" data-edit="' + e(x.id) + '"><span class="d">' + e(U.fmtTime(x.at) + byWords(x)) + '</span><span class="t">' + e(t.t) + "</span>" +
      (t.x ? '<span class="x">' + e(t.x) + "</span>" : "") + "</button>";
  }
  function apptRow(a) {
    var extra = a.outcome || [a.why, a.where, a.ride ? "Ride: " + a.ride : ""].filter(Boolean).join(" · ");
    return '<button class="entry k-appt" data-appt="' + e(a.id) + '"><span class="d">' + e(U.fmtDay(a.at) + " " + U.fmtTime(a.at)) + (a.done ? " · done" : "") + '</span><span class="t">' + e(a.with) + "</span>" +
      (extra ? '<span class="x">' + e(extra) + "</span>" : "") + "</button>";
  }
  function viewLog() {
    var d = data(), p = pid(), h = head("Log", "log") + personBar();
    if (!p) return h + '<p class="soft">Add someone under More first.</p>';
    var f = ui.logFilter;
    h += '<div class="filters" role="group" aria-label="Show">' + FILTERS.map(function (x) {
      var on = x.id === f;
      return '<button class="chip' + (on ? " on" : "") + '" data-filter="' + x.id + '" aria-pressed="' + on + '">' + e(x.label) + "</button>";
    }).join("") + "</div>";
    if (f === "appt") {
      var all = C.apptsOf(d, p), now = Date.now();
      var ahead = all.filter(function (a) { return new Date(a.at).getTime() >= now - 3600000 && !a.done; });
      var past = all.filter(function (a) { return ahead.indexOf(a) < 0; }).reverse();
      h += '<button class="btn" data-add="appt">Add an appointment</button>';
      h += "<h3>Coming up</h3>" + (ahead.length ? ahead.map(apptRow).join("") : '<p class="soft small">None.</p>');
      h += "<h3>Past</h3>" + (past.length ? past.map(apptRow).join("") : '<p class="soft small">None.</p>');
      return h;
    }
    var from = U.dayKey(U.addDays(new Date(), -ui.logDays + 1));
    var mine = d.entries.filter(function (x) { return x.personId === p && (f === "all" || x.kind === f); });
    var list = mine.filter(function (x) { return U.dayKey(x.at) >= from; });
    if (!list.length) h += '<p class="soft">' + (f === "all" ? "Nothing" : "No " + FILTERS.filter(function (x) { return x.id === f; })[0].label.toLowerCase()) + " written down in the last " + ui.logDays + " days.</p>";
    L.byDay(list).forEach(function (g) {
      h += '<h3 class="day">' + e(U.fmtDay(g.day)) + "</h3>";
      g.entries.forEach(function (x) { h += entryRow(x); });
    });
    if (mine.some(function (x) { return U.dayKey(x.at) < from; })) h += '<button class="btn ghost" data-act="older">Show older</button>';
    return h;
  }

  // ---- Hand off ---------------------------------------------------------------------------------------------
  var RANGES = [{ id: "since", label: "Since the last hand-off" }, { id: "7", label: "Last 7 days" }, { id: "30", label: "Last 30 days" }, { id: "all", label: "Everything" }];
  function rangeNow() { return ui.range === "since" && !C.lastHandoff(data(), pid()) ? "7" : ui.range; }
  /** What a hand-off covers: the days on the sheet, and the time from which the codes carry log changes. */
  function handoffPeriod() {
    var d = data(), p = pid(), today = U.dayKey(new Date()), r = rangeNow();
    if (r === "since") {
      var last = C.lastHandoff(d, p);
      return { from: U.dayKey(last.at), to: today, since: new Date(new Date(last.at).getTime() - 3600000).toISOString(), label: "the time since " + U.fmtDay(last.at) };
    }
    if (r === "all") {
      var first = d.entries.filter(function (x) { return x.personId === p; }).reduce(function (m, x) { return !m || x.at < m ? x.at : m; }, "");
      return { from: first ? U.dayKey(first) : today, to: today, since: null, label: "everything" };
    }
    var n = +r;
    return { from: U.dayKey(U.addDays(today, -n + 1)), to: today, since: U.startOfDay(U.addDays(today, -n + 1)).toISOString(), label: "the last " + n + " days" };
  }
  function buildHandoff() {
    var per = handoffPeriod();
    return H.build(data(), pid(), { from: per.from, to: per.to, now: new Date(), by: myName() });
  }
  function packHandoff() { return Y.pack(data(), pid(), { since: handoffPeriod().since, by: myName() }); }
  /** The shift write-up that goes with this hand-off: the newest one written in its period. */
  function periodWriteup() { return W.latest(data(), pid(), U.startOfDay(handoffPeriod().from).getTime()); }
  function writeupHtml(w) {
    return '<div class="writeup-text">' + W.lines(w, pname()).map(function (l) { return "<p><b>" + e(l.label) + ".</b> " + e(l.text) + "</p>"; }).join("") + "</div>";
  }
  function viewHandoff() {
    var d = data(), p = pid(), h = head("Hand off", "give") + personBar();
    if (!p) ui.ho = "receive";
    h += '<div class="seg" role="group" aria-label="Give or receive">' +
      '<button class="seg-btn' + (ui.ho === "give" ? " on" : "") + '" data-ho="give" aria-pressed="' + (ui.ho === "give") + '"' + (p ? "" : " disabled") + ">Give</button>" +
      '<button class="seg-btn' + (ui.ho === "receive" ? " on" : "") + '" data-ho="receive" aria-pressed="' + (ui.ho === "receive") + '">Receive</button></div>';
    if (ui.ho === "receive") return h + viewReceive();

    var last = C.lastHandoff(d, p), per = handoffPeriod(), wu = periodWriteup();
    h += '<p class="soft">Pass <b>' + e(pname()) + "</b>'s log to the next person: medicines, doses, notes, appointments and the About card.</p>";

    h += '<h2>Shift write-up</h2><div class="card" id="writeup-card">';
    if (wu) {
      var mine = !wu.by || wu.by === myName();
      h += '<p class="faint" style="margin-top:0">' + e((wu.by ? "From " + wu.by + ", " : "Written ") + U.fmtDay(wu.at) + " " + U.fmtTime(wu.at)) + ". It goes with this hand-off.</p>" + writeupHtml(wu) +
        '<div class="row">' + (mine ? '<button class="btn" data-act="writeup-edit">Change it</button>' : "") +
        '<button class="btn" data-act="writeup-copy">Copy it</button><button class="btn ghost" data-act="writeup-open">Write a new one</button></div>';
    } else {
      h += '<p class="small" style="margin-top:0">Going off shift? Tap what fits and fill in a few blanks: how the day went, eating, sleep, mood, what to watch for. The app writes it up in plain sentences, and it goes with the hand-off.</p>' +
        '<button class="btn primary big wide" data-act="writeup-open">Write the shift hand-off</button>';
    }
    h += flashHtml("writeup") + "</div>";

    h += "<h2>Give the log</h2>";
    h += "<label>What to include</label>" + choiceChips("What to include", RANGES.filter(function (r) { return r.id !== "since" || last; }), rangeNow(), "data-range");
    h += '<p class="faint">Medicines, appointments and the About card always go in full. The log covers ' + e(per.label) + ".</p>";
    h += '<label for="h-word">Lock with a word (optional)</label><input type="text" id="h-word" maxlength="40" autocomplete="off" autocapitalize="none" value="' + e(ui.word) + '" placeholder="Leave empty for no lock" />';
    h += '<p class="faint">Tell the next person the word out loud. Without a word, anyone with the codes or the file can read the log.</p>';
    h += flashHtml("give");
    h += '<div class="row stack" style="margin-top:12px"><button class="btn primary big" data-act="qr-show"' + (ui.busy.qr ? " disabled" : "") + ">" + (ui.busy.qr ? "Making the codes…" : "Show the codes") + "</button>" +
      '<button class="btn big" data-act="print"' + (ui.busy.print ? " disabled" : "") + ">" + (ui.busy.print ? "Getting the sheet ready…" : "Print the hand-off sheet") + "</button></div>";
    h += '<div class="row"><button class="btn" data-act="file-save">Save as a file</button><button class="btn" data-act="copy">Copy as text</button><button class="btn ghost" data-act="preview">See the sheet</button></div>';

    var recent = (d.handoffs || []).filter(function (x) { return x.personId === p; }).slice(-5).reverse();
    if (recent.length) {
      h += '<h2>Recent hand-offs</h2><ul class="plain">' + recent.map(function (x) {
        return "<li>" + e(U.fmtDay(x.at) + " " + U.fmtTime(x.at)) + ": " + (x.dir === "got" ? "received" + (x.other ? " from " + e(x.other) : "") : "given") + "</li>";
      }).join("") + "</ul>";
    }
    return h;
  }
  function viewReceive() {
    var h = '<p class="soft">Someone is handing you their log. Nothing on this phone is lost: new notes and doses are added, and the newer change wins.</p>';
    if (ui.result) {
      var r = ui.result;
      h += '<div class="notice" role="alert"><b>Added to ' + e(r.name) + "'s log.</b> " + e(resultWords(r)) + ' <button class="link" data-tab="today">See Today</button></div>';
    }
    h += flashHtml("receive");
    h += '<div class="row stack"><button class="btn primary big" data-act="scan-start">Scan with the camera</button>' +
      '<button class="btn big" data-act="pick-image">Scan from a picture</button>' +
      '<button class="btn big" data-act="pick-file">Open a hand-off file</button></div>' +
      '<input type="file" id="f-image" accept="image/*" multiple style="display:none" />' +
      '<input type="file" id="f-handoff" accept="application/json,.json" style="display:none" />' +
      '<p class="faint">Scan from a picture works with a photo of a printed sheet, or screenshots of the codes. Pick all the pictures at once.</p>';
    return h;
  }
  function resultWords(r) {
    var bits = [];
    if (r.added) bits.push(U.plural(r.added, "new item"));
    if (r.updated) bits.push(U.plural(r.updated, "update"));
    if (r.removed) bits.push(U.plural(r.removed, "delete"));
    return bits.length ? bits.join(", ") + "." : "This phone already had everything in it.";
  }

  // The codes, full screen, one at a time.
  function viewQr() {
    var q = ui.qr, n = q.parts.length;
    return '<div class="qr-view"><div class="show-bar"><button class="btn" data-act="qr-close">Close</button><b class="qr-count" id="qr-count" aria-live="polite">' +
      (n > 1 ? "Code " + (q.i + 1) + " of " + n : "One code") + "</b></div>" +
      '<p class="soft small">On the other phone: Caregiver Life, Hand off, Receive, Scan with the camera. Hold it over this screen' + (n > 1 ? "; the codes change by themselves." : ".") + "</p>" +
      '<div class="qr-box"><canvas id="qr-canvas" aria-label="Hand-off code"></canvas></div>' +
      (n > 1 ? '<div class="row qr-nav"><button class="btn" data-act="qr-prev" aria-label="Previous code">‹ Back</button>' +
        '<button class="btn" data-act="qr-auto">' + (q.auto ? "Pause" : "Play") + '</button><button class="btn" data-act="qr-next" aria-label="Next code">Next ›</button></div>' : "") +
      (q.locked ? '<p class="notice">These codes are locked. Tell them the word.</p>' : "") +
      '<button class="btn primary big" data-act="qr-done" style="width:100%;margin-top:12px">They have it all</button></div>';
  }
  function drawQr() {
    var q = ui.qr, c = document.getElementById("qr-canvas");
    if (!q || !c) return;
    var box = Math.min(window.innerWidth || 360, 640) - 40;
    try { Q.draw(c, q.parts[q.i], Math.max(240, box)); }
    catch (err) {
      // No canvas (some locked-down browsers): show the same code as a picture instead.
      var holder = c.parentNode, alt = document.getElementById("qr-svg");
      if (err.message === "no-canvas" && holder) {
        c.style.display = "none";
        if (!alt) { alt = document.createElement("div"); alt.id = "qr-svg"; alt.style.width = Math.max(240, box) + "px"; holder.appendChild(alt); }
        try { alt.innerHTML = Q.svg(q.parts[q.i], "Hand-off code"); } catch (e2) { toast(e2.message); }
      } else toast(err.message);
    }
    var cnt = document.getElementById("qr-count");
    if (cnt) cnt.textContent = q.parts.length > 1 ? "Code " + (q.i + 1) + " of " + q.parts.length : "One code";
  }
  function qrPlay() {
    clearInterval(qrTimer);
    qrTimer = null;
    if (ui.qr && ui.qr.auto && ui.qr.parts.length > 1) {
      qrTimer = setInterval(function () {
        if (!ui.qr) { clearInterval(qrTimer); return; }
        ui.qr.i = (ui.qr.i + 1) % ui.qr.parts.length;
        drawQr();
      }, 1400);
    }
  }
  function closeQr() { clearInterval(qrTimer); qrTimer = null; ui.qr = null; }

  // Scanning: the video element lives across renders, so the camera picture doesn't flicker.
  function viewScan() {
    var s = ui.scan, st = s.status || { have: 0, total: 0, missing: [] };
    var h = '<div class="scan-view"><div class="show-bar"><button class="btn" data-act="scan-close">Close</button><b id="scan-count" aria-live="polite">' + e(scanWords(st)) + "</b></div>";
    if (s.needWord) {
      h += '<p>These codes are locked. Type the word the other person used.</p><label for="s-lockword">Word</label><input type="text" id="s-lockword" maxlength="40" autocomplete="off" autocapitalize="none" />' +
        (s.error ? '<div class="error" role="alert">' + e(s.error) + "</div>" : "") +
        '<div class="row" style="margin-top:12px"><button class="btn primary" data-act="scan-word">Open</button><button class="btn ghost" data-act="scan-close">Cancel</button></div>';
      return h + "</div>";
    }
    if (scanVideo) h += '<div class="scan-box" id="scan-holder"></div>';
    h += '<p class="soft small" id="scan-help">' + e(scanHelp(st)) + "</p>";
    if (s.error) h += '<div class="error" role="alert">' + e(s.error) + "</div>";
    h += '<div class="row"><button class="btn" data-act="pick-image">Scan from a picture</button></div>';
    h += '<input type="file" id="f-image" accept="image/*" multiple style="display:none" />';
    return h + "</div>";
  }
  function scanWords(st) {
    if (!st.total) return "Looking for a code…";
    return st.total === 1 ? (st.have ? "Got the code" : "1 code") : "Got " + st.have + " of " + st.total + " codes";
  }
  function scanHelp(st) {
    if (!st.total) return scanVideo ? "Point the camera at the code on the other phone or the sheet." : "Pick pictures of the codes.";
    return st.missing.length ? "Still need: " + st.missing.slice(0, 12).join(", ") + (st.missing.length > 12 ? "…" : "") : "Got them all. Reading…";
  }
  function placeVideo() {
    var holder = document.getElementById("scan-holder");
    if (!holder || !scanVideo) return;
    holder.appendChild(scanVideo);
    var pl = scanVideo.play && scanVideo.play();
    if (pl && pl.catch) pl.catch(function () {});
  }
  function updateScan() {
    var st = ui.scan && ui.scan.status;
    if (!st) return;
    var c = document.getElementById("scan-count"), help = document.getElementById("scan-help");
    if (c) c.textContent = scanWords(st);
    if (help) help.textContent = scanHelp(st);
  }
  function stopCamera() {
    if (scanner) { scanner.stop(); scanner = null; }
    if (scanVideo) { try { scanVideo.srcObject = null; } catch (err) { /* gone */ } scanVideo = null; }
  }
  function startScan() {
    ui.scan = { col: Y.collector(), status: null, error: "" };
    ui.result = null;
    ui.flash = null;
    scanVideo = document.createElement("video");
    scanVideo.className = "scan-video";
    scanVideo.setAttribute("aria-label", "Camera");
    render();
    var mine = ui.scan;
    Q.startCamera(scanVideo, function (text) { if (ui.scan === mine) onScanned(text); }).then(function (api) {
      if (ui.scan !== mine || mine.needWord) { api.stop(); return; }
      scanner = api;
    }, function (err) {
      if (ui.scan !== mine) return;
      stopCamera();
      mine.error = err.message;
      render();
    });
  }
  function closeScan() { stopCamera(); ui.scan = null; }
  function onScanned(text) {
    var s = ui.scan;
    if (!s || s.reading) return;
    var st = s.col.add(text);
    if (st.notOurs) { if (!s.warned) { s.warned = true; toast("That code isn't from Caregiver Life."); } return; }
    if (st.otherHandoff) { toast("That code is from a different hand-off. Finish this one, or close and start again."); return; }
    s.status = st;
    if (st.fresh && navigator.vibrate) { try { navigator.vibrate(40); } catch (err) { /* no buzz */ } }
    updateScan();
    if (st.done) finishScan("");
  }
  function finishScan(word) {
    var s = ui.scan;
    s.reading = true;
    s.col.finish(word).then(function (p) {
      if (ui.scan !== s) return;
      closeScan();
      openIncoming(p);
    }, function (err) {
      if (ui.scan !== s) return;
      s.reading = false;
      if (err.needWord) {
        stopCamera();
        s.needWord = true;
        s.error = word ? err.message : "";
      } else {
        s.error = err.message;
        s.col.reset();
        s.status = null;
      }
      render();
      var w = document.getElementById("s-lockword");
      if (w) w.focus();
    });
  }
  function scanImages(files) {
    if (!files || !files.length) return;
    if (!ui.scan) { ui.scan = { col: Y.collector(), status: null, error: "" }; ui.result = null; ui.flash = null; render(); }
    var s = ui.scan, list = Array.prototype.slice.call(files, 0, 80), found = 0;
    s.error = "";
    var chain = Promise.resolve();
    list.forEach(function (f) {
      chain = chain.then(function () {
        return Q.readImageFile(f).then(function (t) { if (t && ui.scan === s) { found++; onScanned(t); } }, function () {});
      });
    });
    chain.then(function () {
      if (ui.scan !== s || s.reading || s.needWord) return;
      if (!found) s.error = "No code was found in " + (list.length > 1 ? "those pictures" : "that picture") + ". Take it closer, flat and in good light.";
      render();
    });
  }

  // ---- More -------------------------------------------------------------------------------------------------
  var LEARN = [
    { label: "Giving medicines safely at home", q: "giving medications safely at home caregiver" },
    { label: "Preventing falls at home", q: "fall prevention at home for older adults" },
    { label: "Caring for a parent: getting started", q: "caring for an aging parent tips" },
    { label: "Taking care of yourself as a caregiver", q: "caregiver burnout self care tips" },
    { label: "Questions to ask at a doctor's appointment", q: "questions to ask at a doctor appointment caregiver" },
  ];
  function viewMore() {
    var d = data(), s = d.settings, p = pid(), h = head("More", "people");
    h += '<h2>People you look after</h2><div class="card">' + (d.people.length ? '<ul class="plain">' + d.people.map(function (x) {
      return '<li class="spread"><span>' + e(x.name) + (x.id === p ? ' <span class="faint">(on screen)</span>' : "") + '</span><span><button class="link" data-rename="' + e(x.id) + '">Rename</button>' +
        (x.id !== p ? '<button class="link" data-person="' + e(x.id) + '">Show</button>' : "") + "</span></li>";
    }).join("") + "</ul>" : '<p class="soft small">Nobody yet.</p>') +
      '<button class="btn" data-act="person-add">Add someone</button></div>';

    if (p) {
      var meds = C.medsOf(d, p, true);
      h += "<h2>" + e(pname()) + "'s medicines</h2><div class=\"card\">" +
        '<p class="small" style="margin-top:0">Copy the times from the pharmacy label or the doctor\'s list. They show on Today with Given, Missed and Refused buttons.</p>' +
        (meds.length ? '<ul class="plain">' + meds.map(function (m) {
          var when = m.asNeeded || !(m.times && m.times.length) ? "Only when needed" : m.times.map(C.fmtClock).join(", ");
          return '<li class="spread"><span>' + e(medName(m)) + ' <span class="faint">' + e(when) + (m.active === false ? " · stopped" : "") + '</span></span><button class="link" data-med="' + e(m.id) + '">Change</button></li>';
        }).join("") + "</ul>" : '<p class="soft small">None yet.</p>') +
        '<button class="btn" data-act="med-new">Add a medicine</button></div>';

      var card = I.get(d, p);
      h += "<h2>About " + e(pname()) + "</h2>" + (I.isEmpty(card) ? '<p class="small soft">Allergies, conditions, the doctor and who to call. It goes on every hand-off.</p>' : I.html(card)) +
        '<button class="btn' + (I.isEmpty(card) ? " primary" : "") + '" data-act="ice-edit">' + (I.isEmpty(card) ? "Fill in the About card" : "Edit the About card") + "</button>";
    }

    h += '<h2>Your name on this phone</h2><div class="card"><p class="small" style="margin-top:0">Shown next to the doses and notes you write, so the family knows who did what.</p>' +
      '<div class="row"><input type="text" id="m-me" maxlength="40" value="' + e(s.myName || "") + '" placeholder="Your first name" style="flex:1;min-width:180px" aria-label="Your first name" />' +
      '<button class="btn" data-act="me-save">Save</button></div></div>';

    h += '<h2>Look</h2><div class="card"><p class="small" style="margin-top:0">Text size</p>' + choiceChips("Text size", SIZES, s.textSize || "normal") +
      '<p class="small">Light or dark</p>' + choiceChips("Light or dark", THEMES, s.theme || "dark") + "</div>";

    h += '<h2>Help</h2><div class="card">' + helpList("") +
      '<div class="row" style="margin-top:8px"><button class="btn ghost" data-act="welcome-again">Show the welcome again</button><button class="btn ghost" data-act="report-bug">Report a bug</button></div></div>';

    var gs = G() ? G().status() : null;
    if (gs) {
      h += '<h2>Delete protection</h2><div class="card" id="guard-card"><p class="small" style="margin-top:0">An optional PIN before anything is deleted, and Recently deleted keeps what you delete for 30 days, on this phone only.</p>' +
        '<p class="small faint">' + (gs.pin ? "Delete PIN is on." : "Delete PIN is off.") + " " + (gs.kept ? U.plural(gs.kept, "thing") + " in Recently deleted." : "Nothing in Recently deleted.") + "</p>" +
        '<div class="row"><button class="btn" data-act="guard-settings">Delete protection</button><button class="btn ghost" data-act="guard-trash">Recently deleted</button></div></div>';
    }

    var undos = store.undoList();
    if (undos.length) {
      h += '<h2>Bring back what was deleted</h2><div class="card" id="undo-card"><p class="small" style="margin-top:0">A copy of what was deleted is kept on this phone only, for 30 days, so it can be brought back. It isn\'t in backups or hand-offs.</p><ul class="plain">' +
        undos.map(function (x, i) {
          return '<li class="spread"><span>' + e(x.label) + ' <span class="faint">' + e(U.fmtDay(x.at)) + '</span></span><button class="btn" data-undo="' + i + '">Bring it back</button></li>';
        }).join("") + "</ul>" +
        '<div class="row" style="margin-top:8px"><button class="btn ghost" data-act="undo-clear">Clear the undo copy</button></div>' + flashHtml("undo") + "</div>";
    }

    h += '<h2>Backup</h2><div class="card"><p class="small" style="margin-top:0">The log lives on this phone and on the phones you hand off to. You can also save a backup file now and then. It holds health notes, so treat it like a medical record.</p>' +
      (d.entries.length ? '<p class="small faint">' + (s.lastBackup ? "Last backup " + e(U.fmtDay(s.lastBackup)) + "." : "No backup saved yet.") + "</p>" : "") +
      '<div class="row"><button class="btn" data-act="export">Save a backup</button><button class="btn ghost" data-act="import">Restore from a backup</button></div>' +
      '<input type="file" id="f-import" accept="application/json,.json" style="display:none" />' + flashHtml("backup") + "</div>";

    h += '<h2>Learn</h2><div class="card"><ul class="plain links">' + LEARN.map(function (l) {
      return '<li><a href="https://www.youtube.com/results?search_query=' + encodeURIComponent(l.q).replace(/%20/g, "+") + '" target="_blank" rel="noopener noreferrer">' + e(l.label) + "</a></li>";
    }).join("") + '</ul><p class="faint">These open YouTube search results in your browser.</p></div>';

    h += '<h2>Give back</h2><div class="card small">' +
      "<p style=\"margin-top:0\">We have all had times in our life that we have struggled and have barely gotten by. It is with the support of our friends and our community that we succeed every day.</p>" +
      "<p>Not everyone can afford drastic acts of charity. But if you can afford $1 a month, I would invite you to join me in giving to the Dollar Donation Club, where collectively everyone giving $1 can change the world. Every month they mega donate to projects and you get a monthly update on what we have achieved together.</p>" +
      '<a class="btn" href="https://dollardonationclub.com/" target="_blank" rel="noopener noreferrer">Visit Dollar Donation Club</a></div>';

    h += '<h2>About</h2><div class="card small">' +
      '<p style="margin-top:0">' + APP + " " + VERSION + " is a free Victis app. No account, no ads, no tracking, no server.</p>" +
      "<p>The care log stays on this phone and the phones you hand it to. Hand-offs go phone to phone through codes on the screen, a printed sheet or a file; nothing passes through us. The shift write-up is written on this phone from the blanks you fill in.</p>" +
      "<p>The internet permission is optional and is only ever used to send a bug report you write. Nothing else in the app goes online, and your data stays on your phone. Report a bug sends your words, the app version and the Android version to the Victis bug intake (bugs.victis.systems), only when you tap Send. A report written with no connection waits on the phone and goes when it's back online.</p>" +
      "<p>Questions about privacy: victis.systems@gmail.com</p>" +
      "<p>After Delete everything, a copy stays on this phone only for 30 days so it can be brought back from More. You can clear it there.</p>" +
      "<p>Delete protection: an optional PIN before anything is deleted, and Recently deleted keeps what you delete for 30 days, on this phone only.</p>" +
      "<p>This app records what the family notes. It isn't medical advice and it doesn't decide doses. In an emergency, call your local emergency number.</p>" +
      '<p><a class="tall" href="https://github.com/victis-systems/victis-caregiver-life" target="_blank" rel="noopener noreferrer">Source code</a> (Apache-2.0). QR codes made with qrcode-generator (MIT) and read with jsQR (Apache-2.0).</p></div>';

    if (p) h += '<div style="margin-top:18px"><button class="btn danger" data-act="person-remove">Remove ' + e(pname()) + " and their log from this phone</button></div>";
    if (!isDevTab()) h += '<div style="margin-top:12px"><button class="btn danger" data-act="wipe">Delete everything in this app</button></div>';
    return h;
  }

  // ---- Sheets -----------------------------------------------------------------------------------------------
  var SHEET_TITLES = {
    note: "Note", symptom: "Symptom", mood: "Mood", question: "For the doctor", med: "Other dose", appt: "Appointment",
    medEdit: "Medicine", give: "Give another dose?", ice: "About card", person: "Person", writeup: "Shift write-up", help: "Help",
    incoming: "Add this hand-off?", preview: "Hand-off sheet", confirm: "Are you sure?",
  };
  function sheetButtons(saveLabel, del) {
    return '<div class="row" style="margin-top:16px"><button class="btn primary" data-act="save-sheet">' + e(saveLabel || "Save") + '</button><button class="btn ghost" data-act="close-sheet-btn">Cancel</button>' +
      (del ? '<button class="btn danger" data-act="delete-sheet" style="margin-left:auto">Delete</button>' : "") + "</div>";
  }
  function whenField(at, label) {
    return '<label for="s-at">' + e(label || "When") + '</label><input type="datetime-local" id="s-at" value="' + e(U.localInput(at || new Date())) + '" />';
  }
  function viewSheet() {
    var sh = ui.sheet, x = sh.entry || null, k = sh.kind;
    var h = '<div class="sheet-head"><h2 id="sheet-title" tabindex="-1">' + e(sh.title || SHEET_TITLES[k] || "") + '</h2><button class="x-btn" data-act="close-sheet-btn" aria-label="Close">×</button></div>';
    h += flashHtml("sheet");
    if (k === "help") return h + helpList(sh.topic);
    if (k === "note") {
      var tag = sh.tag != null ? sh.tag : x && x.tag || "general";
      h += "<label>What it's about</label>" + '<div class="chips" role="group" aria-label="What it\'s about">' + L.NOTE_TAGS.map(function (t) {
        var on = t === tag;
        return '<button class="chip' + (on ? " on" : "") + '" data-tag="' + t + '" aria-pressed="' + on + '">' + e(t === "general" ? "General" : H.TAG_WORDS[t]) + "</button>";
      }).join("") + "</div>";
      h += '<label for="s-text">Note</label><textarea id="s-text" rows="4" maxlength="1000">' + e(x ? x.text : "") + "</textarea>";
      h += '<label class="switch"><input type="checkbox" id="s-important"' + (x && x.important ? " checked" : "") + " /> The next person needs to know this</label>";
      if (x && x.by) h += '<p class="faint">Written by ' + e(x.by) + ".</p>";
      return h + whenField(x && x.at) + sheetButtons(x ? "Save" : "Add the note", !!x);
    }
    if (k === "symptom") {
      var sev = sh.severity != null ? sh.severity : x ? x.severity : 5;
      h += '<label for="s-name">What is it?</label><input type="text" id="s-name" maxlength="80" value="' + e(x ? x.name : "") + '" placeholder="Like cough, or knee pain" />';
      var known = L.knownSymptoms(data(), pid()).slice(0, 8);
      if (known.length) h += '<div class="chips" role="group" aria-label="Written down before">' + known.map(function (n) { return '<button class="chip" data-pickname="' + e(n) + '">' + e(n) + "</button>"; }).join("") + "</div>";
      h += '<label>How bad, 0 to 10</label><div class="sev" role="group" aria-label="How bad">' + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (n) {
        return '<button class="chip' + (n === sev ? " on" : "") + '" data-sev="' + n + '" aria-pressed="' + (n === sev) + '">' + n + "</button>";
      }).join("") + "</div>";
      h += '<label for="s-note">Note (optional)</label><textarea id="s-note" rows="2" maxlength="1000">' + e(x && x.note || "") + "</textarea>";
      return h + whenField(x && x.at) + sheetButtons(x ? "Save" : "Add", !!x);
    }
    if (k === "mood") {
      var mood = sh.mood || (x && x.mood) || 3;
      h += '<div class="moods" role="group" aria-label="Mood">' + [1, 2, 3, 4, 5].map(function (m) {
        return '<button class="chip' + (m === mood ? " on" : "") + '" data-mood="' + m + '" aria-pressed="' + (m === mood) + '">' + e(L.MOODS[m]) + "</button>";
      }).join("") + "</div>";
      h += '<label for="s-note">Note (optional)</label><textarea id="s-note" rows="2" maxlength="1000">' + e(x && x.note || "") + "</textarea>";
      return h + whenField(x && x.at) + sheetButtons(x ? "Save" : "Add", !!x);
    }
    if (k === "question") {
      h += '<label for="s-text">Question for the next appointment</label><textarea id="s-text" rows="3" maxlength="1000">' + e(x ? x.text : "") + "</textarea>";
      if (x) {
        h += '<label class="switch"><input type="checkbox" id="s-asked"' + (x.status === "asked" ? " checked" : "") + " /> Asked</label>" +
          '<label for="s-answer">What the doctor said</label><textarea id="s-answer" rows="2" maxlength="1000">' + e(x.answer || "") + "</textarea>";
      }
      return h + whenField(x && x.at) + sheetButtons(x ? "Save" : "Add", !!x);
    }
    if (k === "med") {
      var status = sh.status || (x && x.status) || "given";
      var ro = x && x.medId ? " readonly" : "";
      h += '<label for="s-name">Medicine</label><input type="text" id="s-name" maxlength="80" value="' + e(x ? x.name : "") + '"' + ro + " />" +
        '<label for="s-dose">Dose (optional)</label><input type="text" id="s-dose" maxlength="60" value="' + e(x ? x.dose || "" : "") + '"' + ro + " />";
      h += "<label>What happened</label>" + '<div class="chips" role="group" aria-label="What happened">' + L.MED_STATUS.map(function (st) {
        var on = st === status;
        return '<button class="chip' + (on ? " on" : "") + '" data-status="' + st + '" aria-pressed="' + on + '">' + e({ given: "Given", missed: "Missed", refused: "Refused" }[st]) + "</button>";
      }).join("") + "</div>";
      h += '<label for="s-note">Note (optional)</label><textarea id="s-note" rows="2" maxlength="1000">' + e(x && x.note || "") + "</textarea>";
      if (x && x.by) h += '<p class="faint">Written by ' + e(x.by) + ".</p>";
      return h + whenField(x && x.at) + sheetButtons(x ? "Save" : "Add", !!x);
    }
    if (k === "give") {
      var gm = C.byId(data().meds, sh.medId), last = sh.last;
      if (!gm || !last) return h;
      h += '<p class="error" role="alert"><b>' + e(medName(gm)) + " was already given " + e(agoWords(last.at)) + "</b>, at " + e(U.fmtTime(last.at) + byWords(last)) + ".</p>" +
        "<p>Doses should be at least " + e(U.round1(C.safeGapHours(gm))) + " hours apart. Check before giving another. If in doubt, ask the pharmacist or doctor.</p>";
      return h + '<div class="row stack" style="margin-top:16px"><button class="btn big" data-act="close-sheet-btn">Don\'t give it</button><button class="btn danger big" data-act="give-anyway">It\'s right, mark it given</button></div>';
    }
    if (k === "medEdit") {
      var md = sh.medId ? C.byId(data().meds, sh.medId) : null;
      if (!sh.times) sh.times = md && md.times && md.times.length ? md.times.slice() : ["08:00"];
      if (sh.asNeeded == null) sh.asNeeded = !!(md && md.asNeeded);
      h += '<label for="s-name">Name</label><input type="text" id="s-name" maxlength="80" value="' + e(md ? md.name : "") + '" placeholder="As on the label" />' +
        '<label for="s-dose">Dose</label><input type="text" id="s-dose" maxlength="60" value="' + e(md ? md.dose : "") + '" placeholder="Like 10 mg, or 1 tablet" />' +
        '<label class="switch"><input type="checkbox" id="s-asneeded"' + (sh.asNeeded ? " checked" : "") + " /> Only when needed</label>";
      if (!sh.asNeeded) {
        h += "<label>Times it's given</label>" + sh.times.map(function (t, i) {
          return '<div class="row time-row"><input type="time" data-time="' + i + '" value="' + e(t) + '" aria-label="Time ' + (i + 1) + '" />' +
            (sh.times.length > 1 ? '<button class="link" data-rmtime="' + i + '">Remove</button>' : "") + "</div>";
        }).join("") + (sh.times.length < 8 ? '<button class="link" data-act="add-time">Add another time</button>' : "");
      }
      h += '<label for="s-minh">Hours between doses, at least (optional)</label><input type="text" inputmode="decimal" id="s-minh" maxlength="4" value="' + e(md && md.minHours || "") + '" placeholder="From the label, like 4" />' +
        '<label for="s-instr">Instructions (optional)</label><input type="text" id="s-instr" maxlength="200" value="' + e(md && md.instructions || "") + '" placeholder="Like with food" />';
      h += '<p class="faint">Copy these from the label or the doctor. The app reminds and warns; it doesn\'t decide doses.</p>';
      h += '<div class="row" style="margin-top:16px"><button class="btn primary" data-act="save-sheet">Save</button><button class="btn ghost" data-act="close-sheet-btn">Cancel</button>' +
        (md ? '<button class="btn danger" data-act="med-stop" style="margin-left:auto">' + (md.active === false ? "Give it again" : "No longer given") + "</button>" : "") + "</div>";
      return h;
    }
    if (k === "appt") {
      var a = sh.apptId ? C.byId(data().visits, sh.apptId) : null, past = a && new Date(a.at).getTime() < Date.now();
      h += whenField(a ? a.at : defaultApptTime(), "Day and time") +
        '<label for="s-with">Who it\'s with</label><input type="text" id="s-with" maxlength="120" value="' + e(a ? a.with : "") + '" placeholder="Like Dr. Lee, or the eye clinic" />' +
        '<label for="s-where">Where (optional)</label><input type="text" id="s-where" maxlength="160" value="' + e(a && a.where || "") + '" />' +
        '<label for="s-why">What it\'s for (optional)</label><input type="text" id="s-why" maxlength="300" value="' + e(a && a.why || "") + '" />' +
        '<label for="s-ride">Who\'s taking them (optional)</label><input type="text" id="s-ride" maxlength="60" value="' + e(a && a.ride || "") + '" />';
      if (a) {
        h += '<label for="s-outcome">How it went, what the doctor said</label><textarea id="s-outcome" rows="4" maxlength="1500">' + e(a.outcome || "") + "</textarea>" +
          '<label class="switch"><input type="checkbox" id="s-done"' + (a.done || past ? " checked" : "") + " /> It's done</label>";
        if (!a.done && !past) h += '<button class="btn" data-act="appt-print" style="margin-top:8px">Print a page for the doctor</button>';
      }
      return h + sheetButtons(a ? "Save" : "Add the appointment", !!a);
    }
    if (k === "person") {
      var pr = sh.personId ? C.byId(data().people, sh.personId) : null;
      h += '<label for="s-name">Name, or what you call them</label><input type="text" id="s-name" maxlength="60" value="' + e(pr ? pr.name : "") + '" placeholder="Like Mom" />';
      return h + sheetButtons(pr ? "Save" : "Add");
    }
    if (k === "ice") return h + iceForm();
    if (k === "writeup") return h + writeupSheet();
    if (k === "incoming") return h + incomingSheet();
    if (k === "preview") {
      return h + '<div class="paper">' + H.html(buildHandoff(), { app: APP }) + "</div>" +
        '<div class="row"><button class="btn primary" data-act="print">Print it</button><button class="btn ghost" data-act="close-sheet-btn">Close</button></div>';
    }
    if (k === "confirm") {
      return h + "<p>" + e(sh.text) + '</p><div class="row stack" style="margin-top:16px"><button class="btn danger big" data-act="confirm-yes">' + e(sh.yes) + '</button><button class="btn big" data-act="close-sheet-btn">Keep it</button></div>';
    }
    return h;
  }
  function agoWords(at) {
    var mins = Math.round((Date.now() - new Date(at).getTime()) / 60000);
    if (mins < 0) return "for later today";
    if (mins < 2) return "just now";
    if (mins < 60) return mins + " minutes ago";
    var hrs = Math.floor(mins / 60);
    return hrs === 1 ? "an hour ago" : hrs + " hours ago";
  }
  function defaultApptTime() {
    var d = U.addDays(new Date(), 1);
    d.setHours(10, 0, 0, 0);
    return d;
  }

  function iceForm() {
    var c = I.get(data(), pid()), h = '<p class="small soft">Fill in only what helps. It goes on every hand-off and the doctor\'s page.</p>';
    I.FIELDS.forEach(function (f) {
      var long = f.max > 120;
      var v = c[f.key] || (f.key === "name" ? C.personName(data(), pid()) : "");
      h += '<label for="i-' + f.key + '">' + e(f.label) + "</label>" +
        (long ? '<textarea id="i-' + f.key + '" data-ice="' + f.key + '" rows="2" maxlength="' + f.max + '">' + e(v) + "</textarea>"
          : '<input type="text" id="i-' + f.key + '" data-ice="' + f.key + '" maxlength="' + f.max + '" value="' + e(v) + '" />');
      if (f.key === "meds" && C.medsOf(data(), pid()).length) h += '<button class="link" data-act="ice-fillmeds">Fill in from the medicines list</button>';
    });
    h += "<h3>Who to call</h3>";
    for (var i = 0; i < I.MAX_CONTACTS; i++) {
      var k = c.contacts[i] || {};
      h += '<div class="contact"><input type="text" data-contact="' + i + '" data-cf="name" maxlength="60" placeholder="Name" value="' + e(k.name || "") + '" aria-label="Contact ' + (i + 1) + ' name" />' +
        '<input type="text" data-contact="' + i + '" data-cf="relation" maxlength="40" placeholder="Who they are, like son" value="' + e(k.relation || "") + '" aria-label="Contact ' + (i + 1) + ' relation" />' +
        '<input type="tel" data-contact="' + i + '" data-cf="phone" maxlength="30" placeholder="Phone" value="' + e(k.phone || "") + '" aria-label="Contact ' + (i + 1) + ' phone" /></div>';
    }
    return h + '<div class="row" style="margin-top:16px"><button class="btn primary" data-act="ice-save">Save</button><button class="btn ghost" data-act="close-sheet-btn">Cancel</button></div>';
  }

  /** The shift write-up form: a row of buttons and a blank for each part. Every part can be skipped. */
  function writeupSheet() {
    var sh = ui.sheet;
    var h = '<p class="small">Tap what fits and fill in what you know. Skip anything that doesn\'t apply. What the log already shows is filled in; change it if it\'s not right. The app writes it up in plain sentences for the next person.</p>';
    W.SECTIONS.forEach(function (sec) {
      var text = sh.texts[sec.note] || "", rows = Math.min(6, Math.max(2, text.split("\n").length + 1));
      h += '<fieldset class="wu"><legend>' + e(sec.label) + "</legend>";
      sec.choices.forEach(function (k) {
        h += '<div class="chips" role="group" aria-label="' + e(sec.label + (sec.choices.length > 1 ? ": " + (k === "drink" ? "drinking" : "eating") : "")) + '">' + W.CHOICES[k].map(function (c) {
          var on = sh.choices[k] === c[0];
          return '<button class="chip' + (on ? " on" : "") + '" data-wchoice="' + k + ":" + c[0] + '" aria-pressed="' + on + '">' + e(c[1]) + "</button>";
        }).join("") + "</div>";
      });
      h += '<textarea id="w-' + sec.note + '" rows="' + rows + '" maxlength="' + W.NOTE_MAX + '" placeholder="' + e(sec.hint) + '" aria-label="' + e(sec.label + ", in your words") + '">' + e(text) + "</textarea></fieldset>";
    });
    h += '<p class="faint">It only says what you filled in and what was logged. It doesn\'t decide doses or give medical advice.</p>';
    return h + '<div class="row" style="margin-top:16px"><button class="btn primary big" data-act="writeup-save">Write it up</button><button class="btn ghost" data-act="close-sheet-btn">Cancel</button>' +
      (sh.id ? '<button class="btn danger" data-act="writeup-delete" style="margin-left:auto">Delete</button>' : "") + "</div>";
  }
  /** Opens the write-up form: a new one filled in from the log (or the one closed before saving), or `w` to change. */
  function openWriteup(w) {
    var p = pid();
    if (!p) { openSheet({ kind: "person", title: "Add someone" }); return; }
    if (w) { openSheet({ kind: "writeup", id: w.id, choices: pick(w.f, W.CHOICE_KEYS), texts: pick(w.f, W.NOTE_KEYS) }); return; }
    var draft = ui.wuDraft && ui.wuDraft.personId === p ? ui.wuDraft : null;
    if (draft) { openSheet({ kind: "writeup", id: null, choices: draft.choices, texts: draft.texts }); return; }
    openSheet({ kind: "writeup", id: null, choices: {}, texts: W.prefill(data(), p, { now: new Date() }) });
  }
  function pick(obj, keys) { var out = {}; keys.forEach(function (k) { if (obj && obj[k]) out[k] = obj[k]; }); return out; }
  /** What's typed in the write-up form right now. */
  function writeupFields() {
    var sh = ui.sheet, f = {};
    W.CHOICE_KEYS.forEach(function (k) { if (sh.choices[k]) f[k] = sh.choices[k]; });
    W.NOTE_KEYS.forEach(function (k) { var el = document.getElementById("w-" + k); f[k] = el ? el.value : sh.texts[k] || ""; });
    return f;
  }
  function saveWriteup() {
    var sh = ui.sheet;
    try {
      W.save(data(), pid(), writeupFields(), myName(), sh.id);
    } catch (err) { sheetError(err); return; }
    sh.saved = true;
    ui.wuDraft = null;
    save();
    closeSheet();
    ui.tab = "handoff";
    ui.ho = "give";
    setFlash("writeup", "ok", "Written up. It goes on the hand-off sheet, and with the codes and the file.");
    render();
    var card = document.getElementById("writeup-card");
    if (card && card.scrollIntoView) card.scrollIntoView({ block: "start" });
  }

  function incomingSheet() {
    var p = ui.incoming, d = data();
    if (!p) return "";
    var dsc = Y.describe(p), m = Y.matchPerson(d, p);
    var h = "<p><b>" + e(dsc.name || "Someone") + "</b>" + (dsc.by ? ", from " + e(dsc.by) : "") + ", made " + e(U.fmtDay(dsc.at) + " " + U.fmtTime(dsc.at)) + ".</p>" +
      '<ul class="plain"><li>' + U.plural(dsc.entries, "log entry", "log entries") + (dsc.since ? " since " + e(U.fmtDay(dsc.since)) : "") + "</li><li>" + U.plural(dsc.meds, "medicine") + "</li><li>" + U.plural(dsc.appts, "appointment") + "</li>" +
      (dsc.writeups ? "<li>" + U.plural(dsc.writeups, "shift write-up") + "</li>" : "") + "</ul>";
    if (m.exact) {
      h += '<p class="small">It goes into ' + e(m.exact.name) + "'s log on this phone.</p>";
    } else {
      var choice = intoChoice(m);
      h += "<label>Who is this on your phone?</label>" + '<div class="chips" role="group" aria-label="Who is this">' + d.people.map(function (x) {
        var on = choice === x.id;
        return '<button class="chip' + (on ? " on" : "") + '" data-into="' + e(x.id) + '" aria-pressed="' + on + '">' + e(x.name) + "</button>";
      }).join("") + '<button class="chip' + (choice === "" ? " on" : "") + '" data-into="" aria-pressed="' + (choice === "") + '">' + (d.people.length ? "Someone new" : "Add " + e(dsc.name || "them")) + "</button></div>";
      if (choice) h += '<p class="faint">Both logs join into one. From now on, hand-offs between your phones match by themselves.</p>';
    }
    return h + '<div class="row" style="margin-top:16px"><button class="btn primary" data-act="incoming-add">Add it to this phone</button><button class="btn ghost" data-act="close-sheet-btn">Cancel</button></div>';
  }
  function intoChoice(m) {
    var sh = ui.sheet;
    return sh && sh.into != null ? sh.into : m.byName ? m.byName.id : "";
  }

  // ---- Actions ----------------------------------------------------------------------------------------------
  function val(id) { var el = document.getElementById(id); return el ? el.value : ""; }
  function checked(id) { var el = document.getElementById(id); return !!(el && el.checked); }
  function atValue() { var v = val("s-at"); var d = v ? new Date(v) : new Date(); return isNaN(d.getTime()) ? new Date() : d; }

  function openSheet(sheet) {
    hideToast();
    ui.sheet = sheet;
    ui.flash = null;
    render();
    var f = document.querySelector(".sheet input[type=text]:not([readonly]), .sheet textarea");
    if (f && !sheet.entry && !sheet.apptId && !sheet.medId && ["note", "symptom", "question", "person", "medEdit", "med"].indexOf(sheet.kind) >= 0) f.focus();
  }
  function closeSheet() {
    var sh = ui.sheet;
    // A new write-up closed before it was saved is kept for this session, so Back doesn't lose what was typed.
    if (sh && sh.kind === "writeup" && !sh.id && !sh.saved && document.getElementById("w-meds")) {
      var f = writeupFields();
      ui.wuDraft = { personId: pid(), choices: JSON.parse(JSON.stringify(sh.choices)), texts: pick(f, W.NOTE_KEYS) };
    }
    ui.sheet = null;
    render();
  }
  function sheetError(err) { setFlash("sheet", "error", err.message); renderSheetKeep(true); }

  function saveSheet() {
    var sh = ui.sheet, x = sh.entry, d = data(), p = pid();
    try {
      if (sh.kind === "person") {
        if (sh.personId) C.renamePerson(d, sh.personId, val("s-name"));
        else { var np = C.addPerson(d, val("s-name")); d.activePerson = np.id; }
        save(); closeSheet(); toast("Saved");
        return;
      }
      if (sh.kind === "medEdit") {
        var asN = checked("s-asneeded");
        var m = C.saveMed(d, p, { name: val("s-name"), dose: val("s-dose"), times: asN ? [] : readTimes(), asNeeded: asN, minHours: val("s-minh"), instructions: val("s-instr") }, sh.medId);
        save(); closeSheet(); toast(m.name + " saved");
        return;
      }
      if (sh.kind === "appt") {
        var a = C.saveAppt(d, p, {
          at: val("s-at"), with: val("s-with"), where: val("s-where"), why: val("s-why"), ride: val("s-ride"),
          outcome: sh.apptId ? val("s-outcome") : undefined, done: sh.apptId ? checked("s-done") : undefined,
        }, sh.apptId, myName());
        save(); closeSheet(); toast(sh.apptId ? "Saved" : "Appointment added for " + U.fmtDay(a.at));
        return;
      }
      var en = { kind: sh.kind, personId: p, at: atValue().toISOString(), note: val("s-note") };
      if (sh.kind === "symptom") { en.name = val("s-name"); en.severity = sh.severity != null ? sh.severity : x ? x.severity : 5; }
      if (sh.kind === "mood") en.mood = sh.mood || (x && x.mood) || 3;
      if (sh.kind === "med") {
        en.name = val("s-name"); en.dose = val("s-dose"); en.status = sh.status || (x && x.status) || "given";
        if (x && x.medId) en.medId = x.medId;
      }
      if (sh.kind === "question" || sh.kind === "note") en.text = val("s-text");
      if (sh.kind === "question") { en.status = x && checked("s-asked") ? "asked" : "open"; if (x) en.answer = val("s-answer"); }
      if (sh.kind === "note") { en.tag = sh.tag != null ? sh.tag : x && x.tag || ""; en.important = checked("s-important"); }
      if (x) {
        en.id = x.id;
        if (x.by) en.by = x.by;
        var cleaned = L.clean(en);
        if (en.kind === "note" && !cleaned.tag) cleaned.tag = "";
        if (en.kind === "note" && !cleaned.important) cleaned.important = false;
        delete cleaned.updatedAt; // stamped now by update(), so the next hand-off carries the change
        L.update(d, x.id, cleaned);
      } else {
        if (myName()) en.by = myName();
        L.add(d, en);
      }
      save(); closeSheet(); toast(x ? "Saved" : "Written down");
    } catch (err) { sheetError(err); }
  }
  function readTimes() {
    var out = [];
    document.querySelectorAll("[data-time]").forEach(function (el) { out.push(el.value); });
    return out;
  }
  function keepMedSheet() {
    if (!checked("s-asneeded")) ui.sheet.times = readTimes();
    ui.sheet.asNeeded = checked("s-asneeded");
    keepSheetInputs();
  }

  /** Logs a dose from Today. Warns first when the last one was too recent. */
  function logDose(medId, slotTime, status, force) {
    var d = data(), m = C.byId(d.meds, medId);
    if (!m) return;
    var now = new Date();
    if (status === "given" && !force) {
      var last = C.tooSoon(d, m, now);
      if (last) { openSheet({ kind: "give", medId: medId, last: last, slotTime: slotTime }); return; }
    }
    var at = now;
    // A dose marked missed or refused later in the day is filed at its slot, so it doesn't land on the next one.
    if (status !== "given" && slotTime) {
      var p = slotTime.split(":"), slot = U.startOfDay(now);
      slot.setHours(+p[0], +p[1], 0, 0);
      if (slot.getTime() <= now.getTime()) at = slot;
    }
    var en = { kind: "med", personId: m.personId, medId: m.id, name: m.name, dose: m.dose, status: status, at: at.toISOString() };
    if (myName()) en.by = myName();
    var added = L.add(d, en);
    save();
    ui.sheet = null;
    render();
    toast((status === "given" ? "Given: " : status === "refused" ? "Refused: " : "Missed: ") + m.name, function () {
      L.remove(d, added.id);
      C.markDeleted(d, added.id);
    });
  }

  function saveIce() {
    var card = { contacts: [], show: {} };
    document.querySelectorAll("[data-ice]").forEach(function (el) { card[el.getAttribute("data-ice")] = el.value; });
    document.querySelectorAll("[data-contact]").forEach(function (el) {
      var i = +el.getAttribute("data-contact");
      card.contacts[i] = card.contacts[i] || {};
      card.contacts[i][el.getAttribute("data-cf")] = el.value;
    });
    var saved = I.set(data(), pid(), card);
    saved.updatedAt = new Date().toISOString();
    save();
    closeSheet();
    toast("About card saved");
  }

  function printDoc(doc, name, fallbackHtml, css) {
    var p = native("VictisPrint", "print", { html: doc, name: name });
    if (p) { p.catch(function (err) { toast("Couldn't open printing: " + (err && err.message || "unknown")); }); return; }
    var area = document.getElementById("print-area");
    area.innerHTML = "<style>" + css + "</style>" + fallbackHtml;
    window.print();
  }

  /** The hand-off as QR parts (locked when there's a word). */
  function makeParts() {
    var word = (ui.word || "").trim();
    return Y.encode(packHandoff(), { word: word || undefined });
  }
  function noteGiven(count) {
    C.recordHandoff(data(), { personId: pid(), dir: "gave", by: myName(), count: count });
    save();
  }

  function showCodes() {
    var p;
    try { p = makeParts(); } catch (err) { setFlash("give", "error", err.message); render(); return; }
    ui.busy.qr = true;
    ui.flash = null;
    render();
    p.then(function (parts) {
      ui.busy.qr = false;
      ui.qr = { parts: parts, i: 0, auto: parts.length > 1, locked: !!(ui.word || "").trim() };
      render();
      qrPlay();
    }, function (err) {
      ui.busy.qr = false;
      setFlash("give", "error", err.message);
      render();
    });
  }

  function printHandoff() {
    var b, parts;
    try { b = buildHandoff(); parts = makeParts(); } catch (err) { setFlash("give", "error", err.message); ui.sheet = null; render(); return; }
    var extra = { app: APP, locked: !!(ui.word || "").trim() };
    ui.busy.print = true;
    ui.flash = null;
    ui.sheet = null;
    render();
    var name = "Care hand-off " + pname() + " " + U.dayKey(new Date());
    parts.then(function (list) {
      extra.codes = list.map(function (t, i) { return Q.svg(t, "Hand-off code " + (i + 1) + " of " + list.length); });
      return list.length;
    }, function (err) {
      if (!err.tooBig) throw err;
      setFlash("give", "error", "The log is too big for codes on paper, so the sheet is printed without them. Save it as a file to carry the log, or pick a shorter time.");
      return 0;
    }).then(function (count) {
      ui.busy.print = false;
      render();
      printDoc(H.documentHtml(b, extra), name, H.html(b, extra), H.CSS);
      if (count) noteGiven(count);
    }).catch(function (err) {
      ui.busy.print = false;
      setFlash("give", "error", err.message);
      render();
    });
  }

  function saveFile() {
    try {
      var p = packHandoff(), word = (ui.word || "").trim(), name = "caregiver-handoff-" + fileSafe(pname()) + "-" + U.dayKey(new Date()) + ".json";
      if (!word) {
        download(name, "application/json", Y.fileText(p));
        noteGiven(1);
        setFlash("give", "ok", "Saved. Send the file to the next person; they open it under Hand off, Receive. Anyone with the file can read the log.");
        render();
        return;
      }
      // A locked file holds the same locked text as the codes, in one long part.
      Y.encode(p, { word: word, partChars: 50000000 }).then(function (parts) {
        download(name, "application/json", JSON.stringify({ t: "victis-care-handoff-locked", parts: parts }));
        noteGiven(1);
        setFlash("give", "ok", "Saved, locked with your word. Send the file to the next person and tell them the word.");
        render();
      }, function (err) { setFlash("give", "error", err.message); render(); });
    } catch (err) { setFlash("give", "error", err.message); render(); }
  }

  function readHandoffFile(file) {
    if (file.size > 8 * 1024 * 1024) { setFlash("receive", "error", "That file is too big to be a hand-off."); render(); return; }
    var r = new FileReader();
    r.onload = function () {
      var text = String(r.result);
      try {
        var j = null;
        try { j = JSON.parse(text); } catch (err) { j = null; }
        if (j && j.t === "victis-care-handoff-locked" && Array.isArray(j.parts)) {
          var col = Y.collector(), st = null;
          j.parts.slice(0, Y.MAX_PARTS).forEach(function (t) { st = col.add(String(t)); });
          if (!st || !st.done) throw new Error("That file is damaged. Ask for it again.");
          ui.scan = { col: col, status: st, error: "" };
          ui.result = null;
          ui.flash = null;
          render();
          finishScan("");
          return;
        }
        openIncoming(Y.fromFile(text));
      } catch (err) {
        setFlash("receive", "error", err.message);
        render();
      }
    };
    r.onerror = function () { setFlash("receive", "error", "That file couldn't be opened."); render(); };
    r.readAsText(file);
  }

  function openIncoming(p) {
    ui.incoming = p;
    ui.tab = "handoff";
    ui.ho = "receive";
    if (!welcomed()) { data().settings.welcomed = true; save(); }
    openSheet({ kind: "incoming", into: null });
  }
  function addIncoming() {
    var p = ui.incoming, d = data();
    if (!p) { closeSheet(); return; }
    var m = Y.matchPerson(d, p), into = m.exact ? "" : intoChoice(m), trialData, trial;
    try {
      // A hand-off that deletes things here keeps an undo copy of this phone's log first (tried on a copy).
      trialData = JSON.parse(JSON.stringify(d));
      trial = Y.merge(trialData, JSON.parse(JSON.stringify(p)), into || null);
    } catch (err) { sheetError(err); return; }
    if (!trial.removed) { addIncomingNow(p, into, null); return; }
    // What the hand-off would delete here goes to Recently deleted first (after the delete PIN, when one is set).
    var gone = [];
    ["entries", "meds", "visits", "writeups"].forEach(function (k) {
      (d[k] || []).forEach(function (x) { if (!C.byId(trialData[k] || [], x.id)) gone.push({ list: k, item: copyOf(x), person: personOf(x.personId) }); });
    });
    guardDelete("what this hand-off deletes here (" + U.plural(gone.length, "thing") + ")", "handoff", "What a hand-off from " + (p.by || "another phone") + " deleted (" + U.plural(gone.length, "thing") + ")", { items: gone }, "Add the hand-off").then(function (gd) {
      if (gd) addIncomingNow(p, into, gd);
    });
  }
  function addIncomingNow(p, into, gd) {
    var d = data();
    try {
      if (gd && !keepUndo("What a hand-off from " + (p.by || "another phone") + " deleted")) { unkeep(gd); return; }
      var res = Y.merge(d, p, into || null);
      d.activePerson = res.personId;
      C.recordHandoff(d, { personId: res.personId, dir: "got", by: myName(), other: p.by, count: res.added + res.updated });
      save();
      ui.incoming = null;
      ui.result = { name: C.personName(d, res.personId), added: res.added, updated: res.updated, removed: res.removed };
      ui.sheet = null;
      render();
      toast("Hand-off added");
    } catch (err) { unkeep(gd); sheetError(err); }
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast("Copied. Paste it into a message."); }, function () { fallbackCopy(text); });
    } else fallbackCopy(text);
  }
  function fallbackCopy(text) {
    var t = document.createElement("textarea");
    t.value = text;
    document.body.appendChild(t);
    t.select();
    try { document.execCommand("copy"); toast("Copied"); } catch (err) { toast("Couldn't copy on this phone."); }
    t.remove();
  }

  function printForDoctor(a) {
    var d = data(), p = pid(), today = U.dayKey(new Date());
    var b = S.build(d, p, { from: U.dayKey(U.addDays(today, -29)), to: today, now: new Date() });
    var card = I.get(d, p);
    var extra = {
      voice: "they", name: card.name || pname(), dob: card.dob, allergies: card.allergies, conditions: card.conditions,
      meds: C.medsOf(d, p), visitDate: U.dayKey(a.at), doctor: a.with, reason: a.why || "", app: APP,
    };
    printDoc(S.documentHtml(b, extra), "Visit page " + pname() + " " + U.dayKey(a.at), S.html(b, extra), S.CSS);
  }

  function exportBackup() {
    download("caregiver-life-backup-" + U.dayKey(new Date()) + ".json", "application/json", store.backupText(APP));
    data().settings.lastBackup = new Date().toISOString();
    save();
    setFlash("backup", "ok", "Backup saved. It holds health notes, so keep it like a medical record.");
    render();
  }
  function importBackup(file) {
    var r = new FileReader();
    r.onload = function () {
      var text = String(r.result), had;
      try {
        store.restore(text, APP, true); // checks the file without changing anything
        had = store.hasContent();
      } catch (err) { setFlash("backup", "error", err.message); render(); return; }
      // Restoring replaces what's here: the delete PIN first, and a copy in Recently deleted.
      guardDelete("what's on this phone now (the backup replaces it)", had ? "everything" : null, "What was here before restoring a backup", had ? copyOf(data()) : null, "Restore").then(function (gd) {
        if (!gd) { render(); return; }
        try {
          if (had && !keepUndo("What was here before restoring a backup")) { unkeep(gd); render(); return; }
          store.restore(text, APP);
          save();
          setFlash("backup", "ok", "Restored.");
        } catch (err) {
          unkeep(gd);
          setFlash("backup", "error", err.message);
        }
        render();
      });
    };
    r.readAsText(file);
  }

  function askConfirm(text, yes, run) { openSheet({ kind: "confirm", text: text, yes: yes, run: run }); }

  // ---- Events -----------------------------------------------------------------------------------------------
  var CLICKABLE = "[data-act],[data-add],[data-edit],[data-tab],[data-range],[data-sev],[data-mood],[data-pickname],[data-dose],[data-welcome],[data-look],[data-help],[data-filter],[data-person],[data-rename],[data-med],[data-appt],[data-tag],[data-status],[data-ho],[data-into],[data-rmtime],[data-undo],[data-wchoice]";
  document.addEventListener("click", function (ev) {
    if (ev.target.closest("#toast") && !ev.target.closest("button")) { hideToast(); return; }
    var t = ev.target.closest(CLICKABLE);
    if (!t || t.disabled) return;
    var act = t.getAttribute("data-act"), d = data();
    if (act === "close-sheet") { if (ev.target === t) closeSheet(); return; }
    if (act === "undo") { var u = toastUndo; hideToast(); if (u) { u(); save(); render(); toast("Undone"); } return; }
    if (t.hasAttribute("data-welcome")) {
      var w = t.getAttribute("data-welcome"), me = val("w-me").trim().slice(0, 40), who = val("w-person");
      if (w === "start") {
        try { C.addPerson(d, who); } catch (err) { keepWelcome(); setFlash("welcome", "error", err.message); render(); restoreWelcome(); return; }
      } else if (who.trim()) {
        try { C.addPerson(d, who); } catch (err) { /* receiving fills them in */ }
      }
      d.settings.myName = me;
      d.settings.welcomed = true;
      ui.flash = null;
      ui.tab = w === "receive" ? "handoff" : "today";
      ui.ho = w === "receive" ? "receive" : "give";
      save();
      render();
      var tt = document.getElementById("tab-title");
      if (tt) tt.focus();
      return;
    }
    if (t.hasAttribute("data-look")) {
      var lk = t.getAttribute("data-look").split(":"), wasWelcome = !welcomed();
      if (lk[0] === "Text size") d.settings.textSize = lk[1]; else d.settings.theme = lk[1];
      if (wasWelcome) keepWelcome();
      save();
      render();
      if (wasWelcome) restoreWelcome();
      return;
    }
    if (t.hasAttribute("data-tab")) {
      hideToast();
      ui.sheet = null;
      ui.tab = t.getAttribute("data-tab");
      ui.flash = null;
      render();
      window.scrollTo(0, 0);
      var tt2 = document.getElementById("tab-title");
      if (tt2) tt2.focus();
      return;
    }
    if (t.hasAttribute("data-help")) { openSheet({ kind: "help", topic: t.getAttribute("data-help") }); return; }
    if (t.hasAttribute("data-person")) { d.activePerson = t.getAttribute("data-person"); save(); ui.result = null; ui.flash = null; render(); return; }
    if (t.hasAttribute("data-undo")) {
      var uc = store.undoList()[+t.getAttribute("data-undo")];
      if (!uc) { render(); return; }
      var hasNow = store.hasContent();
      askConfirm("This brings back what was deleted: " + uc.label + " (" + U.fmtDay(uc.at) + ")." +
        (hasNow ? " What's in the app now is kept as an undo copy, so it isn't lost." : ""), "Bring it back", function () {
        try { bringBack(uc.at); setFlash("undo", "ok", "Brought back."); toast("Brought back"); } catch (err) { toast(err.message); }
      });
      return;
    }
    if (t.hasAttribute("data-rename")) { openSheet({ kind: "person", personId: t.getAttribute("data-rename"), title: "Rename" }); return; }
    if (t.hasAttribute("data-filter")) { ui.logFilter = t.getAttribute("data-filter"); render(); return; }
    if (t.hasAttribute("data-range")) { keepWord(); ui.range = t.getAttribute("data-range"); render(); return; }
    if (t.hasAttribute("data-ho")) { keepWord(); ui.ho = t.getAttribute("data-ho"); ui.flash = null; render(); return; }
    if (t.hasAttribute("data-wchoice")) {
      if (!ui.sheet || ui.sheet.kind !== "writeup") return;
      var wc = t.getAttribute("data-wchoice").split(":");
      keepSheetInputs();
      ui.sheet.choices[wc[0]] = ui.sheet.choices[wc[0]] === wc[1] ? "" : wc[1]; // tap again to clear it
      renderSheetKeep();
      return;
    }
    if (t.hasAttribute("data-add")) {
      if (!pid()) { openSheet({ kind: "person", title: "Add someone" }); return; }
      openSheet({ kind: t.getAttribute("data-add") });
      return;
    }
    if (t.hasAttribute("data-edit")) {
      var x = entry(t.getAttribute("data-edit"));
      if (x) openSheet({ kind: x.kind, entry: x });
      return;
    }
    if (t.hasAttribute("data-appt")) { if (C.byId(d.visits, t.getAttribute("data-appt"))) openSheet({ kind: "appt", apptId: t.getAttribute("data-appt") }); return; }
    if (t.hasAttribute("data-med")) { if (C.byId(d.meds, t.getAttribute("data-med"))) openSheet({ kind: "medEdit", medId: t.getAttribute("data-med") }); return; }
    if (t.hasAttribute("data-dose")) {
      var dp = t.getAttribute("data-dose").split("|");
      logDose(dp[0], dp[1], dp[2]);
      return;
    }
    if (!ui.sheet && (t.hasAttribute("data-sev") || t.hasAttribute("data-mood") || t.hasAttribute("data-tag") || t.hasAttribute("data-status") || t.hasAttribute("data-into") || t.hasAttribute("data-rmtime"))) return;
    if (t.hasAttribute("data-sev")) { keepSheetInputs(); ui.sheet.severity = +t.getAttribute("data-sev"); renderSheetKeep(); return; }
    if (t.hasAttribute("data-mood")) { keepSheetInputs(); ui.sheet.mood = +t.getAttribute("data-mood"); renderSheetKeep(); return; }
    if (t.hasAttribute("data-tag")) { keepSheetInputs(); ui.sheet.tag = t.getAttribute("data-tag"); renderSheetKeep(); return; }
    if (t.hasAttribute("data-status")) { keepSheetInputs(); ui.sheet.status = t.getAttribute("data-status"); renderSheetKeep(); return; }
    if (t.hasAttribute("data-into")) { ui.sheet.into = t.getAttribute("data-into"); render(); return; }
    if (t.hasAttribute("data-pickname")) { var nm = document.getElementById("s-name"); if (nm) nm.value = t.getAttribute("data-pickname"); return; }
    if (t.hasAttribute("data-rmtime")) {
      keepMedSheet();
      ui.sheet.times.splice(+t.getAttribute("data-rmtime"), 1);
      renderSheetKeep();
      return;
    }

    switch (act) {
      case "close-sheet-btn": closeSheet(); break;
      case "save-sheet": if (ui.sheet) saveSheet(); break;
      case "delete-sheet": deleteFromSheet(); break;
      case "give-anyway": if (ui.sheet) logDose(ui.sheet.medId, ui.sheet.slotTime, "given", true); break;
      case "med-new": if (pid()) openSheet({ kind: "medEdit" }); else openSheet({ kind: "person", title: "Add someone" }); break;
      case "add-time": keepMedSheet(); ui.sheet.times.push(""); renderSheetKeep(); break;
      case "med-stop": {
        var md = ui.sheet && C.byId(d.meds, ui.sheet.medId);
        if (md) {
          md.active = md.active === false;
          md.updatedAt = new Date().toISOString();
          save(); closeSheet();
          toast(md.active ? md.name + " is back on the list" : md.name + " is off the list. Past doses stay in the log.");
        }
        break;
      }
      case "appt-print": { var ap = ui.sheet && C.byId(d.visits, ui.sheet.apptId); if (ap) printForDoctor(ap); break; }
      case "person-add": openSheet({ kind: "person", title: "Add someone" }); break;
      case "go-receive": ui.tab = "handoff"; ui.ho = "receive"; render(); break;
      case "person-remove": {
        var rid = pid(), rn = pname();
        askConfirm("This removes " + rn + " and everything written about them from this phone. Phones you handed off to keep their copy. A copy stays on this phone for 30 days, so you can bring it back from More.", "Remove " + rn, function () {
          guardDelete(rn + " and everything written about them", "person", rn + " and everything written about them", personBundle(d, rid)).then(function (gd) {
            if (!gd) return;
            if (!keepUndo(rn + " and everything written about them")) { unkeep(gd); return; }
            C.removePerson(d, rid);
            save();
            render();
            toast(rn + " removed from this phone");
          });
        });
        break;
      }
      case "confirm-yes": { var run = ui.sheet && ui.sheet.run; ui.sheet = null; if (run) run(); render(); break; }
      case "me-save": d.settings.myName = val("m-me").trim().slice(0, 40); save(); toast("Saved"); break;
      case "ice-edit": openSheet({ kind: "ice" }); break;
      case "ice-save": saveIce(); break;
      case "ice-fillmeds": {
        var box = document.getElementById("i-meds");
        if (box) box.value = C.medsOf(d, pid()).map(medName).join(", ").slice(0, 300);
        break;
      }
      case "older": ui.logDays += 30; render(); break;
      case "qr-show": keepWord(); showCodes(); break;
      case "qr-next": if (ui.qr) { ui.qr.auto = false; ui.qr.i = (ui.qr.i + 1) % ui.qr.parts.length; qrPlay(); render(); } break;
      case "qr-prev": if (ui.qr) { ui.qr.auto = false; ui.qr.i = (ui.qr.i - 1 + ui.qr.parts.length) % ui.qr.parts.length; qrPlay(); render(); } break;
      case "qr-auto": if (ui.qr) { ui.qr.auto = !ui.qr.auto; qrPlay(); render(); } break;
      case "qr-close": closeQr(); render(); break;
      case "qr-done": {
        var n = ui.qr ? ui.qr.parts.length : 0;
        closeQr();
        noteGiven(n);
        render();
        toast("Hand-off given");
        break;
      }
      case "print": keepWord(); printHandoff(); break;
      case "file-save": keepWord(); saveFile(); break;
      case "copy": try { copyText(H.text(buildHandoff())); } catch (err) { toast(err.message); } break;
      case "preview": keepWord(); openSheet({ kind: "preview" }); break;
      case "writeup-open": keepWord(); openWriteup(null); break;
      case "writeup-edit": { keepWord(); var we = periodWriteup(); if (we) openWriteup(we); break; }
      case "writeup-save": if (ui.sheet && ui.sheet.kind === "writeup") saveWriteup(); break;
      case "writeup-copy": { var wcp = periodWriteup(); if (wcp) copyText(W.text(wcp, pname())); break; }
      case "writeup-delete": deleteWriteup(); break;
      case "scan-start": startScan(); break;
      case "scan-close": closeScan(); render(); break;
      case "scan-word": {
        var wd = val("s-lockword");
        if (!ui.scan) break;
        if (!wd.trim()) { ui.scan.error = "Type the word first."; render(); break; }
        finishScan(wd);
        break;
      }
      case "pick-image": { var fi = document.getElementById("f-image"); if (fi) fi.click(); break; }
      case "pick-file": { var ff = document.getElementById("f-handoff"); if (ff) ff.click(); break; }
      case "incoming-add": addIncoming(); break;
      case "export": exportBackup(); break;
      case "import": { var fim = document.getElementById("f-import"); if (fim) fim.click(); break; }
      case "welcome-again": d.settings.welcomed = false; save(); render(); break;
      case "report-bug": if (window.VictisReportBug) window.VictisReportBug.open(); break;
      case "guard-settings": if (G()) G().openSettings().then(function () { if (ui.tab === "more" && !ui.sheet) render(); }); break;
      case "guard-trash": if (G()) G().openTrash().then(function () { if (ui.tab === "more" && !ui.sheet) render(); }); break;
      case "undo-clear":
        askConfirm("This deletes the undo copy from this phone. What was deleted can't be brought back after this.", "Clear the undo copy", function () {
          guardDelete("the undo copy").then(function (gd) {
            if (!gd) return;
            store.clearUndo();
            render();
            toast("Undo copy cleared");
          });
        });
        break;
      case "wipe":
        if (isDevTab()) break; // never inside Victis Dev: every app there shares one storage
        askConfirm("This deletes every person, dose, note and appointment in this app on this phone. Phones you handed off to keep their copy. A copy is kept on this phone for 30 days, so it can be brought back from More, and you can clear it there.", "Delete everything", function () {
          if (isDevTab()) return;
          var had = store.hasContent();
          guardDelete("everything in " + APP, had ? "everything" : null, "Everything in the app", copyOf(d)).then(function (gd) {
            if (!gd || isDevTab()) { unkeep(gd); return; }
            var old = data().settings, kept;
            try { kept = store.wipe("Everything in the app"); } catch (err) { unkeep(gd); toast(err.message); return; }
            ["theme", "textSize", "myName"].forEach(function (k) { if (old[k] != null) data().settings[k] = old[k]; });
            data().settings.welcomed = false;
            ui.tab = "today";
            ui.result = null;
            save();
            render();
            if (kept) toast("Everything deleted", function () { try { bringBack(kept.at); unkeep(gd); } catch (err) { toast(err.message); } });
            else toast("Everything deleted");
          });
        });
        break;
    }
  });

  /** Deletes the write-up open in the form (only that one), with Undo. The delete travels with the next hand-off. */
  function deleteWriteup() {
    var sh = ui.sheet, d0 = data();
    if (!sh || sh.kind !== "writeup" || !sh.id) return;
    var w0 = C.byId(d0.writeups || [], sh.id);
    if (!w0) { sh.saved = true; closeSheet(); return; }
    guardDelete("this shift write-up", "writeup", "Shift write-up (" + (C.personName(d0, w0.personId) || "someone") + ", " + U.fmtDay(w0.at) + ")", { writeup: w0, person: personOf(w0.personId) }).then(function (gd) {
      if (!gd) return;
      var d = data(), at = -1, gone = null;
      (d.writeups || []).forEach(function (w, i) { if (w.id === sh.id) { at = i; gone = w; } });
      sh.saved = true;
      if (!gone) { unkeep(gd); closeSheet(); return; }
      d.writeups.splice(at, 1);
      C.markDeleted(d, gone.id);
      save();
      closeSheet();
      toast("Write-up deleted", function () {
        d.writeups.splice(Math.max(0, at), 0, gone);
        d.deleted = d.deleted.filter(function (z) { return z.id !== gone.id; });
        unkeep(gd);
      });
    });
  }

  function deleteFromSheet() {
    var sh = ui.sheet, d0 = data();
    if (!sh) return;
    if (sh.entry) {
      var en = entry(sh.entry.id);
      if (!en) { closeSheet(); return; }
      guardDelete("this " + (ENTRY_WORDS[en.kind] || "entry").toLowerCase(), "entry", entryLabel(en), { entry: en, person: personOf(en.personId) }).then(function (gd) {
        if (!gd) return;
        var undo = deleteEntry(en.id);
        save(); closeSheet();
        toast("Deleted", undo && function () { undo(); unkeep(gd); });
      });
    } else if (sh.apptId) {
      var a0 = C.byId(d0.visits, sh.apptId);
      if (!a0) { closeSheet(); return; }
      guardDelete("this appointment", "appt", "Appointment: " + (a0.with || "Appointment") + " (" + (C.personName(d0, a0.personId) || "someone") + ", " + U.fmtDay(a0.at) + ")", { appt: a0, person: personOf(a0.personId) }).then(function (gd) {
        if (!gd) return;
        var d = data(), ai = -1, ga = null;
        d.visits.forEach(function (v, i) { if (v.id === sh.apptId) { ai = i; ga = v; } });
        if (!ga) { unkeep(gd); closeSheet(); return; }
        d.visits.splice(ai, 1);
        C.markDeleted(d, ga.id);
        save(); closeSheet();
        toast("Appointment deleted", function () {
          d.visits.splice(Math.max(0, ai), 0, ga);
          d.deleted = d.deleted.filter(function (z) { return z.id !== ga.id; });
          unkeep(gd);
        });
      });
    }
  }

  function keepWord() {
    var w = document.getElementById("h-word");
    if (w) ui.word = w.value;
  }
  var welcomeKept = null;
  function keepWelcome() { welcomeKept = { me: val("w-me"), person: val("w-person") }; }
  function restoreWelcome() {
    if (!welcomeKept) return;
    var a = document.getElementById("w-me"), b = document.getElementById("w-person");
    if (a) a.value = welcomeKept.me;
    if (b) b.value = welcomeKept.person;
  }
  var kept = {};
  function keepSheetInputs() {
    kept = {};
    document.querySelectorAll(".sheet input, .sheet textarea").forEach(function (el) { if (el.id) kept[el.id] = el.type === "checkbox" ? el.checked : el.value; });
  }
  function renderSheetKeep(fresh) {
    if (fresh) keepSheetInputs();
    render();
    Object.keys(kept).forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      if (el.type === "checkbox") el.checked = kept[id]; else el.value = kept[id];
    });
    if (ui.sheet && ui.sheet.times) {
      document.querySelectorAll("[data-time]").forEach(function (el) { var i = +el.getAttribute("data-time"); if (ui.sheet.times[i] != null) el.value = ui.sheet.times[i]; });
    }
  }

  document.addEventListener("change", function (ev) {
    var t = ev.target;
    if (t.id === "f-import" && t.files && t.files[0]) { importBackup(t.files[0]); t.value = ""; }
    if (t.id === "f-handoff" && t.files && t.files[0]) { readHandoffFile(t.files[0]); t.value = ""; }
    if (t.id === "f-image" && t.files && t.files.length) { scanImages(t.files); t.value = ""; }
    if (t.id === "s-asneeded" && ui.sheet && ui.sheet.kind === "medEdit") {
      if (!t.checked) { ui.sheet.asNeeded = false; keepSheetInputs(); if (!ui.sheet.times || !ui.sheet.times.length) ui.sheet.times = ["08:00"]; }
      else { ui.sheet.times = readTimes(); ui.sheet.asNeeded = true; keepSheetInputs(); }
      renderSheetKeep();
    }
  });
  document.addEventListener("input", function (ev) { if (ev.target.id === "h-word") ui.word = ev.target.value; });

  /** Android's back button (and Escape): close the top thing first. Returns true when it handled it. */
  window.caregiverBack = function () {
    // The Report a bug screen sits on top of everything: Back closes it first (it closes on Escape).
    if (document.querySelector(".vrb-back")) { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); return true; }
    // So do the Delete protection sheets (the PIN, Recently deleted): Back closes the one on top.
    if (G() && G().back()) return true;
    if (ui.sheet) { closeSheet(); return true; }
    if (ui.qr) { closeQr(); render(); return true; }
    if (ui.scan) { closeScan(); render(); return true; }
    if (welcomed() && ui.tab !== "today") { ui.tab = "today"; render(); return true; }
    return false;
  };
  window.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && !ev.defaultPrevented) window.caregiverBack(); });
  // The camera stops when the app goes to the background, and Today refreshes when it comes back.
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      if (ui.scan && scanVideo) { closeScan(); render(); }
      clearInterval(qrTimer);
    } else {
      if (ui.qr) qrPlay();
      if (!ui.sheet && !ui.qr && !ui.scan && welcomed() && ui.tab === "today") render();
    }
  });
  // A dose turns late on its own: refresh Today every minute while nothing is open and nobody is typing.
  setInterval(function () {
    var a = document.activeElement;
    if (document.hidden || ui.sheet || ui.qr || ui.scan || !welcomed() || ui.tab !== "today") return;
    if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
    render();
  }, 60000);

  // Data saved by an older version may still hold its AI settings; reading it dropped them, so save the tidy copy.
  try {
    var raw = window.localStorage.getItem("victis-caregiver-life");
    if (raw && /"(aiKey|teachGift|aiNotes)"/.test(raw)) save();
  } catch (err) { /* no storage: nothing to tidy */ }
  render();
  // Report a bug (More, under Help): sends only on Send; one written offline waits on the phone and goes when it's back online.
  if (window.VictisReportBug) window.VictisReportBug.init({ app: "victis-caregiver-life", name: APP, version: VERSION });
})();
