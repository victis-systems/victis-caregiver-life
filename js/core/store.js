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

  // ---- The undo copy ------------------------------------------------------------------------------------------
  // Before "Delete everything" or any delete of many things at once, a copy of the whole data is kept on this
  // phone only, under the store's key + ".undo": [{ at, label, data }], newest first, at most UNDO_MAX, each for
  // UNDO_DAYS. It never goes in a backup file or a hand-off (those are built from the data, not this key), and it
  // never holds the AI key or anything tied to it.
  var UNDO_MAX = 3, UNDO_DAYS = 30;
  var SECRET_SETTINGS = ["aiKey", "balance", "teachGift"];

  function scrubSecrets(copy) {
    if (copy && copy.settings && typeof copy.settings === "object") {
      copy.settings.aiKey = "";
      delete copy.settings.balance;
      delete copy.settings.teachGift;
    }
    return copy;
  }

  /** Whether the data holds anything a person wrote (looks and the AI key don't count). */
  function hasContent(d, mk) {
    var strip = function (x) { var c = JSON.parse(JSON.stringify(x)); delete c.settings; delete c.version; return JSON.stringify(c); };
    return strip(d) !== strip(mk());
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
    var undoKey = key + ".undo";
    function save() {
      try { if (storage) storage.setItem(key, JSON.stringify(data)); return true; } catch (e) { return false; }
    }

    /** The undo copies still in date, newest first. Drops expired or broken ones from the phone as it reads. */
    function readUndo(now) {
      if (!storage) return [];
      var raw = null, list = [];
      try { raw = storage.getItem(undoKey); list = JSON.parse(raw || "[]"); } catch (e) { list = []; }
      if (!Array.isArray(list)) list = [];
      var cutoff = (now || new Date()).getTime() - UNDO_DAYS * 86400000;
      var fresh = list.filter(function (s) {
        var t = s && new Date(s.at).getTime();
        return s && s.data && typeof s.data === "object" && isFinite(t) && t >= cutoff;
      }).sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; }).slice(0, UNDO_MAX);
      if (raw && fresh.length !== list.length) writeUndo(fresh);
      return fresh;
    }
    /** Returns false when the phone has no room for it. */
    function writeUndo(list) {
      try {
        if (!list.length) storage.removeItem(undoKey);
        else storage.setItem(undoKey, JSON.stringify(list));
        return true;
      } catch (e) { return false; }
    }
    /**
     * Keeps an undo copy of the data (or of `from`, a copy taken before a change). Throws a plain sentence when it
     * can't be kept, so the delete that asked for it doesn't go ahead.
     */
    function snapshot(label, from) {
      if (!storage) throw new Error("This phone can't keep an undo copy right now, so nothing was deleted.");
      var copy = scrubSecrets(JSON.parse(JSON.stringify(from || data)));
      var item = { at: new Date().toISOString(), label: String(label || "Deleted").slice(0, 160), data: copy };
      var list = [item].concat(readUndo()).slice(0, UNDO_MAX);
      // Full phone: keep the newest copy at least, before giving up.
      if (!writeUndo(list) && !writeUndo([item])) {
        throw new Error("There isn't room on this phone to keep an undo copy, so nothing was deleted. Save a backup first, or free up some space.");
      }
      return item;
    }

    return {
      snapshot: snapshot,
      /** The undo copies, newest first: [{ at, label, data }]. */
      undoList: function (now) { return readUndo(now); },
      /**
       * Brings back undo copy `index` in place of the data, keeping this phone's AI key, then saves. What was here
       * before (if anything) becomes an undo copy itself, so bringing one back never loses anything either.
       */
      undo: function (index) {
        var list = readUndo(), s = list[index];
        if (!s) throw new Error("That undo copy isn't on this phone any more.");
        var keep = data.settings || {};
        var next = normalize(JSON.parse(JSON.stringify(s.data)), mk);
        SECRET_SETTINGS.forEach(function (k) { if (keep[k] !== undefined) next.settings[k] = keep[k]; else delete next.settings[k]; });
        list.splice(index, 1);
        if (hasContent(data, mk)) {
          list.unshift({ at: new Date().toISOString(), label: "What was here before bringing back a copy", data: scrubSecrets(JSON.parse(JSON.stringify(data))) });
          list = list.slice(0, UNDO_MAX);
        }
        if (!writeUndo(list)) throw new Error("There isn't room on this phone to do that. Free up some space and try again.");
        data = next;
        if (!save()) throw new Error("Couldn't save on this phone. Is its storage full?");
        return data;
      },
      /** Deletes every undo copy from this phone. */
      clearUndo: function () { if (storage) writeUndo([]); },
      /** Whether there's anything a person wrote to lose (looks and the AI key don't count). */
      hasContent: function () { return hasContent(data, mk); },
      get data() { return data; },
      save: save,
      /** The backup file's text. The AI key is left out unless asked for, so a shared backup can't spend blocks. */
      backupText: function (app, withKey) {
        var copy = JSON.parse(JSON.stringify(data));
        if (!withKey) { copy.settings.aiKey = ""; delete copy.settings.teachGift; }
        return JSON.stringify({ app: app, kind: "victis-care-backup", savedAt: new Date().toISOString(), data: copy }, null, 2);
      },
      /** Replaces the data with a backup file's. Throws a plain sentence when it isn't one. checkOnly: only checks. */
      restore: function (text, app, checkOnly) {
        var parsed;
        try { parsed = JSON.parse(text); } catch (e) { throw new Error("That file isn't a backup from this app."); }
        if (!parsed || parsed.kind !== "victis-care-backup" || !parsed.data) throw new Error("That file isn't a backup from this app.");
        if (app && parsed.app !== app) throw new Error("That backup is from " + (parsed.app || "another app") + ".");
        if (checkOnly) return data;
        var keepKey = data.settings.aiKey;
        data = normalize(parsed.data, mk);
        if (!data.settings.aiKey) data.settings.aiKey = keepKey;
        return data;
      },
      /**
       * Deletes everything, after keeping an undo copy labelled `label`, and returns that copy. Throws (and deletes
       * nothing) when the copy can't be kept. With nothing written there's nothing to keep: no copy, returns null.
       */
      wipe: function (label) {
        var kept = hasContent(data, mk) ? snapshot(label || "Everything in the app") : null;
        data = mk();
        return kept;
      },
    };
  }

  VC.store = { createStore: createStore, blank: blank, normalize: normalize, VERSION: VERSION, UNDO_MAX: UNDO_MAX, UNDO_DAYS: UNDO_DAYS };
})(typeof window !== "undefined" ? window : globalThis);
