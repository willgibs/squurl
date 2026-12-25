import { expect as baseExpect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// The note at the foot of the rail while many pictures wait to be read (board R12-2, w9).

// Every step waits on a condition; these limits only bound a hang on a loaded machine.
test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });
test.use({ viewport: { width: 1280, height: 800 } });

const note = (page: Page) => page.locator(".sq-shell-rail-foot .sq-shell-reading");
const title = (page: Page) => note(page).locator(".sq-shell-reading-title");
const done = (page: Page) => note(page).locator(".sq-shell-reading-done");
const fill = (page: Page) => note(page).locator(".sq-shell-reading-bar > span");
const announcer = (page: Page) => page.locator("[data-announcer]");

const setPending = (page: Page, n: number) =>
  page.evaluate((count) => window.__readingMock?.setPending(count), n);

/** The bar's width as a share of its track, in percent. */
const barPercent = (page: Page) =>
  fill(page).evaluate((el) => {
    const track = el.parentElement?.getBoundingClientRect().width ?? 1;
    return Math.round((el.getBoundingClientRect().width / track) * 100);
  });

test("no note below 100; it appears, counts, and goes at 0", async ({ page }) => {
  await openStory(page, "app-reading--quiet");
  await expect(page.locator(".sq-shell-rail-foot")).toBeVisible();
  await expect(note(page)).toHaveCount(0);

  await setPending(page, 150);
  await expect(title(page)).toHaveText("Reading 150 pictures");
  await expect(done(page)).toHaveText(
    "0 done. On this Mac only; nothing is sent anywhere to do it.",
  );
  await expect(announcer(page)).toHaveText(
    "Reading 150 pictures. 0 done. On this Mac only; nothing is sent anywhere to do it.",
  );
  // Above Hidden and Trash.
  const foot = page.locator(".sq-shell-rail-foot > *");
  await expect(foot.first()).toHaveClass(/sq-shell-reading/);

  await setPending(page, 90);
  await expect(done(page)).toHaveText(/^60 done\./);
  await expect(title(page)).toHaveText("Reading 150 pictures");
  await expect.poll(() => barPercent(page)).toBe(40);

  // Pictures added meanwhile: the first number grows, done stays, the bar holds.
  await setPending(page, 190);
  await expect(title(page)).toHaveText("Reading 250 pictures");
  await expect(done(page)).toHaveText(/^60 done\./);
  expect(await barPercent(page)).toBe(40);

  await setPending(page, 0);
  await expect(note(page)).toHaveCount(0);
  await expect(announcer(page)).toHaveText("Squurl has read your pictures");
});

test("reads the count again when the window becomes active", async ({ page }) => {
  await openStory(page, "app-reading--none-done");
  await expect(title(page)).toHaveText("Reading 1,240 pictures");
  // The count changes without an event; activating the window reads it.
  await page.evaluate(() => {
    const mock = window.__readingMock;
    if (mock) mock.library.analysis.pendingCount = () => 1000;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(done(page)).toHaveText(/^240 done\./);
});

test("the note is not a control", async ({ page }) => {
  await openStory(page, "app-reading--counting");
  await expect(done(page)).toHaveText(/^312 done\./);
  await expect(note(page).locator("button, a, input, [tabindex]")).toHaveCount(0);
  expect(await note(page).getAttribute("role")).toBeNull();
  expect(await note(page).getAttribute("tabindex")).toBeNull();
  const before = await page.locator(".sq-shell-rail").innerHTML();
  await note(page).click();
  await expect(title(page)).toHaveText("Reading 1,240 pictures");
  expect(await page.locator(".sq-shell-rail").innerHTML()).toBe(before);
  expect(await page.evaluate(() => document.activeElement?.closest(".sq-shell-reading"))).toBe(
    null,
  );
});

test("with reduced motion the bar changes without animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStory(page, "app-reading--counting");
  await expect(done(page)).toHaveText(/^312 done\./);
  const durations = await fill(page).evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(durations.split(",").every((d) => Number.parseFloat(d) === 0)).toBe(true);
  expect(await barPercent(page)).toBe(25);
});

test("the mock's own pictures: 100 added show the note, reading them all takes it away", async ({
  page,
}) => {
  await openStory(page, "app-reading--mock-counts");
  await expect(note(page)).toHaveCount(0);
  await page.evaluate(async () => {
    const mock = window.__readingMock;
    if (!mock) throw new Error("no mock");
    const png = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4YaMBRwzIHAB++glhzkZgJwAAAABJRU5ErkJggg==",
      ),
      (c) => c.charCodeAt(0),
    );
    // Distinct bytes for each picture: a tEXt chunk the mock does not read as text.
    const distinct = (n: number) => {
      const data = Uint8Array.from(`Comment\0${n}`, (c) => c.charCodeAt(0));
      const chunk = new Uint8Array(12 + data.length);
      new DataView(chunk.buffer).setUint32(0, data.length);
      chunk.set(
        Uint8Array.from("tEXt", (c) => c.charCodeAt(0)),
        4,
      );
      chunk.set(data, 8);
      const end = png.length - 12;
      const out = new Uint8Array(png.length + chunk.length);
      out.set(png.subarray(0, end));
      out.set(chunk, end);
      out.set(png.subarray(end), end + chunk.length);
      return btoa(String.fromCharCode(...out));
    };
    const inputs = Array.from({ length: 100 }, (_, n) => ({
      kind: "data" as const,
      mime: "image/png",
      base64: distinct(n),
    }));
    await mock.client.call("items.add", { inputs });
  });
  await expect(title(page)).toHaveText("Reading 100 pictures");
  await page.evaluate(() => window.__readingMock?.library.finishAnalysis());
  await expect(note(page)).toHaveCount(0);
  await expect(announcer(page)).toHaveText("Squurl has read your pictures");
});

test("heard once when it appears: not again as the count grows or the window comes back", async ({
  page,
}) => {
  // The announcer's settle time and the two-second limit pass on the page's clock.
  await page.clock.install();
  await openStory(page, "app-reading--quiet");
  await expect(page.locator(".sq-shell-rail-foot")).toBeVisible();
  await page.evaluate(() => {
    const said: string[] = [];
    (window as unknown as { __said: string[] }).__said = said;
    const el = document.querySelector("[data-announcer]");
    if (!el) throw new Error("no announcer");
    new MutationObserver(() => {
      if (el.textContent) said.push(el.textContent);
    }).observe(el, { childList: true, characterData: true, subtree: true });
  });
  const said = () => page.evaluate(() => (window as unknown as { __said: string[] }).__said);
  await setPending(page, 150);
  await expect
    .poll(said)
    .toEqual([
      "Reading 150 pictures. 0 done. On this Mac only; nothing is sent anywhere to do it.",
    ]);
  await setPending(page, 400);
  await expect(title(page)).toHaveText("Reading 400 pictures");
  await setPending(page, 300);
  await expect(done(page)).toHaveText(/^100 done\./);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  // Longer than the announcer's settle time and the two-second limit.
  await page.clock.runFor(2500);
  expect(await said()).toHaveLength(1);
  await setPending(page, 0);
  await expect.poll(said).toHaveLength(2);
  expect((await said())[1]).toBe("Squurl has read your pictures");
});

test("focus on Trash stays there when the note goes, and no key lands in the note", async ({
  page,
  browserName,
}) => {
  const tab = tabKey(browserName);
  await openStory(page, "app-reading--quiet");
  await setPending(page, 150);
  await expect(note(page)).toBeVisible();
  const hidden = page.locator(".sq-shell-rail-foot").getByRole("link", { name: /^Hidden/ });
  for (const key of ["ArrowUp", tab, `Shift+${tab}`]) {
    await hidden.focus();
    await page.keyboard.press(key);
    expect(
      await page.evaluate(() => !!document.activeElement?.closest(".sq-shell-reading")),
      key,
    ).toBe(false);
  }
  await hidden.focus();
  await page.keyboard.press("ArrowDown");
  const onTrash = () =>
    page.evaluate(() => document.activeElement?.textContent?.trim().startsWith("Trash") ?? false);
  expect(await onTrash()).toBe(true);
  await setPending(page, 0);
  await expect(note(page)).toHaveCount(0);
  expect(await onTrash()).toBe(true);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
});

test("a very large count fits the note without widening the rail", async ({ page }) => {
  await openStory(page, "app-reading--quiet");
  const rail = page.locator(".sq-shell-rail");
  await expect(rail).toBeVisible();
  const before = await rail.evaluate((el) => el.getBoundingClientRect().width);
  await setPending(page, 2 ** 31 + 5);
  await expect(title(page)).toHaveText("Reading 2,147,483,653 pictures");
  expect(await rail.evaluate((el) => el.getBoundingClientRect().width)).toBe(before);
  const fits = await note(page).evaluate(
    (el) =>
      el.scrollWidth <= el.clientWidth &&
      [...el.querySelectorAll("p")].every((p) => p.scrollWidth <= p.clientWidth),
  );
  expect(fits).toBe(true);
});
