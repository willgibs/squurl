// What the window hears and shows before a part that belongs to it is here (packages/app/src/shell/
// parts.ts): what agents did, a missing file and a request to pair wait for `after`, and an empty
// library's first screen for `startPart`. And what a person does before what does it (`doing`) is here: it is done
// to what was meant as it was asked for, once, and in that order. Each part is held back here, so that first moment is there
// however quick the machine is.
import { expect as baseExpect, type Page, test } from "@playwright/test";

const expect = baseExpect.configure({ timeout: 30_000 });
const AFTER = /\/after-[^/]*\.js/;
const START = /\/startPart-[^/]*\.js/;
const DOING = /\/doing-[^/]*\.js/;
const MOVES = /\/MovesLayer-[^/]*\.js/;

/** Holds a part back until the answer is called, which then waits for the first loads to be done. */
async function hold(page: Page, part: RegExp): Promise<() => Promise<void>> {
  let letGo = () => {};
  let asked = 0;
  const held = new Promise<void>((r) => {
    letGo = r;
  });
  await page.route(part, async (route) => {
    asked += 1;
    await held;
    await route.continue();
  });
  return async () => {
    await expect.poll(() => asked).toBe(1);
    letGo();
    await page.waitForFunction(() => !document.querySelector("[data-settling]"));
  };
}

/** The same for the code of boards, whose file is called `part` like others and is told by what is in it. */
async function holdBoards(page: Page): Promise<() => Promise<void>> {
  let letGo = () => {};
  let asked = 0;
  const held = new Promise<void>((r) => {
    letGo = r;
  });
  await page.route(/\/part-[^/]*\.js/, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes("sq-board-page")) {
      asked += 1;
      await held;
    }
    await route.fulfill({ response, body });
  });
  return async () => {
    await expect.poll(() => asked).toBe(1);
    letGo();
    await page.waitForFunction(() => !document.querySelector("[data-settling]"));
  };
}

/** The story with a part held back, for which `openStory` would wait. */
async function open(page: Page, story: string, width = 1280): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  await page.goto(`/iframe.html?id=${story}&viewMode=story&globals=scheme:light`);
}
const drawn = (page: Page) => expect(page.locator(".sq-grid-card").first()).toBeVisible();
const frames = (page: Page, n = 10) =>
  page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise((r) => requestAnimationFrame(r));
  }, n);

/** An agent adds three items to Interiors. */
const addsThree = (page: Page) =>
  page.evaluate(async () => {
    const c = window.__agentsMock?.app("Claude Desktop");
    if (!c) throw new Error("No story");
    const { collections } = await c.call("collections.list", {});
    const id = collections.find((x) => x.name === "Interiors")?.id;
    if (!id) throw new Error("No Interiors");
    const there = await c.call("items.query", { filter: { collectionIds: [id] } });
    const kept = new Set(there.rows.map((r) => r[0]));
    const free = (await c.call("items.query", {})).rows.map((r) => r[0]);
    await c.call("collections.addItems", {
      id,
      itemIds: free.filter((x) => !kept.has(x)).slice(0, 3),
    });
  });
const interiors = (page: Page) => page.locator(".sq-shell-rail a").filter({ hasText: "Interiors" });

test("what an agent did before the marks are here shows as if they had been", async ({ page }) => {
  const letGo = await hold(page, AFTER);
  await open(page, "app-agents-at-work--live");
  await drawn(page);
  await addsThree(page);
  const row = interiors(page);
  await frames(page);
  await expect(row.locator(".sq-shell-rail-dot")).toHaveCount(0);

  await letGo();
  await expect(row.locator(".sq-shell-rail-dot")).toBeVisible();
  await row.click();
  await expect(page.locator(".sq-shell-view-line")).toContainText("added 3 items here");
});

test("a collection opened before the marks are here has its line as they come", async ({
  page,
}) => {
  const letGo = await hold(page, AFTER);
  await open(page, "app-agents-at-work--live");
  await drawn(page);
  await addsThree(page);
  await interiors(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Interiors" })).toBeVisible();
  await frames(page);
  const line = page.locator(".sq-shell-view-line");
  await expect(line).toHaveCount(0);

  await letGo();
  await expect(line).toContainText("added 3 items here");
  // As any other: it goes with the visit.
  await page.getByRole("link", { name: "All", exact: true }).click();
  await interiors(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Interiors" })).toBeVisible();
  await expect(line).toHaveCount(0);
});

test("a file found missing says so for a card drawn before anyone could ask", async ({ page }) => {
  const letGo = await hold(page, AFTER);
  await open(page, "app-missing-file--three-missing");
  await drawn(page);
  await frames(page);
  const asked = () => page.evaluate(() => (window.__missingFiles?.asked ?? []).flat().map(String));
  expect(await asked()).toEqual([]);
  const missing = page.locator(".sq-grid-card[data-missing]");
  await expect(missing).toHaveCount(0);

  await letGo();
  await expect(missing).toHaveCount(3);
  // Each of the saves was asked about once, however it came to be asked about.
  const ids = await asked();
  expect(new Set(ids).size).toBe(ids.length);
});

test("a request to pair that waits is put to the person once its code is here", async ({
  page,
}) => {
  const letGo = await hold(page, AFTER);
  await open(page, "app-pairing--request");
  await drawn(page);
  await frames(page);
  const panel = page.getByRole("alertdialog", { name: /wants to connect$/ });
  await expect(panel).toHaveCount(0);
  await letGo();
  await expect(panel).toBeVisible();
});

/** Notes what the start shows, and where, as the shell says its first screen is in the page. */
async function noteFirst(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const look = () => {
      const start = document.querySelector(".sq-shell-start");
      return [
        ...(start?.querySelectorAll(
          ".sq-shell-start-mark svg, .sq-shell-start-title, .sq-shell-start-text, .sq-shell-start-ways button",
        ) ?? []),
      ].map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { words: el.textContent, at: [x, y, width, height].map((n) => Math.round(n * 10)) };
      });
    };
    const first: { name: string; saw: ReturnType<typeof look> }[] = [];
    Object.assign(window, { __first: first, __look: look });
    const mark = performance.mark.bind(performance);
    performance.mark = (name, options) => {
      if (name.startsWith("first-screen")) first.push({ name, saw: look() });
      return mark(name, options);
    };
  });
}
type Seen = { words: string | null; at: number[] }[];
const first = (page: Page) =>
  page.evaluate(() => (window as unknown as { __first: { name: string; saw: Seen }[] }).__first);
const now = (page: Page) =>
  page.evaluate(() => (window as unknown as { __look: () => Seen }).__look());

for (const width of [1280, 720]) {
  test(`an empty library's first screen stands whole from its first frame, ${width} wide`, async ({
    page,
  }) => {
    await noteFirst(page);
    const letGo = await hold(page, START);
    await open(page, "app-first-launch--empty", width);
    await expect(page.locator(".sq-shell")).toHaveCount(1);
    // While the start is on its way there is no first screen, so the app shows no window.
    await frames(page, 30);
    expect(await first(page)).toEqual([]);

    await letGo();
    const seen = await first(page);
    expect(seen.map((s) => s.name)).toEqual(["first-screen", "first-screen-frame"]);
    expect(seen[0]?.saw.map((s) => s.words)).toEqual([
      "",
      "Start your library",
      expect.stringContaining("Drop pictures"),
      ...(await page.locator(".sq-shell-start-ways button").allTextContents()),
    ]);
    // And nothing of it has moved or changed since.
    expect(seen[1]?.saw).toEqual(seen[0]?.saw);
    expect(await now(page)).toEqual(seen[0]?.saw);
  });
}

test("a library with something in it does not wait for the start", async ({ page }) => {
  const letGo = await hold(page, START);
  await noteFirst(page);
  await open(page, "app-shell--populated");
  await expect.poll(async () => (await first(page)).length).toBe(2);
  await letGo();
});

type Sent = [command: string, params: { ids?: string[]; collectionId?: string }][];
/** Notes every change the page asks of the core from here on. */
const noteChanges = (page: Page) =>
  page.evaluate(() => {
    const client = window.__captureMock?.client as unknown as {
      call(command: string, ...rest: unknown[]): unknown;
    };
    const sent: unknown[] = [];
    Object.assign(window, { __sent: sent });
    const call = client.call.bind(client);
    client.call = (command, ...rest) => {
      if (/^(items\.(add|trash)|collections\.addItems|history\.undo)$/.test(command))
        sent.push([command, rest[0]]);
      return call(command, ...rest);
    };
  });
const changes = (page: Page) => page.evaluate(() => (window as unknown as { __sent: Sent }).__sent);
const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);
const idAt = (page: Page, n: number) =>
  page.evaluate((i) => String(window.__squurlShell?.grid?.controller.rows.rows[i]?.[0]), n);
/** Selects or lets go of the nth card. */
const pick = (page: Page, n: number) =>
  page
    .locator(".sq-grid-card")
    .nth(n)
    .click({ modifiers: ["ControlOrMeta"] });
const LOST = "This could not be done. Try again.";

test("what is done before its code is here is done to what was chosen then, once and in order", async ({
  page,
}) => {
  const letGo = await hold(page, DOING);
  await open(page, "app-capture--playground");
  await drawn(page);
  await noteChanges(page);
  const before = await total(page);
  const [first, second] = [await idAt(page, 0), await idAt(page, 1)];
  await pick(page, 0);
  await page.keyboard.press("ControlOrMeta+Backspace");
  await pick(page, 0);
  await pick(page, 1);
  await page.keyboard.press("ControlOrMeta+Backspace");
  await page.keyboard.press("ControlOrMeta+z");
  // Something else is chosen by the time it is done.
  await pick(page, 1);
  await pick(page, 2);
  await frames(page);
  expect(await changes(page)).toEqual([]);

  await letGo();
  await expect.poll(async () => (await changes(page)).map(([c]) => c)).toHaveLength(3);
  const sent = await changes(page);
  expect(sent.map(([command]) => command)).toEqual(["items.trash", "items.trash", "history.undo"]);
  expect(sent.slice(0, 2).map(([, params]) => params.ids)).toEqual([[first], [second]]);
  // The undo took back the second and left the first.
  await expect.poll(() => total(page)).toBe(before - 1);
  await expect.poll(() => idAt(page, 0)).toBe(second);
  await frames(page, 30);
  expect(await changes(page)).toHaveLength(3);
});

test("a drop on a collection before its code is here goes there, wherever the window went since", async ({
  page,
}) => {
  const letGo = await hold(page, DOING);
  await open(page, "app-capture--playground");
  await drawn(page);
  await noteChanges(page);
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".sq-shell-rail .sq-rail-row")];
    const row = rows.find((r) => r.textContent?.includes("Interiors"));
    if (!row) throw new Error("No Interiors");
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["%PDF-1.4"], "Early.pdf", { type: "application/pdf" }));
    const { left, top } = row.getBoundingClientRect();
    const at = { clientX: left + 20, clientY: top + 8 };
    for (const type of ["dragenter", "dragover", "drop"])
      row.dispatchEvent(
        new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true, ...at }),
      );
    // The browser empties what was dropped once the event is over.
    dataTransfer.items.clear();
  });
  await page.getByRole("link", { name: "Hidden", exact: true }).click();
  await frames(page);
  expect(await changes(page)).toEqual([]);

  await letGo();
  await expect(page.getByText(/^Added 1 item to Interiors/)).toBeVisible();
  const sent = await changes(page);
  expect(sent.map(([command]) => command)).toEqual(["items.add"]);
  const interiorsId = await page.evaluate(async () => {
    const r = await window.__captureMock?.client.call("collections.list", {});
    return r?.collections.find((c) => c.name === "Interiors")?.id;
  });
  expect(sent[0]?.[1].collectionId).toBe(interiorsId);
});

test("collection files given before their code is here open as they were given, the last one on top", async ({
  page,
}) => {
  const letGo = await hold(page, DOING);
  // One is given to the app as it starts.
  await open(page, "shell-collection-file--opened");
  await drawn(page);
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".sq-shell-rail .sq-rail-row")];
    const row = rows.find((r) => r.textContent?.includes("Objects"));
    if (!row) throw new Error("No Objects");
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["PK"], "Early.squurl"));
    for (const type of ["dragenter", "dragover", "drop"])
      row.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
  });
  await page.getByRole("link", { name: /^Inbox/ }).click();
  await frames(page);
  const opened = page.locator(".sq-opened");
  await expect(opened).toHaveCount(0);

  await letGo();
  await expect(opened.locator(".sq-opened-add button")).toHaveText([
    "Make a New One",
    "Add to Objects",
  ]);
});

test("of two collection files given before what opens them is here, the first one's copy goes at once", async ({
  page,
}) => {
  const gone = () => page.evaluate(() => window.__fileMock?.gone);
  const letGo = await hold(page, MOVES);
  // One is given to the app as it starts, and one is dropped on the window.
  await open(page, "shell-collection-file--opened");
  await drawn(page);
  await frames(page);
  expect(await gone()).toEqual([]);
  await page.evaluate(() => {
    const row = document.querySelector(".sq-shell-rail .sq-rail-row");
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["PK"], "Second.squurl"));
    for (const type of ["dragenter", "dragover", "drop"])
      row?.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
  });
  await expect.poll(gone).toEqual([1]);

  await letGo();
  await expect(page.locator(".sq-opened")).toBeVisible();
  // The one that opens has let go of its own, and nothing is let go of twice.
  await expect.poll(gone).toEqual([1, 2]);
});

test("a board pressed in the sidebar before the code of boards is here opens once it is", async ({
  page,
}) => {
  const letGo = await holdBoards(page);
  await open(page, "app-boards--library");
  await drawn(page);
  const boards = page.getByRole("navigation", { name: "Boards" }).getByRole("link");
  const [first, last] = [boards.nth(0), boards.nth(1)];
  const name = (await last.textContent()) ?? "";
  await first.click();
  await last.click();
  await frames(page);
  await expect(page.locator(".sq-board-page")).toHaveCount(0);

  await letGo();
  await expect(page.locator(".sq-board-page")).toHaveCount(1);
  await expect(page.locator(".sq-board-page").getByText(name, { exact: true })).toBeVisible();
});

test("an act whose code never comes says that it was not done", async ({ page }) => {
  await page.route(DOING, (route) => route.abort());
  await open(page, "app-capture--playground");
  await drawn(page);
  await noteChanges(page);
  const before = await total(page);
  await pick(page, 0);
  await page.keyboard.press("ControlOrMeta+Backspace");
  await expect(page.getByText(LOST)).toBeVisible();
  expect(await changes(page)).toEqual([]);
  expect(await total(page)).toBe(before);
});
