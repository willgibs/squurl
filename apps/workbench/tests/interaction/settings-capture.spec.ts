import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Settings → Capture (round 16, R16-1): the folders Squurl watches and saving from an iPhone, in
// the whole app on the mock core, with the recording host standing in for the folder panel and
// Finder (the real ones are hand checks), in WebKit and Chromium.

const HOME = "/Users/you";
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const heading = (page: Page) => settings(page).getByRole("heading", { name: "Capture", level: 1 });
const rows = (page: Page) => settings(page).locator(".sq-capture-row[data-state]");
const add = (page: Page) => settings(page).getByRole("button", { name: "Add Folder…" });
const notice = (page: Page) => settings(page).getByRole("alert");
const sent = (page: Page, command: string) =>
  page.evaluate((c) => window.__settingsMock?.sent(c) ?? -1, command);
const hostCalls = (page: Page) => page.evaluate(() => window.__hostMock?.calls ?? []);
const answerPanel = (page: Page, path: string | null) =>
  page.evaluate((p) => {
    if (window.__hostMock) window.__hostMock.folder = p;
  }, path);

/** Folders from the mock's places, each with the fixture fields `MockFolders.set` takes. */
function folders(page: Page, list: { name: string; state?: string; kind?: string }[]) {
  return page.evaluate(
    ({ list, home }) => {
      window.__settingsMock?.library.service.folders.set(
        list.map((f, i) => ({
          id: `wf_01JEZ00000000000000000T${String(i).padStart(3, "0")}`,
          path: f.kind === "phone" ? "~/Phone" : `${home}/Watch/${f.name}`,
          displayPath: `~/Watch/${f.name}`,
          name: f.name,
          after: f.kind === "phone" ? "trash" : "leave",
          kind: f.kind ?? "folder",
          state: f.state ?? "watching",
          added: 0,
          screenshots: false,
        })) as never,
      );
    },
    { list, home: HOME },
  );
}

/** The app with Settings open on Capture; the recording host unless `browser`. */
async function open(page: Page, setup?: (page: Page) => Promise<void>, browser = false) {
  if (!browser) await page.addInitScript(() => (window.__useFakeHost = true));
  await openStory(page, "app-settings-in-app--from-general");
  if (setup) await setup(page);
  await page.evaluate(() => window.__settingsMock?.controls()?.open("capture"));
  await expect(heading(page)).toBeFocused();
}

test("the rail opens Capture right after General; nothing watched yet", async ({ page }) => {
  await openStory(page, "app-settings-in-app--from-general");
  await page.keyboard.press("ControlOrMeta+,");
  const links = settings(page).locator("nav").getByRole("link");
  await expect(links).toHaveText([
    "General",
    "Capture",
    "Browser",
    "Tags",
    "Agents",
    "Activity",
    "About",
  ]);
  await settings(page).getByRole("link", { name: "Capture" }).click();
  await expect(heading(page)).toBeFocused();
  await expect(settings(page).getByText("No folders yet")).toBeVisible();
  await expect(settings(page).getByRole("img", { name: "QR code" })).toBeVisible();
});

test("Add Folder… watches the folder the panel chose; canceling adds nothing", async ({ page }) => {
  await open(page);
  await answerPanel(page, null);
  await add(page).click();
  await expect.poll(() => hostCalls(page)).toEqual([["chooseFolder", ""]]);
  expect(await sent(page, "inbox.addFolder")).toBe(0);
  await answerPanel(page, `${HOME}/Watch/01`);
  await add(page).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("01");
  await expect(rows(page).first()).toContainText("~/Watch/01");
  expect(await sent(page, "inbox.addFolder")).toBe(1);
});

for (const [why, path, sentence] of [
  [
    "inside the library",
    `${HOME}/Pictures/Squurl/Main.squurllibrary/originals`,
    "Squurl can't watch a folder inside its library.",
  ],
  ["the home folder", HOME, "Choose a folder inside your home folder, not the home folder itself."],
  ["a whole disk", "/", "Choose a folder, not a whole disk."],
] as const) {
  test(`a folder ${why} is refused with the contract's sentence`, async ({ page }) => {
    await open(page);
    await answerPanel(page, path);
    await add(page).click();
    await expect(notice(page)).toContainText(sentence);
    await expect(rows(page)).toHaveCount(0);
  });
}

test("with sixteen folders Add Folder… is dimmed, does nothing and says why", async ({ page }) => {
  await open(page, (p) =>
    folders(
      p,
      Array.from({ length: 16 }, (_, i) => ({ name: String(i + 1).padStart(2, "0") })),
    ),
  );
  await expect(rows(page)).toHaveCount(16);
  await expect(add(page)).toHaveAttribute("aria-disabled", "true");
  await expect(add(page)).toHaveAccessibleDescription("Squurl can watch at most 16 folders.");
  await add(page).focus();
  await expect(page.locator(".sq-tooltip")).toHaveText("Squurl can watch at most 16 folders.");
  await add(page).click({ force: true });
  await add(page).press("Enter");
  expect(await hostCalls(page)).toEqual([]);
  await expect(rows(page)).toHaveCount(16);
});

test("After adding changes once the core agrees; the pop-up reads the choice", async ({ page }) => {
  await open(page, (p) => folders(p, [{ name: "01" }]));
  const popup = settings(page).getByRole("button", { name: "After adding Leave it" });
  await popup.click();
  await expect(page.getByRole("menu")).toContainText("After adding a file");
  await page.getByRole("menuitemradio", { name: "Move it to the Trash" }).click();
  await expect(
    settings(page).getByRole("button", { name: "After adding Move it to the Trash" }),
  ).toBeVisible();
  const after = await page.evaluate(async () => {
    const r = await window.__settingsMock?.library.service.folders.handlers["inbox.folders"]();
    return r?.folders[0]?.after;
  });
  expect(after).toBe("trash");
});

test("Stop Watching asks nothing; Undo brings the same folder back", async ({ page }) => {
  await open(page, (p) => folders(p, [{ name: "01" }, { name: "02" }]));
  await settings(page).getByRole("button", { name: "More for 01" }).click();
  await page.getByRole("menuitem", { name: "Stop Watching" }).click();
  await expect(rows(page)).toHaveCount(1);
  const toast = page.locator(".sq-toast");
  await expect(toast).toContainText(
    "Stopped watching “\u206801\u2069”. What it added stays in your library.",
  );
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(rows(page)).toHaveCount(2);
  expect(await sent(page, "inbox.restoreFolder")).toBe(1);
});

test("Locate… points a moved folder at the place the panel chose", async ({ page }) => {
  await open(page, (p) => folders(p, [{ name: "Gone", state: "missing" }]));
  await expect(rows(page).first()).toContainText(
    "Can’t find this folder. It was moved, renamed or deleted.",
  );
  await answerPanel(page, `${HOME}/Watch/03`);
  await settings(page).getByRole("button", { name: "Locate…" }).click();
  // The mock keeps a fixture's state; the service reads the place again (WF2).
  await expect(rows(page).first()).toContainText("~/Watch/03");
  expect(await sent(page, "inbox.updateFolder")).toBe(1);
});

test("a refused folder keeps its menu and has no Locate…", async ({ page }) => {
  await open(page, (p) => folders(p, [{ name: "Locked", state: "denied" }]));
  await expect(rows(page).first()).toContainText(
    "Squurl isn’t allowed to read this folder. Allow it in System Settings, under Privacy & Security, then Files & Folders.",
  );
  await expect(settings(page).getByRole("button", { name: "Locate…" })).toHaveCount(0);
  await settings(page).getByRole("button", { name: "More for Locked" }).click();
  await page.getByRole("menuitem", { name: "Show in Finder" }).click();
  await expect
    .poll(() => hostCalls(page))
    .toEqual([["revealFolder", "wf_01JEZ00000000000000000T000"]]);
});

test("I’ve Added It folds the code; an arrival shows the count; Show Code and a save fold it", async ({
  page,
}) => {
  await open(page);
  await settings(page).getByRole("button", { name: "I’ve Added It" }).click();
  await expect(settings(page).getByText("Waiting for your first save")).toBeVisible();
  await expect(settings(page).getByRole("img", { name: "QR code" })).toHaveCount(0);
  await settings(page).getByRole("button", { name: "Show Code" }).click();
  await expect(settings(page).getByRole("img", { name: "QR code" })).toBeVisible();
  // A save arrives through iCloud Drive: the code folds by itself.
  const arrive = () =>
    page.evaluate(async () => {
      const f = window.__settingsMock?.library.service.folders;
      const r = await f?.handlers["inbox.folders"]();
      const phone = r?.folders.find((x) => x.kind === "phone");
      if (phone) {
        await f?.arrive(phone.id, [
          { kind: "url", url: `https://example.com/${Math.random()}` } as never,
        ]);
      }
    });
  await arrive();
  await expect(settings(page).getByRole("img", { name: "QR code" })).toHaveCount(0);
  await expect(settings(page)).toContainText(/Last arrived .+ · 1 save(?!s)/);
  await expect(settings(page)).toContainText(
    "Each one leaves iCloud Drive › Shortcuts › Squurl once it’s added.",
  );
  await settings(page).getByRole("button", { name: "More for iPhone" }).click();
  await page.getByRole("menuitem", { name: "Show Code" }).click();
  await expect(settings(page).getByRole("img", { name: "QR code" })).toBeVisible();
  await arrive();
  await expect(settings(page).getByRole("img", { name: "QR code" })).toHaveCount(0);
  await expect(settings(page)).toContainText(/Last arrived .+ · 2 saves/);
});

test("the page reads the list again on inbox.arrived, never on a timer", async ({ page }) => {
  await page.clock.install();
  await open(page, (p) => folders(p, [{ name: "01" }]));
  await expect(rows(page)).toHaveCount(1);
  const before = await sent(page, "inbox.folders");
  await page.clock.runFor(10 * 60_000);
  expect(await sent(page, "inbox.folders")).toBe(before);
  await page.evaluate(() =>
    window.__settingsMock?.library.service.folders.arrive(
      "wf_01JEZ00000000000000000T000" as never,
      [{ kind: "url", url: "https://example.com/one" } as never],
    ),
  );
  await expect(rows(page).first()).toContainText("1 added");
  expect(await sent(page, "inbox.folders")).toBe(before + 1);
});

test("in a browser there is no folder panel or Finder: those controls are hidden", async ({
  page,
}) => {
  await open(page, (p) => folders(p, [{ name: "01" }, { name: "Gone", state: "missing" }]), true);
  await expect(rows(page)).toHaveCount(2);
  await expect(add(page)).toHaveCount(0);
  await expect(settings(page).getByRole("button", { name: "Locate…" })).toHaveCount(0);
  await settings(page).getByRole("button", { name: "More for 01" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Stop Watching"]);
});

test("each control that sends a command acts once on a double click and on a held Return", async ({
  page,
}) => {
  await open(page, (p) => folders(p, [{ name: "01" }, { name: "Gone", state: "missing" }]));
  // Add Folder…: one panel.
  await answerPanel(page, null);
  await add(page).dblclick();
  await add(page).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(() => hostCalls(page)).toHaveLength(2);
  // Locate…: one panel each way.
  const locate = settings(page).getByRole("button", { name: "Locate…" });
  await locate.dblclick();
  await locate.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(() => hostCalls(page)).toHaveLength(4);
  // I’ve Added It: one command.
  await settings(page).getByRole("button", { name: "I’ve Added It" }).dblclick();
  await expect(settings(page).getByText("Waiting for your first save")).toBeVisible();
  expect(await sent(page, "inbox.addFolder")).toBe(1);
  // Undo: one restore.
  await settings(page).getByRole("button", { name: "More for 01" }).click();
  await page.getByRole("menuitem", { name: "Stop Watching" }).click();
  await expect(rows(page)).toHaveCount(1);
  await page.locator(".sq-toast").getByRole("button", { name: "Undo" }).dblclick();
  await expect(rows(page)).toHaveCount(2);
  expect(await sent(page, "inbox.removeFolder")).toBe(1);
  expect(await sent(page, "inbox.restoreFolder")).toBe(1);
  expect(await hostCalls(page)).toHaveLength(4);
});

test("I’ve Added It held down sends one command", async ({ page }) => {
  await open(page);
  await settings(page).getByRole("button", { name: "I’ve Added It" }).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(settings(page).getByText("Waiting for your first save")).toBeVisible();
  expect(await sent(page, "inbox.addFolder")).toBe(1);
});

const lost = (page: Page) =>
  page.evaluate(() => document.activeElement === null || document.activeElement === document.body);

test("focus stays in Settings when its control goes: the code folding, a row stopped", async ({
  page,
}) => {
  await open(page, (p) => folders(p, [{ name: "01" }, { name: "02" }]));
  await settings(page).getByRole("button", { name: "I’ve Added It" }).focus();
  await page.keyboard.press("Enter");
  await expect(settings(page).getByText("Waiting for your first save")).toBeVisible();
  expect(await lost(page)).toBe(false);
  await settings(page).getByRole("button", { name: "More for 01" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Stop Watching" }).press("Enter");
  await expect(rows(page)).toHaveCount(1);
  await expect.poll(() => lost(page)).toBe(false);
  await page.locator(".sq-toast").getByRole("button", { name: "Undo" }).click();
  await expect(rows(page)).toHaveCount(2);
  await expect.poll(() => lost(page)).toBe(false);
});

test("the dimmed Add Folder… says why on hover", async ({ page }) => {
  await open(page, (p) =>
    folders(
      p,
      Array.from({ length: 16 }, (_, i) => ({ name: String(i + 1).padStart(2, "0") })),
    ),
  );
  await add(page).hover();
  await expect(page.locator(".sq-tooltip")).toHaveText("Squurl can watch at most 16 folders.");
});

test("hostile names and paths keep the row's shape and the sentence's order", async ({ page }) => {
  const long = `${"Ω".repeat(5000)}`;
  const hostile = `\u202Eevil\u0007\u200B${"а".repeat(3)}${long}`;
  await open(page, (p) =>
    p.evaluate(
      ({ hostile, long }) => {
        const base = {
          after: "leave",
          kind: "folder",
          state: "watching",
          added: 3,
          screenshots: false,
        };
        window.__settingsMock?.library.service.folders.set([
          {
            ...base,
            id: "wf_01JEZ00000000000000000T000",
            path: "/Users/you/Watch/01",
            displayPath: `~/${long}/${long}/${hostile}`,
            name: hostile,
          },
          {
            ...base,
            id: "wf_01JEZ00000000000000000T001",
            path: "/Users/you/Watch/02",
            displayPath: "",
            name: "",
          },
        ] as never);
      },
      { hostile, long },
    ),
  );
  await expect(rows(page)).toHaveCount(2);
  const panel = settings(page).locator(".sq-capture .sq-agents-list");
  const fit = await panel.evaluate((el) => el.scrollWidth <= el.clientWidth);
  expect(fit).toBe(true);
  const name = rows(page).first().locator(".sq-capture-name");
  // Cut by its width (the CSS ellipsis), whole on hover; the override, bell and zero-width
  // space around "evil" are gone.
  expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  const title = (await name.getAttribute("title")) ?? "";
  expect(title.startsWith("evilааа")).toBe(true);
  const path = rows(page).first().locator(".sq-settings-path");
  expect((await path.locator("[aria-hidden]").textContent()) ?? "").toContain("…");
  expect(((await path.getAttribute("title")) ?? "").length).toBeGreaterThan(200);
  const box = await rows(page).first().boundingBox();
  const second = await rows(page).nth(1).boundingBox();
  expect(box && box.height < 120).toBe(true);
  expect(second && second.height < 120).toBe(true);
  await expect(rows(page).first()).toContainText("3 added");
  // The toast: shortened as the app's dialogs shorten a name and isolated.
  await rows(page).first().getByRole("button").last().click();
  await page.getByRole("menuitem", { name: "Stop Watching" }).click();
  const toast = page.locator(".sq-toast");
  await expect(toast).toContainText(
    /^Stopped watching “\u2068evilааа.{32}…\u2069”\. What it added/,
  );
});
