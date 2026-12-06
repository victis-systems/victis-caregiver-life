/*
 * Victis Care core: the data, kept on the phone in localStorage, and the backup file.
 *
 * The data is built for more than one person (people[], and every entry, medicine and visit carries personId),
 * so Caregiver Life can keep a log for each person it looks after with the same code. Doctor Visit Life has one
 * person, "me". An app can pass its own blank() to createStore; Caregiver Life starts with nobody and adds the people
 * it cares for, and also keeps handoffs[] and deleted[] (see sync.js).
 */
(function (root) {
  "use strict";
  var VC = (root.VictisCare = root.VictisCare || {});

  var VERSION = 1;

  function blank() {
    return {
      version: VERSION,
      people: [{ id: "me", name: "" }],
      activePerson: "me",
      entries: [], // { id, personId, kind: symptom|mood|med|question|note, at, ... } see log.js
      meds: [], // { id, personId, name, dose, active }
      visits: [], // { id, personId, date: "YYYY-MM-DD", doctor, reason, done, doneAt }
      ice: {}, // personId -> ICE card fields, see ice.js
      settings: { aiKey: "", balance: null },
    };
  }

  /** Fills in anything an older or partial copy of the data is missing. Never drops what's there. */
  function normalize(d, makeBlank) {
    var b = (makeBlank || blank)();
    if (!d || typeof d !== "object" || Array.isArray(d)) return b;
    Object.keys(b).forEach(function (k) {
      if (d[k] === undefined || d[k] === null) d[k] = b[k];
      else if (Array.isArray(b[k]) && !Array.isArray(d[k])) d[k] = b[k];
    });
    ["people", "entries", "meds", "visits"].forEach(function (k) { if (!Array.isArray(d[k])) d[k] = []; });
    // Anything that isn't an object with an id is dropped, so one broken line can't stop the app from opening.
    ["people", "entries", "meds", "visits"].forEach(function (k) {
      d[k] = d[k].filter(function (x) { return x && typeof x === "object" && typeof x.id === "string" && x.id; });
    });
    if (!d.people.length && b.people.length) d.people = b.people;
    if (typeof d.ice !== "object" || Array.isArray(d.ice)) d.ice = {};
    if (typeof d.settings !== "object" || Array.isArray(d.settings)) d.settings = b.settings;
    d.version = VERSION;
    return d;
  }

  /**
   * @param {string} key localStorage key
   * @param {Storage|null} storage
   */
  function createStore(key, storage, makeBlank) {
    if (storage === undefined) {
      try { storage = root.localStorage; } catch (e) { storage = null; }
    }
    var mk = makeBlank || blank;
    var data;
    try { data = normalize(JSON.parse((storage && storage.getItem(key)) || "null"), mk); } catch (e) { data = mk(); }

    return {
      get data() { return data; },
      save: function () {
        try { if (storage) storage.setItem(key, JSON.stringify(data)); return true; } catch (e) { return false; }
      },
      /** The backup file's text. The AI key is left out unless asked for, so a shared backup can't spend blocks. */
      backupText: function (app, withKey) {
        var copy = JSON.parse(JSON.stringify(data));
        if (!withKey) { copy.settings.aiKey = ""; delete copy.settings.teachGift; }
        return JSON.stringify({ app: app, kind: "victis-care-backup", savedAt: new Date().toISOString(), data: copy }, null, 2);
      },
      /** Replaces the data with a backup file's. Throws a plain sentence when it isn't one. */
      restore: function (text, app) {
        var parsed;
        try { parsed = JSON.parse(text); } catch (e) { throw new Error("That file isn't a backup from this app."); }
        if (!parsed || parsed.kind !== "victis-care-backup" || !parsed.data) throw new Error("That file isn't a backup from this app.");
        if (app && parsed.app !== app) throw new Error("That backup is from " + (parsed.app || "another app") + ".");
        var keepKey = data.settings.aiKey;
        data = normalize(parsed.data, mk);
        if (!data.settings.aiKey) data.settings.aiKey = keepKey;
        return data;
      },
      wipe: function () { data = mk(); },
    };
  }

  VC.store = { createStore: createStore, blank: blank, normalize: normalize, VERSION: VERSION };
})(typeof window !== "undefined" ? window : globalThis);
