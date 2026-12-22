import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The pairing panel end to end on the mock core (App/Pairing), with real keys and pointer, in
// WebKit and Chromium. Time is Playwright's clock: it flows on its own, and the 500 ms arming is
// checked with it paused, so nothing here depends on how fast the machine is.

// The dialog is named by its title ("Claude Desktop wants to connect").
const panel = (page: Page) => page.getByRole("alertdialog", { name: /wants to connect$/ });
const radio = (page: Page, name: string) => panel(page).getByRole("radio", { name });
const allow = (page: Page) => panel(page).getByRole("button", { name: "Allow", exact: true });
const decline = (page: Page) => panel(page).getByRole("button", { name: "Don’t Allow" });

const pending = (page: Page) =>
  page.evaluate(async () => (await window.__pairingMock?.pending())?.map((r) => r.name) ?? []);
const registry = (page: Page) =>
  page.evaluate(async () => {
    const r = await window.__pairingMock?.registry();
    return {
      clients: r?.clients.map((c) => ({ name: c.name, scopes: c.scopes })) ?? [],
      declined: r?.declined ?? [],
    };
  });
const ask = (page: Page, name: string) => page.evaluate((n) => window.__pairingMock?.ask(n), name);

const calls = (page: Page, command: string) =>
  page.evaluate((c) => window.__pairingMock?.calls(c) ?? 0, command);

async function open(
  page: Page,
  story: "request" | "two-requests" | "idle" | "service-missing",
): Promise<void> {
  await page.clock.install();
  await openStory(page, `app-pairing--${story}`);
}

/**
 * Stops the page's clock about 1 s ahead of its time. On a loaded machine more than a second can
 * pass between reading the page's time and pausing, and Playwright refuses to pause in the past
 * ("Cannot fast-forward to the past"): the time is then read again.
 */
async function pauseAhead(page: Page): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const t0 = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(t0 + 1000);
      return;
    } catch (error) {
      if (attempt >= 5 || !String(error).includes("fast-forward to the past")) throw error;
    }
  }
}

/** Waits for the panel, then lets the arming time pass on the page's clock. */
async function armed(page: Page, title: string): Promise<void> {
  await expect(panel(page).getByRole("heading")).toHaveText(`${title} wants to connect`);
  await page.clock.fastForward(600);
}

test("a request shows the panel with Read chosen and focus off Allow", async ({ page }) => {
  await open(page, "request");
  await armed(page, "Claude Desktop");
  await expect(panel(page)).toContainText("Through Squurl’s built-in MCP server, on this Mac");
  // Boards are not in 1.0, so Read names what an app can see today.
  await expect(panel(page)).toContainText("See items, collections, tags and boards");
  await expect(radio(page, "Read")).toHaveAttribute("aria-checked", "true");
  await expect(radio(page, "Read")).toBeFocused();
  await expect(allow(page)).not.toBeFocused();
  await expect(panel(page).getByRole("radiogroup", { name: "What it can do" })).toBeVisible();
});

test("Return and Space never allow from a radio", async ({ page }) => {
  await open(page, "request");
  await armed(page, "Claude Desktop");
  await radio(page, "Read").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press(" ");
  await page.keyboard.press("ArrowDown");
  await expect(radio(page, "Add")).toBeFocused();
  await expect(radio(page, "Add")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Enter");
  await page.keyboard.press(" ");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown"); // wraps to Read
  await expect(radio(page, "Read")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowUp"); // wraps to Organise
  await expect(radio(page, "Organize")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  expect(await pending(page)).toEqual(["Claude Desktop"]);
});

test("neither button takes input for the first 500 ms", async ({ page }) => {
  await open(page, "idle");
  await pauseAhead(page);
  await ask(page, "Claude Desktop");
  await expect(panel(page)).toBeAttached();
  await page.clock.runFor(100);
  await allow(page).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press(" ");
  await allow(page).click({ force: true });
  await decline(page).click({ force: true });
  await page.clock.runFor(399); // 499 ms
  await allow(page).focus();
  await page.keyboard.press("Enter");
  expect(await pending(page)).toEqual(["Claude Desktop"]);
  await expect(panel(page)).toBeAttached();
  await page.clock.runFor(1); // 500 ms
  await allow(page).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => pending(page)).toEqual([]);
  expect((await registry(page)).clients).toContainEqual({
    name: "Claude Desktop",
    scopes: ["read"],
  });
});

test("typing that was meant for search cannot answer", async ({ page }) => {
  await open(page, "idle");
  const search = page.getByRole("searchbox").first();
  await search.focus();
  await page.keyboard.type("poster");
  await ask(page, "Claude Desktop");
  await expect(panel(page)).toBeVisible();
  await page.keyboard.type(" type\n \n");
  await page.clock.fastForward(600);
  await page.keyboard.type("more\n ");
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  expect(await pending(page)).toEqual(["Claude Desktop"]);
});

test("Escape closes without answering; the request returns when the window is active", async ({
  page,
}) => {
  await open(page, "request");
  await armed(page, "Claude Desktop");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  expect(await pending(page)).toEqual(["Claude Desktop"]);
  expect((await registry(page)).declined).toEqual([]);
  // A later read of the list (here a presence hint, and the poll) does not bring it back.
  await ask(page, "Story agent nudge");
  await page.clock.fastForward(5000);
  await expect(panel(page).getByRole("heading")).not.toHaveText(/Claude Desktop/);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  // The window becomes active again.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(panel(page).getByRole("heading")).toHaveText("Claude Desktop wants to connect");
});

test("focus returns where it was when the panel closes", async ({ page }) => {
  await open(page, "idle");
  const search = page.getByRole("searchbox").first();
  await search.focus();
  await ask(page, "Claude Desktop");
  await armed(page, "Claude Desktop");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(search).toBeFocused();
});

test("Don’t Allow declines", async ({ page }) => {
  await open(page, "request");
  await armed(page, "Claude Desktop");
  await decline(page).click();
  await expect(panel(page)).toHaveCount(0);
  expect(await pending(page)).toEqual([]);
  const r = await registry(page);
  expect(r.declined).toEqual(["claude-desktop"]);
  expect(r.clients.some((c) => c.name === "Claude Desktop")).toBe(false);
});

for (const [level, scopes] of [
  ["Read", ["read"]],
  ["Add", ["read", "add"]],
  ["Organize", ["read", "add", "organize", "canvas"]],
] as const) {
  test(`Allow at ${level}`, async ({ page }) => {
    await open(page, "request");
    await armed(page, "Claude Desktop");
    await radio(page, level).click();
    await expect(radio(page, level)).toHaveAttribute("aria-checked", "true");
    await allow(page).click();
    await expect(panel(page)).toHaveCount(0);
    expect(await pending(page)).toEqual([]);
    expect((await registry(page)).clients).toContainEqual({ name: "Claude Desktop", scopes });
  });
}

test("Allow from the keyboard only with Allow focused", async ({ page }) => {
  await open(page, "request");
  await armed(page, "Claude Desktop");
  await radio(page, "Read").focus();
  await page.keyboard.press("ArrowDown");
  await allow(page).focus();
  await page.keyboard.press(" ");
  await expect.poll(() => pending(page)).toEqual([]);
  expect((await registry(page)).clients).toContainEqual({
    name: "Claude Desktop",
    scopes: ["read", "add"],
  });
});

test("a name an active app already has adds one line under the caption; a new name does not", async ({
  page,
}) => {
  const line = (p: Page) => panel(p).getByRole("note");
  await open(page, "request");
  await armed(page, "Claude Desktop");
  await expect(panel(page)).toContainText("Apps choose their own names. This is the file asking.");
  await expect(line(page)).toHaveCount(0);
  await decline(page).click();
  await expect(panel(page)).toHaveCount(0);
  // Board R8-4 A: an app paired under another label already has the name.
  await page.evaluate(() => {
    window.__pairingMock?.library
      .connect({ kind: "agent", name: "Cursor", label: "cursor-old" })
      .close();
    window.__pairingMock?.ask("Cursor");
  });
  await armed(page, "Cursor");
  await expect(line(page)).toHaveText(
    "An app named Cursor is already paired. If you did not just add it again, choose Don’t Allow.",
  );
  await expect(panel(page)).toHaveAccessibleDescription(/An app named Cursor is already paired/);
});

test("a second request waits its turn", async ({ page }) => {
  await open(page, "two-requests");
  await armed(page, "Claude Desktop");
  await expect(page.getByRole("alertdialog")).toHaveCount(1);
  await allow(page).click();
  await armed(page, "Cursor");
  await expect(radio(page, "Read")).toHaveAttribute("aria-checked", "true");
  await decline(page).click();
  await expect(panel(page)).toHaveCount(0);
  expect(await pending(page)).toEqual([]);
});

test("a failed answer keeps the panel open and says so", async ({ page }) => {
  await open(page, "request");
  await armed(page, "Claude Desktop");
  await page.evaluate(() => window.__pairingMock?.failAnswers(true));
  await allow(page).click();
  await expect(
    page.getByText("Could not allow Claude Desktop: The pairing service did not answer"),
  ).toBeVisible();
  await expect(panel(page)).toBeVisible();
  await expect(allow(page)).not.toHaveAttribute("aria-disabled", "true");
  expect(await pending(page)).toEqual(["Claude Desktop"]);
  await page.evaluate(() => window.__pairingMock?.failAnswers(false));
  await allow(page).click();
  await expect(panel(page)).toHaveCount(0);
});

test("a hostile app name is shown as plain, capped text", async ({ page }) => {
  await open(page, "idle");
  const hostile = `\u202E<img src=x onerror="window.__pwned=1">${"W".repeat(60)}\u0007\nSquurl`;
  await ask(page, hostile);
  const heading = panel(page).getByRole("heading");
  await expect(heading).toBeVisible();
  const text = (await heading.textContent()) ?? "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: asserting they are gone.
  expect(text).not.toMatch(/[\u0000-\u001F\u202A-\u202E\u2066-\u2069]/u);
  expect(text.startsWith('<img src=x onerror="window.__pwned=1">W')).toBe(true);
  expect(text).toContain("… wants to connect");
  expect(Array.from(text.replace(" wants to connect", ""))).toHaveLength(40);
  await expect(panel(page).locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined();
  // The panel stays inside its 460 px width however long the name is.
  const box = await panel(page).boundingBox();
  expect(box?.width).toBe(460);
});

test("150 px from the top, and never closer than 24 px to an edge", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, "request");
  await armed(page, "Claude Desktop");
  const box = await panel(page).boundingBox();
  expect(box?.y).toBe(150);
  expect(box?.x).toBe((1280 - 460) / 2);
  await page.setViewportSize({ width: 420, height: 360 });
  const small = await panel(page).boundingBox();
  expect(small?.y).toBe(24);
  expect(small?.x).toBe(24);
  expect(small?.width).toBe(420 - 48);
  // The rest is reached by scrolling inside the window.
  const scrolls = await page.evaluate(() => {
    const v = document.querySelector(".sq-pairing-viewport");
    return v ? v.scrollHeight > v.clientHeight : false;
  });
  expect(scrolls).toBe(true);
});

test("keys pressed in the panel never reach the library behind it", async ({ page }) => {
  await open(page, "idle");
  const first = page.getByRole("option").first();
  await first.click();
  await expect(first).toHaveAttribute("aria-selected", "true");
  await ask(page, "Claude Desktop");
  await armed(page, "Claude Desktop");
  // (Backspace is left out: in Playwright's WebKit it navigates the page back.)
  await page.keyboard.press("Delete");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByText(/^Moved /)).toHaveCount(0);
  await expect(
    page.getByRole("toolbar", { name: "Selection" }).getByText("1 selected"),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__squurlShell?.grid?.controller.total)).toBe(24);
});

test("the dialog is named by its title and described by its text", async ({ page }) => {
  await open(page, "request");
  await armed(page, "Claude Desktop");
  await expect(
    page.getByRole("alertdialog", { name: "Claude Desktop wants to connect" }),
  ).toBeVisible();
  await expect(panel(page)).toHaveAccessibleDescription(
    /Everything is logged. A change can be undone unless the same thing was changed since/,
  );
});

test("a panel that replaces another is armed afresh", async ({ page }) => {
  // Every wait below is on a condition, and the presses count from the page's paused clock, so
  // only the budget depends on the machine: at a 60x CPU slowdown the steps alone took over 30 s
  // (the default) and the test timed out. These are hang bounds, not expectations.
  test.setTimeout(120_000);
  await open(page, "two-requests");
  await armed(page, "Claude Desktop");
  // Pausing after the answer raced the exit motion: on a loaded machine Cursor's panel was
  // already up when pauseAt jumped the clock 1 s, which armed it. So the clock stops before the
  // answer, and the page notes the clock's time when Cursor's panel appears (in the same task
  // that arms it). The exit waits one frame on the page's clock, so frames are stepped until
  // then, and the presses below count from that noted time, whatever the machine's speed.
  type Noted = { __cursorShownAt?: number };
  await page.evaluate(() => {
    new MutationObserver((_, observer) => {
      const title = document.querySelector("[role='alertdialog'] .sq-pairing-title");
      if (title?.textContent === "Cursor wants to connect") {
        (window as Noted).__cursorShownAt = performance.now();
        observer.disconnect();
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await pauseAhead(page);
  await allow(page).click();
  await expect
    .poll(
      async () => {
        const shown = await page.evaluate(() => (window as Noted).__cursorShownAt !== undefined);
        if (!shown) await page.clock.runFor(16);
        return shown;
      },
      { intervals: [0], timeout: 60_000 },
    )
    .toBe(true);
  await expect(panel(page).getByRole("heading")).toHaveText("Cursor wants to connect", {
    timeout: 30_000,
  });
  const since = await page.evaluate(
    () => performance.now() - ((window as Noted).__cursorShownAt ?? Number.NaN),
  );
  expect(since).toBeLessThan(499);
  await allow(page).click({ force: true });
  await allow(page).focus();
  await page.keyboard.press("Enter");
  await page.clock.runFor(499 - since);
  await allow(page).focus();
  await page.keyboard.press("Enter");
  expect(await pending(page)).toEqual(["Cursor"]);
  await page.clock.runFor(1);
  await allow(page).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => pending(page)).toEqual([]);
});

test("a press that began while unarmed does not answer when released later", async ({ page }) => {
  await open(page, "idle");
  await pauseAhead(page);
  await ask(page, "Claude Desktop");
  await expect(panel(page)).toBeAttached();
  await page.clock.runFor(100);
  const box = await allow(page).boundingBox();
  if (!box) throw new Error("no Allow button");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.clock.runFor(900);
  await page.mouse.up();
  expect(await pending(page)).toEqual(["Claude Desktop"]);
  await expect(panel(page)).toBeVisible();
  // A fresh press now answers.
  await allow(page).click();
  await expect.poll(() => pending(page)).toEqual([]);
});

test("a double click answers once", async ({ page }) => {
  await open(page, "request");
  await armed(page, "Claude Desktop");
  await allow(page).dblclick();
  await expect(panel(page)).toHaveCount(0);
  expect(await calls(page, "clients.answerPairing")).toBe(1);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});

test("a request that goes away while shown closes its panel and answers nothing", async ({
  page,
}) => {
  await open(page, "two-requests");
  await armed(page, "Claude Desktop");
  await radio(page, "Organize").click();
  await page.evaluate(() => window.__pairingMock?.drop("Claude Desktop"));
  await page.clock.fastForward(2100); // the next read of the list
  await expect(panel(page).getByRole("heading")).toHaveText("Cursor wants to connect");
  // The next request starts at Read, and nothing was answered for either.
  await expect(radio(page, "Read")).toHaveAttribute("aria-checked", "true");
  expect(await calls(page, "clients.answerPairing")).toBe(0);
  expect((await registry(page)).clients.some((c) => c.name === "Claude Desktop")).toBe(false);
});

test("no shortcut acts on the library while the panel is open, wherever focus is", async ({
  page,
}) => {
  await open(page, "idle");
  const first = page.getByRole("option").first();
  await first.click();
  await page.keyboard.press("Delete");
  await expect(page.getByText(/^Moved /)).toBeVisible();
  const total = () => page.evaluate(() => window.__squurlShell?.grid?.controller.total);
  await expect.poll(total).toBe(23);
  await ask(page, "Claude Desktop");
  await armed(page, "Claude Desktop");
  // Cmd+Z from inside the panel, then from nowhere (focus dropped to the page).
  await page.keyboard.press("ControlOrMeta+z");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await page.keyboard.press("ControlOrMeta+2");
  expect(await total()).toBe(23);
  await expect(panel(page)).toBeVisible();
  expect(await pending(page)).toEqual(["Claude Desktop"]);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  // Closed, Cmd+Z works again: the check above was not vacuous.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(total).toBe(24);
});

test("a core without the service: no panel, no toast, and no asking every 2 s", async ({
  page,
}) => {
  await open(page, "service-missing");
  await page.clock.fastForward(1000);
  const before = await calls(page, "clients.list");
  expect(before).toBeGreaterThan(0);
  await page.clock.fastForward(20_000);
  expect(await calls(page, "clients.list")).toBe(before);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
  // The window becomes active again: one more read, then quiet again.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => calls(page, "clients.list")).toBe(before + 1);
  await page.clock.fastForward(20_000);
  expect(await calls(page, "clients.list")).toBe(before + 1);
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});

test("the file asking: the app bundle as selectable text, the full path for assistive technology", async ({
  page,
}) => {
  await open(page, "request");
  await armed(page, "Claude Desktop");
  const path = panel(page).locator(".sq-pairing-path");
  await expect(path.locator("[aria-hidden='true']")).toHaveText("/Applications/Claude.app");
  await expect(path).toHaveAttribute("title", "/Applications/Claude.app");
  await expect(panel(page)).toHaveAccessibleDescription(
    /\/Applications\/Claude\.app Apps choose their own names\. This is the file asking\./,
  );
  // Selecting the line copies the path once, not twice.
  const selected = await path.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    return sel?.toString().trim();
  });
  expect(selected).toBe("/Applications/Claude.app");
});

// Once a panel has been shown for 500 ms, nothing but a new request may refuse an honest press:
// not the 2 s re-read of the list, a level chosen, another app asking, or the window becoming
// active. Each of those runs on a paused clock and the press follows at once, so a re-arm would
// refuse it. The popup is marked first: a remount would replace the element.
type Marked = HTMLElement & { __sqMarked?: boolean };
const mark = (page: Page) =>
  panel(page).evaluate((el) => {
    (el as Marked).__sqMarked = true;
  });
const marked = (page: Page) => panel(page).evaluate((el) => (el as Marked).__sqMarked === true);

/** Claude Desktop's panel on a paused clock, armed and marked. */
async function shownArmed(page: Page): Promise<void> {
  await open(page, "idle");
  await pauseAhead(page);
  await ask(page, "Claude Desktop");
  await expect(panel(page).getByRole("heading")).toHaveText("Claude Desktop wants to connect");
  await page.clock.runFor(600);
  await mark(page);
}

/** Steps the paused clock 25 ms at a time until the list has been read again (at most 2 s). */
async function untilRead(page: Page): Promise<void> {
  const before = await calls(page, "clients.list");
  await expect
    .poll(
      async () => {
        const n = await calls(page, "clients.list");
        if (n === before) await page.clock.runFor(25);
        return n;
      },
      { intervals: [0], timeout: 20_000 },
    )
    .toBeGreaterThan(before);
}

for (const [button, outcome] of [
  ["Allow", "allowed"],
  ["Don’t Allow", "declined"],
] as const) {
  test(`${button} answers the first press made just after the 2 s re-read`, async ({ page }) => {
    await shownArmed(page);
    await untilRead(page);
    expect(await marked(page)).toBe(true);
    await (button === "Allow" ? allow(page) : decline(page)).click();
    await expect.poll(() => pending(page)).toEqual([]);
    const allowed = (await registry(page)).clients.some((c) => c.name === "Claude Desktop");
    expect(allowed).toBe(outcome === "allowed");
  });
}

test("a level chosen across a re-read, then Allow at once, allows at that level", async ({
  page,
}) => {
  await shownArmed(page);
  await radio(page, "Organize").click();
  await untilRead(page);
  await radio(page, "Add").click();
  await allow(page).click();
  await expect.poll(() => pending(page)).toEqual([]);
  expect((await registry(page)).clients).toContainEqual({
    name: "Claude Desktop",
    scopes: ["read", "add"],
  });
  expect(await calls(page, "clients.answerPairing")).toBe(1);
});

test("a press held while the list is read and the window becomes active answers on release", async ({
  page,
}) => {
  await shownArmed(page);
  const box = await allow(page).boundingBox();
  if (!box) throw new Error("no Allow button");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await untilRead(page);
  const before = await calls(page, "clients.list");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => calls(page, "clients.list")).toBeGreaterThan(before);
  expect(await marked(page)).toBe(true);
  await page.mouse.up();
  await expect.poll(() => pending(page)).toEqual([]);
});

test("the window becoming active, or another app asking, leaves the shown panel armed", async ({
  page,
}) => {
  await shownArmed(page);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await ask(page, "Cursor");
  await expect.poll(() => pending(page)).toEqual(["Claude Desktop", "Cursor"]);
  await expect(panel(page).getByRole("heading")).toHaveText("Claude Desktop wants to connect");
  expect(await marked(page)).toBe(true);
  await allow(page).click();
  await expect.poll(() => pending(page)).toEqual(["Cursor"]);
  expect((await registry(page)).clients.map((c) => c.name)).toContain("Claude Desktop");
});

test("a panel that replaces a dropped request starts unarmed", async ({ page }) => {
  await shownArmed(page);
  await ask(page, "Cursor");
  await expect.poll(() => pending(page)).toEqual(["Claude Desktop", "Cursor"]);
  await page.evaluate(() => window.__pairingMock?.drop("Claude Desktop"));
  // The 2 s re-read closes Claude's panel; Cursor's opens after the exit motion. The clock moves
  // in 16 ms steps until it shows, then both buttons are pressed at once.
  await untilRead(page);
  await expect
    .poll(async () => {
      const title = await page
        .locator("[role='alertdialog'] .sq-pairing-title")
        .first()
        .textContent()
        .catch(() => null);
      const shown = title === "Cursor wants to connect";
      if (!shown) await page.clock.runFor(16);
      return shown;
    })
    .toBe(true);
  await allow(page).click({ force: true });
  await decline(page).click({ force: true });
  await allow(page).focus();
  await page.keyboard.press("Enter");
  expect(await pending(page)).toEqual(["Cursor"]);
  await page.clock.runFor(600);
  await allow(page).click();
  await expect.poll(() => pending(page)).toEqual([]);
  expect(await calls(page, "clients.answerPairing")).toBe(1);
});

test("a press abandoned while unarmed does not stop a later press from answering", async ({
  page,
}) => {
  await open(page, "idle");
  await pauseAhead(page);
  await ask(page, "Claude Desktop");
  await expect(panel(page)).toBeAttached();
  await page.clock.runFor(100);
  // Pressed too early, then dragged off and let go: no click.
  const box = await allow(page).boundingBox();
  if (!box) throw new Error("no Allow button");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await page.clock.runFor(900);
  expect(await pending(page)).toEqual(["Claude Desktop"]);
  // Assistive technology presses with a click and no pointer or key press (detail 0).
  await allow(page).evaluate((el) => (el as HTMLElement).click());
  await expect.poll(() => pending(page)).toEqual([]);
});

/** Claude Desktop's panel on a paused clock, 100 ms after it was shown: not yet armed. */
async function shownUnarmed(page: Page): Promise<void> {
  await open(page, "idle");
  await pauseAhead(page);
  await ask(page, "Claude Desktop");
  await expect(panel(page)).toBeAttached();
  await page.clock.runFor(100);
}

async function pointAt(page: Page, button: ReturnType<typeof allow>): Promise<void> {
  const box = await button.boundingBox();
  if (!box) throw new Error("no button");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

test("a Space press begun unarmed never answers, though focus leaves and comes back", async ({
  page,
}) => {
  await shownUnarmed(page);
  await allow(page).focus();
  await page.keyboard.down(" ");
  // Focus moves off and back while the key is held: WebKit still clicks on release.
  await radio(page, "Read").focus();
  await allow(page).focus();
  await page.clock.runFor(900);
  await page.keyboard.up(" ");
  await page.clock.runFor(50);
  expect(await pending(page)).toEqual(["Claude Desktop"]);
  // Armed now. The window going inactive and back blurs the button without moving focus: a
  // press that was under way then never answers either.
  await page.keyboard.down(" ");
  await allow(page).evaluate((el) => {
    el.dispatchEvent(new FocusEvent("blur"));
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  await page.keyboard.up(" ");
  await page.clock.runFor(50);
  expect(await pending(page)).toEqual(["Claude Desktop"]);
  // A fresh press now answers.
  await page.keyboard.press(" ");
  await expect.poll(() => pending(page)).toEqual([]);
});

test("a pointer press begun unarmed never answers, dragged off and back or onto the other button", async ({
  page,
}) => {
  await shownUnarmed(page);
  await pointAt(page, allow(page));
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.clock.runFor(900);
  await pointAt(page, allow(page));
  await page.mouse.up();
  await page.clock.runFor(50);
  expect(await pending(page)).toEqual(["Claude Desktop"]);
  // Pressed on Don’t Allow and let go on Allow: neither button is clicked.
  await pointAt(page, decline(page));
  await page.mouse.down();
  await pointAt(page, allow(page));
  await page.mouse.up();
  await page.clock.runFor(50);
  expect(await pending(page)).toEqual(["Claude Desktop"]);
});
