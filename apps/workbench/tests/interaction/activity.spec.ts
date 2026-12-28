import { expect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory, remountStory } from "../helpers/story.ts";

// What agents did (R8-6) in the whole app on the mock core (App/Settings in app › Worked): Claude
// Desktop made a collection and filled it in one session, Cursor tagged items in another. The
// mock's history is the truth checked after each undo.

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
/** The last session, on the Agents page. */
const recent = (page: Page) => settings(page).getByRole("region", { name: "Recent activity" });
/** All of them, on the Activity page. */
const feed = (page: Page) => settings(page).locator(".sq-activity-page");
const history = (page: Page) => page.evaluate(() => window.__settingsMock?.history());
const undone = async (page: Page) =>
  ((await history(page)) ?? []).filter((a) => a.undone).map((a) => a.command);

async function open(
  page: Page,
  story: "worked" | "paired" | "reads-and-removed" | "worked-and-undid",
  where: "Activity" | "Agents" = "Activity",
): Promise<void> {
  await page.clock.install();
  await openStory(page, `app-settings-in-app--${story}`);
  await page.keyboard.press("ControlOrMeta+,");
  await expect(settings(page)).toBeVisible();
  if (where === "Activity") await settings(page).getByRole("link", { name: "Activity" }).click();
}

test("a row's Undo shows on hover and undoes that change once the core confirms", async ({
  page,
}) => {
  await open(page, "worked");
  const row = feed(page).getByRole("listitem").filter({ hasText: "Added 2 items to Picks" }).last();
  const undo = row.getByRole("button", { name: "Undo: Added 2 items to Picks" });
  await expect(undo).toHaveCSS("opacity", "0");
  await row.hover();
  await expect(undo).toHaveCSS("opacity", "1");
  await undo.dblclick();
  await expect(row).toContainText("Undone by you");
  expect(await undone(page)).toEqual(["collections.addItems"]);
  // The session stays, with Undo session for what is left.
  await expect(
    feed(page).getByRole("button", { name: "Undo Session of Claude Desktop" }),
  ).toBeVisible();
});

test("a row's Undo from the keyboard: it shows while focused, and Return undoes", async ({
  page,
}) => {
  await open(page, "worked");
  const undo = feed(page).getByRole("button", { name: "Undo: Tagged 3 items with wayfinding" });
  await undo.focus();
  await expect(undo).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  await expect(
    feed(page).getByRole("listitem").filter({ hasText: "Tagged 3 items with wayfinding" }).last(),
  ).toContainText("Undone by you");
  expect(await undone(page)).toEqual(["tags.add"]);
  // Its Undo is gone: the row has the focus, so that Tab goes on from there.
  await expect(
    feed(page).getByRole("listitem").filter({ hasText: "Tagged 3 items with wayfinding" }).last(),
  ).toBeFocused();
});

test("Undo session undoes every change of it; the session stays, marked Undone", async ({
  page,
}) => {
  await open(page, "worked");
  await feed(page).getByRole("button", { name: "Undo Session of Claude Desktop" }).click();
  const session = feed(page).getByRole("listitem", { name: "Claude Desktop" });
  await expect(session.getByText("Undone", { exact: true })).toBeVisible();
  await expect(session.getByText("Undone by you")).toHaveCount(2);
  expect((await undone(page)).sort()).toEqual(["collections.addItems", "collections.create"]);
  // Still there after the page is read again.
  await page.keyboard.press("ControlOrMeta+,");
  await page.keyboard.press("ControlOrMeta+,");
  await expect(
    feed(page).getByRole("listitem", { name: "Claude Desktop" }).getByText("Undone", {
      exact: true,
    }),
  ).toBeVisible();
});

test("a refused undo leaves the session as it was, with a notice that stays", async ({ page }) => {
  await open(page, "worked");
  await expect(feed(page).getByRole("listitem", { name: "Claude Desktop" })).toBeVisible();
  await page.evaluate(() => window.__settingsMock?.rename("Picks", "Kept"));
  await feed(page).getByRole("button", { name: "Undo Session of Claude Desktop" }).click();
  await expect(settings(page).getByRole("alert")).toHaveText(
    /Could not undo\. Something else changed these items since\./,
  );
  await expect(feed(page).getByText("Undone by you")).toHaveCount(0);
  expect(await undone(page)).toEqual([]);
});

test("All Activity opens the Activity page; the filter shows one app's sessions", async ({
  page,
}) => {
  await open(page, "worked", "Agents");
  await recent(page).getByRole("button", { name: "All Activity" }).click();
  await expect(settings(page).getByRole("heading", { name: "Activity", level: 1 })).toBeFocused();
  await expect(settings(page).getByRole("link", { name: "Activity" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const filter = settings(page).getByRole("group", { name: "Show" });
  await filter.getByRole("button", { name: "Cursor" }).click();
  await expect(settings(page).getByText("Tagged 3 items with wayfinding")).toBeVisible();
  await expect(settings(page).getByText("Created collection Picks")).toHaveCount(0);
  await filter.getByRole("button", { name: "All Apps" }).click();
  await expect(settings(page).getByText("Created collection Picks")).toBeVisible();
  await settings(page).getByRole("link", { name: "Agents" }).click();
  await expect(settings(page).getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
});

test("the Agents page shows the last session alone, drawn as the Activity page draws it", async ({
  page,
}) => {
  await open(page, "worked", "Agents");
  await expect(recent(page).locator(".sq-activity-session")).toHaveCount(1);
  const drawn = (where: ReturnType<typeof recent>) =>
    where
      .locator(".sq-activity-session")
      .first()
      .evaluate((session) => {
        const at = session.getBoundingClientRect();
        return [...session.querySelectorAll("*")].map((el) => {
          const r = el.getBoundingClientRect();
          return [r.x - at.x, r.y - at.y, r.width, r.height].map(Math.round);
        });
      });
  const here = await drawn(recent(page));
  await recent(page).getByRole("button", { name: "All Activity" }).click();
  await expect(feed(page).locator(".sq-activity-session")).toHaveCount(2);
  expect(await drawn(feed(page))).toEqual(here);
});

test("with nothing done yet, the column says so and offers no All Activity", async ({ page }) => {
  await open(page, "paired", "Agents");
  await expect(recent(page)).toContainText("Nothing yet");
  await expect(recent(page).getByRole("button", { name: "All Activity" })).toHaveCount(0);
});

test("a double click and a held Return send one undo; nothing shows undone before the core answers", async ({
  page,
}) => {
  await open(page, "worked");
  const sent = () => page.evaluate(() => window.__settingsMock?.sent("history.undo"));
  await page.evaluate(() => window.__settingsMock?.hold("history.undo"));
  await feed(page).getByRole("button", { name: "Undo Session of Cursor" }).dblclick();
  const claude = feed(page).getByRole("button", { name: "Undo Session of Claude Desktop" });
  await claude.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(feed(page).getByRole("button", { name: "Undoing…" })).toHaveCount(2);
  await expect(feed(page).getByText("Undone", { exact: false })).toHaveCount(0);
  expect(await undone(page)).toEqual([]);
  await page.evaluate(() => window.__settingsMock?.release("history.undo"));
  await expect(feed(page).getByText("Undone by you")).toHaveCount(3);
  expect(await sent()).toBe(2);
  await expect(settings(page).getByRole("alert")).toHaveCount(0);
});

test("an app's own undo is its own row with no Undo, and the change says who undid it and when", async ({
  page,
}) => {
  await open(page, "worked-and-undid");
  const rows = feed(page).getByRole("listitem");
  const undid = rows.filter({ hasText: "Undid “Tagged 3 items with wayfinding”" }).last();
  await expect(undid).toBeVisible();
  await expect(undid.locator(".sq-activity-undid")).toHaveCount(1);
  await undid.hover();
  await expect(undid.getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  const tagged = rows.filter({ hasText: "Tagged 3 items with wayfinding", hasNotText: "Undid" });
  const time = /\d{1,2}:\d{2}(\s?[AP]M)?$/;
  await expect(tagged.locator(".sq-agents-sub")).toHaveText(/^Undone by Cursor at /);
  await expect(tagged.locator(".sq-agents-sub")).toHaveText(time);
  await expect(tagged.getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  // The person's own undo names "you", with its time.
  const added = rows.filter({ hasText: "Added 2 items to Picks" }).last();
  await added.hover();
  await added.getByRole("button", { name: "Undo: Added 2 items to Picks" }).click();
  await expect(added.locator(".sq-agents-sub")).toHaveText(/^Undone by you at /);
  await expect(added.locator(".sq-agents-sub")).toHaveText(time);
});

test("a history that cannot be read shows its panel on both surfaces, and Try again brings the list", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, "app-settings-in-app--worked");
  await page.evaluate(() => window.__settingsMock?.fail("history.list", true));
  await page.keyboard.press("ControlOrMeta+,");
  const fault = (where: ReturnType<typeof settings>) =>
    where.getByRole("status", { name: "Recent activity cannot be read" });
  await expect(fault(recent(page))).toBeVisible();
  await expect(fault(recent(page))).toContainText(
    "Squurl could not open its record of what apps did. Your library is not affected." +
      "Until it can be read, nothing here can be undone.",
  );
  await expect(recent(page)).not.toContainText("Nothing yet");
  await expect(recent(page).getByRole("list")).toHaveCount(0);
  await expect(recent(page).getByRole("button", { name: "All Activity" })).toHaveCount(0);
  // Read again and still unreadable: the panel stays.
  const reads = () => page.evaluate(() => window.__settingsMock?.sent("history.list") ?? 0);
  const before = await reads();
  await fault(recent(page)).getByRole("button", { name: "Try Again" }).click();
  await expect.poll(reads).toBeGreaterThan(before);
  await expect(fault(recent(page))).toBeVisible();
  // The Activity page shows the same panel, and Try again there brings the list.
  await settings(page).getByRole("link", { name: "Activity" }).click();
  await expect(fault(settings(page))).toBeVisible();
  await expect(settings(page)).not.toContainText("Nothing yet");
  await page.evaluate(() => window.__settingsMock?.fail("history.list", false));
  await fault(settings(page)).getByRole("button", { name: "Try Again" }).click();
  await expect(settings(page).getByText("Created collection Picks")).toBeVisible();
  await expect(fault(settings(page))).toHaveCount(0);
  await settings(page).getByRole("link", { name: "Agents" }).click();
  await expect(recent(page).getByRole("button", { name: "All Activity" })).toBeVisible();
  await expect(fault(recent(page))).toHaveCount(0);
});

test("an undo from the feed is the person's change: Cmd+Z, once Settings is closed, takes it back", async ({
  page,
}) => {
  await openStory(page, "app-shell--populated");
  await page.evaluate(() =>
    window.__shellMock?.agent.call("items.add", {
      inputs: [{ kind: "note", text: "From an agent" }],
    }),
  );
  await page.keyboard.press("ControlOrMeta+,");
  await expect(settings(page)).toBeVisible();
  // Settings opens on General the first time (R11-4); the feed is on Agents.
  await settings(page).getByRole("link", { name: "Agents" }).click();
  const session = recent(page).getByRole("listitem", { name: "Story agent" });
  await session.getByRole("button", { name: "Undo Session of Story agent" }).click();
  await expect(session.getByText("Undone", { exact: true })).toBeVisible();
  const agentUndone = () =>
    page.evaluate(
      () =>
        window.__shellMock?.library.tables.activities.some(
          (a) => a.clientName === "Story agent" && a.undoneBy !== undefined,
        ) ?? false,
    );
  expect(await agentUndone()).toBe(true);
  // Inside Settings, Cmd+Z is not the shell's (Settings is a dialog): the feed's undo stays.
  await page.keyboard.press("ControlOrMeta+z");
  // Guard: Cmd+Z inside Settings must undo nothing; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await agentUndone()).toBe(true);
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(agentUndone).toBe(false);
  await page.keyboard.press("ControlOrMeta+,");
  await expect(
    recent(page)
      .getByRole("listitem", { name: "Story agent" })
      .getByRole("button", { name: "Undo Session of Story agent" }),
  ).toBeVisible();
});

// ReadsAndRemoved: Zed tagged items and was removed; Claude Desktop searched in its session;
// Cursor then read items in a session of its own.

test("a removed app's session stays, its filter after the paired apps, and it can be undone", async ({
  page,
}) => {
  await open(page, "reads-and-removed");
  const filter = settings(page).getByRole("group", { name: "Show" });
  await expect(filter.getByRole("button")).toHaveText([
    "All Apps",
    "Claude Desktop",
    "Cursor",
    "Zed",
  ]);
  await filter.getByRole("button", { name: "Zed" }).click();
  const session = settings(page).getByRole("listitem", { name: "Zed" });
  await expect(session).toContainText("Tagged 4 items with type");
  await session.getByRole("button", { name: "Undo Session of Zed" }).click();
  await expect(session.getByText("Undone", { exact: true })).toBeVisible();
  expect(await undone(page)).toEqual(["tags.add"]);
});

test("a read row has no Undo, by mouse or by keyboard; a session of reads says read only", async ({
  page,
  browserName,
}) => {
  const tab = tabKey(browserName);
  await open(page, "reads-and-removed");
  const reading = feed(page).getByRole("listitem", { name: "Cursor" }).first();
  await expect(reading).toContainText("read only");
  const read = reading.getByRole("listitem").filter({ hasText: "Read 3 items" });
  await expect(read).toContainText("Reading changes nothing");
  await read.hover();
  await expect(reading.getByRole("button")).toHaveCount(0);
  // From the filter, Tab passes the session of reads by: it has nothing to press.
  await feed(page).getByRole("group", { name: "Show" }).getByRole("button").last().focus();
  await page.keyboard.press(tab);
  await expect(feed(page).getByRole("button", { name: "Undo Session of Cursor" })).toBeFocused();
  // In a session with changes, Tab from Undo session passes the read row to the first change: its
  // line, which opens its items, and then its Undo.
  await feed(page).getByRole("button", { name: "Undo Session of Claude Desktop" }).focus();
  await page.keyboard.press(tab);
  await expect(
    feed(page).getByRole("button", { name: "Added 2 items to Picks", exact: true }),
  ).toBeFocused();
  await page.keyboard.press(tab);
  await expect(
    feed(page).getByRole("button", { name: "Undo: Added 2 items to Picks" }),
  ).toBeFocused();
  expect(await page.evaluate(() => window.__settingsMock?.sent("history.undo"))).toBe(0);
});

test("Undo session on a session with reads and changes undoes only the changes", async ({
  page,
}) => {
  await open(page, "reads-and-removed");
  const session = feed(page).getByRole("listitem", { name: "Claude Desktop" });
  await expect(session).toContainText("· 2 changes");
  await expect(session).toContainText("Searched the library");
  await session.getByRole("button", { name: "Undo Session of Claude Desktop" }).click();
  await expect(session.getByText("Undone", { exact: true })).toBeVisible();
  await expect(session.getByText("Undone by you")).toHaveCount(2);
  await expect(session.getByText("Reading changes nothing")).toBeVisible();
  expect((await undone(page)).sort()).toEqual(["collections.addItems", "collections.create"]);
  expect(await page.evaluate(() => window.__settingsMock?.sent("history.undo"))).toBe(1);
});

test("Undo session on a mixed session and on a removed app's session sends one undo each, on a double click and a held Return", async ({
  page,
}) => {
  await open(page, "reads-and-removed");
  const sent = () => page.evaluate(() => window.__settingsMock?.sent("history.undo"));
  await page.evaluate(() => window.__settingsMock?.hold("history.undo"));
  await settings(page).getByRole("button", { name: "Undo Session of Claude Desktop" }).dblclick();
  await settings(page).getByRole("button", { name: "Undo Session of Zed" }).focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(settings(page).getByRole("button", { name: "Undoing…" })).toHaveCount(2);
  expect(await undone(page)).toEqual([]);
  await page.evaluate(() => window.__settingsMock?.release("history.undo"));
  await expect(settings(page).getByText("Undone", { exact: true })).toHaveCount(2);
  expect(await sent()).toBe(2);
  expect((await undone(page)).sort()).toEqual([
    "collections.addItems",
    "collections.create",
    "tags.add",
  ]);
  // Focus left the pressed Undo session: it is on that session's head, never the page body.
  await expect(
    settings(page).getByRole("listitem", { name: "Zed" }).locator(".sq-activity-head"),
  ).toBeFocused();
});

test("Try again reads once on a double click and on a held Return; read at last, focus stays on the page", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, "app-settings-in-app--worked");
  await page.evaluate(() => window.__settingsMock?.fail("history.list", true));
  await page.keyboard.press("ControlOrMeta+,");
  const fault = settings(page).getByRole("status", { name: "Recent activity cannot be read" });
  const again = fault.getByRole("button", { name: "Try Again" });
  await expect(again).toBeVisible();
  const reads = () => page.evaluate(() => window.__settingsMock?.sent("history.list") ?? 0);
  // A double click while the read is on its way: one read, and the button waits.
  let before = await reads();
  await page.evaluate(() => window.__settingsMock?.hold("history.list"));
  await again.dblclick();
  await expect(again).toHaveAttribute("aria-busy", "true");
  await page.evaluate(() => window.__settingsMock?.release("history.list"));
  await expect(again).not.toHaveAttribute("aria-busy", "true");
  // Guard: no second read may follow the first; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await reads()).toBe(before + 1);
  // A held Return: one read.
  before = await reads();
  await again.focus();
  await page.evaluate(() => window.__settingsMock?.hold("history.list"));
  for (let i = 0; i < 5; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.evaluate(() => window.__settingsMock?.release("history.list"));
  await expect(again).not.toHaveAttribute("aria-busy", "true");
  // Guard: no second read may follow the first; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await reads()).toBe(before + 1);
  // Read at last from the keyboard: the panel goes, and focus goes to the page's heading.
  await page.evaluate(() => window.__settingsMock?.fail("history.list", false));
  await again.focus();
  await page.keyboard.press("Enter");
  await expect(fault).toHaveCount(0);
  await expect(settings(page).getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
});

const bringIn = (page: Page, who: "window" | "squurl", ...names: string[]) =>
  page.evaluate(([who, names]) => window.__settingsMock?.bringIn(who, ...names), [
    who,
    names,
  ] as const);
/** On the day the mock's own clock begins: names go once their rows are too old to be kept. */
const openWorked = async (page: Page) => {
  await page.clock.setSystemTime("2026-11-13T12:00:00Z");
  await openStory(page, "app-settings-in-app--worked");
};
const rows = (page: Page, who: string) =>
  settings(page).getByRole("listitem", { name: who }).getByRole("listitem");
/** Squurl closed and opened again: the keys are the new window's from here on. */
const reopen = (page: Page) =>
  remountStory(page, page.locator(".sq-shell"), () => window.__settingsMock?.reopen());

test("folders that were brought in are one row with one Undo, whoever brought them", async ({
  page,
}) => {
  await openWorked(page);
  await bringIn(page, "squurl", "Posters");
  await bringIn(page, "window", "Inspiration");
  await page.keyboard.press("ControlOrMeta+,");
  // What the person did is no agent's: it is on the Activity page alone.
  await expect(recent(page).getByRole("listitem", { name: "squurl" })).toBeVisible();
  await expect(recent(page).getByRole("listitem", { name: "You" })).toHaveCount(0);
  await recent(page).getByRole("button", { name: "All Activity" }).click();
  await expect(rows(page, "squurl")).toHaveText([/Brought in “Posters”, 250 items$/]);
  await expect(rows(page, "You")).toHaveText([/Brought in “Inspiration”, 1,240 items$/]);
  const mine = settings(page).getByRole("listitem", { name: "You" });
  await expect(mine).not.toContainText("change");
  await expect(mine.getByRole("button", { name: /^Undo/ })).toHaveCount(1);
  await expect(settings(page).getByRole("button", { name: /Brought in 100 items/ })).toHaveCount(0);
  await mine.getByRole("button", { name: "Undo: Brought in “Inspiration”, 1,240 items" }).click();
  await expect(rows(page, "You")).toHaveText([/“Inspiration”, 1,240 items\s*Undone by you/]);
  await expect(mine.getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  // Undo in the window does not send it again: it goes on to what came in before it.
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  const brought = async () =>
    ((await history(page)) ?? []).filter((a) => a.command === "moves.start" && a.undone);
  expect(new Set((await brought()).map((a) => a.client)).size).toBe(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByText("“Posters” is out of your library again.")).toBeVisible();
  expect((await brought()).some((a) => a.client === "squurl")).toBe(true);
  expect(await page.evaluate(() => window.__settingsMock?.sent("history.undo"))).toBe(2);
});

for (const [story, width, height] of [
  ["page-folders-narrow", 720, 820],
  ["page-folders", 1440, 800],
] as const)
  test(`at ${width} a row says what came in, and who undid it does not take its room`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openStory(page, `settings-activity--${story}`);
    const drawn = await page.locator(".sq-activity-row").evaluateAll((rows) =>
      (rows as HTMLElement[]).map((row) => {
        const words = row.querySelector<HTMLElement>(".sq-activity-words");
        const note = row.querySelector(".sq-agents-sub")?.getBoundingClientRect();
        const at = words?.getBoundingClientRect();
        return {
          says: words?.textContent ?? "",
          whole: !!words && words.scrollWidth <= words.clientWidth,
          under: !!note && !!at && note.top >= at.bottom - 1,
          noted: !!note,
          height: row.offsetHeight,
        };
      }),
    );
    // The list counts where its rows stand, and does not measure each.
    expect(new Set(drawn.map((row) => row.height)).size).toBe(1);
    const narrow = width === 720;
    for (const row of drawn.filter((row) => row.noted)) expect(row.under, row.says).toBe(true);
    const cut = drawn.filter((row) => !row.whole).map((row) => row.says);
    // One name is longer than any narrow row: there its beginning is read.
    expect(cut).toEqual(
      narrow ? ["Brought in “Reference pictures for the garden site, 201…”, 1,240 items"] : [],
    );
  });

test("what came in this week still has its names after Squurl was closed", async ({ page }) => {
  await openWorked(page);
  await bringIn(page, "window", "Inspiration");
  await bringIn(page, "window", "Type", "Maps", "Lamps", "Site Photos");
  await bringIn(page, "window", "Work.library");
  await reopen(page);
  await page.keyboard.press("ControlOrMeta+,");
  await settings(page).getByRole("link", { name: "Activity" }).click();
  await expect(rows(page, "You")).toHaveText([
    /Brought in the Eagle library “Work”, 1 item$/,
    /Brought in “Type” and 3 more, 160 items$/,
    /Brought in “Inspiration”, 1,240 items$/,
  ]);
  // A damaged entry costs its own row the name, and no other.
  const kept = await page.evaluate(() => window.__storyPreferencesKept?.initial ?? {});
  const [key = "", text = ""] = Object.entries(kept).find(([k]) => k.startsWith("moves.")) ?? [];
  expect(key).toMatch(/^moves\.brought:lib_/);
  expect(text).not.toContain("/");
  const list = JSON.parse(text) as unknown[][];
  list[1] = ["what"];
  await page.evaluate(([k, v]) => window.__storyPreferencesKept?.set(k, v), [
    key,
    JSON.stringify(list),
  ] as const);
  await reopen(page);
  await page.keyboard.press("ControlOrMeta+,");
  await settings(page).getByRole("link", { name: "Activity" }).click();
  await expect(rows(page, "You")).toHaveText([
    /the Eagle library “Work”, 1 item$/,
    /Brought in 160 items$/,
    /Brought in “Inspiration”, 1,240 items$/,
  ]);
});
