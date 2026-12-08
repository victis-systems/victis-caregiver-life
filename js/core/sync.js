/*
 * Victis Care core: handing the log from one phone to the next, with no server and no account.
 *
 * pack()     what one person's log looks like as a hand-off: their medicines, appointments and About card in full,
 *            the log entries and shift write-ups changed since a day (or all of them), plus what was deleted.
 *            writeups[] was added after the first release without changing the format: it's one more optional list in
 *            the same JSON (still v 1, still VCL1 codes). Older phones ignore it, and hand-offs from older phones,
 *            which don't have it, still merge here.
 * merge()    puts a hand-off into this phone's data. Matching is by id; when both phones changed the same thing, the
 *            newer change wins. Nothing on this phone is lost except what the other phone deleted.
 * encode()   turns a hand-off into short text parts for QR codes: JSON, squeezed (deflate) when the phone can, and
 *            locked with a word (AES-GCM) when the family wants that, then base64url. Each part reads
 *            "VCL1:<handoff>:<n>:<of>:<how>:<data>", so the parts can be scanned in any order.
 * collector() gathers scanned parts and gives back the hand-off once it has them all.
 */
(function (root) {
  "use strict";
  var VC = (root.VictisCare = root.VictisCare || {});
  var U = VC.util, L = VC.log, C = VC.care, I = VC.ice, W = VC.writeup;

  var KIND = "victis-care-handoff";
  var PREFIX = "VCL1";
  var PART_CHARS = 480; // about a version 15 QR code at medium error correction: easy for a phone camera
  var MAX_PARTS = 60;
  var MAX_PACKET_CHARS = 2 * 1024 * 1024;
  var MAX_WRITEUPS = 20; // the newest write-ups a hand-off carries

  // ---- Making and reading a hand-off --------------------------------------------------------------------------------
  /**
   * @param {object} data
   * @param {string} personId
   * @param {{ since?: string|null, by?: string, now?: Date }} opts since: ISO time; entries changed before it stay out
   */
  function pack(data, personId, opts) {
    opts = opts || {};
    var person = C.byId(data.people, personId);
    if (!person) throw new Error("Pick who this hand-off is about first.");
    var since = opts.since ? new Date(opts.since).getTime() : 0;
    var changed = function (x) { return !since || new Date(x.updatedAt || x.at || 0).getTime() >= since; };
    var mine = function (x) { return x.personId === personId; };
    var ice = data.ice[personId] ? JSON.parse(JSON.stringify(data.ice[personId])) : null;
    var writeups = W.of(data, personId);
    var newestWriteup = writeups[0];
    writeups = writeups.filter(function (w) { return w === newestWriteup || changed(w); }).slice(0, MAX_WRITEUPS);
    var live = liveIds(data);
    return {
      t: KIND,
      v: 1,
      id: U.uid(),
      at: (opts.now || new Date()).toISOString(),
      by: String(opts.by || "").slice(0, 40),
      since: since ? new Date(since).toISOString() : null,
      person: { id: person.id, name: person.name, updatedAt: person.updatedAt },
      entries: data.entries.filter(mine).filter(changed),
      meds: data.meds.filter(mine),
      appts: data.visits.filter(mine),
      ice: ice,
      writeups: writeups,
      // Deletes travel for 60 days, so a phone that was away a while still hears about them. A delete of something
      // that's here again (brought back from Recently deleted) stays behind.
      deleted: (data.deleted || []).filter(function (d) {
        return Date.now() - new Date(d.at).getTime() < 60 * 86400000 && (!since || new Date(d.at).getTime() >= since - 86400000) && !live[d.id];
      }),
    };
  }

  /** Checks that something is a hand-off from this app. Throws a plain sentence when it isn't. */
  function check(p) {
    if (!p || p.t !== KIND || !p.person || typeof p.person.id !== "string") throw new Error("That isn't a hand-off from Caregiver Life.");
    if (p.v > 1) throw new Error("That hand-off is from a newer Caregiver Life. Update the app on this phone first.");
    ["entries", "meds", "appts", "deleted", "writeups"].forEach(function (k) { if (!Array.isArray(p[k])) p[k] = []; });
    return p;
  }

  /** What a hand-off holds, in a few words, before it's merged. */
  function describe(p) {
    return {
      name: String(p.person.name || "").slice(0, 60),
      by: String(p.by || "").slice(0, 40),
      at: p.at,
      since: p.since,
      entries: p.entries.length,
      meds: p.meds.filter(function (m) { return m && m.active !== false; }).length,
      appts: p.appts.length,
      writeups: p.writeups.length,
    };
  }

  /** People on this phone who might be the same as the hand-off's person (same id, or the same name). */
  function matchPerson(data, p) {
    var same = C.byId(data.people, p.person.id);
    if (same) return { exact: same, byName: null };
    var name = String(p.person.name || "").trim().toLowerCase();
    var byName = data.people.filter(function (x) { return x.name.trim().toLowerCase() === name; })[0] || null;
    return { exact: null, byName: byName };
  }

  function newer(a, b) {
    return new Date((a && (a.updatedAt || a.at)) || 0).getTime() > new Date((b && (b.updatedAt || b.at)) || 0).getTime();
  }

  /**
   * Merges a hand-off. With intoPersonId, the hand-off's person is the same as that person on this phone (from now
   * on both phones use the hand-off's id, so later hand-offs match by themselves).
   * @returns {{ personId, added, updated, removed, skipped }}
   */
  function merge(data, p, intoPersonId) {
    check(p);
    var res = { personId: "", added: 0, updated: 0, removed: 0, skipped: 0 };
    var pid = p.person.id;
    if (!Array.isArray(data.writeups)) data.writeups = [];
    var local = C.byId(data.people, pid);
    if (!local && intoPersonId) {
      var into = C.byId(data.people, intoPersonId);
      if (!into) throw new Error("That person isn't on this phone any more.");
      // Re-file everything of the local person under the shared id.
      ["entries", "meds", "visits", "handoffs", "writeups"].forEach(function (k) {
        (data[k] || []).forEach(function (x) { if (x.personId === intoPersonId) x.personId = pid; });
      });
      if (data.ice[intoPersonId]) { data.ice[pid] = data.ice[intoPersonId]; delete data.ice[intoPersonId]; }
      if (data.activePerson === intoPersonId) data.activePerson = pid;
      into.id = pid;
      local = into;
    }
    if (!local) {
      local = { id: pid, name: String(p.person.name || "Someone").trim().slice(0, 60) || "Someone", updatedAt: p.person.updatedAt || p.at };
      data.people.push(local);
      if (!data.activePerson) data.activePerson = pid;
    } else if (p.person.name && newer(p.person, local)) {
      local.name = String(p.person.name).trim().slice(0, 60) || local.name;
      local.updatedAt = p.person.updatedAt;
    }
    res.personId = pid;

    // Deletes first, so a deleted entry isn't brought back by the same hand-off.
    // A delete only wins over what was last changed before it: something brought back from Recently deleted gets a
    // new updatedAt, so it's newer than the delete, stays here and travels on to the other phones.
    var mineGone = {};
    (data.deleted || []).forEach(function (d) { if (d && typeof d.id === "string") mineGone[d.id] = d.at; });
    var gone = {};
    p.deleted.forEach(function (d) {
      if (!d || typeof d.id !== "string") return;
      gone[d.id] = d.at;
      if (!C.isDeleted(data, d.id)) data.deleted.push({ id: d.id, at: d.at || new Date().toISOString() });
    });
    ["entries", "meds", "visits", "writeups"].forEach(function (k) {
      data[k] = data[k].filter(function (x) {
        if (!(x.id in gone) || x.personId !== pid) return true;
        if (newer(x, { at: gone[x.id] })) return true; // changed here after the other phone deleted it
        res.removed++;
        return false;
      });
    });

    function take(list, incoming, tidy) {
      incoming.forEach(function (raw) {
        if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !raw.id) { res.skipped++; return; }
        var t1 = raw.id in gone ? gone[raw.id] : undefined, t2 = mineGone[raw.id];
        if (t1 !== undefined || t2 !== undefined) {
          var tomb = t1 === undefined ? t2 : t2 === undefined ? t1 : newer({ at: t1 }, { at: t2 }) ? t1 : t2;
          if (!newer(raw, { at: tomb })) { res.skipped++; return; }
        }
        var item;
        try { item = tidy(raw); } catch (e) { res.skipped++; return; }
        item.personId = pid;
        var have = C.byId(list, item.id);
        if (!have) { list.push(item); res.added++; }
        else if (newer(item, have)) { list[list.indexOf(have)] = item; res.updated++; }
      });
    }
    take(data.entries, p.entries, function (x) { var c = L.clean(x); c.personId = pid; return c; });
    take(data.meds, p.meds, tidyMed);
    take(data.visits, p.appts, tidyAppt);
    take(data.writeups, p.writeups, W.clean);

    if (p.ice && typeof p.ice === "object") {
      var mineIce = data.ice[pid];
      if (!mineIce || newer(p.ice, mineIce)) {
        var card = I.clean(p.ice);
        card.updatedAt = p.ice.updatedAt || p.at;
        data.ice[pid] = card;
      }
    }
    // Whatever is here now is newer than its delete, so that delete doesn't travel on.
    var live = liveIds(data);
    data.deleted = data.deleted.filter(function (d) { return !live[d.id]; });
    return res;
  }
  function liveIds(data) {
    var live = {};
    ["entries", "meds", "visits", "writeups"].forEach(function (k) { (data[k] || []).forEach(function (x) { if (x && x.id) live[x.id] = true; }); });
    return live;
  }

  function str(v, max) { return String(v == null ? "" : v).slice(0, max); }
  function tidyMed(m) {
    var out = {
      id: str(m.id, 40), personId: "", name: str(m.name, 80).trim(), dose: str(m.dose, 60),
      times: (Array.isArray(m.times) ? m.times : []).map(C.cleanTime).filter(Boolean).slice(0, 8),
      asNeeded: !!m.asNeeded, active: m.active !== false, updatedAt: str(m.updatedAt, 40) || new Date(0).toISOString(),
    };
    if (!out.name) throw new Error("no name");
    if (m.minHours && isFinite(+m.minHours)) out.minHours = Math.min(72, Math.max(0.5, +m.minHours));
    if (m.instructions) out.instructions = str(m.instructions, 200);
    return out;
  }
  function tidyAppt(a) {
    var at = new Date(a.at);
    if (isNaN(at.getTime())) throw new Error("bad date");
    var out = { id: str(a.id, 40), personId: "", at: at.toISOString(), with: str(a.with, 120).trim() || "Appointment", done: !!a.done, updatedAt: str(a.updatedAt, 40) || new Date(0).toISOString() };
    ["where", "why", "outcome", "by", "ride"].forEach(function (k) { if (a[k]) out[k] = str(a[k], k === "outcome" ? 1500 : 300); });
    return out;
  }

  // ---- Text for QR codes ---------------------------------------------------------------------------------------------
  function b64urlFromBytes(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return root.btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function bytesFromB64url(t) {
    var s = root.atob(t.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((t.length + 3) % 4));
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function streamBytes(bytes, stream) {
    var piped = new root.Response(bytes).body.pipeThrough(stream);
    return new root.Response(piped).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }
  function canSqueeze() { return typeof root.CompressionStream === "function" && typeof root.DecompressionStream === "function"; }
  function canLock() { return !!(root.crypto && root.crypto.subtle); }

  function keyFrom(word, salt) {
    var enc = new root.TextEncoder();
    return root.crypto.subtle.importKey("raw", enc.encode(String(word).trim().toLowerCase()), "PBKDF2", false, ["deriveKey"]).then(function (base) {
      return root.crypto.subtle.deriveKey({ name: "PBKDF2", salt: salt, iterations: 150000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    });
  }

  /**
   * A hand-off as QR text parts.
   * @param {object} p from pack()
   * @param {{ word?: string, partChars?: number }} opts word: lock the parts; the next phone needs the same word
   * @returns {Promise<string[]>}
   */
  function encode(p, opts) {
    opts = opts || {};
    var json = JSON.stringify(p);
    var bytes = new root.TextEncoder().encode(json);
    var how = "j";
    var step = canSqueeze() ? streamBytes(bytes, new root.CompressionStream("deflate-raw")).then(function (z) { how = "z"; return z; }) : Promise.resolve(bytes);
    return step.then(function (b) {
      if (!opts.word) return b;
      if (!canLock()) throw new Error("This phone can't lock the codes. Leave the word empty.");
      var salt = root.crypto.getRandomValues(new Uint8Array(16)), iv = root.crypto.getRandomValues(new Uint8Array(12));
      return keyFrom(opts.word, salt).then(function (key) {
        return root.crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, b);
      }).then(function (ct) {
        how += "e";
        var out = new Uint8Array(28 + ct.byteLength);
        out.set(salt, 0); out.set(iv, 16); out.set(new Uint8Array(ct), 28);
        return out;
      });
    }).then(function (b) {
      var body = b64urlFromBytes(b), size = opts.partChars || PART_CHARS;
      var n = Math.max(1, Math.ceil(body.length / size));
      if (n > MAX_PARTS) {
        var err = new Error("This hand-off is too big for QR codes (" + n + " codes). Hand off a shorter time, or save it as a file instead.");
        err.tooBig = true;
        throw err;
      }
      var sid = p.id.slice(0, 8), parts = [];
      for (var i = 0; i < n; i++) parts.push([PREFIX, sid, i + 1, n, how, body.slice(i * size, (i + 1) * size)].join(":"));
      return parts;
    });
  }

  /** Reads one scanned text. Returns null when it isn't a Caregiver Life code. */
  function parsePart(t) {
    var m = /^VCL1:([0-9a-f]{1,16}):(\d{1,3}):(\d{1,3}):([a-z]{1,3}):([A-Za-z0-9_-]*)$/.exec(String(t || "").trim());
    if (!m) return null;
    var i = +m[2], n = +m[3];
    if (!n || i < 1 || i > n || n > MAX_PARTS) return null;
    return { sid: m[1], i: i, n: n, how: m[4], data: m[5] };
  }

  /** Gathers scanned parts. add() returns where the scan stands; finish() gives the hand-off. */
  function collector() {
    var sid = null, n = 0, how = "", parts = {};
    function status(extra) {
      var have = Object.keys(parts).length;
      var s = { sid: sid, have: have, total: n, done: !!n && have === n, locked: how.indexOf("e") >= 0, missing: [] };
      for (var i = 1; i <= n; i++) if (!parts[i]) s.missing.push(i);
      if (extra) Object.keys(extra).forEach(function (k) { s[k] = extra[k]; });
      return s;
    }
    return {
      add: function (text) {
        var p = parsePart(text);
        if (!p) return status({ notOurs: true });
        if (sid && p.sid !== sid) {
          if (Object.keys(parts).length) return status({ otherHandoff: true });
        }
        if (!sid || p.sid !== sid) { sid = p.sid; n = p.n; how = p.how; parts = {}; }
        var fresh = !parts[p.i];
        parts[p.i] = p.data;
        return status({ fresh: fresh, part: p.i });
      },
      status: function () { return status(); },
      reset: function () { sid = null; n = 0; how = ""; parts = {}; },
      /** @param {string} [word] the lock word, when the codes are locked */
      finish: function (word) {
        if (!n || Object.keys(parts).length !== n) return Promise.reject(new Error("Some codes haven't been scanned yet."));
        var body = "";
        for (var i = 1; i <= n; i++) body += parts[i];
        return unpack(body, how, word);
      },
    };
  }

  function unpack(body, how, word) {
    var bytes;
    try { bytes = bytesFromB64url(body); } catch (e) { return Promise.reject(new Error("Those codes didn't read right. Scan them again.")); }
    var step = Promise.resolve(bytes);
    if (how.indexOf("e") >= 0) {
      if (!word) { var need = new Error("These codes are locked. Type the word the other phone used."); need.needWord = true; return Promise.reject(need); }
      if (!canLock()) return Promise.reject(new Error("This phone can't open locked codes."));
      step = keyFrom(word, bytes.slice(0, 16)).then(function (key) {
        return root.crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(16, 28) }, key, bytes.slice(28));
      }).then(function (pt) { return new Uint8Array(pt); }, function () {
        var bad = new Error("That word doesn't open these codes. Check it with the person who made them.");
        bad.needWord = true;
        throw bad;
      });
    }
    if (how.indexOf("z") >= 0) {
      step = step.then(function (b) {
        if (!canSqueeze()) throw new Error("This phone can't read squeezed codes. Update its Android System WebView.");
        return streamBytes(b, new root.DecompressionStream("deflate-raw"));
      });
    }
    return step.then(function (b) {
      if (b.length > MAX_PACKET_CHARS) throw new Error("That hand-off is too big.");
      var p;
      try { p = JSON.parse(new root.TextDecoder().decode(b)); } catch (e) { throw new Error("Those codes didn't read right. Scan them again."); }
      return check(p);
    });
  }

  // ---- As a file ------------------------------------------------------------------------------------------------------
  function fileText(p) { return JSON.stringify(p, null, 1); }
  function fromFile(text) {
    if (String(text).length > MAX_PACKET_CHARS * 2) throw new Error("That file is too big to be a hand-off.");
    var p;
    try { p = JSON.parse(text); } catch (e) { throw new Error("That file isn't a hand-off from Caregiver Life."); }
    return check(p);
  }

  VC.sync = {
    KIND: KIND, PART_CHARS: PART_CHARS, MAX_PARTS: MAX_PARTS, pack: pack, check: check, describe: describe, matchPerson: matchPerson,
    merge: merge, encode: encode, parsePart: parsePart, collector: collector, fileText: fileText, fromFile: fromFile,
    canSqueeze: canSqueeze, canLock: canLock,
  };
})(typeof window !== "undefined" ? window : globalThis);
