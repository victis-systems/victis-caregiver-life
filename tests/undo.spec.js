// Browser tests for the undo copy: "Delete everything" and removing a person keep a copy on this phone for 30 days,
// a delete of one thing deletes only that thing, and inside Victis Dev (where every app shares one storage) there's
// no "Delete everything" at all. Made-up people and notes only.
const { test, expect } = require("@playwright/test");

const UNDO_KEY = "victis-caregiver-life.undo";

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
async function addMed(page, name) {
  await page.locator('nav [data-tab="more"]').click();
  await page.locator('[data-act="med-new"]').first().click();
  await page.locator("#s-name").fill(name);
  await page.locator("#s-dose").fill("10 mg");
  await page.locator("[data-time]").first().fill("08:00");
  await page.locator('[data-act="save-sheet"]').click();
}
async function wipe(page) {
  await page.locator('nav [data-tab="more"]').click();
  await page.locator('[data-act="wipe"]').click();
  await expect(page.locator("#sheet")).toContainText("kept on this phone for 30 days");
  await page.locator('[data-act="confirm-yes"]').click();
  await expect(page.getByRole("heading", { name: "Welcome to Caregiver Life" })).toBeVisible();
}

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

test("delete everything, then Undo brings it all back", async ({ page }) => {
  await addNote(page, "Ate a full breakfast");
  await addMed(page, "Sample Pill");
  await page.locator('nav [data-tab="today"]').click();
  await page.locator('[data-act="writeup-open"]').click();
  await page.locator('[data-wchoice="overall:good"]').click();
  await page.locator('[data-act="writeup-save"]').click();
  // Data saved by the version with the AI note still held its key: it's dropped when the app opens.
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem("victis-caregiver-life")); d.settings.aiKey = "vk_test_key"; localStorage.setItem("victis-caregiver-life", JSON.stringify(d)); });
  await page.reload();
  expect(await page.evaluate(() => localStorage.getItem("victis-caregiver-life"))).not.toContain("vk_test_key");
  await wipe(page);
  expect(await page.evaluate((k) => localStorage.getItem(k), UNDO_KEY)).not.toContain("vk_test_key");
  await page.locator("#toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("nav")).toBeVisible();
  await page.locator('nav [data-tab="log"]').click();
  await expect(page.locator(".entry", { hasText: "Ate a full breakfast" })).toBeVisible();
  await page.locator('nav [data-tab="today"]').click();
  await expect(page.locator(".dose", { hasText: "Sample Pill" })).toBeVisible();
  await expect(page.getByText("Grandma Example").first()).toBeVisible();
  await page.locator('nav [data-tab="handoff"]').click();
  await expect(page.locator("#writeup-card")).toContainText("Overall, it was a good day for Grandma Example.");
});

test("after delete everything, it can be brought back from the welcome screen, even after closing the app", async ({ page }) => {
  await addNote(page, "Slept through the night");
  await wipe(page);
  await page.reload();
  await expect(page.locator("#welcome-undo")).toContainText("Everything in the app");
  await page.locator('#welcome-undo [data-undo="0"]').click();
  await page.locator('[data-act="confirm-yes"]').click();
  await expect(page.locator("nav")).toBeVisible();
  await page.locator('nav [data-tab="log"]').click();
  await expect(page.locator(".entry", { hasText: "Slept through the night" })).toBeVisible();
});

test("removing a person keeps an undo copy under More, which can bring them back or be cleared", async ({ page }) => {
  await addNote(page, "Walked to the mailbox");
  await page.locator('nav [data-tab="more"]').click();
  await page.locator('[data-act="person-remove"]').click();
  await page.locator('[data-act="confirm-yes"]').click();
  await page.locator('nav [data-tab="more"]').click();
  const card = page.locator("#undo-card");
  await expect(card).toContainText("Grandma Example and everything written about them");
  await card.getByRole("button", { name: "Bring it back" }).click();
  await page.locator('[data-act="confirm-yes"]').click();
  await page.locator('nav [data-tab="log"]').click();
  await expect(page.locator(".entry", { hasText: "Walked to the mailbox" })).toBeVisible();

  // Remove again, then clear the undo copy for privacy.
  await page.locator('nav [data-tab="more"]').click();
  await page.locator('[data-act="person-remove"]').click();
  await page.locator('[data-act="confirm-yes"]').click();
  await page.locator('nav [data-tab="more"]').click();
  await page.locator('[data-act="undo-clear"]').click();
  await page.locator('[data-act="confirm-yes"]').click();
  await expect(page.locator("#undo-card")).toHaveCount(0);
  expect(await page.evaluate((k) => localStorage.getItem(k), UNDO_KEY)).toBeNull();
});

test("deleting one note deletes only that note", async ({ page }) => {
  await addNote(page, "First made-up note");
  await addNote(page, "Second made-up note");
  await addMed(page, "Sample Pill");
  await page.locator('nav [data-tab="today"]').click();
  await page.locator('.dose [data-dose$="|given"]').first().click();
  await page.locator('nav [data-tab="log"]').click();
  await page.locator(".entry", { hasText: "First made-up note" }).click();
  await page.locator('[data-act="delete-sheet"]').click();
  await expect(page.locator(".entry", { hasText: "First made-up note" })).toHaveCount(0);
  await expect(page.locator(".entry", { hasText: "Second made-up note" })).toBeVisible();
  await expect(page.locator(".entry", { hasText: "Sample Pill" })).toBeVisible();
  await page.reload();
  await page.locator('nav [data-tab="log"]').click();
  await expect(page.locator(".entry", { hasText: "Second made-up note" })).toBeVisible();
  await expect(page.locator(".entry", { hasText: "Sample Pill" })).toBeVisible();
  // One delete has its own Undo; it doesn't make a whole copy.
  expect(await page.evaluate((k) => localStorage.getItem(k), UNDO_KEY)).toBeNull();
});

test("inside Victis Dev there is no Delete everything, and the wipe action does nothing", async ({ page }) => {
  await addNote(page, "Kept inside Dev");
  await page.evaluate(() => { window.__victisDevTab = true; });
  await page.locator('nav [data-tab="today"]').click();
  await page.locator('nav [data-tab="more"]').click();
  await expect(page.locator('[data-act="wipe"]')).toHaveCount(0);
  await expect(page.locator('[data-act="person-remove"]')).toBeVisible(); // removing one person stays
  await page.evaluate(() => { const b = document.createElement("button"); b.setAttribute("data-act", "wipe"); b.id = "fake-wipe"; document.getElementById("app").appendChild(b); });
  await page.locator("#fake-wipe").click();
  await expect(page.locator("#sheet")).toBeHidden();
  await page.locator('nav [data-tab="log"]').click();
  await expect(page.locator(".entry", { hasText: "Kept inside Dev" })).toBeVisible();
  // Outside Dev the button is there.
  await page.evaluate(() => { window.__victisDevTab = false; });
  await page.locator('nav [data-tab="more"]').click();
  await expect(page.locator('[data-act="wipe"]')).toHaveCount(1);
});

test("a backup never holds the undo copy", async ({ page }) => {
  await addNote(page, "Note that was deleted");
  await page.locator('nav [data-tab="more"]').click();
  await page.locator('[data-act="person-remove"]').click();
  await page.locator('[data-act="confirm-yes"]').click();
  await page.locator('nav [data-tab="more"]').click();
  await expect(page.locator("#undo-card")).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator('[data-act="export"]').click()]);
  const text = require("fs").readFileSync(await dl.path(), "utf8");
  expect(text).not.toContain("Note that was deleted");
  expect(text).not.toContain("Grandma Example");
  expect(text).not.toMatch(/undo/i);
});
