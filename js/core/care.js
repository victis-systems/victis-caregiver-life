/*
 * Victis Care core, Caregiver Life's part: the people cared for, their medicine schedules, doses given, appointments
 * and who did what. Plain code, offline, no AI. Built on log.js, so the entries are the same as Doctor Visit Life's.
 *
 * Data (see blank()):
 *   people[]    { id, name, updatedAt }                      the people this family looks after
 *   meds[]      { id, personId, name, dose, times ["08:00"], asNeeded, minHours, instructions, active, updatedAt }
 *   visits[]    { id, personId, at, with, where, why, outcome, done, by, updatedAt }   appointments
 *   entries[]   log.js entries; a med entry carries medId, status given|missed|refused and by
 *   ice{}       personId -> About card (ice.js fields: allergies, conditions, doctor, contacts...), with updatedAt
 *   writeups[]  shift write-ups, see writeup.js
 *   handoffs[]  { id, personId, dir "gave"|"got", at, by, other, count }   the hand-offs made on this phone
 *   deleted[]   { id, at }   what was deleted, so a hand-off can carry the delete to the next phone (sync.js)
 *   settings    { myName, theme, textSize, welcomed, lastBackup }
 */
(function (root) {
  "use strict";
  var VC = (root.VictisCare = root.VictisCare || {});
  var U = VC.util;

  var MAX_DELETED = 2000;

  function blank() {
    return {
      version: 1,
      people: [],
      activePerson: "",
      entries: [],
      meds: [],
      visits: [],
      ice: {},
      writeups: [],
      handoffs: [],
      deleted: [],
      settings: { myName: "" },
    };
  }

  function nowIso() { return new Date().toISOString(); }
  function text(v, max) { return String(v == null ? "" : v).trim().slice(0, max); }
  function byId(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }

  /** Notes that something was deleted, so the next hand-off deletes it on the other phone too. */
  function markDeleted(data, id) {
    if (!Array.isArray(data.deleted)) data.deleted = [];
    data.deleted.push({ id: id, at: nowIso() });
    if (data.deleted.length > MAX_DELETED) data.deleted = data.deleted.slice(-MAX_DELETED);
  }
  function isDeleted(data, id) {
    return (data.deleted || []).some(function (d) { return d.id === id; });
  }

  // ---- People ---------------------------------------------------------------------------------------------------
  function addPerson(data, name) {
    name = text(name, 60);
    if (!name) throw new Error("Type their name, or what you call them, like Mom.");
    var p = { id: U.uid(), name: name, updatedAt: nowIso() };
    data.people.push(p);
    if (!data.activePerson) data.activePerson = p.id;
    return p;
  }
  function renamePerson(data, id, name) {
    var p = byId(data.people, id);
    name = text(name, 60);
    if (!p) return null;
    if (!name) throw new Error("Type their name, or what you call them, like Mom.");
    p.name = name;
    p.updatedAt = nowIso();
    return p;
  }
  /** Removes a person and everything logged for them, on this phone only. */
  function removePerson(data, id) {
    var keep = function (x) { return x.personId !== id; };
    data.people = data.people.filter(function (p) { return p.id !== id; });
    data.entries = data.entries.filter(keep);
    data.meds = data.meds.filter(keep);
    data.visits = data.visits.filter(keep);
    data.handoffs = (data.handoffs || []).filter(keep);
    data.writeups = (data.writeups || []).filter(keep);
    delete data.ice[id];
    if (data.activePerson === id) data.activePerson = data.people.length ? data.people[0].id : "";
  }
  function personName(data, id) { var p = byId(data.people, id); return p ? p.name : ""; }

  // ---- Medicines and their schedule -------------------------------------------------------------------------------
  /** "8:00" or "08:00" or "8" -> "08:00"; anything else -> "". */
  function cleanTime(t) {
    var m = /^(\d{1,2})(?::(\d{2}))?$/.exec(String(t || "").trim());
    if (!m) return "";
    var h = +m[1], mi = m[2] ? +m[2] : 0;
    if (h > 23 || mi > 59) return "";
    return (h < 10 ? "0" : "") + h + ":" + (mi < 10 ? "0" : "") + mi;
  }
  /** "8:00 AM" from "08:00". */
  function fmtClock(hhmm) {
    var p = hhmm.split(":"), h = +p[0];
    return ((h + 11) % 12 + 1) + ":" + p[1] + (h < 12 ? " AM" : " PM");
  }

  /** Adds or changes a medicine. Throws a plain sentence when something needed is missing. */
  function saveMed(data, personId, fields, id) {
    var name = text(fields.name, 80);
    if (!name) throw new Error("Type the medicine's name.");
    var times = (Array.isArray(fields.times) ? fields.times : []).map(cleanTime).filter(Boolean)
      .filter(function (t, i, a) { return a.indexOf(t) === i; }).sort().slice(0, 8);
    var asNeeded = !!fields.asNeeded;
    if (!asNeeded && !times.length) throw new Error("Add a time it's given, or tick \"Only when needed\".");
    var minHours = Number(fields.minHours);
    var m = id ? byId(data.meds, id) : null;
    if (!m) { m = { id: U.uid(), personId: personId, active: true }; data.meds.push(m); }
    m.name = name;
    m.dose = text(fields.dose, 60);
    m.times = asNeeded ? [] : times;
    m.asNeeded = asNeeded;
    if (isFinite(minHours) && minHours > 0) m.minHours = Math.min(72, Math.round(minHours * 2) / 2); else delete m.minHours;
    m.instructions = text(fields.instructions, 200);
    if (!m.instructions) delete m.instructions;
    if (fields.active === false) m.active = false;
    else if (fields.active === true) m.active = true;
    m.updatedAt = nowIso();
    return m;
  }
  function medsOf(data, personId, includeStopped) {
    return data.meds.filter(function (m) { return m.personId === personId && (includeStopped || m.active !== false); })
      .sort(function (a, b) { return (a.asNeeded ? 1 : 0) - (b.asNeeded ? 1 : 0) || a.name.localeCompare(b.name); });
  }

  function medEntries(data, medId) {
    return data.entries.filter(function (e) { return e.kind === "med" && e.medId === medId; })
      .sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
  }
  function lastGiven(data, medId) {
    var list = medEntries(data, medId).filter(function (e) { return e.status === "given" || (!e.status && !e.missed); });
    return list.length ? list[list.length - 1] : null;
  }

  /** How many hours apart two doses of this medicine should at least be, to warn before a double dose. */
  function safeGapHours(med) {
    if (med.minHours) return med.minHours;
    var t = med.times || [];
    if (med.asNeeded || !t.length) return 2;
    if (t.length === 1) return 12;
    var mins = t.map(function (x) { var p = x.split(":"); return +p[0] * 60 + +p[1]; }), gap = 24 * 60;
    for (var i = 0; i < mins.length; i++) {
      var next = i + 1 < mins.length ? mins[i + 1] : mins[0] + 24 * 60;
      gap = Math.min(gap, next - mins[i]);
    }
    return Math.max(1, gap / 60 / 2);
  }

  /** The dose already given too recently, when giving another at `at` could be a double dose. Null when it's fine. */
  function tooSoon(data, med, at) {
    var last = lastGiven(data, med.id);
    if (!last) return null;
    var t = new Date(at || Date.now()).getTime(), lt = new Date(last.at).getTime();
    var hours = Math.abs(t - lt) / 3600000;
    return hours < safeGapHours(med) ? last : null;
  }

  /**
   * Today's doses for one person's scheduled medicines, slot by slot. Each logged dose today fills the slot nearest
   * its time. Returns [{ med, time "HH:MM", at Date, entry|null, state: "done"|"missed"|"refused"|"late"|"due"|"later" }].
   * "late" is more than an hour past its time with nothing logged.
   */
  function dosesToday(data, personId, now) {
    now = now ? new Date(now) : new Date();
    var today = U.dayKey(now), out = [];
    medsOf(data, personId).forEach(function (med) {
      if (med.asNeeded || !med.times || !med.times.length) return;
      var slots = med.times.map(function (t) {
        var p = t.split(":"), d = U.startOfDay(today);
        d.setHours(+p[0], +p[1], 0, 0);
        return { med: med, time: t, at: d, entry: null };
      });
      var logged = medEntries(data, med.id).filter(function (e) { return U.dayKey(e.at) === today; });
      logged.forEach(function (e) {
        var et = new Date(e.at).getTime(), best = null;
        slots.forEach(function (s) {
          if (s.entry) return;
          if (!best || Math.abs(s.at.getTime() - et) < Math.abs(best.at.getTime() - et)) best = s;
        });
        if (best) best.entry = e;
      });
      slots.forEach(function (s) {
        var mins = (now.getTime() - s.at.getTime()) / 60000;
        if (s.entry) s.state = s.entry.status === "refused" ? "refused" : s.entry.missed ? "missed" : "done";
        else s.state = mins > 60 ? "late" : mins >= -30 ? "due" : "later";
        out.push(s);
      });
    });
    return out.sort(function (a, b) { return a.at - b.at || a.med.name.localeCompare(b.med.name); });
  }

  // ---- Appointments ----------------------------------------------------------------------------------------------
  function saveAppt(data, personId, fields, id, by) {
    var at = new Date(fields.at);
    if (!fields.at || isNaN(at.getTime())) throw new Error("Pick the day and time of the appointment.");
    var withWho = text(fields.with, 120);
    if (!withWho) throw new Error("Say who it's with, like Dr. Lee or the eye clinic.");
    var a = id ? byId(data.visits, id) : null;
    if (!a) { a = { id: U.uid(), personId: personId, done: false }; if (by) a.by = text(by, 40); data.visits.push(a); }
    a.at = at.toISOString();
    a.with = withWho;
    a.where = text(fields.where, 160);
    a.why = text(fields.why, 300);
    a.outcome = text(fields.outcome, 1500);
    if (fields.done !== undefined) a.done = !!fields.done;
    if (fields.ride !== undefined) a.ride = text(fields.ride, 60);
    ["where", "why", "outcome", "ride"].forEach(function (k) { if (!a[k]) delete a[k]; });
    a.updatedAt = nowIso();
    return a;
  }
  function apptsOf(data, personId) {
    return data.visits.filter(function (a) { return a.personId === personId && a.at; })
      .sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
  }
  /** Appointments not marked done that are still ahead (or earlier today). */
  function upcoming(data, personId, now, days) {
    now = now ? new Date(now) : new Date();
    var from = U.startOfDay(now).getTime(), to = days ? U.addDays(now, days + 1).getTime() : Infinity;
    return apptsOf(data, personId).filter(function (a) {
      var t = new Date(a.at).getTime();
      return !a.done && t >= from && t < to;
    });
  }
  /** Past appointments with nothing written about how they went, so the app can ask. */
  function needsOutcome(data, personId, now) {
    now = now ? new Date(now) : new Date();
    return apptsOf(data, personId).filter(function (a) { return !a.done && new Date(a.at).getTime() < now.getTime() - 2 * 3600000; });
  }

  // ---- Hand-offs made on this phone -------------------------------------------------------------------------------
  function recordHandoff(data, h) {
    if (!Array.isArray(data.handoffs)) data.handoffs = [];
    var rec = { id: h.id || U.uid(), personId: h.personId, dir: h.dir === "got" ? "got" : "gave", at: h.at || nowIso(), by: text(h.by, 40), other: text(h.other, 40), count: h.count || 0 };
    data.handoffs.push(rec);
    if (data.handoffs.length > 300) data.handoffs = data.handoffs.slice(-300);
    return rec;
  }
  function lastHandoff(data, personId, dir) {
    var list = (data.handoffs || []).filter(function (h) { return h.personId === personId && (!dir || h.dir === dir); });
    return list.length ? list[list.length - 1] : null;
  }

  VC.care = {
    blank: blank, markDeleted: markDeleted, isDeleted: isDeleted, byId: byId,
    addPerson: addPerson, renamePerson: renamePerson, removePerson: removePerson, personName: personName,
    cleanTime: cleanTime, fmtClock: fmtClock, saveMed: saveMed, medsOf: medsOf, medEntries: medEntries, lastGiven: lastGiven,
    safeGapHours: safeGapHours, tooSoon: tooSoon, dosesToday: dosesToday,
    saveAppt: saveAppt, apptsOf: apptsOf, upcoming: upcoming, needsOutcome: needsOutcome,
    recordHandoff: recordHandoff, lastHandoff: lastHandoff,
  };
})(typeof window !== "undefined" ? window : globalThis);
