// Unit tests for Caregiver Life's part of the core: people, medicine schedules, doses, appointments, hand-offs and the
// QR codes. Run with `npm test`. No network, no browser. Every name and note here is made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

globalThis.qrcode = require(path.join(__dirname, "..", "lib", "qrcode.js"));
globalThis.jsQR = require(path.join(__dirname, "..", "lib", "jsQR.js"));
if (globalThis.jsQR && globalThis.jsQR.default) globalThis.jsQR = globalThis.jsQR.default;
for (const f of ["util", "store", "log", "summary", "ice", "brain", "care", "sync", "handoff", "qr"]) require(path.join(__dirname, "..", "js", "core", f + ".js"));
const VC = globalThis.VictisCare;
const { util: U, store: St, log: L, ice: I, care: C, sync: Y, handoff: H, qr: Q } = VC;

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

test("handoff: the sheet flags what matters, and the AI text has no names", () => {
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
  const att = H.attention(h, false);
  assert.ok(att.some((l) => /fall in the kitchen/.test(l)));
  assert.ok(att.some((l) => /refused 1 time/.test(l)));
  const full = H.text(h);
  assert.match(full, /Allergies: Penicillin/);
  assert.match(full, /Dr\. Sample/);
  const anon = H.text(h, { anonymous: true });
  for (const name of ["Grandma", "Testa", "Sam", "Alex", "Sample", "Example St", "555-0100", "Penicillin"]) assert.ok(!anon.includes(name), name + " must not be sent");
  assert.match(anon, /a doctor or clinic/);
  const page = H.html(h, { codes: [Q.svg("VCL1:aa:1:1:j:x")], locked: true });
  assert.match(page, /Needs attention/);
  assert.match(page, /ask for the word/);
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
