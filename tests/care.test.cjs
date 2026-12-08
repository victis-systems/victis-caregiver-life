// Unit tests for Caregiver Life's part of the core: people, medicine schedules, doses, appointments, hand-offs and the
// QR codes. Run with `npm test`. No network, no browser. Every name and note here is made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

globalThis.qrcode = require(path.join(__dirname, "..", "lib", "qrcode.js"));
globalThis.jsQR = require(path.join(__dirname, "..", "lib", "jsQR.js"));
if (globalThis.jsQR && globalThis.jsQR.default) globalThis.jsQR = globalThis.jsQR.default;
// Nothing here may reach the internet: any network call fails the test that made it.
const netCalls = [];
globalThis.fetch = (url) => { netCalls.push(String(url)); return Promise.reject(new Error("no network in Caregiver Life")); };
globalThis.XMLHttpRequest = function () { netCalls.push("XMLHttpRequest"); throw new Error("no network in Caregiver Life"); };
for (const f of ["util", "store", "log", "summary", "ice", "care", "writeup", "sync", "handoff", "qr"]) require(path.join(__dirname, "..", "js", "core", f + ".js"));
const VC = globalThis.VictisCare;
const { util: U, store: St, log: L, ice: I, care: C, sync: Y, handoff: H, qr: Q, writeup: W } = VC;
test.afterEach(() => assert.deepEqual(netCalls, [], "network calls"));

function local(day, hh, mm) { const p = day.split("-"); return new Date(+p[0], +p[1] - 1, +p[2], hh, mm || 0); }
function family() {
  const d = C.blank();
  const mom = C.addPerson(d, "Grandma Testa");
  const pill = C.saveMed(d, mom.id, { name: "Examplol", dose: "5 mg", times: ["8:00", "20:00"] });
  const prn = C.saveMed(d, mom.id, { name: "Painaway", dose: "1 tablet", asNeeded: true, minHours: 4 });
  return { d, mom, pill, prn };
}

test("care: people, and a medicine needs a name and a time", () => {
  const d = C.blank();
  assert.throws(() => C.addPerson(d, "  "), /name/);
  const p = C.addPerson(d, "Pat Example");
  assert.equal(d.activePerson, p.id);
  assert.throws(() => C.saveMed(d, p.id, { name: "" , times: ["8"] }), /name/);
  assert.throws(() => C.saveMed(d, p.id, { name: "X", times: [] }), /time/);
  const m = C.saveMed(d, p.id, { name: "X", times: ["20:00", "8", "8:00", "25:00", "nope"] });
  assert.deepEqual(m.times, ["08:00", "20:00"]);
  assert.equal(C.fmtClock("08:00"), "8:00 AM");
  assert.equal(C.fmtClock("20:30"), "8:30 PM");
  assert.equal(C.fmtClock("00:05"), "12:05 AM");
});

test("care: today's doses fill the nearest slot and turn late after an hour", () => {
  const { d, mom, pill } = family();
  const day = U.dayKey(new Date());
  let slots = C.dosesToday(d, mom.id, local(day, 7, 45));
  assert.deepEqual(slots.map((s) => s.state), ["due", "later"]);
  slots = C.dosesToday(d, mom.id, local(day, 9, 30));
  assert.equal(slots[0].state, "late");
  L.add(d, { kind: "med", personId: mom.id, medId: pill.id, name: pill.name, status: "given", by: "Sam", at: local(day, 9, 31).toISOString() });
  slots = C.dosesToday(d, mom.id, local(day, 9, 40));
  assert.equal(slots[0].state, "done");
  assert.equal(slots[0].entry.by, "Sam");
  assert.equal(slots[1].state, "later");
  L.add(d, { kind: "med", personId: mom.id, medId: pill.id, name: pill.name, status: "refused", at: local(day, 20, 5).toISOString() });
  slots = C.dosesToday(d, mom.id, local(day, 21, 0));
  assert.equal(slots[1].state, "refused");
});

test("care: warns before a double dose, by the label's gap or half the schedule's", () => {
  const { d, mom, pill, prn } = family();
  assert.equal(C.safeGapHours(pill), 6);
  assert.equal(C.safeGapHours(prn), 4);
  assert.equal(C.safeGapHours({ times: ["09:00"] }), 12);
  const t0 = local("2026-12-06", 8, 0);
  assert.equal(C.tooSoon(d, prn, t0), null);
  L.add(d, { kind: "med", personId: mom.id, medId: prn.id, name: prn.name, status: "given", by: "Alex", at: t0.toISOString() });
  const warn = C.tooSoon(d, prn, local("2026-12-06", 10, 0));
  assert.ok(warn);
  assert.equal(warn.by, "Alex");
  assert.equal(C.tooSoon(d, prn, local("2026-12-06", 12, 30)), null);
  // A missed or refused dose doesn't count as given.
  L.add(d, { kind: "med", personId: mom.id, medId: pill.id, name: pill.name, status: "refused", at: t0.toISOString() });
  assert.equal(C.tooSoon(d, pill, local("2026-12-06", 8, 30)), null);
});

test("care: appointments, coming up and the ones waiting for how they went", () => {
  const { d, mom } = family();
  const now = local("2026-12-06", 12, 0);
  assert.throws(() => C.saveAppt(d, mom.id, { at: "", with: "Dr. Sample" }), /day/);
  assert.throws(() => C.saveAppt(d, mom.id, { at: now.toISOString(), with: " " }), /who/);
  const past = C.saveAppt(d, mom.id, { at: local("2026-12-04", 10).toISOString(), with: "Dr. Sample", why: "Checkup" }, null, "Sam");
  const soon = C.saveAppt(d, mom.id, { at: local("2026-12-09", 14).toISOString(), with: "Eye clinic" });
  assert.equal(past.by, "Sam");
  assert.deepEqual(C.upcoming(d, mom.id, now, 7).map((a) => a.id), [soon.id]);
  assert.deepEqual(C.needsOutcome(d, mom.id, now).map((a) => a.id), [past.id]);
  C.saveAppt(d, mom.id, { at: past.at, with: past.with, outcome: "All fine, back in 6 months", done: true }, past.id);
  assert.equal(C.needsOutcome(d, mom.id, now).length, 0);
});

test("store: Caregiver's blank starts with nobody and keeps hand-off lists", () => {
  const st = St.createStore("x", null, C.blank);
  assert.deepEqual(st.data.people, []);
  assert.ok(Array.isArray(st.data.handoffs) && Array.isArray(st.data.deleted));
  const fixed = St.normalize({ people: [{ id: "a", name: "A" }, null, { name: "no id" }], entries: "broken", deleted: [] }, C.blank);
  assert.equal(fixed.people.length, 1);
  assert.deepEqual(fixed.entries, []);
});

test("sync: a hand-off round trip through QR text, squeezed and locked", async () => {
  const { d, mom, pill } = family();
  L.add(d, { kind: "note", personId: mom.id, text: "Ate well at lunch", tag: "eating", by: "Sam", at: new Date().toISOString() });
  L.add(d, { kind: "med", personId: mom.id, medId: pill.id, name: pill.name, status: "given", by: "Sam", at: new Date().toISOString() });
  I.set(d, mom.id, { allergies: "Penicillin (made up)", contacts: [{ name: "Alex", phone: "555-0100" }] });
  d.ice[mom.id].updatedAt = new Date().toISOString();
  const pk = Y.pack(d, mom.id, { by: "Sam" });
  const parts = await Y.encode(pk, { word: "Tulip", partChars: 120 });
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => Y.parsePart(p)));
  const col = Y.collector();
  let st;
  for (const p of parts.slice().reverse()) st = col.add(p);
  assert.ok(st.done && st.locked);
  await assert.rejects(col.finish(), (e) => e.needWord);
  await assert.rejects(col.finish("wrong"), (e) => e.needWord);
  const got = await col.finish(" tulip "); // the word isn't fussy about case or spaces
  assert.equal(got.person.name, "Grandma Testa");

  const other = C.blank();
  const res = Y.merge(other, got);
  assert.equal(res.personId, mom.id);
  assert.equal(other.entries.length, 2);
  assert.equal(other.meds.length, 2);
  assert.equal(I.get(other, mom.id).allergies, "Penicillin (made up)");
  // Merging the same thing twice adds nothing.
  const again = Y.merge(other, got);
  assert.equal(again.added + again.updated, 0);
});

test("sync: newer change wins, deletes travel, and people join by name", async () => {
  const a = family();
  const b = C.blank();
  const bMom = C.addPerson(b, "grandma testa");
  L.add(b, { kind: "note", personId: bMom.id, text: "Written on phone B", at: new Date().toISOString() });
  const pk = Y.pack(a.d, a.mom.id, {});
  const m = Y.matchPerson(b, pk);
  assert.equal(m.exact, null);
  assert.equal(m.byName.id, bMom.id);
  Y.merge(b, pk, bMom.id);
  assert.equal(b.people.length, 1);
  assert.equal(b.people[0].id, a.mom.id);
  assert.equal(b.entries[0].personId, a.mom.id);

  // B edits the note, A deletes a medicine; both hand off.
  const note = b.entries[0];
  L.update(b, note.id, { text: "Edited on B" });
  a.d.meds = a.d.meds.filter((x) => x.id !== a.prn.id);
  C.markDeleted(a.d, a.prn.id);
  Y.merge(b, Y.pack(a.d, a.mom.id, {}));
  assert.equal(b.meds.length, 1);
  Y.merge(a.d, Y.pack(b, a.mom.id, {}));
  assert.equal(a.d.entries.find((x) => x.id === note.id).text, "Edited on B");
  assert.ok(!a.d.meds.some((x) => x.id === a.prn.id), "a deleted medicine doesn't come back");
});

test("sync: something brought back from Recently deleted wins over its delete on the other phones", () => {
  const a = family();
  const n = L.add(a.d, { kind: "note", personId: a.mom.id, text: "Brought back later", at: new Date(Date.now() - 3600000).toISOString() });
  const b = C.blank();
  Y.merge(b, Y.pack(a.d, a.mom.id, {}));
  const stale = Y.pack(b, a.mom.id, {}); // B's hand-off from before the delete
  // A deletes the note (a minute ago); B hears about it.
  a.d.entries = a.d.entries.filter((x) => x.id !== n.id);
  C.markDeleted(a.d, n.id);
  a.d.deleted[a.d.deleted.length - 1].at = new Date(Date.now() - 60000).toISOString();
  Y.merge(b, Y.pack(a.d, a.mom.id, {}));
  assert.ok(!b.entries.some((x) => x.id === n.id), "the delete reached B");
  assert.ok(C.isDeleted(b, n.id));
  // A's old copy from before the delete never brings it back.
  Y.merge(a.d, stale);
  assert.ok(!a.d.entries.some((x) => x.id === n.id), "an older copy doesn't undo the delete");
  // A brings it back from Recently deleted: a new updatedAt, and A's own delete note goes.
  a.d.entries.push(Object.assign(JSON.parse(JSON.stringify(n)), { updatedAt: new Date().toISOString() }));
  a.d.deleted = a.d.deleted.filter((z) => z.id !== n.id);
  const pk = Y.pack(a.d, a.mom.id, {});
  assert.ok(!pk.deleted.some((z) => z.id === n.id), "the old delete doesn't travel");
  Y.merge(b, pk);
  assert.ok(b.entries.some((x) => x.id === n.id), "B gets it back, over its own delete");
  assert.ok(!C.isDeleted(b, n.id), "and B forgets that delete");
  // A third phone that heard about the delete from B long ago gets it too, and B's hand-off back to A keeps it.
  const c = C.blank();
  Y.merge(c, Y.pack(b, a.mom.id, {}));
  assert.ok(c.entries.some((x) => x.id === n.id));
  Y.merge(a.d, Y.pack(b, a.mom.id, {}));
  assert.equal(a.d.entries.filter((x) => x.id === n.id).length, 1);
  assert.ok(!C.isDeleted(a.d, n.id));
});

test("sync: refuses things that aren't hand-offs", () => {
  assert.throws(() => Y.fromFile("not json"), /isn't a hand-off/);
  assert.throws(() => Y.fromFile(JSON.stringify({ t: "victis-care-backup" })), /isn't a hand-off/);
  assert.throws(() => Y.check({ t: Y.KIND, v: 9, person: { id: "x" } }), /newer/);
  assert.equal(Y.parsePart("https://example.com"), null);
  assert.equal(Y.parsePart("VCL1:ab:3:2:z:abc"), null);
  const col = Y.collector();
  assert.ok(col.add("hello").notOurs);
  col.add("VCL1:aaaa:1:2:j:abc");
  assert.ok(col.add("VCL1:bbbb:1:2:j:abc").otherHandoff);
});

test("sync: a bad entry inside a hand-off is skipped, not fatal", () => {
  const { d, mom } = family();
  const pk = Y.pack(d, mom.id, {});
  pk.entries.push({ id: "bad1", kind: "symptom", at: "not a date" }, { kind: "note" }, "junk", { id: "ok1", kind: "note", text: "Fine", at: new Date().toISOString() });
  pk.meds.push({ id: "m-bad", name: "" });
  const res = Y.merge(C.blank(), pk);
  assert.equal(res.skipped, 4);
  assert.equal(res.added, 3); // two medicines and the good note
});

test("qr: a code drawn is a code read back", () => {
  const text = "VCL1:0123abcd:1:1:z:" + "A1b2C3d4_-".repeat(40);
  const q = globalThis.qrcode(0, "M");
  q.addData(text, "Byte");
  q.make();
  const n = q.getModuleCount(), scale = 4, quiet = 4, size = (n + quiet * 2) * scale;
  const px = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) {
    for (let y = 0; y < scale; y++) for (let x = 0; x < scale; x++) {
      const i = (((r + quiet) * scale + y) * size + (c + quiet) * scale + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = 0;
    }
  }
  assert.equal(Q.readPixels(px, size, size), text);
  const svg = Q.svg(text, 'Code <1> & "2"');
  assert.match(svg, /^<svg /);
  assert.ok(!/<1>/.test(svg));
});

test("handoff: the sheet flags what matters, and the text holds the About card", () => {
  const { d, mom, pill } = family();
  const now = new Date();
  const today = U.dayKey(now);
  const y = U.addDays(now, -1);
  y.setHours(8, 0, 0, 0);
  L.add(d, { kind: "med", personId: mom.id, medId: pill.id, name: pill.name, status: "refused", by: "Sam", at: y.toISOString() });
  L.add(d, { kind: "note", personId: mom.id, text: "Small fall in the kitchen, no injury", tag: "fall", important: true, by: "Sam", at: y.toISOString() });
  C.saveAppt(d, mom.id, { at: U.addDays(now, 2).toISOString(), with: "Dr. Sample", where: "12 Example St", why: "Checkup", ride: "Alex" });
  I.set(d, mom.id, { allergies: "Penicillin (made up)", doctor: "Dr. Sample", contacts: [{ name: "Alex", phone: "555-0100" }] });
  const h = H.build(d, mom.id, { from: U.dayKey(U.addDays(today, -6)), to: today, now, by: "Sam" });
  const att = H.attention(h);
  assert.ok(att.some((l) => /fall in the kitchen/.test(l)));
  assert.ok(att.some((l) => /refused 1 time/.test(l)));
  const full = H.text(h);
  assert.match(full, /Allergies: Penicillin/);
  assert.match(full, /Dr\. Sample/);
  assert.match(full, /12 Example St/);
  const page = H.html(h, { codes: [Q.svg("VCL1:aa:1:1:j:x")], locked: true });
  assert.match(page, /Needs attention/);
  assert.match(page, /ask for the word/);
  assert.doesNotMatch(page, /Shift write-up/); // none was written
});

test("handoff: what's typed can't break the printed page", () => {
  const { d, mom } = family();
  L.add(d, { kind: "note", personId: mom.id, text: "<img src=x onerror=alert(1)>", at: new Date().toISOString() });
  C.renamePerson(d, mom.id, "<b>Mom</b>");
  const today = U.dayKey(new Date());
  const page = H.html(H.build(d, mom.id, { from: today, to: today }), {});
  assert.ok(!page.includes("<img"));
  assert.ok(!page.includes("<b>Mom"));
});

// ---- The shift write-up: fill in the blanks, and the app writes it out. Made-up people and notes only. ------------

/** A made-up shift: the morning dose given, the 2 PM dose refused, a mood and a symptom logged, tagged notes. */
function shift() {
  const f = family();
  const { d, mom, pill, prn } = f;
  const day = "2026-12-07";
  const now = local(day, 18, 10);
  const c2 = C.saveMed(d, mom.id, { name: "Samplex", dose: "2 mg", times: ["14:00"] });
  c2.updatedAt = local("2026-12-01", 9).toISOString();
  pill.updatedAt = prn.updatedAt = c2.updatedAt;
  L.add(d, { kind: "med", personId: mom.id, medId: pill.id, name: pill.name, dose: pill.dose, status: "given", by: "Sam", at: local(day, 8, 2).toISOString() });
  L.add(d, { kind: "med", personId: mom.id, medId: c2.id, name: c2.name, dose: c2.dose, status: "refused", by: "Sam", at: local(day, 14, 0).toISOString() });
  L.add(d, { kind: "med", personId: mom.id, medId: prn.id, name: prn.name, dose: prn.dose, status: "given", by: "Sam", at: local(day, 15, 10).toISOString() });
  L.add(d, { kind: "mood", personId: mom.id, mood: 4, at: local(day, 14, 5).toISOString() });
  L.add(d, { kind: "symptom", personId: mom.id, name: "Knee ache", severity: 6, at: local(day, 15, 0).toISOString() });
  L.add(d, { kind: "note", personId: mom.id, text: "Ate half a sandwich at lunch", tag: "eating", at: local(day, 13, 0).toISOString() });
  L.add(d, { kind: "note", personId: mom.id, text: "Seemed unsteady getting up from the chair", important: true, at: local(day, 16, 0).toISOString() });
  L.add(d, { kind: "note", personId: mom.id, text: "Yesterday's note", tag: "sleep", at: local("2026-12-06", 21, 0).toISOString() });
  L.add(d, { kind: "question", personId: mom.id, text: "Is the knee ache worth an X-ray?", at: local(day, 15, 5).toISOString() });
  C.saveAppt(d, mom.id, { at: local("2026-12-09", 14).toISOString(), with: "Eye clinic", why: "Checkup" });
  return Object.assign(f, { c2, now, day });
}

test("writeup: prefill takes this shift's doses, what's due next, mood, symptoms and notes from the log", () => {
  const { d, mom, now } = shift();
  const p = W.prefill(d, mom.id, { now });
  assert.deepEqual(p.meds.split("\n"), [
    "Examplol 5 mg was given at 8:02 AM by Sam.",
    "Grandma Testa refused Samplex 2 mg at 2:00 PM (marked by Sam).",
    "Painaway 1 tablet was given at 3:10 PM by Sam.",
  ]);
  assert.match(p.next, /^Examplol 5 mg is due next at 8:00 PM today\.$/m);
  assert.match(p.next, /^Samplex 2 mg is due next at 2:00 PM tomorrow\.$/m);
  assert.match(p.next, /Painaway 1 tablet is given only when needed, at least 4 hours apart\. It was last given at 3:10 PM\./);
  assert.match(p.next, /Appointment Wed, Dec 9 at 2:00 PM with Eye clinic \(Checkup\)\./);
  assert.equal(p.moodNote, "Mood was logged as Good at 2:05 PM.");
  assert.equal(p.painNote, "Knee ache was logged at 6 out of 10 at 3:00 PM.");
  assert.equal(p.eatNote, "1:00 PM: Ate half a sandwich at lunch");
  assert.match(p.watch, /4:00 PM: Seemed unsteady getting up from the chair/);
  assert.match(p.watch, /1 question is waiting for the next appointment\./);
  assert.equal(p.sleepNote, undefined, "yesterday's note is from before this shift");
  assert.equal(p.changed, undefined, "the medicine list didn't change this shift");
  // A hand-off received at noon starts the shift there: the morning dose was the last person's.
  C.recordHandoff(d, { personId: mom.id, dir: "got", at: local("2026-12-07", 12, 0).toISOString(), other: "Alex" });
  assert.ok(!/8:02 AM/.test(W.prefill(d, mom.id, { now }).meds));
  // A dose more than an hour late, with nothing marked, is said plainly.
  const late = W.prefill(d, mom.id, { now: local("2026-12-07", 21, 30) });
  assert.match(late.meds, /Examplol 5 mg was due at 8:00 PM and isn't marked given\./);
});

test("writeup: a full write-up reads as plain sentences, in form order, with the person's name and no he or she", () => {
  const { d, mom, now } = shift();
  const p = W.prefill(d, mom.id, { now });
  const fields = Object.assign({}, p, {
    overall: "good", eat: "some", drink: "well", sleep: "broken", mood: "good", bathroom: "ok", pain: "some",
    overallNote: "a quiet day, watched a film", eatNote: p.eatNote + "\nfinished the soup at dinner", sleepNote: "napped 1 to 2",
    bathroomNote: "", changed: "the family called in the afternoon", todo: "call the pharmacy about the refill\nwater the plants", notes: "Remote is on the shelf!",
  });
  const w = W.save(d, mom.id, fields, "Sam");
  const out = W.lines(w, "Grandma Testa");
  assert.deepEqual(out.map((l) => l.label), ["How the day went", "Eating and drinking", "Sleep", "Mood", "Bathroom", "Pain or discomfort",
    "Medicines this shift", "Coming up", "What to watch for", "What changed", "For the next person to do", "Other notes"]);
  const by = Object.fromEntries(out.map((l) => [l.id, l.text]));
  assert.equal(by.overall, "Overall, it was a good day for Grandma Testa. A quiet day, watched a film.");
  assert.equal(by.eating, "Grandma Testa ate some of the food offered. Grandma Testa drank plenty. 1:00 PM: Ate half a sandwich at lunch. Finished the soup at dinner.");
  assert.equal(by.sleep, "Grandma Testa slept on and off. Napped 1 to 2.");
  assert.equal(by.bathroom, "No bathroom problems were noticed.");
  assert.equal(by.pain, "Grandma Testa had some pain or discomfort. Knee ache was logged at 6 out of 10 at 3:00 PM.");
  assert.match(by.meds, /Grandma Testa refused Samplex 2 mg at 2:00 PM \(marked by Sam\)\./);
  assert.equal(by.todo, "Call the pharmacy about the refill. Water the plants.");
  assert.equal(by.notes, "Remote is on the shelf!");
  const t = W.text(w, "Grandma Testa", now);
  assert.match(t, /^Shift write-up for Grandma Testa, from Sam, Mon, Dec 7 /);
  assert.doesNotMatch(t, /\b(he|she|him|her|his|hers)\b/i);
  // It states only what was picked, typed or logged: none of the words that would decide or diagnose.
  assert.doesNotMatch(t, /should (take|give|stop|increase|decrease)|diagnos|caused by|because of|probably|may be due/i);
});

test("writeup: empty blanks are left out cleanly, and an empty form isn't saved", () => {
  const { d, mom } = family();
  assert.throws(() => W.save(d, mom.id, { overallNote: "  \n ", eat: "not-a-choice" }, "Sam"), /at least one blank/);
  const w = W.save(d, mom.id, { sleep: "well", watch: "\n  keep the hallway light on \n\n" }, "Sam");
  assert.deepEqual(Object.keys(w.f).sort(), ["sleep", "watch"]);
  const out = W.lines(w, "Grandma Testa");
  assert.deepEqual(out, [
    { id: "sleep", label: "Sleep", text: "Grandma Testa slept well." },
    { id: "watch", label: "What to watch for", text: "Keep the hallway light on." },
  ]);
  assert.equal(W.text(w, "Grandma Testa").split("\n").length, 3);
  assert.doesNotMatch(W.html(w, "Grandma Testa"), /Eating|Mood|undefined/);
  // Changing it keeps the same id; an unknown choice is dropped.
  const w2 = W.save(d, mom.id, { sleep: "nope", watch: "Changed" }, "Sam", w.id);
  assert.equal(w2.id, w.id);
  assert.deepEqual(w2.f, { watch: "Changed" });
  assert.equal(d.writeups.length, 1);
});

test("writeup: goes on the printed sheet and the copied text, escaped", () => {
  const { d, mom } = family();
  C.renamePerson(d, mom.id, "<b>Mom</b>");
  W.save(d, mom.id, { overall: "hard", notes: "<img src=x onerror=alert(1)>" }, "Sam");
  const today = U.dayKey(new Date());
  const h = H.build(d, mom.id, { from: today, to: today, by: "Sam" });
  assert.ok(h.writeup);
  const page = H.html(h, {});
  assert.match(page, /Shift write-up/);
  assert.match(page, /Overall, it was a hard day for &lt;b&gt;Mom&lt;\/b&gt;\./);
  assert.ok(!page.includes("<img") && !page.includes("<b>Mom"));
  assert.match(H.text(h), /Shift write-up for <b>Mom<\/b>, from Sam/);
  // A write-up from before the hand-off's period stays off the sheet.
  d.writeups[0].at = U.addDays(new Date(), -3).toISOString();
  assert.equal(H.build(d, mom.id, { from: today, to: today }).writeup, null);
});

test("writeup: travels in a hand-off (codes, locked), merges by id, and its delete travels too", async () => {
  const { d, mom, now } = shift();
  const w = W.save(d, mom.id, Object.assign(W.prefill(d, mom.id, { now }), { overall: "okay", todo: "Refill the water jug" }), "Sam");
  const pk = Y.pack(d, mom.id, { by: "Sam" });
  assert.equal(pk.v, 1, "same format version");
  assert.equal(pk.writeups.length, 1);
  const parts = await Y.encode(pk, { word: "Tulip" });
  assert.ok(parts.every((t) => t.startsWith("VCL1:")), "same code format");
  const col = Y.collector();
  parts.forEach((t) => col.add(t));
  const got = await col.finish("tulip");
  assert.equal(Y.describe(got).writeups, 1);
  const other = C.blank();
  const res = Y.merge(other, got);
  assert.equal(other.writeups.length, 1);
  assert.equal(other.writeups[0].personId, mom.id);
  assert.deepEqual(W.lines(other.writeups[0], "Grandma Testa"), W.lines(w, "Grandma Testa"));
  assert.ok(res.added >= 1);
  // Changed on the first phone: the newer change wins on the second.
  other.writeups[0].updatedAt = new Date(Date.now() - 60000).toISOString(); // the second phone's copy is older
  W.save(d, mom.id, { overall: "good" }, "Sam", w.id);
  Y.merge(other, Y.pack(d, mom.id, {}));
  assert.deepEqual(other.writeups[0].f, { overall: "good" });
  // Deleted on the first phone: deleted on the second, and not brought back.
  d.writeups = [];
  C.markDeleted(d, w.id);
  const r2 = Y.merge(other, Y.pack(d, mom.id, {}));
  assert.equal(other.writeups.length, 0);
  assert.equal(r2.removed, 1);
  // A broken write-up inside a hand-off is skipped, not fatal.
  const pk3 = Y.pack(d, mom.id, {});
  pk3.writeups = [{ id: "bad", at: "not a date", f: { overall: "good" } }, { id: "empty", at: now.toISOString(), f: {} }, "junk"];
  assert.equal(Y.merge(C.blank(), pk3).skipped, 3);
});

test("writeup: an older hand-off (no write-ups) still merges, and older data opens", () => {
  const { d, mom } = family();
  const phoneB = JSON.parse(JSON.stringify(d));
  W.save(phoneB, mom.id, { overall: "good" }, "Alex");
  L.add(d, { kind: "note", personId: mom.id, text: "Written on the older phone", at: new Date().toISOString() });
  // What the version before write-ups sent: no writeups list at all.
  const oldPk = Y.pack(d, mom.id, {});
  delete oldPk.writeups;
  const res = Y.merge(phoneB, JSON.parse(JSON.stringify(oldPk)));
  assert.equal(res.added, 1);
  assert.equal(phoneB.writeups.length, 1, "this phone's write-up is kept");
  W.save(d, mom.id, { overall: "good" }, "Sam");
  // An older phone's saved data, with no writeups list, opens and takes a write-up.
  const old = C.blank();
  delete old.writeups;
  old.settings = { myName: "Sam", aiKey: "vk_made_up", balance: 10 };
  old.aiNotes = { x: { text: "old" } };
  const fixed = St.normalize(JSON.parse(JSON.stringify(old)), C.blank);
  assert.deepEqual(fixed.writeups, []);
  assert.deepEqual(fixed.settings, { myName: "Sam" });
  assert.ok(!("aiNotes" in fixed));
  const p = C.addPerson(fixed, "Pat Example");
  W.save(fixed, p.id, { mood: "low" }, "Sam");
  assert.equal(W.latest(fixed, p.id).f.mood, "low");
  // Merging into data with no writeups list (an older copy) works too.
  const bare = C.blank();
  delete bare.writeups;
  Y.merge(bare, Y.pack(d, mom.id, {}));
  assert.equal(bare.writeups.length, 1);
  // Removing a person removes their write-ups.
  C.removePerson(d, mom.id);
  assert.equal(d.writeups.length, 0);
});

test("no network but Report a bug: nothing else in the app calls fetch, XHR, beacons, sockets or a server", () => {
  const fs = require("node:fs");
  const root = path.join(__dirname, "..");
  // The Report a bug kit (an unchanged copy of the shared kit) is the one thing that goes online, and only to the bug intake.
  const kit = fs.readFileSync(path.join(root, "js", "victis-report-bug.js"), "utf8");
  assert.deepEqual([...new Set(kit.match(/https?:\/\/[a-z0-9.-]+/gi))], ["https://bugs.victis.systems"]);
  const files = ["index.html", ...fs.readdirSync(path.join(root, "js")).filter((f) => f.endsWith(".js") && f !== "victis-report-bug.js").map((f) => "js/" + f),
    ...fs.readdirSync(path.join(root, "js", "core")).map((f) => "js/core/" + f)];
  const bad = /\bfetch\s*\(|XMLHttpRequest|sendBeacon|new\s+WebSocket|EventSource|importScripts|https?:\/\/(?!www\.w3\.org\/2000\/svg|www\.youtube\.com\/results|dollardonationclub\.com\/|github\.com\/victis-systems\/|bugs\.victis\.systems"|victis\.systems")/;
  for (const f of files) {
    const lines = fs.readFileSync(path.join(root, f), "utf8").split("\n");
    lines.forEach((l, i) => assert.ok(!bad.test(l), f + ":" + (i + 1) + " " + l.trim().slice(0, 100)));
  }
  assert.ok(!fs.existsSync(path.join(root, "js", "core", "brain.js")), "the AI block is gone");
  // The Android helper's one fetch reads a blob: the app made on the phone, never the internet.
  const android = fs.readFileSync(path.join(root, "android-app", "web-extra", "victis-android.js"), "utf8");
  const calls = android.split("\n").filter((l) => /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket/.test(l));
  assert.deepEqual(calls.map((l) => l.trim()), ["fetch(href).then(function (r) { return r.blob(); })"]);
  assert.match(android, /if \(href\.indexOf\("blob:"\) === 0\) \{\s*blob = blobs\.get\(href\) \|\| null;\s*if \(!blob\) \{\s*fetch\(href\)/);
  // Internet only for Report a bug, and no native HTTP.
  const manifest = fs.readFileSync(path.join(root, "android-app", "android", "app", "src", "main", "AndroidManifest.xml"), "utf8");
  assert.match(manifest.replace(/<!--[\s\S]*?-->/g, ""), /<uses-permission android:name="android\.permission\.INTERNET" \/>/);
  assert.match(manifest, /only to send a bug report/);
  assert.match(fs.readFileSync(path.join(root, "android-app", "allowed-permissions.txt"), "utf8"), /^android\.permission\.INTERNET\r?$/m);
  assert.ok(!("CapacitorHttp" in (JSON.parse(fs.readFileSync(path.join(root, "android-app", "capacitor.config.json"), "utf8")).plugins || {})));
  // The page may reach only itself and the bug intake.
  assert.match(fs.readFileSync(path.join(root, "index.html"), "utf8"), /Content-Security-Policy" content="connect-src 'self' blob: data: https:\/\/bugs\.victis\.systems"/);
});
