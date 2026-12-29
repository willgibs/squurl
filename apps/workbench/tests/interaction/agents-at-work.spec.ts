import { expect, type Page, test } from "@playwright/test";
import { pauseAhead } from "../helpers/clock.ts";
import { narrowUntil } from "../helpers/folds.ts";
import { atRest, openStory } from "../helpers/story.ts";

// An agent at work, seen from the main window (round 12, board 1, option A), on the mock core
// (App/Agents at work › Live): agent apps connect and act through `__agentsMock.app(name)`.

const LIVE = "app-agents-at-work--live";
// An app's name is isolated from the sentence around it.
const named = (app: string) =>
  `${String.fromCodePoint(0x2068)}${app}${String.fromCodePoint(0x2069)}`;

const agentsButton = (page: Page) => page.locator("#sq-agents-button");
const capsule = (page: Page) => page.locator(".sq-agent-capsule");
const popover = (page: Page) => page.getByRole("dialog", { name: "Agents" });
const calls = async (page: Page, command: string) =>
  ((await page.evaluate(() => window.__agentsMock?.calls())) ?? []).filter((c) => c === command);
const history = async (page: Page) =>
  (await page.evaluate(() => window.__agentsMock?.history())) ?? [];

async function connect(page: Page, app: string): Promise<void> {
  await page.evaluate((app) => {
    window.__agentsMock?.app(app);
  }, app);
}

/** What an app does: reads, tags three pictures, or makes the collection "Picks". */
async function act(page: Page, app: string, what: "read" | "tag" | "collect"): Promise<void> {
  await page.evaluate(
    async ([app, what]) => {
      const c = window.__agentsMock?.app(app);
      if (!c) throw new Error("No story");
      if (what === "collect") {
        await c.call("collections.create", { name: "Picks" });
        return;
      }
      const { rows } = await c.call("items.query", {});
      if (what === "tag") {
        await c.call("tags.add", { name: "serif", itemIds: rows.slice(0, 3).map((r) => r[0]) });
      }
    },
    [app, what] as const,
  );
}

/** Everything the shell's announcer says from now on. */
async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const el = document.querySelector("[data-announcer]");
    const w = window as unknown as { __said: string[] };
    w.__said = [];
    if (el)
      new MutationObserver(() => {
        if (el.textContent) w.__said.push(el.textContent);
      }).observe(el, { childList: true, characterData: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { __said: string[] }).__said);
}

test("an app connects (a dot), works (the capsule), and five seconds after its last command the dot is back", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, LIVE);
  await expect(agentsButton(page)).toHaveAccessibleName("Agents: none working");
  await connect(page, "Claude Desktop");
  await expect(agentsButton(page)).toHaveAccessibleName(`${named("Claude Desktop")} is connected`);
  await expect(page.locator(".sq-shell-agents-button-dot")).toBeVisible();
  const said = await listen(page);
  await pauseAhead(page);
  await act(page, "Claude Desktop", "tag");
  await expect(capsule(page)).toContainText(`${named("Claude Desktop")} is tagging`);
  await expect(agentsButton(page)).toHaveCount(0);
  await page.clock.runFor(4900);
  await expect(capsule(page)).not.toHaveAttribute("data-leaving");
  await page.clock.runFor(200);
  await page.clock.resume();
  await expect(capsule(page)).toHaveCount(0);
  await expect(page.locator(".sq-shell-agents-button-dot")).toBeVisible();
  await expect(agentsButton(page)).toHaveAccessibleName(`${named("Claude Desktop")} is connected`);
  // Said once when it started, not for each of its two commands.
  const told = (await said()).filter((s) => s.includes("Claude Desktop"));
  expect(told).toHaveLength(1);
  expect(told[0]).toMatch(/ is (searching|tagging)$/);
});

test("Pause sends one pause on a double click; the agents button then carries the pause mark and opens the popover", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, LIVE);
  await connect(page, "Claude Desktop");
  await expect(agentsButton(page)).toHaveAccessibleName(`${named("Claude Desktop")} is connected`);
  await pauseAhead(page);
  await act(page, "Claude Desktop", "tag");
  const pause = capsule(page).getByRole("button", { name: "Pause" });
  await expect(pause).toBeVisible();
  // A slow core: the second click comes while the first is still on its way.
  await page.evaluate(() => window.__agentsMock?.hold("clients.setAccess"));
  await pause.dblclick();
  await page.evaluate(() => window.__agentsMock?.release("clients.setAccess"));
  await page.clock.resume();
  await expect(agentsButton(page)).toHaveAccessibleName("Agents are paused");
  await expect(page.locator(".sq-shell-agents-button-paused")).toBeVisible();
  expect(await calls(page, "clients.setAccess")).toHaveLength(1);
  // A click on the paused agents button opens the popover; it never resumes by itself.
  await agentsButton(page).click();
  await expect(popover(page).getByRole("button", { name: "Resume All" })).toBeVisible();
  expect(await calls(page, "clients.setAccess")).toHaveLength(1);
});

test("the popover by keyboard: Enter on the agents button opens it, Escape closes it and focus is back on the agents button", async ({
  page,
}) => {
  await openStory(page, LIVE);
  await connect(page, "Claude Desktop");
  await expect(agentsButton(page)).toHaveAccessibleName(`${named("Claude Desktop")} is connected`);
  await agentsButton(page).focus();
  await page.keyboard.press("Enter");
  const pauseAll = popover(page).getByRole("button", { name: "Pause All" });
  await expect(pauseAll).toBeFocused();
  await expect(
    popover(page).getByRole("listitem").filter({ hasText: "Claude Desktop" }),
  ).toContainText("Connected");
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await expect(agentsButton(page)).toBeFocused();
  // Open Agents page: Settings, on Agents.
  await page.keyboard.press("Enter");
  await expect(pauseAll).toBeFocused();
  await popover(page).getByRole("button", { name: "Open Agents Page" }).focus();
  await page.keyboard.press("Enter");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "Agents" })).toBeVisible();
});

test("Undo on a row undoes that change and the row says so; Cmd+Z takes the undo back", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, LIVE);
  await connect(page, "Claude Desktop");
  await expect(agentsButton(page)).toHaveAccessibleName(`${named("Claude Desktop")} is connected`);
  await pauseAhead(page);
  await act(page, "Claude Desktop", "collect");
  await expect(capsule(page)).toBeVisible();
  // Once the app has stopped, the agents button opens the popover.
  await page.clock.runFor(5100);
  await page.clock.resume();
  await expect(capsule(page)).toHaveCount(0);
  await agentsButton(page).click();
  const row = popover(page).getByRole("listitem").filter({ hasText: "Picks" });
  const undo = row.getByRole("button", { name: /^Undo: / });
  await expect(undo).toHaveCSS("opacity", "0");
  // A hover is one pointer position: if the popover is still coming in, the row slides out from
  // under it and nothing hovers it again.
  await atRest(popover(page));
  await row.hover();
  await expect(undo).toHaveCSS("opacity", "1");
  await undo.click();
  await expect(row).toContainText("Undone by you");
  expect(await history(page)).toContainEqual({ command: "collections.create", undone: true });
  // The undo is the person's own change, on the window's undo log.
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(async () => (await history(page)).find((a) => a.command === "collections.create"))
    .toEqual({ command: "collections.create", undone: false });
});

test("an app in the popover has its own icon, as on the Agents page, and its letter only without one", async ({
  page,
}) => {
  await openStory(page, "app-agents-at-work--popover");
  const tile = (app: string) =>
    popover(page).getByRole("listitem").filter({ hasText: app }).first().locator(".sq-app-tile");
  await expect(tile("Claude Desktop")).toHaveAttribute("data-icon", "");
  await expect(tile("Claude Desktop").locator("img")).toBeVisible();
  await expect(tile("Cursor")).toHaveText("C");
  await expect(tile("Cursor").locator("img")).toHaveCount(0);
  // Both take the same room, so the names stand under each other.
  const room = async (app: string) => {
    const box = await tile(app).boundingBox();
    // WebKit's boxes are off by some ten-thousandths of a pixel, not always the same ones.
    return [box?.x, box?.width, box?.height].map((n) => Math.round((n ?? 0) * 100) / 100);
  };
  expect(await room("Claude Desktop")).toEqual(await room("Cursor"));
});

test("a read is a row in the history's words with no Undo, also when it comes while the popover is open", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, LIVE);
  await connect(page, "Cursor");
  await expect(agentsButton(page)).toHaveAccessibleName(`${named("Cursor")} is connected`);
  await pauseAhead(page);
  await act(page, "Cursor", "read");
  await expect(capsule(page)).toContainText(`${named("Cursor")} is searching`);
  await page.locator("#sq-agents-capsule").click();
  await page.clock.resume();
  await expect(popover(page)).toBeVisible();
  // The library recorded the search (contract 0.14.0): the Agents page feed's words, no Undo.
  const read = popover(page).getByRole("listitem").filter({ hasText: "Searched the library" });
  await expect(read).toContainText(`${named("Cursor")} · now`);
  await expect(read.getByRole("button")).toHaveCount(0);
  // The popover stays open as the capsule leaves and the agents button comes back.
  await expect(capsule(page)).toHaveCount(0, { timeout: 10_000 });
  await expect(popover(page)).toBeVisible();
  // A second search while it is open joins the first: the same row, its count from the history.
  await act(page, "Cursor", "read");
  await expect(read).toContainText("Searched the library 2 times");
  await expect(
    popover(page).getByRole("list", { name: "Recent activity" }).getByRole("listitem"),
  ).toHaveCount(1);
  await expect(popover(page).getByRole("button", { name: /^Undo/ })).toHaveCount(0);
});

test("a row's Undo acts once on a double click and on a held Return, and so does Pause", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, LIVE);
  await connect(page, "Claude Desktop");
  await expect(agentsButton(page)).toHaveAccessibleName(`${named("Claude Desktop")} is connected`);
  await act(page, "Claude Desktop", "collect");
  await act(page, "Claude Desktop", "tag");
  await expect(capsule(page)).toHaveCount(0, { timeout: 10_000 });
  await agentsButton(page).click();
  // The keyboard first: once the popover has taken the focus, and before a row's Undo, gone
  // with the focus, leaves the popover to place it again.
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-shell-agents-pop")))
    .toBe(true);
  const tagged = popover(page).getByRole("listitem").filter({ hasText: "serif" });
  const tagUndo = tagged.getByRole("button", { name: /^Undo: / });
  await tagUndo.focus();
  await expect(tagUndo).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(tagged).toContainText("Undone by you");
  const picks = popover(page).getByRole("listitem").filter({ hasText: "Picks" });
  await picks.getByRole("button", { name: /^Undo: / }).dblclick();
  await expect(picks).toContainText("Undone by you");
  expect(await calls(page, "history.undo")).toHaveLength(2);
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  // Pause, held down while the app works.
  await pauseAhead(page);
  await act(page, "Claude Desktop", "read");
  const pause = capsule(page).getByRole("button", { name: "Pause" });
  await pause.focus();
  await expect(pause).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.clock.resume();
  await expect(agentsButton(page)).toHaveAccessibleName("Agents are paused");
  expect(await calls(page, "clients.setAccess")).toHaveLength(1);
});

test("with no app connected the agents button says so and leads to where one is connected", async ({
  page,
}) => {
  await openStory(page, LIVE);
  await expect(agentsButton(page)).toHaveAccessibleName("Agents: none working");
  await agentsButton(page).click();
  await expect(popover(page)).toContainText("No agent is working");
  await expect(popover(page)).toContainText(
    "Connect an app, and it asks you here before it can do anything.",
  );
  // Nothing was ever done: no Activity to open, and nothing to pause.
  await expect(popover(page).getByRole("button")).toHaveCount(1);
  const connects = popover(page).getByRole("button", { name: "Connect an App" });
  await expect(connects).toHaveAccessibleDescription(/^No agent is working/);
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await expect(agentsButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(connects).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(popover(page)).toHaveCount(0);
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
  await expect(settings.getByRole("button", { name: "Connect an App" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await expect(agentsButton(page)).toBeFocused();
});

test("with agents off the popover says that, and only Settings turns them on", async ({ page }) => {
  await openStory(page, "app-agents-at-work--popover-off");
  await expect(popover(page)).toContainText("Agents are off");
  await popover(page).getByRole("button", { name: "Turn On Agents…" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("button", { name: "Turn On Agents" })).toBeVisible();
  expect(await calls(page, "clients.setAccess")).toHaveLength(0);
});

test("a library without agents has no button for them; it comes as they are turned on, and by Settings until then", async ({
  page,
}) => {
  await openStory(page, "app-agents-at-work--off");
  await expect(page.locator(".sq-grid-card").first()).toBeVisible();
  await expect(agentsButton(page)).toHaveCount(0);
  // The palette knows the way.
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("agents");
  await page.getByRole("option", { name: /^Settings: Agents/ }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Turn On Agents" }).click();
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await expect(agentsButton(page)).toHaveAccessibleName("Agents: none working");
});

test("once its app has quit, what an agent did can still be undone, and Activity opens", async ({
  page,
}) => {
  await openStory(page, LIVE);
  await connect(page, "Claude Desktop");
  await act(page, "Claude Desktop", "collect");
  await page.evaluate(() => window.__agentsMock?.close("Claude Desktop"));
  await expect(agentsButton(page)).toHaveAccessibleName("Agents: none working");
  await agentsButton(page).click();
  await expect(popover(page)).toContainText(
    `${named("Claude Desktop")} is paired but not connected.`,
  );
  const picks = popover(page).getByRole("listitem").filter({ hasText: "Picks" });
  await picks.getByRole("button", { name: /^Undo: / }).click();
  await expect(picks).toContainText("Undone by you");
  await popover(page).getByRole("button", { name: "Open Activity" }).click();
  await expect(popover(page)).toHaveCount(0);
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "Activity", level: 1 })).toBeVisible();
});

test("focus is never left to the page: not when the capsule leaves, nor when the last app goes with the popover open", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, LIVE);
  await connect(page, "Claude Desktop");
  await expect(agentsButton(page)).toHaveAccessibleName(`${named("Claude Desktop")} is connected`);
  await pauseAhead(page);
  await act(page, "Claude Desktop", "tag");
  await page.locator("#sq-agents-capsule").focus();
  await page.clock.runFor(5100);
  await page.clock.resume();
  await expect(capsule(page)).toHaveCount(0);
  await expect(agentsButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(popover(page)).toBeVisible();
  await expect(popover(page).getByRole("button", { name: "Pause All" })).toBeFocused();
  await page.evaluate(() => window.__agentsMock?.close("Claude Desktop"));
  // What the app did stays to be read and undone.
  await expect(popover(page)).toContainText("No agent is working");
  await expect(popover(page).getByRole("listitem").filter({ hasText: "serif" })).toHaveCount(1);
  await expect(popover(page).getByRole("button", { name: "Connect an App" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await expect(agentsButton(page)).toHaveAccessibleName("Agents: none working");
  await expect(agentsButton(page)).toBeFocused();
});

/** Where the toolbar's parts are once a resize has settled; for the agent capsule, what is cut. */
const parts = (page: Page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    for (let i = 0; i < 3; i++) await frame();
    const box = (el: Element | null) => {
      const b = el?.getBoundingClientRect();
      return b ? { left: b.left, right: b.right, width: b.width } : null;
    };
    const one = (sel: string) => box(document.querySelector(sel));
    const cap = document.querySelector(".sq-agent-capsule:not([data-folded])");
    const name = cap?.querySelector<HTMLElement>(".sq-shell-agent-name");
    const text = cap?.querySelector<HTMLElement>(".sq-shell-agent-text");
    return {
      bar: one(".sq-toolbar"),
      start: one(".sq-toolbar > :first-child"),
      // Under the fold point (round 15) the search is its button.
      search: one(".sq-toolbar .sq-shell-search-button") ?? one(".sq-toolbar .sq-search"),
      actions: one(".sq-toolbar .sq-toolbar-actions"),
      capsule: box(cap ?? null),
      words: box(cap?.querySelector(".sq-shell-agent-words") ?? null),
      pause: box(cap?.querySelector("[aria-label='Pause']") ?? null),
      // Only the name may be cut: the rest of the words keep their width.
      textCut: text ? text.scrollWidth > text.clientWidth : false,
      name: name ? { shown: name.getBoundingClientRect().width, whole: name.scrollWidth } : null,
      dot: !!document.querySelector("#sq-agents-button .sq-shell-agents-button-dot"),
    };
  });

test("as the window narrows the search gives way, then the name, then the capsule folds into the agents button, the same both ways", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const down: number[] = [];
  for (let w = 1400; w >= 720; w -= 20) down.push(w);
  const sweep = [...down, ...[...down].reverse()];
  // Nobody at work: where each part ends at each width.
  await page.setViewportSize({ width: 1400, height: 800 });
  await openStory(page, LIVE);
  const idle = new Map<number, Awaited<ReturnType<typeof parts>>>();
  for (const w of down) {
    await page.setViewportSize({ width: w, height: 800 });
    idle.set(w, await parts(page));
  }
  for (const story of ["working", "two-working", "long-name"]) {
    await page.setViewportSize({ width: 1400, height: 800 });
    await openStory(page, `app-agents-at-work--${story}`);
    const shows = new Map<number, boolean[]>();
    for (const w of sweep) {
      await page.setViewportSize({ width: w, height: 800 });
      const at = await parts(page);
      const was = idle.get(w);
      const where = `${story} at ${w}px`;
      if (!was?.start || !was.search || !was.actions || !at.bar || !at.start || !at.search)
        throw new Error(`No toolbar: ${where}`);
      if (!at.actions) throw new Error(`No actions: ${where}`);
      // No part ends further right than it does with nobody at work.
      expect(at.start.right, where).toBeLessThanOrEqual(was.start.right + 0.01);
      expect(at.search.right, where).toBeLessThanOrEqual(was.search.right + 0.01);
      expect(at.actions.right, where).toBeLessThanOrEqual(was.actions.right + 0.01);
      shows.set(w, [...(shows.get(w) ?? []), !!at.capsule]);
      if (!at.capsule) {
        // Folded: the agents button with its dot (w4) stands for the capsule.
        expect(at.dot, where).toBe(true);
        continue;
      }
      // Nothing overlaps, and all of it stays in the toolbar.
      expect(at.search.left, where).toBeGreaterThanOrEqual(at.start.right);
      expect(at.capsule.left, where).toBeGreaterThanOrEqual(at.search.right);
      expect(at.actions.left, where).toBeGreaterThanOrEqual(at.capsule.right);
      expect(at.actions.right, where).toBeLessThanOrEqual(at.bar.right + 0.01);
      expect(at.search.width, where).toBeGreaterThanOrEqual(200 - 0.01);
      // Nothing is cut but the name, which keeps 48 px or all of itself; never over 280 px.
      expect(at.capsule.width, where).toBeLessThanOrEqual(280 + 0.01);
      expect(at.textCut, where).toBe(false);
      expect(at.words && at.words.right <= at.capsule.right, where).toBe(true);
      expect(at.pause && at.pause.right <= at.capsule.right + 0.01, where).toBe(true);
      if (at.name)
        expect(at.name.shown, where).toBeGreaterThanOrEqual(Math.min(48, at.name.whole) - 1);
      // The search is at its least before the name is cut (a 280 px capsule cuts it anyway).
      if (at.name && at.name.shown < at.name.whole - 1 && at.capsule.width < 280 - 0.01)
        expect(at.search.width, where).toBeLessThan(200 + 0.5);
    }
    // The same answer going down and coming back up; shown at 1400, folded at 720.
    for (const [w, both] of shows) expect(new Set(both).size, `${story} at ${w}px`).toBe(1);
    expect(shows.get(1400), story).toEqual([true, true]);
    expect(shows.get(720), story).toEqual([false, false]);
  }
});

test("folded, the agents button says what the capsule would, opens the popover, and keeps the focus as the window changes", async ({
  page,
}) => {
  await openStory(page, "app-agents-at-work--working-narrow");
  const narrow = await narrowUntil(page, () => capsule(page).isHidden());
  // Just wide enough for the capsule.
  const wide = { width: narrow + 20, height: 800 };
  await page.setViewportSize(wide);
  await expect(capsule(page)).toBeVisible();
  // The capsule's own fade-in on opening has ended: only then does "it does not fade in again"
  // below mean the resize, not a slow machine still showing the first fade.
  await expect
    .poll(() =>
      capsule(page).evaluate(
        (el) => el.getAnimations().filter((a) => a.playState === "running").length,
      ),
    )
    .toBe(0);
  const pause = capsule(page).getByRole("button", { name: "Pause" });
  await pause.focus();
  await page.setViewportSize({ width: narrow, height: 800 });
  await expect(capsule(page)).toBeHidden();
  await expect(agentsButton(page)).toBeFocused();
  await expect(agentsButton(page)).toHaveAccessibleName(`${named("Claude Desktop")} is tagging`);
  await agentsButton(page).click();
  await expect(popover(page).getByText("Working now")).toBeVisible();
  await expect(popover(page).getByRole("button", { name: "Pause All" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(agentsButton(page)).toBeFocused();
  // Wide enough again: the capsule is back at once and takes the focus the agents button had.
  await page.setViewportSize(wide);
  await expect(capsule(page)).toBeVisible();
  // Back by a resize, it does not fade in again.
  const fading = await capsule(page).evaluate(
    (el) => el.getAnimations().filter((a) => a.playState === "running").length,
  );
  expect(fading).toBe(0);
  await expect(agentsButton(page)).toHaveCount(0);
  await expect(page.locator("#sq-agents-capsule")).toBeFocused();
});
