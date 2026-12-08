// Browser tests for Delete protection (js/victis-delete-guard.js, the shared _kits/delete-guard kit): the optional
// delete PIN asked before anything is deleted, and Recently deleted, which keeps what's deleted for 30 days on this
// phone. Derek, 2026-12-08: "Add it to all apps". Made-up people and notes only.
const { test, expect } = require("@playwright/test");

const KEY = "victis-caregiver-life";
const TRASH = "victis-delete-guard.victis-caregiver-life.trash";

async function start(page, me = "Sam", who = "Grandma Example") {
  await page.locator("#w-me").fill(me);
  await page.locator("#w-person").fill(who);
  await page.locator('[data-welcome="start"]').click();
  await expect(page.locator("nav")).toBeVisible();
}
async function addNote(page, text) {
  await page.locator('nav [data-tab="today"]').click();
  await page.locator('[data-add="note"]').click();
  await page.locator("#s-text").fill(text);
  await page.locator('[data-act="save-sheet"]').click();
}
async function openNote(page, text) {
  await page.locator('nav [data-tab="log"]').click();
  await page.locator(".entry", { hasText: text }).click();
}
async function setPin(page, pin) {
  await page.locator('nav [data-tab="more"]').click();
  await page.locator('[data-act="guard-settings"]').click();
  const s = page.locator('.vdg-back[data-vdg="settings"]');
  await s.getByRole("button", { name: "Set a PIN" }).click();
  const set = page.locator('.vdg-back[data-vdg="set-pin"]');
  await set.locator("input").nth(0).fill(pin);
  await set.locator("input").nth(1).fill(pin);
  await set.getByRole("button", { name: "Save the PIN" }).click();
  await expect(set).toHaveCount(0);
  await expect(s).toContainText("On. It's asked before anything is deleted.");
  await s.getByRole("button", { name: "Close" }).click();
}
const pinSheet = (page) => page.locator('.vdg-back[data-vdg="pin"]');
async function typePin(page, pin, button = "Delete") {
  await pinSheet(page).locator("input").fill(pin);
  await pinSheet(page).getByRole("button", { name: button }).click();
}
async function openTrash(page) {
  await page.locator('nav [data-tab="more"]').click();
  await page.locator('[data-act="guard-trash"]').click();
  return page.locator('.vdg-back[data-vdg="trash"]');
}
const stored = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);

test.beforeEach(async ({ page, context, baseURL }) => {
  page.blocked = [];
  page.errors = [];
  const origin = new URL(baseURL).origin;
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(origin) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    page.blocked.push(url);
    return route.abort("blockedbyclient");
  });
  page.on("pageerror", (err) => page.errors.push(err.message));
  page.on("dialog", (d) => d.accept());
  await page.goto("/index.html");
  await start(page);
});

test.afterEach(async ({ page }) => {
  expect(page.errors, "page errors").toEqual([]);
  expect(page.blocked, "requests to the internet").toEqual([]);
});

test("More has Delete protection; with a PIN, a wrong PIN deletes nothing and the right one deletes", async ({ page }) => {
  await addNote(page, "Ate a full breakfast");
  await page.locator('nav [data-tab="more"]').click();
  await expect(page.locator("#guard-card")).toContainText("Delete PIN is off.");
  await expect(page.locator("#guard-card")).toContainText("An optional PIN before anything is deleted, and Recently deleted keeps what you delete for 30 days, on this phone only.");
  await setPin(page, "2580");
  await expect(page.locator("#guard-card")).toContainText("Delete PIN is on.");
  expect(await page.evaluate(() => localStorage.getItem("victis-delete-guard.victis-caregiver-life.pin"))).not.toContain("2580");

  await openNote(page, "Ate a full breakfast");
  await page.locator('[data-act="delete-sheet"]').click();
  await expect(pinSheet(page)).toContainText("To delete this note, enter the delete PIN.");
  await typePin(page, "1111");
  await expect(pinSheet(page)).toContainText("That PIN isn't right.");
  await pinSheet(page).getByRole("button", { name: "Cancel" }).click();
  await page.locator('[data-act="close-sheet-btn"]').first().click();
  await expect(page.locator(".entry", { hasText: "Ate a full breakfast" })).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), TRASH)).toBeNull();

  await page.locator(".entry", { hasText: "Ate a full breakfast" }).click();
  await page.locator('[data-act="delete-sheet"]').click();
  await typePin(page, "2580");
  await expect(page.locator(".entry", { hasText: "Ate a full breakfast" })).toHaveCount(0);
  const trash = await openTrash(page);
  await expect(trash).toContainText("Note: Ate a full breakfast (Grandma Example,");
  await expect(trash).toContainText("Deleted today, kept until");
});

test("a deleted note comes back from Recently deleted with a fresh change time, so the next hand-off carries it", async ({ page }) => {
  await addNote(page, "Walked to the mailbox");
  const before = (await stored(page)).entries[0];
  await page.waitForTimeout(20);
  await openNote(page, "Walked to the mailbox");
  await page.locator('[data-act="delete-sheet"]').click(); // no PIN set: straight through, as before
  await expect(page.locator(".entry", { hasText: "Walked to the mailbox" })).toHaveCount(0);
  expect((await stored(page)).deleted.map((z) => z.id)).toContain(before.id);
  const trash = await openTrash(page);
  await trash.getByRole("button", { name: /^Bring back Note: Walked to the mailbox/ }).click();
  await expect(trash).toContainText("Brought back: Note: Walked to the mailbox");
  await expect(trash).toContainText("Nothing here.");
  await trash.getByRole("button", { name: "Close" }).click();
  const d = await stored(page);
  const back = d.entries.find((x) => x.id === before.id);
  expect(back.text).toBe("Walked to the mailbox");
  expect(new Date(back.updatedAt).getTime()).toBeGreaterThan(new Date(d.deleted.length ? 0 : before.updatedAt).getTime());
  expect(d.deleted.map((z) => z.id)).not.toContain(before.id);
  await page.locator('nav [data-tab="log"]').click();
  await expect(page.locator(".entry", { hasText: "Walked to the mailbox" })).toBeVisible();
});

test("Undo on a single delete still works, and leaves no stray copy in Recently deleted", async ({ page }) => {
  await addNote(page, "Took a short nap");
  await openNote(page, "Took a short nap");
  await page.locator('[data-act="delete-sheet"]').click();
  expect(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), TRASH)).length).toBe(1);
  await page.locator("#toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".entry", { hasText: "Took a short nap" })).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), TRASH)).toBeNull();
});

test("appointments and shift write-ups go to Recently deleted and come back", async ({ page }) => {
  await page.locator('[data-add="appt"]').click();
  await page.locator("#s-at").fill("2030-01-15T10:30");
  await page.locator("#s-with").fill("Dr. Example");
  await page.locator('[data-act="save-sheet"]').click();
  await page.locator('[data-act="writeup-open"]').click();
  await page.locator('[data-wchoice="overall:good"]').click();
  await page.locator('[data-act="writeup-save"]').click();
  await page.locator('nav [data-tab="today"]').click();
  await page.locator('nav [data-tab="log"]').click();
  await page.locator('[data-filter="appt"]').click();
  await page.getByText("Dr. Example").first().click();
  await page.locator('[data-act="delete-sheet"]').click();
  await page.locator('nav [data-tab="handoff"]').click();
  await page.locator('[data-act="writeup-edit"]').click();
  await page.locator('[data-act="writeup-delete"]').click();
  let d = await stored(page);
  expect(d.visits.length).toBe(0);
  expect(d.writeups.length).toBe(0);
  const trash = await openTrash(page);
  await expect(trash).toContainText("Appointment: Dr. Example (Grandma Example,");
  await expect(trash).toContainText("Shift write-up (Grandma Example,");
  await trash.getByRole("button", { name: /^Bring back Appointment/ }).click();
  await expect(trash).toContainText("Brought back: Appointment");
  await trash.getByRole("button", { name: /^Bring back Shift write-up/ }).click();
  await expect(trash).toContainText("Brought back: Shift write-up");
  d = await stored(page);
  expect(d.visits.map((v) => v.with)).toEqual(["Dr. Example"]);
  expect(d.writeups.length).toBe(1);
  expect(d.deleted.length).toBe(0);
});

test("removing a person: the PIN first, the undo copy as before, and Recently deleted brings them back", async ({ page }) => {
  await addNote(page, "Slept through the night");
  await setPin(page, "4321");
  await page.locator('[data-act="person-remove"]').click();
  await page.locator('[data-act="confirm-yes"]').click();
  await expect(pinSheet(page)).toContainText("To delete Grandma Example and everything written about them");
  await pinSheet(page).getByRole("button", { name: "Cancel" }).click();
  expect((await stored(page)).people.length).toBe(1);
  await page.locator('[data-act="person-remove"]').click();
  await page.locator('[data-act="confirm-yes"]').click();
  await typePin(page, "4321");
  await expect(page.locator("#undo-card")).toContainText("Grandma Example and everything written about them");
  expect((await stored(page)).people.length).toBe(0);
  const trash = await openTrash(page);
  await trash.getByRole("button", { name: /^Bring back Grandma Example/ }).click();
  await expect(trash).toContainText("Brought back: Grandma Example");
  await trash.getByRole("button", { name: "Close" }).click();
  await page.locator('nav [data-tab="log"]').click();
  await expect(page.locator(".entry", { hasText: "Slept through the night" })).toBeVisible();
});

test("Delete everything asks the PIN after the app's own question, and all of it comes back from Recently deleted", async ({ page }) => {
  await addNote(page, "Liked the soup");
  await setPin(page, "8642");
  await page.locator('[data-act="wipe"]').click();
  await page.locator('[data-act="confirm-yes"]').click();
  await expect(pinSheet(page)).toContainText("To delete everything in Caregiver Life");
  await typePin(page, "8642");
  await expect(page.getByRole("heading", { name: "Welcome to Caregiver Life" })).toBeVisible();
  await page.locator('[data-welcome="receive"]').click(); // in without adding anyone
  const trash = await openTrash(page);
  await trash.getByRole("button", { name: /^Bring back Everything in the app/ }).click();
  await expect(trash).toContainText("Brought back: Everything in the app");
  await trash.getByRole("button", { name: "Close" }).click();
  await page.locator('nav [data-tab="log"]').click();
  await expect(page.locator(".entry", { hasText: "Liked the soup" })).toBeVisible();
  const d = await stored(page);
  expect(d.people.map((p) => p.name)).toEqual(["Grandma Example"]);
  expect(d.settings.myName).toBe("Sam");
});

test("clearing the undo copy and restoring a backup over the log ask the PIN too", async ({ page }) => {
  await addNote(page, "Before the backup");
  await page.locator('nav [data-tab="more"]').click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator('[data-act="export"]').click()]);
  const backup = require("fs").readFileSync(await dl.path(), "utf8");
  await addNote(page, "After the backup");
  await setPin(page, "1357");
  await page.locator("#f-import").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(backup) });
  await expect(pinSheet(page)).toContainText("what's on this phone now (the backup replaces it)");
  await pinSheet(page).getByRole("button", { name: "Cancel" }).click();
  expect((await stored(page)).entries.map((x) => x.text)).toContain("After the backup");
  await page.locator("#f-import").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(backup) });
  await typePin(page, "1357", "Restore");
  await expect(page.getByText("Restored.")).toBeVisible();
  expect((await stored(page)).entries.map((x) => x.text)).not.toContain("After the backup");
  // What was there before comes back from Recently deleted, next to what the backup brought.
  const trash = await openTrash(page);
  await trash.getByRole("button", { name: /^Bring back What was here before restoring a backup/ }).click();
  await expect(trash).toContainText("Brought back:");
  await trash.getByRole("button", { name: "Close" }).click();
  expect((await stored(page)).entries.map((x) => x.text).sort()).toEqual(["After the backup", "Before the backup"]);
  // Clearing the undo copy: the PIN, then cleared.
  await page.locator('nav [data-tab="more"]').click();
  await page.locator('[data-act="undo-clear"]').click();
  await page.locator('[data-act="confirm-yes"]').click();
  await expect(pinSheet(page)).toContainText("To delete the undo copy");
  await typePin(page, "1357");
  await expect(page.locator("#undo-card")).toHaveCount(0);
});

test("when Recently deleted can't keep a copy (phone full), nothing is deleted", async ({ page }) => {
  await addNote(page, "Must not be lost");
  await openNote(page, "Must not be lost");
  await page.evaluate(() => {
    let i = 0, size = 1 << 20;
    while (size >= 256) { try { localStorage.setItem("junk" + i++, "x".repeat(size)); } catch (e) { size >>= 1; } }
  });
  await page.locator('[data-act="delete-sheet"]').click();
  await expect(page.locator("#toast")).toContainText("nothing was deleted");
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("junk")).forEach((k) => localStorage.removeItem(k)));
  await page.locator('[data-act="close-sheet-btn"]').first().click();
  await expect(page.locator(".entry", { hasText: "Must not be lost" })).toBeVisible();
  expect((await stored(page)).entries.map((x) => x.text)).toContain("Must not be lost");
});

test("Back closes the PIN sheet first, and inside Victis Dev the row is there but Delete everything isn't", async ({ page }) => {
  await addNote(page, "Back button note");
  await setPin(page, "2468");
  await openNote(page, "Back button note");
  await page.locator('[data-act="delete-sheet"]').click();
  await expect(pinSheet(page)).toBeVisible();
  expect(await page.evaluate(() => window.caregiverBack())).toBe(true);
  await expect(pinSheet(page)).toHaveCount(0);
  await expect(page.locator(".sheet")).toBeVisible(); // the note's own sheet is still there
  await page.keyboard.press("Escape");
  await page.evaluate(() => { window.__victisDevTab = true; });
  await page.locator('nav [data-tab="today"]').click();
  await page.locator('nav [data-tab="more"]').click();
  await expect(page.locator("#guard-card")).toBeVisible();
  await expect(page.locator('[data-act="wipe"]')).toHaveCount(0);
  await page.locator('nav [data-tab="log"]').click();
  await expect(page.locator(".entry", { hasText: "Back button note" })).toBeVisible();
});

test("what a hand-off deletes goes to Recently deleted on the phone receiving it, and can come back", async ({ page, browser, baseURL }) => {
  await addNote(page, "Handed over then deleted");
  const handoffFile = async () => {
    await page.locator('nav [data-tab="handoff"]').click();
    await page.locator('[data-range="all"]').click();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.locator('[data-act="file-save"]').click()]);
    return require("fs").readFileSync(await dl.path(), "utf8");
  };
  const first = await handoffFile();
  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await other.route("**/*", (route) => (route.request().url().startsWith(new URL(baseURL).origin) ? route.continue() : route.abort("blockedbyclient")));
  const p2 = await other.newPage();
  const errs2 = [];
  p2.on("pageerror", (e) => errs2.push(e.message));
  await p2.goto(baseURL + "/index.html");
  await p2.locator('[data-welcome="receive"]').click();
  const receive = async (text) => {
    await p2.locator('nav [data-tab="handoff"]').click();
    await p2.locator('[data-ho="receive"]').click();
    await p2.locator("#f-handoff").setInputFiles({ name: "h.json", mimeType: "application/json", buffer: Buffer.from(text) });
    await p2.locator('[data-act="incoming-add"]').click();
  };
  await p2.locator("#f-handoff").setInputFiles({ name: "h.json", mimeType: "application/json", buffer: Buffer.from(first) });
  await p2.locator('[data-act="incoming-add"]').click();
  await p2.locator('nav [data-tab="log"]').click();
  await expect(p2.locator(".entry", { hasText: "Handed over then deleted" })).toBeVisible();

  await openNote(page, "Handed over then deleted");
  await page.locator('[data-act="delete-sheet"]').click();
  await receive(await handoffFile());
  await p2.locator('nav [data-tab="log"]').click();
  await expect(p2.locator(".entry", { hasText: "Handed over then deleted" })).toHaveCount(0);
  await p2.locator('nav [data-tab="more"]').click();
  await p2.locator('[data-act="guard-trash"]').click();
  const trash = p2.locator('.vdg-back[data-vdg="trash"]');
  await expect(trash).toContainText("What a hand-off from Sam deleted (1 thing)");
  await trash.getByRole("button", { name: /^Bring back What a hand-off/ }).click();
  await expect(trash).toContainText("Brought back:");
  await trash.getByRole("button", { name: "Close" }).click();
  await p2.locator('nav [data-tab="log"]').click();
  await expect(p2.locator(".entry", { hasText: "Handed over then deleted" })).toBeVisible();
  expect(errs2).toEqual([]);
  await other.close();
});
