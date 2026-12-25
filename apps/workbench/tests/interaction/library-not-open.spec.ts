import { expect as baseExpect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// A library that did not open (lane LO2): its title, its sentence and its actions; "Try Again"
// asks the host to start the app again, once; the window around the screen does not pretend.

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

declare global {
  interface Window {
    __failureCalls?: string[];
  }
}

const TITLE = "The library could not be opened";
/**
 * 10:00 in New York, the time zone of these tests: a copy's date goes by today's. Between its day and
 * its time WebKit writes "at" where Chromium has a comma.
 */
const CHRISTMAS = new Date("2026-12-25T15:00:00Z");
const calls = (page: Page) => page.evaluate(() => [...(window.__failureCalls ?? [])]);
const actions = (page: Page) => page.getByRole("alert").getByRole("button").allTextContents();

const CASES: [string, string, string[]][] = [
  [
    "locked",
    "Your library is open in another copy of Squurl or in another tool. Close it there, then try again.",
    ["Try Again", "Show in Finder"],
  ],
  [
    "newer",
    "This library was last opened by a newer version of Squurl. Update Squurl to open it. Nothing in it was changed.",
    ["Try Again", "Show in Finder"],
  ],
  [
    "linked-folder",
    "The “snapshots” folder in your library is a link to another place. Put a real folder there, then try again.",
    ["Try Again", "Show in Finder"],
  ],
  [
    "not-a-library",
    "There is a folder where your library should be, but Squurl cannot read it as a library.",
    ["Try Again", "Show in Finder"],
  ],
  [
    "not-ours",
    "This library holds something Squurl did not make, so Squurl did not open it. Nothing in it was changed.",
    ["Try Again", "Show in Finder"],
  ],
  [
    "not-allowed",
    "Squurl is not allowed to use the folder that holds your library. Check the folder’s permissions in Finder, then try again.",
    ["Try Again", "Show in Finder"],
  ],
  [
    "disk-full",
    "The disk your library is on is full. Make some room on it, then try again. Your items are still in the library’s folder.",
    ["Try Again", "Show in Finder"],
  ],
  [
    "read-only",
    "This library is on a disk that can only be read, and Squurl has to write to it. Copy the library to this Mac, then choose the copy.",
    ["Try Again", "Show in Finder"],
  ],
  [
    "other",
    "Your items are still in the library’s folder. Try again, or look at the folder in Finder.",
    ["Try Again", "Show in Finder"],
  ],
];

for (const [reason, sentence, buttons] of CASES) {
  test(`${reason}: the title, the sentence and the actions in order`, async ({ page }) => {
    await openStory(page, `app-shell--not-open-${reason}`);
    const alert = page.getByRole("alert");
    await expect(alert.getByText(TITLE, { exact: true })).toBeVisible();
    await expect(alert.getByText(sentence, { exact: true })).toBeVisible();
    expect(await actions(page)).toEqual(buttons);
  });
}

test("damaged: the copy's action first, then Try again and Show in Finder", async ({ page }) => {
  await page.clock.setFixedTime(CHRISTMAS);
  await openStory(page, "app-shell--damaged-with-copy");
  const alert = page.getByRole("alert");
  await expect(alert.getByText(TITLE, { exact: true })).toBeVisible();
  await expect(
    alert.getByText(
      "Part of your library is damaged, so Squurl keeps it closed. Your files are still in its folder.",
      { exact: true },
    ),
  ).toBeVisible();
  // The copy is the way out, and the only filled button.
  const copy = alert.getByRole("button", { name: /^Open the Copy from Dec 7(?:,| at) 9:30\sAM$/ });
  await expect(copy).toHaveAttribute("data-variant", "ink");
  await expect(alert.locator("[data-variant='ink']")).toHaveCount(1);
  expect((await actions(page)).slice(1)).toEqual(["Try Again", "Show in Finder"]);
  // Two paragraphs with one date. What is lost by opening it is said in the question.
  const said = await alert.locator(".sq-shell-state-text").allTextContents();
  expect(said.length).toBe(2);
  expect(said[1]).toMatch(/^The copy from Dec 7(?:,| at) 9:30\sAM can be opened\.$/);
  await copy.click();
  await expect(page.getByRole("dialog", { name: "Open this copy?" })).toContainText(
    /Items added and changes made after Dec 7(?:,| at) 9:30\sAM will not be in the library\./,
  );
});

for (const [story, since] of [
  [
    "since-none",
    /^The copy from Dec 7(?:,| at) 9:30\sAM can be opened\. Nothing was added since\.$/,
  ],
  [
    "since-one",
    /opened\. 1 item was added since; its file is in the library’s folder, under originals\/2026\/12\.$/,
  ],
  [
    "since-twelve",
    /opened\. 12 items were added since; the files of 9 are in the library’s folder, under originals\/2026\/12\.$/,
  ],
  ["today", /^The copy from today at 10:00\sAM can be opened\.$/],
] as const)
  test(`damaged: what came in since the copy, ${story}`, async ({ page }) => {
    await page.clock.setFixedTime(CHRISTMAS);
    await openStory(page, `app-shell--damaged-${story}`);
    const alert = page.getByRole("alert");
    await expect(alert.getByRole("button", { name: /^Open the Copy from / })).toBeVisible();
    expect((await alert.locator(".sq-shell-state-text").allTextContents())[1]).toMatch(since);
  });

test("damaged: all of it stands in the smallest window, the actions in one row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 500 });
  await page.clock.setFixedTime(CHRISTMAS);
  await openStory(page, "app-shell--damaged-since-twelve");
  const buttons = page.getByRole("alert").getByRole("button");
  await expect(buttons).toHaveCount(3);
  const boxes = await buttons.evaluateAll((all) =>
    all.map((b) => {
      const { top, bottom, left, right, height } = b.getBoundingClientRect();
      return { top, bottom, left, right, height };
    }),
  );
  expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBe(1);
  for (const b of boxes) {
    // One line of words each.
    expect(b.height).toBeLessThan(36);
    expect(b.left).toBeGreaterThanOrEqual(0);
    expect(b.right).toBeLessThanOrEqual(720);
    expect(b.bottom).toBeLessThanOrEqual(500);
  }
});

test("Try again asks once on a double click, and stays busy", async ({ page }) => {
  await openStory(page, "app-shell--not-open-locked");
  const again = page.getByRole("button", { name: "Try Again" });
  await again.dblclick();
  await expect.poll(() => calls(page)).toEqual(["relaunch"]);
  await expect(again).toHaveAttribute("aria-busy", "true");
  await expect(again).toHaveAttribute("aria-disabled", "true");
  // Busy: a later press asks nothing more (dispatched, since an aria-disabled button waits).
  await again.dispatchEvent("click");
  // Guard: a press while busy asks nothing; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await calls(page)).toEqual(["relaunch"]);
});

test("Try again asks once on a held Return", async ({ page }) => {
  await openStory(page, "app-shell--not-open-other");
  const again = page.getByRole("button", { name: "Try Again" });
  await again.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(() => calls(page)).toEqual(["relaunch"]);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await calls(page)).toEqual(["relaunch"]);
});

test("Show in Finder asks the host once", async ({ page }) => {
  await openStory(page, "app-shell--not-open-linked-folder");
  await page.getByRole("button", { name: "Show in Finder" }).dblclick();
  await expect.poll(() => calls(page)).toEqual(["revealLibrary"]);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await calls(page)).toEqual(["revealLibrary"]);
});

test("the rail, the places, search and Add take no click and no focus", async ({ page }) => {
  await openStory(page, "app-shell--not-open-other");
  await expect(page.getByRole("alert")).toBeVisible();
  const parts = [
    page.locator(".sq-shell-rail .sq-rail-nav a, .sq-shell-rail .sq-rail-nav button").first(),
    // Inert parts leave the accessibility tree, so they are found by their markup.
    page.locator(".sq-shell-toolbar a", { hasText: /^Collections$/ }),
    page.locator(".sq-shell-toolbar .sq-search-input"),
    page.locator(".sq-shell-toolbar button", { hasText: /^Add$/ }),
  ];
  for (const part of parts) {
    await expect(part).toHaveCount(1);
    const taken = await part.evaluate((el) => {
      (el as HTMLElement).focus();
      return {
        inert: el.closest("[inert]") !== null,
        focused: document.activeElement === el,
        faded: Number(getComputedStyle(el.closest("[inert], .sq-shell-closed > *") ?? el).opacity),
      };
    });
    expect(taken).toEqual({ inert: true, focused: false, faded: 0.4 });
    // A real click lands on nothing that answers: the screen stays as it is.
    const box = await part.boundingBox();
    if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  await expect(page.getByRole("alert").getByText(TITLE, { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New Collection" })).toHaveCount(0);
});

test("a file dropped or pasted adds nothing and shows nothing", async ({ page }) => {
  await openStory(page, "app-shell--not-open-locked");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" }));
    for (const type of ["dragenter", "dragover"]) {
      document.body.dispatchEvent(
        new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }),
      );
    }
  });
  await expect(page.locator(".sq-shell-drop")).toHaveCount(0);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" }));
    document.body.dispatchEvent(
      new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }),
    );
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  });
  // Guard: a drop or paste adds nothing; only its absence can be checked.
  await page.waitForTimeout(500);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
  await expect(page.locator(".sq-shell-drop")).toHaveCount(0);
});

test("the grid's own failed query has the same title, and only Try Again", async ({ page }) => {
  await page.clock.install();
  await openStory(page, "app-shell--populated");
  await expect(page.locator(".sq-grid [role='option']").first()).toBeVisible();
  await page.evaluate(() => {
    const mock = (window as unknown as { __shellMock?: { library: { locked: boolean } } })
      .__shellMock;
    if (mock) mock.library.locked = true;
  });
  await page.getByRole("searchbox", { name: "Search the library" }).fill("zz");
  const alert = page.getByRole("alert");
  // It asks five times more, over half a minute, before it says so: the clock is moved over that.
  await expect
    .poll(
      async () => {
        await page.clock.runFor(1000);
        return alert.getByText("The library could not be opened", { exact: true }).isVisible();
      },
      { intervals: [0] },
    )
    .toBe(true);
  expect(await actions(page)).toEqual(["Try Again"]);
});

test("the library's keys do nothing and say nothing", async ({ page }) => {
  await openStory(page, "app-shell--not-open-other");
  await expect(page.getByRole("alert")).toBeVisible();
  const current = page.locator(".sq-shell-toolbar a[aria-current='page']");
  await expect(current).toHaveText("Library");
  for (const key of ["Meta+2", "Meta+1", "Meta+n", "Meta+f", "Meta+z", "Meta+a"]) {
    await page.keyboard.press(key);
  }
  // Guard: the library's keys do nothing; only their absence can be checked.
  await page.waitForTimeout(500);
  await expect(current).toHaveText("Library");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.closest("[inert]") ?? null)).toBeNull();
  await expect(page.getByRole("alert").getByText(TITLE, { exact: true })).toBeVisible();
});

test("Tab reaches the screen's actions and never an inert part", async ({ page, browserName }) => {
  await openStory(page, "app-shell--not-open-locked");
  await expect(page.getByRole("alert")).toBeVisible();
  const reached = new Set<string>();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press(tabKey(browserName));
    const at = await page.evaluate(() => {
      const a = document.activeElement;
      return { inert: !!a?.closest("[inert]"), name: a?.textContent?.trim() ?? "" };
    });
    expect(at.inert).toBe(false);
    reached.add(at.name);
  }
  expect(reached).toContain("Try Again");
  expect(reached).toContain("Show in Finder");
  // Pressed, it stays where it is while busy: focus is not lost.
  const again = page.getByRole("button", { name: "Try Again" });
  await again.focus();
  await page.keyboard.press("Enter");
  await expect(again).toHaveAttribute("aria-busy", "true");
  await expect(again).toBeFocused();
});

test("not-created: no Show in Finder, nothing is there to show", async ({ page }) => {
  await page.goto(
    "/iframe.html?id=app-shell--not-open-other&viewMode=story&globals=scheme:light&args=failure:not-created",
  );
  const alert = page.getByRole("alert");
  await expect(alert.getByText(TITLE, { exact: true })).toBeVisible();
  await expect(
    alert.getByText("Squurl could not make a library in your Pictures folder.", { exact: true }),
  ).toBeVisible();
  await expect.poll(() => calls(page)).toEqual([]);
  // Guard: a later host answer (the copies) must add no action; only its absence can be checked.
  await page.waitForTimeout(500);
  expect(await actions(page)).toEqual(["Try Again"]);
});

test("the screen's body is balanced; the other states' bodies are not", async ({ page }) => {
  await openStory(page, "app-shell--not-open-linked-folder");
  const body = page.getByRole("alert").locator(".sq-shell-state-text").first();
  await expect(body).toBeVisible();
  expect(await body.evaluate((el) => getComputedStyle(el).textWrap)).toContain("balance");
  await openStory(page, "app-shell--no-results");
  const other = page.locator(".sq-shell-state-text").first();
  await expect(other).toBeVisible();
  expect(await other.evaluate((el) => getComputedStyle(el).textWrap)).not.toContain("balance");
});

test("the error-state story pairs the title with the core's busy refusal", async ({ page }) => {
  await openStory(page, "app-shell--error-state");
  const alert = page.getByRole("alert");
  // The story's page retries take milliseconds: the error shows at once, not 31 s in.
  await expect(alert.getByRole("heading")).toHaveText("The library could not be opened", {
    timeout: 5_000,
  });
  await expect(alert.locator(".sq-shell-state-text")).toHaveText(
    "The library is busy; try again shortly.",
  );
});
