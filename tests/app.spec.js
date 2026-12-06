// Browser tests: the real index.html in headless Chromium at phone width. Every request that isn't to the local
// test server is blocked and recorded, so a test fails if the app reaches the internet on its own.
const { test, expect } = require("@playwright/test");

// Made-up people only: never put a real person's health notes in tests.
async function start(page, me = "Sam", who = "Grandma Example") {
  await page.locator("#w-me").fill(me);
  await page.locator("#w-person").fill(who);
  await page.locator('[data-welcome="start"]').click();
  await expect(page.locator("nav")).toBeVisible();
}
async function addMed(page, name, dose, opts = {}) {
  await page.locator('nav [data-tab="more"]').click();
  await page.locator('[data-act="med-new"]').first().click();
  await page.locator("#s-name").fill(name);
  await page.locator("#s-dose").fill(dose);
  if (opts.asNeeded) {
    await page.locator("#s-asneeded").check();
    await page.locator("#s-minh").fill(String(opts.asNeeded));
  } else {
    await page.locator("[data-time]").first().fill(opts.time || "08:00");
  }
  await page.locator('[data-act="save-sheet"]').click();
  await page.locator('nav [data-tab="today"]').click();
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
  if (!test.info().title.startsWith("welcome")) await start(page);
});


test.afterEach(async ({ page }) => {
  expect(page.errors, "page errors").toEqual([]);
  expect(page.blocked, "requests to the internet").toEqual([]);
});

test("welcome screen sets the text size and starts the care log", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "Welcome to Caregiver Life" })).toBeVisible();
  await expect(page.locator("nav")).toBeHidden();
  await page.getByRole("button", { name: "Large text", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-size", "large");
  await start(page);
  await expect(page.getByText("Grandma Example").first()).toBeVisible();
  await page.reload();
  await expect(page.locator("nav")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-size", "large");
});

test("a dose is marked given, and Undo takes it back", async ({ page }) => {
  await addMed(page, "Sample Pill", "10 mg", { time: "08:00" });
  const dose = page.locator(".dose", { hasText: "Sample Pill" });
  await expect(dose).toBeVisible();
  await dose.locator('[data-dose$="|given"]').click();
  await expect(page.locator(".dose.st-done", { hasText: "Sample Pill" })).toBeVisible();
  await page.locator("#toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".dose.st-done", { hasText: "Sample Pill" })).toHaveCount(0);
});

test("warns before a second dose that's too soon", async ({ page }) => {
  await addMed(page, "Pain Relief Example", "500 mg", { asNeeded: 6 });
  await page.locator('[data-dose$="||given"]').click();
  await page.locator('[data-dose$="||given"]').click();
  await expect(page.getByRole("dialog")).toContainText(/Sam/);
  await expect(page.locator('[data-act="give-anyway"]')).toBeVisible();
  await page.locator('[data-act="close-sheet-btn"]').first().click();
  await page.locator('nav [data-tab="log"]').click();
  await expect(page.locator(".entry", { hasText: "Pain Relief Example" })).toHaveCount(1);
});

test("notes and appointments are kept, and typed HTML stays text", async ({ page }) => {
  await page.locator('[data-add="note"]').click();
  await page.locator("#s-text").fill("Ate half of lunch <b>bold</b>");
  await page.locator("#s-important").check();
  await page.locator('[data-act="save-sheet"]').click();
  await page.locator('[data-add="appt"]').click();
  await page.locator("#s-at").fill("2030-01-15T10:30");
  await page.locator("#s-with").fill("Dr. Example");
  await page.locator('[data-act="save-sheet"]').click();
  await page.locator('nav [data-tab="log"]').click();
  await expect(page.locator(".entry.important", { hasText: "Ate half of lunch <b>bold</b>" })).toBeVisible();
  await page.locator('[data-filter="appt"]').click();
  await expect(page.getByText("Dr. Example").first()).toBeVisible();
  await page.reload();
  await page.locator('nav [data-tab="log"]').click();
  await expect(page.locator(".entry", { hasText: "Ate half of lunch" })).toBeVisible();
});

test("a locked hand-off file carries the log to another phone", async ({ page, browser, baseURL }) => {
  await addMed(page, "Sample Pill", "10 mg", { time: "08:00" });
  await page.locator('[data-dose$="|given"]').first().click();
  await page.locator('nav [data-tab="handoff"]').click();
  await page.locator('[data-range="all"]').click();
  await page.locator("#h-word").fill("Tulip");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator('[data-act="file-save"]').click()]);
  expect(dl.suggestedFilename()).toMatch(/^caregiver-handoff-.*\.json$/);
  const text = require("fs").readFileSync(await dl.path(), "utf8");
  expect(text).not.toContain("Sample Pill");
  expect(text).not.toContain("Grandma");

  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await other.newPage();
  await p2.goto(baseURL + "/index.html");
  await p2.locator('[data-welcome="receive"]').click();
  await p2.locator("#f-handoff").setInputFiles({ name: "h.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await p2.locator("#s-lockword").fill("tulip");
  await p2.locator('[data-act="scan-word"]').click();
  await expect(p2.getByRole("dialog")).toContainText("Grandma Example");
  await p2.locator('[data-act="incoming-add"]').click();
  await p2.locator('nav [data-tab="today"]').click();
  await expect(p2.locator(".dose.st-done", { hasText: "Sample Pill" })).toBeVisible();
  await other.close();
});

test("the codes on screen can be read back from pictures of them", async ({ page, browser, baseURL }) => {
  for (let i = 0; i < 12; i++) {
    await page.locator('[data-add="note"]').click();
    await page.locator("#s-text").fill("Made-up note number " + i + " about the afternoon, with enough words to need more than one code.");
    await page.locator('[data-act="save-sheet"]').click();
  }
  await page.locator('nav [data-tab="handoff"]').click();
  await page.locator('[data-range="all"]').click();
  await page.locator('[data-act="qr-show"]').click();
  await page.locator('[data-act="qr-auto"]').click(); // pause, so each picture is a different code
  const count = await page.locator("#qr-count").textContent();
  const n = /of (\d+)/.test(count) ? Number(count.match(/of (\d+)/)[1]) : 1;
  const shots = [];
  for (let i = 0; i < n; i++) {
    shots.push({ name: "code" + i + ".png", mimeType: "image/png", buffer: await page.locator("#qr-canvas").screenshot() });
    if (n > 1) await page.locator('[data-act="qr-next"]').click();
  }
  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await other.newPage();
  await p2.goto(baseURL + "/index.html");
  await p2.locator('[data-welcome="receive"]').click();
  await p2.locator("#f-image").setInputFiles(shots);
  await expect(p2.getByRole("dialog")).toContainText("12 log entries");
  await other.close();
});

test("fits a phone screen with no sideways scrolling", async ({ page }) => {
  for (const tab of ["today", "log", "handoff", "more"]) {
    await page.locator(`nav [data-tab="${tab}"]`).click();
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide, tab).toBeLessThanOrEqual(1);
  }
});

test("a backup downloads without the AI key", async ({ page }) => {
  await page.locator('nav [data-tab="more"]').click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator('[data-act="export"]').click()]);
  expect(dl.suggestedFilename()).toMatch(/^caregiver-life-backup-\d{4}-\d{2}-\d{2}\.json$/);
  expect(require("fs").readFileSync(await dl.path(), "utf8")).not.toMatch(/"aiKey"\s*:\s*"[^"]/);
});

test("help opens from each tab and the look can change", async ({ page }) => {
  for (const tab of ["today", "log", "handoff", "more"]) {
    await page.locator(`nav [data-tab="${tab}"]`).click();
    await page.locator(".help-link").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await page.locator('nav [data-tab="more"]').click();
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("every button and field has a name a screen reader can read", async ({ page }) => {
  await addMed(page, "Sample Pill", "10 mg", { time: "08:00" });
  for (const tab of ["today", "log", "handoff", "more"]) {
    await page.locator(`nav [data-tab="${tab}"]`).click();
    const unnamed = await page.evaluate(() => {
      const bad = [];
      document.querySelectorAll("button, input, textarea, select, a").forEach((el) => {
        if (el.type === "file" || el.offsetParent === null) return;
        const name = (el.getAttribute("aria-label") || el.textContent || "").trim() ||
          (el.id && document.querySelector('label[for="' + el.id + '"]') ? "label" : "") ||
          (el.closest("label") ? "label" : "") || el.getAttribute("placeholder") || el.getAttribute("aria-labelledby") || "";
        if (!name) bad.push(el.outerHTML.slice(0, 120));
      });
      return bad;
    });
    expect(unnamed, tab).toEqual([]);
  }
});
