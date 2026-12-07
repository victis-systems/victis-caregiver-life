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

test("a backup downloads, with no AI key in it", async ({ page }) => {
  await page.locator('nav [data-tab="more"]').click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator('[data-act="export"]').click()]);
  expect(dl.suggestedFilename()).toMatch(/^caregiver-life-backup-\d{4}-\d{2}-\d{2}\.json$/);
  expect(require("fs").readFileSync(await dl.path(), "utf8")).not.toMatch(/aiKey|teachGift/);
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
  await page.locator('nav [data-tab="handoff"]').click();
  await page.locator('[data-act="writeup-open"]').click();
  const unnamedForm = await page.evaluate(() => {
    const bad = [];
    document.querySelectorAll("#sheet button, #sheet textarea").forEach((el) => {
      if (!(el.getAttribute("aria-label") || el.textContent || "").trim()) bad.push(el.outerHTML.slice(0, 120));
    });
    return bad;
  });
  expect(unnamedForm, "write-up form").toEqual([]);
});

test("the shift write-up: filled in from the log, written in plain sentences, printed and carried to the next phone", async ({ page, browser, baseURL }) => {
  await addMed(page, "Sample Pill", "10 mg", { time: "00:01" });
  await page.locator('[data-dose$="|refused"]').first().click();
  await page.locator('[data-add="note"]').click();
  await page.locator('[data-tag="eating"]').click();
  await page.locator("#s-text").fill("Ate half of lunch");
  await page.locator('[data-act="save-sheet"]').click();
  await page.locator('[data-act="writeup-open"]').click();
  await expect(page.locator("#w-meds")).toHaveValue(/Grandma Example refused Sample Pill 10 mg at 12:01 AM \(marked by Sam\)\./);
  await expect(page.locator("#w-eatNote")).toHaveValue(/Ate half of lunch/);
  await page.locator("#w-todo").fill("call the pharmacy about the refill");
  await page.locator('[data-wchoice="overall:good"]').click();
  await page.locator('[data-wchoice="sleep:poor"]').click();
  await expect(page.locator("#w-todo")).toHaveValue("call the pharmacy about the refill"); // kept after tapping
  // Back closes it without losing what was typed.
  await page.keyboard.press("Escape");
  await page.locator('[data-act="writeup-open"]').click();
  await expect(page.locator('[data-wchoice="sleep:poor"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-act="writeup-save"]').click();
  const card = page.locator("#writeup-card");
  await expect(card).toContainText("Overall, it was a good day for Grandma Example.");
  await expect(card).toContainText("Grandma Example slept poorly.");
  await expect(card).toContainText("Call the pharmacy about the refill.");
  await expect(card).not.toContainText("Bathroom"); // left empty, left out
  await page.locator('[data-act="preview"]').click();
  await expect(page.getByRole("dialog")).toContainText("Shift write-up");
  await page.locator('[data-act="close-sheet-btn"]').first().click();

  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator('[data-act="file-save"]').click()]);
  const text = require("fs").readFileSync(await dl.path(), "utf8");
  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await other.newPage();
  const blocked = [];
  await other.route("**/*", (route) => (route.request().url().startsWith(baseURL) || /^(data|blob):/.test(route.request().url()) ? route.continue() : (blocked.push(route.request().url()), route.abort())));
  await p2.goto(baseURL + "/index.html");
  await p2.locator("#w-me").fill("Alex");
  await p2.locator('[data-welcome="receive"]').click();
  await p2.locator("#f-handoff").setInputFiles({ name: "h.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await expect(p2.getByRole("dialog")).toContainText("1 shift write-up");
  await p2.locator('[data-act="incoming-add"]').click();
  await p2.locator('nav [data-tab="today"]').click();
  await expect(p2.locator(".writeup-today")).toContainText("From Sam's shift");
  await expect(p2.locator(".writeup-today")).toContainText("Grandma Example slept poorly.");
  expect(blocked).toEqual([]);
  await other.close();
});

test("data saved by the version with the AI note opens, with the AI settings gone", async ({ page }) => {
  await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem("victis-caregiver-life"));
    d.settings.aiKey = "vk_made_up"; d.settings.balance = 900; d.settings.teachGift = { given: true, creditsLeft: 1, centsLeft: 0.1 };
    d.aiNotes = { [d.activePerson]: { text: "Old note", at: new Date().toISOString(), use: true } };
    localStorage.setItem("victis-caregiver-life", JSON.stringify(d));
  });
  await page.reload();
  await expect(page.locator("nav")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("victis-caregiver-life"))).not.toMatch(/aiKey|teachGift|aiNotes|Old note/);
  await page.locator('nav [data-tab="more"]').click();
  await expect(page.locator("#app")).not.toContainText(/AI blocks|block code|Help teach/);
  await page.locator('nav [data-tab="handoff"]').click();
  await expect(page.getByRole("button", { name: "Write the shift hand-off" })).toBeVisible();
});

test("Report a bug sends only on Send, and one written offline waits and goes when back online", async ({ page, context }) => {
  // The Victis bug intake is faked: nothing in this test reaches bugs.victis.systems.
  const posts = [];
  let intakeUp = true;
  await page.route("https://bugs.victis.systems/**", (route) => {
    if (!intakeUp) return route.abort("internetdisconnected");
    if (route.request().method() === "POST") posts.push({ url: route.request().url(), body: JSON.parse(route.request().postData()) });
    return route.fulfill({ status: 202, contentType: "application/json", body: '{"ok":true}', headers: { "Access-Control-Allow-Origin": "*" } });
  });
  const pending = () => page.evaluate(() => window.VictisReportBug.pendingCount());

  await page.locator('nav [data-tab="more"]').click();
  await page.locator('[data-act="report-bug"]').click();
  const box = page.getByRole("dialog", { name: "Report a bug" });
  await expect(box).toBeVisible();
  await expect(box.locator(".vrb-send")).toBeDisabled();
  await box.locator("#vrb-text").fill("Tapped Given on a made-up dose and the Today list went blank.");
  await expect(box.locator(".vrb-what")).toContainText("Caregiver Life");
  await expect(box.locator(".vrb-what")).toContainText("1.1.0");
  expect(posts).toHaveLength(0); // nothing goes before Send
  await box.locator(".vrb-send").click();
  await expect(box.getByRole("status")).toContainText("it is sent");
  expect(posts).toHaveLength(1);
  expect(posts[0].url).toBe("https://bugs.victis.systems/report");
  expect(Object.keys(posts[0].body).sort()).toEqual(["android", "app", "description", "version"]);
  expect(posts[0].body).toMatchObject({ app: "victis-caregiver-life", version: "1.1.0", description: "Tapped Given on a made-up dose and the Today list went blank." });
  expect(await pending()).toBe(0);
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(page.locator('[data-act="report-bug"]')).toBeVisible(); // Escape closed only the report screen, not More

  // Offline: it waits on the phone.
  intakeUp = false;
  await context.setOffline(true);
  await page.locator('[data-act="report-bug"]').click();
  await box.locator("#vrb-text").fill("The printed sheet is missing the evening doses.");
  await box.locator(".vrb-send").click();
  await expect(box.getByRole("status")).toContainText("offline");
  expect(await pending()).toBe(1);
  expect(posts).toHaveLength(1);
  // Android's Back closes the report screen first.
  expect(await page.evaluate(() => window.caregiverBack())).toBe(true);
  await expect(box).toHaveCount(0);

  // Back online: it sends by itself.
  intakeUp = true;
  await context.setOffline(false);
  await expect.poll(pending, { timeout: 15_000 }).toBe(0);
  expect(posts).toHaveLength(2);
  expect(posts[1].body.description).toBe("The printed sheet is missing the evening doses.");
});

// "Created by Victis Systems": a plain link at the bottom of the first screen (the welcome, then Today). The phone's
// browser opens it (a new tab here); the app's own page stays put. The site is faked: nothing reaches victis.systems.
const madeBy = (page) => page.getByRole("link", { name: "Created by Victis Systems" });
async function expectMadeBy(page) {
  await expect(madeBy(page)).toHaveCount(1);
  await expect(madeBy(page)).toHaveAttribute("href", "https://victis.systems");
  await expect(madeBy(page)).toHaveAttribute("target", "_blank");
  expect((await madeBy(page).getAttribute("rel")).split(/\s+/)).toEqual(expect.arrayContaining(["noopener", "noreferrer"]));
  // Scrolled to the very bottom, nothing (the tab bar included) covers it.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect(await madeBy(page).evaluate((a) => {
    const r = a.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && a.contains(hit);
  })).toBe(true);
}

test("welcome screen ends with the Created by Victis Systems link", async ({ page }) => {
  await expectMadeBy(page);
});

test("Today ends with the Created by Victis Systems link, in every look and text size, and only on Today", async ({ page }) => {
  await expectMadeBy(page);
  for (const size of ["large", "xl"]) {
    await page.evaluate((s) => document.documentElement.setAttribute("data-size", s), size);
    await expectMadeBy(page);
  }
  for (const tab of ["log", "handoff", "more"]) {
    await page.locator(`nav [data-tab="${tab}"]`).click();
    await expect(madeBy(page)).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await page.locator('nav [data-tab="today"]').click();
  await expectMadeBy(page);
  const [fg, bg] = await madeBy(page).evaluate((a) => [getComputedStyle(a).color, getComputedStyle(document.body).backgroundColor]);
  expect(fg).not.toBe(bg);
});

test("tapping Created by Victis Systems opens victis.systems in a new tab and leaves the app where it was", async ({ page, context }) => {
  const asked = [];
  await context.route("https://victis.systems/**", (route) => {
    asked.push({ url: route.request().url(), referer: route.request().headers().referer || "" });
    return route.fulfill({ status: 200, contentType: "text/html", body: "<title>Victis Systems</title>" });
  });
  const appUrl = page.url();
  const [tab] = await Promise.all([context.waitForEvent("page"), madeBy(page).click()]);
  await tab.waitForLoadState();
  expect(tab.url()).toBe("https://victis.systems/");
  expect(page.url()).toBe(appUrl);
  expect(asked).toEqual([{ url: "https://victis.systems/", referer: "" }]);
  await expect(page.locator('nav [data-tab="today"]')).toHaveAttribute("aria-current", "page");
});
