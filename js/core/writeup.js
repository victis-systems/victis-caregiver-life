/*
 * Victis Care core, Caregiver Life's part: the shift write-up. A short fill-in-the-blank form for the person going off
 * shift, turned into plain sentences by fixed templates in plain code. No AI and no internet: it's the same as filling
 * in the blanks on a paper form, and the app writes it out neatly.
 *
 * It only states what was picked, typed or logged. It never decides doses, diagnoses, names causes or suggests a
 * treatment or medicine change. Every sentence uses the person's name (never "he" or "she").
 *
 * prefill()  the blanks the app can fill in from the log for this shift: doses given, missed or refused, doses still
 *            due, medicines and appointments coming up, symptoms and mood logged, tagged notes and what needs attention.
 *            The caregiver can change or clear any of it.
 * save()     keeps one write-up in data.writeups[]:
 *            { id, personId, at, by, updatedAt, f: { overall, eat, drink, sleep, mood, bathroom, pain (picked choices),
 *              overallNote, eatNote, sleepNote, moodNote, bathroomNote, painNote, meds, next, watch, changed, todo, notes } }
 *            Write-ups travel in hand-offs (sync.js) and merge by id like everything else.
 * lines()    the write-up as [{ label, text }], one per filled section. Empty blanks are left out.
 * text()     the same as plain text, to read or copy.
 * html()     a section for the printed hand-off sheet.
 */
(function (root) {
  "use strict";
  var VC = (root.VictisCare = root.VictisCare || {});
  var U = VC.util, L = VC.log, C = VC.care;

  // The choices for each blank: [stored value, button words, sentence]. {n} is the person's name.
  var CHOICES = {
    overall: [["good", "Good day", "Overall, it was a good day for {n}."], ["okay", "Okay day", "Overall, it was an okay day for {n}."], ["hard", "Hard day", "Overall, it was a hard day for {n}."]],
    eat: [["well", "Ate well", "{n} ate well."], ["some", "Ate some", "{n} ate some of the food offered."], ["little", "Ate very little", "{n} ate very little."], ["none", "Didn't eat", "{n} didn't eat."]],
    drink: [["well", "Drank plenty", "{n} drank plenty."], ["some", "Drank some", "{n} drank some."], ["little", "Drank very little", "{n} drank very little."]],
    sleep: [["well", "Slept well", "{n} slept well."], ["broken", "On and off", "{n} slept on and off."], ["poor", "Slept poorly", "{n} slept poorly."], ["none", "Didn't sleep", "{n} didn't sleep."]],
    mood: [["good", "Good spirits", "{n} was in good spirits."], ["mixed", "Up and down", "{n}'s mood was up and down."], ["low", "Low", "{n} seemed low."], ["upset", "Upset or agitated", "{n} was upset or agitated."]],
    bathroom: [["ok", "No problems", "No bathroom problems were noticed."], ["trouble", "Some trouble", "{n} had some bathroom trouble."], ["accident", "An accident", "{n} had an accident."]],
    pain: [["none", "None noticed", "No pain or discomfort was noticed."], ["some", "Some", "{n} had some pain or discomfort."], ["lots", "A lot", "{n} had a lot of pain or discomfort."]],
  };

  // The form, in order. choices: which choice rows; note: the typed blank (one line per sentence).
  var SECTIONS = [
    { id: "overall", label: "How the day went", choices: ["overall"], note: "overallNote", hint: "Anything else about the day" },
    { id: "eating", label: "Eating and drinking", choices: ["eat", "drink"], note: "eatNote", hint: "Like: Had soup and half a sandwich at lunch" },
    { id: "sleep", label: "Sleep", choices: ["sleep"], note: "sleepNote", hint: "Like: Napped from 1 to 2 PM" },
    { id: "mood", label: "Mood", choices: ["mood"], note: "moodNote", hint: "Like: Enjoyed the phone call with the family" },
    { id: "bathroom", label: "Bathroom", choices: ["bathroom"], note: "bathroomNote", hint: "Anything the next person should know" },
    { id: "pain", label: "Pain or discomfort", choices: ["pain"], note: "painNote", hint: "Where, and what was done" },
    { id: "meds", label: "Medicines this shift", choices: [], note: "meds", hint: "Doses given, missed or refused" },
    { id: "next", label: "Coming up", choices: [], note: "next", hint: "Doses due next, appointments" },
    { id: "watch", label: "What to watch for", choices: [], note: "watch", hint: "Anything to keep an eye on" },
    { id: "changed", label: "What changed", choices: [], note: "changed", hint: "Anything different from usual" },
    { id: "todo", label: "For the next person to do", choices: [], note: "todo", hint: "Like: Call the pharmacy about the refill" },
    { id: "notes", label: "Other notes", choices: [], note: "notes", hint: "Anything else" },
  ];
  var CHOICE_KEYS = Object.keys(CHOICES);
  var NOTE_KEYS = SECTIONS.map(function (s) { return s.note; });
  var NOTE_MAX = 600;
  var MAX_KEPT = 200; // write-ups kept per phone, newest first; older ones drop off
  var MOOD_WORDS = L.MOODS;
  var TAG_FOR = { eating: "eatNote", sleep: "sleepNote", bathroom: "bathroomNote", pain: "painNote", behavior: "moodNote" };

  function str(v, max) { return String(v == null ? "" : v).replace(/\r/g, "").trim().slice(0, max); }
  function medName(m) { return m.dose ? m.name + " " + m.dose : m.name; }
  function nameOr(n) { return String(n || "").trim() || "Someone"; }
  function choice(key, val) {
    var list = CHOICES[key] || [];
    for (var i = 0; i < list.length; i++) if (list[i][0] === val) return list[i];
    return null;
  }

  /** One typed line as a sentence: a capital first letter and a full stop when it has none. */
  function sentence(line) {
    var t = String(line || "").replace(/\s+/g, " ").trim();
    if (!t) return "";
    t = t.charAt(0).toUpperCase() + t.slice(1);
    if (!/[.!?)"'”]$/.test(t)) t += ".";
    return t;
  }
  /** A typed blank (one line per sentence) as sentences on one line. */
  function sentences(text) {
    return String(text || "").split(/\n+/).map(sentence).filter(Boolean).join(" ");
  }

  // ---- What the app already knows ---------------------------------------------------------------------------------
  /**
   * When this shift started: the last hand-off made on this phone for this person, if it was in the last 24 hours,
   * else midnight today.
   */
  function shiftStart(data, personId, now) {
    now = now ? new Date(now) : new Date();
    var midnight = U.startOfDay(now).getTime(), last = C.lastHandoff(data, personId), t = last ? new Date(last.at).getTime() : NaN;
    return new Date(isFinite(t) && t > now.getTime() - 86400000 && t <= now.getTime() ? t : midnight);
  }

  function when(at, now) {
    return (U.dayKey(at) === U.dayKey(now) ? "" : U.fmtDay(at, now) + " ") + U.fmtTime(at);
  }
  function byWho(e) { return e.by ? " by " + e.by : ""; }

  /**
   * The blanks filled in from the log, as { field: "line\nline" }. Only facts the log holds; nothing is worked out.
   * @param {{ now?: Date, since?: Date|string }} opts since: the shift's start (shiftStart() when left out)
   */
  function prefill(data, personId, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var since = opts.since ? new Date(opts.since) : shiftStart(data, personId, now);
    var n = nameOr(C.personName(data, personId));
    var sT = since.getTime(), nT = now.getTime();
    var inShift = function (x) { var t = new Date(x.at).getTime(); return x.personId === personId && t >= sT && t <= nT; };
    var list = data.entries.filter(inShift).sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
    var out = {};
    function add(key, line) { if (line) out[key] = out[key] ? out[key] + "\n" + line : line; }

    // Doses this shift, in time order, and scheduled doses today that nobody marked.
    list.filter(function (e) { return e.kind === "med"; }).forEach(function (e) {
      var t = when(e.at, now);
      var marked = e.by ? " (marked by " + e.by + ")" : "";
      if (e.status === "refused") add("meds", n + " refused " + medName(e) + " at " + t + marked + ".");
      else if (e.status === "missed" || (e.missed && e.status !== "given")) add("meds", medName(e) + " was missed at " + t + marked + ".");
      else add("meds", medName(e) + " was given at " + t + byWho(e) + ".");
    });
    var doses = C.dosesToday(data, personId, now);
    doses.filter(function (d) { return d.state === "late" && d.at.getTime() >= sT; }).forEach(function (d) {
      add("meds", medName(d.med) + " was due at " + C.fmtClock(d.time) + " and isn't marked given.");
    });

    // Coming up: each scheduled medicine's next time, "only when needed" ones given this shift, appointments this week.
    C.medsOf(data, personId).forEach(function (m) {
      if (m.asNeeded || !m.times || !m.times.length) {
        var last = C.lastGiven(data, m.id);
        if (last && new Date(last.at).getTime() >= sT) {
          add("next", medName(m) + " is given only when needed" + (m.minHours ? ", at least " + m.minHours + " hours apart" : "") + ". It was last given at " + when(last.at, now) + ".");
        }
        return;
      }
      var todayLeft = doses.filter(function (d) { return d.med.id === m.id && (d.state === "due" || d.state === "later"); });
      if (todayLeft.length) add("next", medName(m) + " is due next at " + C.fmtClock(todayLeft[0].time) + " today.");
      else add("next", medName(m) + " is due next at " + C.fmtClock(m.times[0]) + " tomorrow.");
    });
    C.upcoming(data, personId, now, 7).forEach(function (a) {
      add("next", "Appointment " + U.fmtDay(a.at, now) + " at " + U.fmtTime(a.at) + " with " + a.with + (a.why ? " (" + a.why + ")" : "") +
        (a.where ? ", at " + a.where : "") + (a.ride ? ". Ride: " + a.ride : "") + ".");
    });

    // Symptoms and mood logged this shift.
    list.forEach(function (e) {
      var t = when(e.at, now);
      if (e.kind === "symptom") add("painNote", e.name + " was logged at " + e.severity + " out of 10 at " + t + (e.note ? ": " + e.note : "") + ".");
      if (e.kind === "mood") add("moodNote", "Mood was logged as " + MOOD_WORDS[e.mood] + " at " + t + (e.note ? ": " + e.note : "") + ".");
    });

    // Notes: tagged ones go under their blank; ones marked for the next person, and falls, go under What to watch for.
    list.filter(function (e) { return e.kind === "note"; }).forEach(function (e) {
      var line = when(e.at, now) + ": " + e.text;
      if (e.important || e.tag === "fall") add("watch", line);
      else if (TAG_FOR[e.tag]) add(TAG_FOR[e.tag], line);
      else add("notes", line);
    });
    var open = data.entries.filter(function (e) { return e.personId === personId && e.kind === "question" && e.status !== "asked"; }).length;
    if (open) add("watch", U.plural(open, "question is", "questions are") + " waiting for the next appointment.");

    // What changed on the medicine list this shift.
    C.medsOf(data, personId, true).forEach(function (m) {
      var t = new Date(m.updatedAt || 0).getTime();
      if (!(t >= sT && t <= nT)) return;
      if (m.active === false) add("changed", medName(m) + " was taken off the medicine list.");
      else add("changed", medName(m) + " was added or changed on the medicine list (" + (m.asNeeded || !(m.times && m.times.length) ? "only when needed" : m.times.map(C.fmtClock).join(", ")) + ").");
    });

    Object.keys(out).forEach(function (k) { out[k] = out[k].slice(0, NOTE_MAX); });
    return out;
  }

  // ---- Keeping one --------------------------------------------------------------------------------------------------
  /** The picked choices and typed blanks, tidied: unknown choices dropped, text trimmed. */
  function cleanFields(raw) {
    raw = raw && typeof raw === "object" ? raw : {};
    var f = {};
    CHOICE_KEYS.forEach(function (k) { if (choice(k, raw[k])) f[k] = raw[k]; });
    NOTE_KEYS.forEach(function (k) {
      var t = String(raw[k] == null ? "" : raw[k]).replace(/\r/g, "").split("\n").map(function (l) { return l.trim(); }).filter(Boolean).join("\n").slice(0, NOTE_MAX);
      if (t) f[k] = t;
    });
    return f;
  }
  function isEmpty(f) { return !Object.keys(f || {}).length; }

  /** A write-up from a hand-off or storage, tidied. Throws when it isn't one. */
  function clean(w) {
    if (!w || typeof w !== "object" || typeof w.id !== "string" || !w.id) throw new Error("not a write-up");
    var at = new Date(w.at);
    if (isNaN(at.getTime())) throw new Error("bad date");
    var up = new Date(w.updatedAt || w.at);
    var f = cleanFields(w.f);
    if (isEmpty(f)) throw new Error("empty");
    var out = { id: str(w.id, 40), personId: str(w.personId, 40), at: at.toISOString(), updatedAt: (isNaN(up.getTime()) ? at : up).toISOString(), f: f };
    if (w.by) out.by = str(w.by, 40);
    return out;
  }

  /** Saves a write-up (a new one, or changes to `id`). Throws a plain sentence when every blank is empty. */
  function save(data, personId, fields, by, id) {
    var f = cleanFields(fields);
    if (isEmpty(f)) throw new Error("Fill in at least one blank first.");
    if (!Array.isArray(data.writeups)) data.writeups = [];
    var now = new Date().toISOString();
    var w = id ? C.byId(data.writeups, id) : null;
    if (!w) {
      w = { id: U.uid(), personId: personId, at: now };
      if (by) w.by = str(by, 40);
      data.writeups.push(w);
    }
    w.f = f;
    w.updatedAt = now;
    if (data.writeups.length > MAX_KEPT) data.writeups = data.writeups.slice(-MAX_KEPT);
    return w;
  }

  /** A person's write-ups, newest first. */
  function of(data, personId) {
    return (data.writeups || []).filter(function (w) { return w && w.personId === personId && w.f; })
      .sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  }
  /** The newest write-up, or null. With since (a time), only one written at or after it. */
  function latest(data, personId, since) {
    var w = of(data, personId)[0] || null;
    if (w && since != null && new Date(w.at).getTime() < new Date(since).getTime()) return null;
    return w;
  }

  // ---- Writing it out -------------------------------------------------------------------------------------------------
  /** The write-up as [{ label, text }], in form order. Empty blanks are left out. */
  function lines(w, name) {
    var n = nameOr(name), f = (w && w.f) || {}, out = [];
    SECTIONS.forEach(function (s) {
      var bits = [];
      s.choices.forEach(function (k) { var c = choice(k, f[k]); if (c) bits.push(c[2].replace(/\{n\}/g, n)); });
      var typed = sentences(f[s.note]);
      if (typed) bits.push(typed);
      if (bits.length) out.push({ id: s.id, label: s.label, text: bits.join(" ") });
    });
    return out;
  }
  function heading(w, name, now) {
    return "Shift write-up for " + nameOr(name) + (w.by ? ", from " + w.by : "") + ", " + U.fmtDay(w.at, now) + " " + U.fmtTime(w.at);
  }
  /** Plain text, to read or copy. */
  function text(w, name, now) {
    now = now ? new Date(now) : new Date();
    return [heading(w, name, now) + "."].concat(lines(w, name).map(function (l) { return l.label + ": " + l.text; })).join("\n");
  }
  /** A section for the printed hand-off sheet (or the screen), escaped. */
  function html(w, name, now) {
    now = now ? new Date(now) : new Date();
    var e = U.esc;
    return '<section class="vc-writeup"><h2>Shift write-up <small>(' + e((w.by ? "from " + w.by + ", " : "") + U.fmtDay(w.at, now) + " " + U.fmtTime(w.at)) + ")</small></h2>" +
      lines(w, name).map(function (l) { return "<p><b>" + e(l.label) + ".</b> " + e(l.text) + "</p>"; }).join("") + "</section>";
  }

  VC.writeup = {
    CHOICES: CHOICES, SECTIONS: SECTIONS, CHOICE_KEYS: CHOICE_KEYS, NOTE_KEYS: NOTE_KEYS, NOTE_MAX: NOTE_MAX,
    shiftStart: shiftStart, prefill: prefill, cleanFields: cleanFields, isEmpty: isEmpty, clean: clean, save: save,
    of: of, latest: latest, lines: lines, text: text, html: html, sentence: sentence,
  };
})(typeof window !== "undefined" ? window : globalThis);
