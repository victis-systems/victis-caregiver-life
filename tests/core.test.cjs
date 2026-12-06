// Unit tests for the shared Victis Care core (js/core). Run with `npm test`. No network, no browser.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

for (const f of ["util", "store", "log", "summary", "ice", "brain"]) require(path.join(__dirname, "..", "js", "core", f + ".js"));
const VC = globalThis.VictisCare;
const { util: U, store: St, log: L, summary: S, ice: I, brain: B } = VC;

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
function at(day, hour) { return new Date(day + "T" + String(hour).padStart(2, "0") + ":00:00").toISOString(); }
function sample() {
  const d = St.blank();
  // Made-up log over two weeks: headaches getting worse, a missed dose, two questions.
  ["2026-11-21", "2026-11-23", "2026-11-25"].forEach((day, i) => L.add(d, { kind: "symptom", name: "Headache", severity: 3 + i, at: at(day, 9) }));
  ["2026-11-29", "2026-12-01", "2026-12-03"].forEach((day, i) => L.add(d, { kind: "symptom", name: "headache", severity: 6 + i, at: at(day, 9), note: i === 2 ? "after work" : "" }));
  L.add(d, { kind: "symptom", name: "Tired", severity: 4, at: at("2026-12-02", 15) });
  L.add(d, { kind: "mood", mood: 2, at: at("2026-12-01", 20) });
  L.add(d, { kind: "mood", mood: 4, at: at("2026-12-03", 20) });
  const m = L.addMed(d, "me", "Testamine", "10 mg");
  L.add(d, { kind: "med", medId: m.id, name: m.name, dose: m.dose, at: at("2026-12-01", 8) });
  L.add(d, { kind: "med", medId: m.id, name: m.name, dose: m.dose, missed: true, at: at("2026-12-02", 8) });
  L.add(d, { kind: "question", text: "Could the pills make me tired?", at: at("2026-11-10", 12) });
  L.add(d, { kind: "question", text: "Old one I asked", status: "asked", at: at("2026-11-10", 12) });
  L.add(d, { kind: "note", text: "Slept badly all week", at: at("2026-12-02", 7) });
  return d;
}

test("util: days, ranges and escaping", () => {
  assert.equal(U.dayKey(new Date(2026, 11, 4, 23, 30)), "2026-12-04");
  assert.equal(U.dayKey(U.addDays("2026-12-01", -1)), "2026-11-30");
  assert.equal(U.fmtRange("2026-11-06", "2026-12-04", new Date(2026, 11, 4)), "Nov 6 to Dec 4");
  assert.equal(U.esc('<b a="x">&'), "&lt;b a=&quot;x&quot;&gt;&amp;");
  assert.equal(U.median([3, 1, 2]), 2);
  assert.equal(U.median([1, 2]), 1.5);
  assert.equal(U.plural(1, "day"), "1 day");
  assert.equal(U.plural(2, "entry", "entries"), "2 entries");
});

test("log: clean refuses empty entries and clamps numbers", () => {
  assert.throws(() => L.clean({ kind: "symptom", name: " " }), /symptom/);
  assert.throws(() => L.clean({ kind: "question", text: "" }), /question/);
  assert.throws(() => L.clean({ kind: "weird" }), /Unknown/);
  assert.equal(L.clean({ kind: "symptom", name: "Pain", severity: 42 }).severity, 10);
  assert.equal(L.clean({ kind: "mood", mood: -3 }).mood, 1);
  assert.equal(L.clean({ kind: "question", text: "Q", status: "nope" }).status, "open");
});

test("log: summarize groups symptoms by name and finds the trend", () => {
  const s = L.summarize(sample(), "me", "2026-11-21", "2026-12-04");
  const h = s.symptoms[0];
  assert.equal(h.name.toLowerCase(), "headache");
  assert.equal(h.count, 6);
  assert.equal(h.worst, 8);
  assert.equal(h.trend, "worse");
  assert.equal(s.mood.count, 2);
  assert.deepEqual(s.mood.lowDays, ["2026-12-01"]);
  assert.equal(s.meds[0].taken, 1);
  assert.equal(s.meds[0].missed, 1);
  // Open questions carry over from before the period; asked ones don't.
  assert.deepEqual(s.questions.map((q) => q.text), ["Could the pills make me tired?"]);
  assert.equal(s.notes.length, 1);
});

test("log: another person's entries stay out (Caregiver Life reuse)", () => {
  const d = sample();
  d.people.push({ id: "mom", name: "Mom" });
  L.add(d, { kind: "symptom", personId: "mom", name: "Dizzy", severity: 7, at: at("2026-12-02", 10) });
  const mine = L.summarize(d, "me", "2026-11-21", "2026-12-04");
  assert.ok(!mine.symptoms.some((x) => x.name === "Dizzy"));
  const hers = L.summarize(d, "mom", "2026-11-21", "2026-12-04");
  assert.deepEqual(hers.symptoms.map((x) => x.name), ["Dizzy"]);
});

test("summary: the plain text holds the log and nothing that names the person", () => {
  const d = sample();
  I.set(d, "me", { name: "Pat Example", dob: "Jan 1, 1980", contacts: [{ name: "Sam", phone: "555-0100" }] });
  const b = S.build(d, "me", { from: "2026-11-21", to: "2026-12-04", now: new Date(2026, 11, 4) });
  const t = S.text(b);
  assert.match(t, /Headache: logged 6 times on 6 days; usually 5\.5\/10, worst 8\/10 on Dec 3; worse in the second half\./);
  assert.match(t, /Testamine 10 mg: taken 1 time; missed 1 time \(Dec 2\)\./);
  assert.match(t, /Could the pills make me tired\?/);
  assert.doesNotMatch(t, /Pat|1980|Sam|555/);
});

test("summary: the page escapes what was typed", () => {
  const d = St.blank();
  L.add(d, { kind: "note", text: "<script>alert(1)</script>", at: at("2026-12-03", 9) });
  const b = S.build(d, "me", { from: "2026-12-01", to: "2026-12-04", now: new Date(2026, 11, 4) });
  const h = S.html(b, { name: "<img src=x>", reason: "a & b" });
  assert.doesNotMatch(h, /<script>|<img/);
  assert.match(h, /a &amp; b/);
  assert.match(S.documentHtml(b, {}), /^<!doctype html>/);
});

test("store: saves, backs up without the AI key, and restores", () => {
  const mem = memStorage();
  const s1 = St.createStore("k", mem);
  L.add(s1.data, { kind: "note", text: "hello", at: at("2026-12-01", 9) });
  s1.data.settings.aiKey = "vk_secret";
  s1.save();
  const s2 = St.createStore("k", mem);
  assert.equal(s2.data.entries.length, 1);
  const backup = s2.backupText("Doctor Visit Life", false);
  assert.doesNotMatch(backup, /vk_secret/);
  const s3 = St.createStore("other", memStorage());
  s3.data.settings.aiKey = "vk_mine";
  s3.restore(backup, "Doctor Visit Life");
  assert.equal(s3.data.entries[0].text, "hello");
  assert.equal(s3.data.settings.aiKey, "vk_mine");
  assert.throws(() => s3.restore('{"kind":"victis-care-backup","app":"Payday Life","data":{}}', "Doctor Visit Life"), /Payday Life/);
  assert.throws(() => s3.restore("not json", "Doctor Visit Life"), /isn't a backup/);
});

test("ice: only ticked lines go on the lock screen", () => {
  const c = I.clean({ name: "Pat", dob: "1980", allergies: "Penicillin", contacts: [{ name: "Sam", relation: "brother", phone: "555" }], show: { allergies: false } });
  const lock = I.lines(c, true).map((l) => l.label);
  assert.ok(lock.includes("Name"));
  assert.ok(!lock.includes("Born")); // off by default
  assert.ok(!lock.includes("Allergies")); // turned off
  assert.ok(lock.includes("Call (brother)"));
  assert.equal(I.lines(c, false).length, 4);
  assert.ok(I.isEmpty(I.clean({})));
  assert.equal(I.clean({ contacts: [1, 2, 3, 4, 5].map((n) => ({ name: "c" + n })) }).contacts.length, 3);
});

test("brain: sends only the input, keeps the key, and reports out of credits", async () => {
  const holder = { settings: { aiKey: "", balance: null } };
  const calls = [];
  const reply = (status, body) => Promise.resolve({ status, text: () => Promise.resolve(JSON.stringify(body)) });
  let next = [];
  const fake = (url, opts) => { calls.push({ url, opts }); return next.shift(); };
  const b = B.create(holder, () => {}, fake);
  next = [reply(201, { key: "vk_new", balance: 0 }), reply(200, { ok: true, reply: "Summary", balance: 900 })];
  const r = await b.ask("visit.summary", { log: "L", period: "P", reason: "" });
  assert.equal(r.reply, "Summary");
  assert.equal(holder.settings.aiKey, "vk_new");
  assert.equal(holder.settings.balance, 900);
  assert.equal(calls[1].url, "https://systems-api.victis.systems/api/ai/visit.summary");
  assert.equal(calls[1].opts.headers.Authorization, "Key vk_new");
  assert.deepEqual(JSON.parse(calls[1].opts.body), { input: { log: "L", period: "P", reason: "" } });
  next = [reply(402, { error: "out", balance: 0 })];
  await assert.rejects(b.ask("visit.summary", { log: "L" }), (err) => err.outOfCredits === true);
});

// ---- Help teach the Victis AI ---------------------------------------------------------------------------------------

function teachStorage(init) {
  const s = memStorage();
  Object.entries(init || {}).forEach(([k, v]) => s.setItem(k, v));
  return s;
}
function teachFetch(handler) {
  const calls = [];
  const f = (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const r = handler(url, init);
    return r instanceof Error ? Promise.reject(r) : Promise.resolve({ status: r.status, text: () => Promise.resolve(JSON.stringify(r.body || {})) });
  };
  f.calls = calls;
  return f;
}

test("brain: teach goes with care.handoff only when Help teach the Victis AI is on", async () => {
  for (const [stored, expect] of [[undefined, undefined], ["0", undefined], ["yes", undefined], ["1", true]]) {
    const holder = { settings: { aiKey: "vk_made_up", balance: 5000 } };
    const f = teachFetch(() => ({ status: 200, body: { ok: true, reply: "Note", balance: 4000 } }));
    const b = B.create(holder, () => {}, f, { storage: teachStorage(stored === undefined ? {} : { "victis.teachBrain": stored }) });
    await b.ask("care.handoff", { log: "L", period: "P" });
    assert.equal(f.calls[0].body.teach, expect, "stored " + stored);
    assert.deepEqual(f.calls[0].body.input, { log: "L", period: "P" });
  }
});

test("brain: the free start is thanked once and shown while some is left", async () => {
  const holder = { settings: { aiKey: "vk_made_up", balance: 0 } };
  let thanked = 0, givenNow = true;
  const f = teachFetch(() => ({ status: 200, body: { ok: true, reply: "Note", balance: 0, taught: true, free: true, teachGift: { given: true, creditsLeft: 120000, centsLeft: 1.2, givenNow } } }));
  const b = B.create(holder, () => {}, f, { storage: teachStorage({ "victis.teachBrain": "1" }), onGift: () => thanked++ });
  await b.ask("care.handoff", { log: "L" });
  givenNow = false;
  await b.ask("care.handoff", { log: "L" });
  assert.equal(thanked, 1);
  assert.equal(B.freeStartText(holder.settings), "Free start left: 1.2¢");
  holder.settings.teachGift.creditsLeft = 0;
  assert.equal(B.freeStartText(holder.settings), "");
});

test("brain: turning teaching off deletes what was taught, and offline it's deleted before the next ask", async () => {
  const holder = { settings: { aiKey: "vk_made_up", balance: 5000 } };
  const storage = teachStorage();
  let online = true;
  const f = teachFetch((url) => (!online ? new TypeError("offline") : /\/ai\/teach$/.test(url) ? { status: 200, body: { deleted: 1 } } : { status: 200, body: { ok: true, reply: "Note" } }));
  const b = B.create(holder, () => {}, f, { storage });
  assert.equal(b.teachOn(), false, "off by default");
  assert.deepEqual(await b.setTeach(true), { on: true, deleted: null });
  assert.equal(f.calls.length, 0, "turning it on needs no server call");
  assert.deepEqual(await b.setTeach(false), { on: false, deleted: true });
  assert.equal(f.calls[0].method, "DELETE");
  assert.equal(f.calls[0].url, "https://systems-api.victis.systems/api/ai/teach");
  assert.equal(f.calls[0].headers.Authorization, "Key vk_made_up");

  await b.setTeach(true);
  online = false;
  assert.deepEqual(await b.setTeach(false), { on: false, deleted: false });
  assert.equal(b.teachOn(), false);
  assert.equal(storage.getItem("victis.teachForgetPending"), "1");
  online = true;
  await b.ask("care.handoff", { log: "L" });
  assert.deepEqual(f.calls.slice(2).map((c) => c.method + " " + c.url.split("/api")[1]), ["DELETE /ai/teach", "POST /ai/care.handoff"]);
  assert.equal(f.calls[3].body.teach, undefined);
  assert.equal(storage.getItem("victis.teachForgetPending"), null);
});

test("store: a backup without the AI key leaves the free start out too", () => {
  const s = St.createStore("t-teach", memStorage());
  s.data.settings.aiKey = "vk_made_up";
  s.data.settings.teachGift = { given: true, creditsLeft: 1, centsLeft: 0 };
  const plain = JSON.parse(s.backupText("Test"));
  assert.equal(plain.data.settings.aiKey, "");
  assert.equal(plain.data.settings.teachGift, undefined);
});

// ---- The undo copy kept before "Delete everything" and other big deletes ----------------------------------------
function filled(mem, key) {
  const st = St.createStore(key || "t-undo", mem || memStorage());
  L.add(st.data, { kind: "note", text: "Made-up note one", at: at("2026-12-01", 9) });
  L.add(st.data, { kind: "symptom", name: "Example ache", severity: 4, at: at("2026-12-02", 9) });
  st.data.ice.me = { name: "Pat Example", allergies: "Example dust" };
  st.data.settings.aiKey = "vk_secret_key";
  st.data.settings.balance = 1234;
  st.data.settings.teachGift = { given: true, creditsLeft: 5 };
  st.data.settings.theme = "light";
  st.save();
  return st;
}

test("undo: delete everything, then bring it all back with this phone's AI key", () => {
  const mem = memStorage();
  const st = filled(mem);
  const before = JSON.parse(JSON.stringify(st.data));
  const kept = st.wipe("Everything in the app");
  assert.ok(kept && kept.at && kept.label === "Everything in the app");
  assert.equal(st.data.entries.length, 0);
  st.data.settings.aiKey = "vk_new_key"; // the key on the phone now wins
  st.save();
  const list = st.undoList();
  assert.equal(list.length, 1);
  st.undo(0);
  assert.deepEqual(st.data.entries, before.entries);
  assert.deepEqual(st.data.ice, before.ice);
  assert.equal(st.data.settings.theme, "light");
  assert.equal(st.data.settings.aiKey, "vk_new_key");
  // It was saved, and the copy that was used is gone (nothing was in the app, so no new copy was made).
  assert.equal(St.createStore("t-undo", mem).data.entries.length, 2);
  assert.equal(st.undoList().length, 0);
});

test("undo: bringing a copy back over new things keeps the new things as a copy", () => {
  const st = filled();
  st.wipe();
  L.add(st.data, { kind: "note", text: "Written after the delete", at: at("2026-12-03", 9) });
  st.undo(0);
  assert.equal(st.data.entries.length, 2);
  const list = st.undoList();
  assert.equal(list.length, 1);
  assert.equal(list[0].data.entries[0].text, "Written after the delete");
});

test("undo: copies hold no AI key, balance or free start, at most 3, and not past 30 days", () => {
  const mem = memStorage();
  const st = filled(mem);
  for (let i = 1; i <= 5; i++) {
    L.add(st.data, { kind: "note", text: "note " + i, at: at("2026-12-03", 9) });
    st.snapshot("Copy " + i);
  }
  const raw = mem.getItem("t-undo.undo");
  assert.doesNotMatch(raw, /vk_secret_key/);
  assert.doesNotMatch(raw, /1234|creditsLeft/);
  const list = st.undoList();
  assert.equal(list.length, St.UNDO_MAX);
  assert.equal(St.UNDO_MAX, 3);
  assert.deepEqual(list.map((x) => x.label), ["Copy 5", "Copy 4", "Copy 3"]);
  list.forEach((x) => { assert.equal(x.data.settings.aiKey, ""); assert.ok(!("balance" in x.data.settings)); assert.ok(!("teachGift" in x.data.settings)); });
  // 31 days on, they're gone, and gone from the phone too.
  const later = new Date(Date.now() + 31 * 86400000);
  assert.equal(st.undoList(later).length, 0);
  assert.equal(mem.getItem("t-undo.undo"), null);
  // An old copy written directly is dropped as well; a 29-day-old one stays.
  mem.setItem("t-undo.undo", JSON.stringify([
    { at: new Date(Date.now() - 29 * 86400000).toISOString(), label: "Recent", data: St.blank() },
    { at: new Date(Date.now() - 31 * 86400000).toISOString(), label: "Old", data: St.blank() },
  ]));
  assert.deepEqual(st.undoList().map((x) => x.label), ["Recent"]);
  st.clearUndo();
  assert.equal(st.undoList().length, 0);
  assert.equal(mem.getItem("t-undo.undo"), null);
});

test("undo: backups never hold the undo copy", () => {
  const st = filled();
  L.add(st.data, { kind: "note", text: "Deleted before the backup", at: at("2026-12-03", 9) });
  st.snapshot("Something deleted");
  st.data.entries = st.data.entries.filter((x) => x.text !== "Deleted before the backup");
  const backup = st.backupText("Test App", false);
  assert.doesNotMatch(backup, /Deleted before the backup|Something deleted|undo/i);
  const parsed = JSON.parse(backup);
  assert.deepEqual(Object.keys(parsed).sort(), ["app", "data", "kind", "savedAt"]);
});

test("undo: when the copy can't be kept, nothing is deleted", () => {
  const mem = memStorage();
  const st = filled(mem);
  const full = { getItem: mem.getItem, removeItem: mem.removeItem, setItem: (k, v) => { if (k.endsWith(".undo")) throw new Error("QuotaExceededError"); mem.setItem(k, v); } };
  const st2 = St.createStore("t-undo", full);
  assert.throws(() => st2.wipe("Everything in the app"), /room on this phone/);
  assert.equal(st2.data.entries.length, 2);
  assert.throws(() => St.createStore("x", null).snapshot("Anything"), /nothing was deleted/);
  // With nothing written, Delete everything needs no copy.
  const empty = St.createStore("t-empty", memStorage());
  assert.equal(empty.wipe(), null);
  assert.equal(empty.undoList().length, 0);
  assert.equal(st.data.entries.length, 2);
});

test("a part delete leaves the rest of the history", () => {
  const st = filled();
  const ids = st.data.entries.map((x) => x.id);
  assert.ok(L.remove(st.data, ids[0]));
  assert.deepEqual(st.data.entries.map((x) => x.id), [ids[1]]);
  assert.equal(st.data.ice.me.name, "Pat Example");
  assert.equal(st.undoList().length, 0); // one entry has its own Undo; no whole copy needed
});
