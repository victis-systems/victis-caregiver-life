/*
 * Victis Care core: the health log and what it adds up to. Plain code, offline, no AI.
 * Shared with Doctor Visit Life; everything Caregiver Life added is optional, so either app reads the other's data.
 *
 * Entry kinds:
 *   symptom   { name, severity 0-10, note }
 *   mood      { mood 1-5, note }
 *   med       { medId, name, dose, status "given"|"missed"|"refused", missed (true unless given), note }
 *   question  { text, status "open"|"asked", answer }
 *   note      { text, tag, important }
 * Every entry has id, personId, at (ISO time) and updatedAt (ISO time, for merging hand-offs).
 * by is who logged it (Caregiver Life: the family member using that phone).
 */
(function (root) {
  "use strict";
  var VC = (root.VictisCare = root.VictisCare || {});
  var U = VC.util;

  var KINDS = ["symptom", "mood", "med", "question", "note"];
  var MOODS = ["", "Very low", "Low", "Okay", "Good", "Very good"];
  var MED_STATUS = ["given", "missed", "refused"];
  var NOTE_TAGS = ["general", "eating", "sleep", "pain", "fall", "behavior", "bathroom"];

  function clampInt(v, lo, hi, fallback) {
    var n = Math.round(Number(v));
    if (!isFinite(n)) return fallback;
    return Math.max(lo, Math.min(hi, n));
  }

  /** Checks and tidies an entry. Throws a plain sentence when something needed is missing. */
  function clean(e) {
    if (KINDS.indexOf(e.kind) < 0) throw new Error("Unknown entry type.");
    var at = new Date(e.at || Date.now());
    if (isNaN(at.getTime())) throw new Error("That date and time isn't valid.");
    var out = { id: e.id || U.uid(), personId: e.personId || "me", kind: e.kind, at: at.toISOString() };
    var text = function (v, max) { return String(v == null ? "" : v).trim().slice(0, max); };
    var up = new Date(e.updatedAt || at);
    out.updatedAt = isNaN(up.getTime()) ? out.at : up.toISOString();
    if (e.by) out.by = text(e.by, 40);
    if (e.note) out.note = text(e.note, 1000);
    if (e.kind === "symptom") {
      out.name = text(e.name, 80);
      if (!out.name) throw new Error("Say what the symptom is.");
      out.severity = clampInt(e.severity, 0, 10, 5);
    } else if (e.kind === "mood") {
      out.mood = clampInt(e.mood, 1, 5, 3);
    } else if (e.kind === "med") {
      out.name = text(e.name, 80);
      if (!out.name) throw new Error("Say which medicine.");
      out.dose = text(e.dose, 60);
      if (e.medId) out.medId = String(e.medId).slice(0, 40);
      out.status = MED_STATUS.indexOf(e.status) >= 0 ? e.status : e.missed ? "missed" : "given";
      out.missed = out.status !== "given";
    } else {
      out.text = text(e.text, 1000);
      if (!out.text) throw new Error(e.kind === "question" ? "Type your question." : "Type your note.");
      if (e.kind === "question") {
        out.status = e.status === "asked" ? "asked" : "open";
        if (e.answer) out.answer = text(e.answer, 1000);
      }
      if (e.kind === "note") {
        if (e.tag && NOTE_TAGS.indexOf(e.tag) >= 0 && e.tag !== "general") out.tag = e.tag;
        if (e.important) out.important = true;
      }
    }
    return out;
  }

  function add(data, e) {
    var c = clean(e);
    data.entries.push(c);
    return c;
  }

  function update(data, id, changes) {
    for (var i = 0; i < data.entries.length; i++) {
      if (data.entries[i].id === id) {
        var merged = {};
        Object.keys(data.entries[i]).forEach(function (k) { merged[k] = data.entries[i][k]; });
        Object.keys(changes).forEach(function (k) { merged[k] = changes[k]; });
        if (!("updatedAt" in changes)) merged.updatedAt = new Date().toISOString();
        if (merged.kind === "med" && "missed" in changes && !("status" in changes)) delete merged.status;
        if (merged.kind === "note" && "tag" in changes && !changes.tag) delete merged.tag;
        if (merged.kind === "note" && "important" in changes && !changes.important) delete merged.important;
        data.entries[i] = clean(merged);
        return data.entries[i];
      }
    }
    return null;
  }

  function remove(data, id) {
    var before = data.entries.length;
    data.entries = data.entries.filter(function (e) { return e.id !== id; });
    return data.entries.length < before;
  }

  /** Entries for one person between two days (both included), oldest first. */
  function between(data, personId, fromDay, toDay) {
    var from = U.startOfDay(fromDay).getTime(), to = U.addDays(toDay, 1).getTime();
    return data.entries
      .filter(function (e) {
        var t = new Date(e.at).getTime();
        return e.personId === personId && t >= from && t < to;
      })
      .sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
  }

  /** Newest first, grouped by day: [{ day: "YYYY-MM-DD", entries: [...] }]. */
  function byDay(entries) {
    var groups = {}, order = [];
    entries.slice().sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; }).forEach(function (e) {
      var k = U.dayKey(e.at);
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(e);
    });
    return order.map(function (k) { return { day: k, entries: groups[k] }; });
  }

  /** Whether severities in the second half of the period sit higher or lower than in the first half. */
  function trendOf(items, fromDay, toDay) {
    var from = U.startOfDay(fromDay).getTime(), to = U.addDays(toDay, 1).getTime(), mid = from + (to - from) / 2;
    var a = [], b = [];
    items.forEach(function (e) { (new Date(e.at).getTime() < mid ? a : b).push(e.severity); });
    if (a.length < 2 || b.length < 2) return "";
    var avg = function (xs) { return xs.reduce(function (s, x) { return s + x; }, 0) / xs.length; };
    var diff = avg(b) - avg(a);
    if (diff >= 1) return "worse";
    if (diff <= -1) return "better";
    return "about the same";
  }

  /**
   * What a period of the log adds up to.
   * @returns {{ symptoms, mood, meds, questions, notes, days, entries }}
   */
  function summarize(data, personId, fromDay, toDay) {
    var list = between(data, personId, fromDay, toDay);
    var sym = {}, meds = {}, moods = [], questions = [], notes = [], days = {};
    list.forEach(function (e) {
      days[U.dayKey(e.at)] = true;
      if (e.kind === "symptom") {
        var k = e.name.toLowerCase();
        (sym[k] = sym[k] || { name: e.name, items: [] }).items.push(e);
      } else if (e.kind === "mood") moods.push(e);
      else if (e.kind === "med") {
        var mk = (e.name + "|" + (e.dose || "")).toLowerCase();
        var m = (meds[mk] = meds[mk] || { name: e.name, dose: e.dose || "", taken: 0, missed: 0, refused: 0, missedDays: [], refusedDays: [], last: null });
        if (e.status === "refused") { m.refused++; m.refusedDays.push(U.dayKey(e.at)); }
        else if (e.missed) { m.missed++; m.missedDays.push(U.dayKey(e.at)); }
        else { m.taken++; m.last = e; }
      } else if (e.kind === "question") questions.push(e);
      else if (e.kind === "note") notes.push(e);
    });
    var symptoms = Object.keys(sym).map(function (k) {
      var items = sym[k].items, worst = items[0], dayset = {};
      items.forEach(function (e) { if (e.severity > worst.severity) worst = e; dayset[U.dayKey(e.at)] = true; });
      return {
        name: sym[k].name,
        count: items.length,
        days: Object.keys(dayset).length,
        usual: U.median(items.map(function (e) { return e.severity; })),
        worst: worst.severity,
        worstAt: worst.at,
        first: items[0].at,
        last: items[items.length - 1].at,
        trend: trendOf(items, fromDay, toDay),
        notes: items.filter(function (e) { return e.note; }).map(function (e) { return { at: e.at, note: e.note }; }),
      };
    }).sort(function (a, b) { return b.count - a.count || b.worst - a.worst; });
    var mood = null;
    if (moods.length) {
      var sum = moods.reduce(function (s, e) { return s + e.mood; }, 0);
      mood = {
        count: moods.length,
        avg: U.round1(sum / moods.length),
        lowDays: moods.filter(function (e) { return e.mood <= 2; }).map(function (e) { return U.dayKey(e.at); })
          .filter(function (d, i, a) { return a.indexOf(d) === i; }),
        notes: moods.filter(function (e) { return e.note; }).map(function (e) { return { at: e.at, note: e.note }; }),
      };
    }
    // Open questions are carried over from before the period too: a question waits until it has been asked.
    var open = data.entries.filter(function (e) {
      return e.personId === personId && e.kind === "question" && e.status !== "asked" && new Date(e.at) < U.addDays(toDay, 1);
    }).sort(function (a, b) { return a.at < b.at ? -1 : 1; });
    return {
      symptoms: symptoms,
      mood: mood,
      meds: Object.keys(meds).map(function (k) { return meds[k]; }),
      questions: open,
      notes: notes,
      days: Object.keys(days).length,
      entries: list.length,
    };
  }

  /** The names used before, most used first, for quick picks. */
  function knownSymptoms(data, personId) {
    var count = {}, name = {};
    data.entries.forEach(function (e) {
      if (e.kind !== "symptom" || e.personId !== personId) return;
      var k = e.name.toLowerCase();
      count[k] = (count[k] || 0) + 1;
      name[k] = e.name;
    });
    return Object.keys(count).sort(function (a, b) { return count[b] - count[a]; }).map(function (k) { return name[k]; });
  }

  // ---- Medicines the person takes (for one-tap logging and the ICE card) ----
  function addMed(data, personId, name, dose) {
    name = String(name || "").trim().slice(0, 80);
    if (!name) throw new Error("Type the medicine's name.");
    var m = { id: U.uid(), personId: personId, name: name, dose: String(dose || "").trim().slice(0, 60), active: true, updatedAt: new Date().toISOString() };
    data.meds.push(m);
    return m;
  }

  function medsFor(data, personId, includeStopped) {
    return data.meds.filter(function (m) { return m.personId === personId && (includeStopped || m.active !== false); });
  }

  VC.log = {
    KINDS: KINDS, MOODS: MOODS, MED_STATUS: MED_STATUS, NOTE_TAGS: NOTE_TAGS, clean: clean, add: add, update: update, remove: remove, between: between, byDay: byDay,
    summarize: summarize, knownSymptoms: knownSymptoms, addMed: addMed, medsFor: medsFor, trendOf: trendOf,
  };
})(typeof window !== "undefined" ? window : globalThis);
