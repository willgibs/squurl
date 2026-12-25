// A collection saved as a file, given to the app: one looks around in it over the library, and nothing
// is added until that is asked for. The files are the mock's; a drop is the page's own event.
import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const page$ = (page: Page) => page.locator(".sq-opened");
const cards = (page: Page) => page$(page).locator(".sq-grid-card");
const add = (page: Page) => page$(page).locator(".sq-opened-add button");
const line = (page: Page) => page.locator(".sq-move-line");
const library = (page: Page) =>
  page.evaluate(async () => {
    const mock = window.__fileMock;
    const [items, lists] = await Promise.all([
      mock?.client.call("items.query", { limit: 1 }),
      mock?.client.call("collections.list"),
    ]);
    return {
      total: items?.total ?? -1,
      names: (lists?.collections ?? []).map((c) => c.name),
      moves: (await mock?.client.call("moves.list", {}))?.moves.length,
    };
  });
const step = (page: Page) => page.evaluate(() => window.__fileMock?.library.moves.step());

test("it stands over the library, says what it holds, and Escape leaves nothing of it", async ({
  page,
}) => {
  await openStory(page, "shell-collection-file--opened");
  await expect(page$(page)).toHaveAccessibleName("Blue kitchen, a collection saved as a file");
  await expect(page$(page).getByRole("heading", { level: 1 })).toHaveText("Blue kitchen");
  await expect(page$(page).locator(".sq-shell-head-facts > span")).toHaveText(
    /^30 items, .* Not in your library yet$/,
  );
  await expect(cards(page).first()).toBeVisible();
  const before = await library(page);
  expect(before.names).not.toContain("Blue kitchen");
  // What is behind it has no keys and takes no focus.
  await expect(page.locator(".sq-shell-rail")).toHaveAttribute("inert", "");
  await page.keyboard.press("Meta+a");
  await expect(page.locator(".sq-shell-grid-area [aria-selected='true']")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page$(page)).toHaveCount(0);
  await expect(page.locator(".sq-shell-rail")).not.toHaveAttribute("inert");
  expect(await library(page)).toEqual({ ...before, moves: 0 });
});

type Come = { ground: number; own: number };
/** Works in the page, in the very task its page comes, or is told to go. */
const inPage = () => {
  const el = () => document.querySelector(".sq-opened") as HTMLElement;
  const ways = () =>
    el()
      .getAnimations({ subtree: true })
      .filter((a) => {
        const effect = a.effect as KeyframeEffect;
        const isOwn = effect.target === el() || effect.target?.parentElement === el();
        return isOwn && effect.getKeyframes().some((k) => "opacity" in k);
      });
  const now = (): Come => {
    const seen = (of: Element, part?: string) => Number(getComputedStyle(of, part).opacity);
    const own = [...el().children].filter((c) => c.matches(".sq-opened-area, .sq-opened-bar"));
    return { ground: seen(el(), "::before"), own: Math.max(...own.map((c) => seen(c))) };
  };
  /** Holds it so many ms after its start. */
  const holdAt = (ms: number): Come => {
    for (const a of ways()) {
      a.pause();
      a.currentTime = ms;
    }
    return now();
  };
  return {
    now,
    holdAt,
    /** How far its ground and its own things have come at every 10 ms, and lets it go on. */
    course: () => {
      const all = ways();
      const at = Array.from({ length: 40 }, (_, i) => holdAt(i * 10));
      for (const a of all) a.play();
      return at;
    },
    /** What `then` finds as soon as `what` is there, or as it is there after `act`. */
    asSoonAs: <T>(what: string, then: () => T, act?: () => void) =>
      new Promise<T>((done) => {
        new MutationObserver((_, self) => {
          if (!document.querySelector(what)) return;
          self.disconnect();
          done(then());
        }).observe(document.body, { subtree: true, childList: true, attributes: true });
        act?.();
      }),
    escape: () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    },
  };
};
type InPage = ReturnType<typeof inPage>;
declare global {
  interface Window {
    __way: InPage;
    __came: Promise<Come[] | Come>;
  }
}
/** Whether what is behind was ever seen through the pictures of this page. */
const isBlended = (at: Come[]) => at.some(({ ground, own }) => own > 0 && ground < 1);

test("it and the library are never seen through one another, on the way in and back", async ({
  page,
}) => {
  await openStory(page, "shell-collection-file--opened");
  await expect(cards(page).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page$(page)).toHaveCount(0);
  // The keys are the library's again, at a card.
  await expect(page.locator(".sq-shell-grid-area .sq-grid-card:focus")).toHaveCount(1);
  await page.evaluate((make) => {
    window.__way = new Function(`return (${make})()`)();
    window.__came = window.__way.asSoonAs(".sq-opened", window.__way.course);
  }, String(inPage));
  await dropIt(page);
  const inwards = (await page.evaluate(() => window.__came)) as Come[];
  expect([inwards[0], inwards.at(-1)]).toEqual([
    { ground: 0, own: 0 },
    { ground: 1, own: 1 },
  ]);
  expect(isBlended(inwards)).toBe(false);
  await expect(cards(page).first()).toBeVisible();
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished.catch(() => null)),
    ),
  );
  const back = await page.evaluate(() =>
    window.__way.asSoonAs(".sq-opened[data-leaving]", window.__way.course, window.__way.escape),
  );
  expect([back[0], back.at(-1)]).toEqual([
    { ground: 1, own: 1 },
    { ground: 0, own: 0 },
  ]);
  expect(isBlended(back)).toBe(false);
  await expect(page$(page)).toHaveCount(0);
});

for (const [part, ms] of [
  ["its ground", 40],
  ["its things", 170],
] as const) {
  test(`left while ${part} still comes, it goes back from where it stands`, async ({ page }) => {
    await openStory(page, "shell-collection-file--opened");
    await expect(cards(page).first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page$(page)).toHaveCount(0);
    await page.evaluate(
      ([make, at]) => {
        window.__way = new Function(`return (${make})()`)();
        window.__came = window.__way.asSoonAs(".sq-opened", () => window.__way.holdAt(Number(at)));
      },
      [String(inPage), String(ms)],
    );
    await dropIt(page);
    const stood = (await page.evaluate(() => window.__came)) as Come;
    const halfway = part === "its ground" ? stood.ground : stood.own;
    expect(halfway).toBeGreaterThan(0.1);
    expect(halfway).toBeLessThan(0.9);
    const back = await page.evaluate(() =>
      window.__way.asSoonAs(".sq-opened[data-leaving]", window.__way.course, window.__way.escape),
    );
    expect(back[0]?.ground).toBeCloseTo(stood.ground, 2);
    expect(back[0]?.own).toBeCloseTo(stood.own, 2);
    expect(back.at(-1)).toEqual({ ground: 0, own: 0 });
    await expect(page$(page)).toHaveCount(0);
  });
}

test("an item is seen large and closed again, and only then does Escape leave the file", async ({
  page,
}) => {
  await openStory(page, "shell-collection-file--opened");
  await expect(cards(page).first()).toBeVisible();
  // The keys are with the cards as soon as those are there.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const stage = page$(page).locator(".sq-morph[role='dialog']");
  await expect(stage).toBeVisible();
  // Nothing in it can be changed: no Inspector, and no way to point at a detail.
  await expect(stage.getByRole("button", { name: /Inspector/ })).toHaveCount(0);
  await expect(stage.getByRole("button", { name: "Close" })).toBeVisible();
  await page.keyboard.press("j");
  await expect(stage.locator(".sq-focus-count")).toHaveText(/of 30$/);
  await page.keyboard.press("Escape");
  await expect(stage).toHaveCount(0);
  await expect(page$(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page$(page)).toHaveCount(0);
});

test("a collection inside it is a page of its own, with the way up", async ({ page }) => {
  await openStory(page, "shell-collection-file--opened");
  await page$(page)
    .getByRole("link", { name: /^Tiles, / })
    .click();
  await expect(page$(page).getByRole("heading", { level: 1 })).toHaveText("Blue kitchen / Tiles");
  const count = await page$(page).locator(".sq-shell-head-facts > span").textContent();
  await expect(cards(page)).toHaveCount(Number.parseInt(count ?? "", 10));
  await page$(page).getByRole("link", { name: "Blue kitchen" }).click();
  await expect(page$(page).locator(".sq-shell-head-facts > span")).toHaveText(/^30 items/);
});

test("added, its collection stands where its page stood, and one Undo takes it back", async ({
  page,
}) => {
  await openStory(page, "shell-collection-file--held");
  const before = await library(page);
  await add(page).click();
  await expect(add(page)).toHaveText("Adding…");
  await step(page);
  await expect(page$(page)).toHaveCount(0);
  await expect(page.locator(".sq-shell-head-name")).toHaveText("Blue kitchen");
  expect((await library(page)).total).toBe(before.total + 30);
  await expect(line(page)).toContainText("30 items are in your library.");
  await line(page).getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await library(page)).total).toBe(before.total);
  expect((await library(page)).names).toEqual(before.names);
});

test("left while it is added, it goes on with its line at the window's foot", async ({ page }) => {
  await openStory(page, "shell-collection-file--held");
  await add(page).click();
  await page$(page).getByRole("button", { name: "Library", exact: true }).click();
  await expect(page$(page)).toHaveCount(0);
  await expect(line(page)).toContainText("Adding “Blue kitchen”");
  await step(page);
  await expect(line(page)).toContainText("30 items are in your library.");
});

for (const [answer, names, more] of [
  ["Add to It", 1, 18],
  ["Make a New One", 2, 18],
] as const) {
  test(`with a collection of its name it asks first: ${answer}`, async ({ page }) => {
    await openStory(page, "shell-collection-file--same-name");
    await expect(page$(page).locator(".sq-shell-head-facts > span")).toHaveText(
      /12 of them are in your library already$/,
    );
    const before = await library(page);
    await add(page).click();
    const question = page.locator(".sq-opened-question");
    await expect(question).toHaveAccessibleName("You have a collection “Blue kitchen”");
    await expect(question).toContainText("18 of these 30 items are not in it yet.");
    await expect(question.getByRole("button", { name: "Add to It" })).toBeFocused();
    // Escape puts the question away, not the file.
    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(page$(page)).toBeVisible();
    await expect(add(page)).toBeFocused();
    await add(page).click();
    await question.getByRole("button", { name: answer }).click();
    await expect(page$(page)).toHaveCount(0);
    await expect(page.locator(".sq-shell-head-name")).toHaveText(/^Blue kitchen/);
    const after = await library(page);
    expect(after.total).toBe(before.total + more);
    expect(after.names.filter((name) => name.startsWith("Blue kitchen"))).toHaveLength(names);
  });
}

test("with all of it in the collection of its name there is nothing to add, and that shows", async ({
  page,
}) => {
  await openStory(page, "shell-collection-file--all-here");
  await expect(page$(page).locator(".sq-shell-head-facts > span")).toHaveText(
    /All of them are in your library already$/,
  );
  const before = await library(page);
  await expect(add(page)).toHaveText("Show Collection");
  await add(page).click();
  await expect(page$(page)).toHaveCount(0);
  await expect(page.locator(".sq-opened-question")).toHaveCount(0);
  await expect(page.locator(".sq-shell-head-name")).toHaveText(/^Blue kitchen/);
  await expect(page.locator(".sq-shell-grid-area .sq-grid-card").first()).toBeVisible();
  expect(await library(page)).toEqual({ ...before, moves: 0 });
});

test("a file that cannot be opened says why, and no page opens", async ({ page }) => {
  for (const [story, title] of [
    ["refused-newer", "“Blue kitchen” was made by a newer Squurl"],
    ["refused-broken", "“Blue kitchen” could not be opened"],
  ]) {
    await openStory(page, `shell-collection-file--${story}`);
    await expect(page.locator(".sq-dialog")).toHaveAccessibleName(title as string);
    await expect(page$(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator(".sq-dialog")).toHaveCount(0);
  }
});

test("over an empty library its pictures show, and it is the first thing in there", async ({
  page,
}) => {
  await openStory(page, "shell-collection-file--opened-from-nothing");
  await expect(page.locator(".sq-shell[data-start]")).toHaveCount(1);
  await expect(cards(page).first()).toBeVisible();
  await expect(cards(page).first()).toBeFocused();
  await add(page).click();
  await expect(page$(page)).toHaveCount(0);
  await expect(page.locator(".sq-shell-head-name")).toHaveText(/^Blue kitchen/);
  await expect(page.locator(".sq-shell-grid-area .sq-grid-card").first()).toBeVisible();
  await expect(page.locator(".sq-shell[data-start]")).toHaveCount(0);
  await line(page).getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await library(page)).total).toBe(0);
});

/** Over the grid, or over the row of `row` in the sidebar. */
const dropIt = (page: Page, row?: string, steps = ["dragenter", "dragover", "drop"]) =>
  page.evaluate(
    ([row, ...steps]) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([new Uint8Array([1])], "Blue kitchen.squurl"));
      const rows = [...document.querySelectorAll(".sq-shell-rail .sq-rail-row")];
      const el = row
        ? rows.find((r) => r.textContent?.includes(row))
        : document.querySelector(".sq-shell-grid");
      if (!el) throw new Error("nothing to drop it on");
      const at = { clientX: 500, clientY: 400, bubbles: true, cancelable: true };
      for (const type of steps)
        el.dispatchEvent(new DragEvent(type as string, { dataTransfer, ...at }));
    },
    [row, ...steps],
  );

test("dropped on the window it opens as well", async ({ page }) => {
  await openStory(page, "shell-collection-file--opened");
  await page.keyboard.press("Escape");
  await expect(page$(page)).toHaveCount(0);
  await dropIt(page);
  await expect(page$(page)).toHaveAccessibleName("Blue kitchen, a collection saved as a file");
  await expect(page.locator(".sq-toast")).toHaveCount(0);
});

test("in a narrow window its controls and its name keep clear of each other", async ({ page }) => {
  // The smallest window there is: the largest text on a small display.
  await page.setViewportSize({ width: 683, height: 371 });
  await openStory(page, "shell-collection-file--opened");
  const [bar, name] = await Promise.all([
    page$(page).locator(".sq-opened-bar").boundingBox(),
    page$(page).locator(".sq-shell-head-name").boundingBox(),
  ]);
  if (!bar || !name) throw new Error("not drawn");
  expect(name.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  await expect(add(page)).toBeInViewport({ ratio: 1 });
});

const other = (page: Page) => page$(page).getByRole("button", { name: "Make a New One" });
/** Renames or deletes a collection of the library, as somebody else might meanwhile. */
const change = (page: Page, name: string, to: string | null) =>
  page.evaluate(
    async ([name, to]) => {
      const client = window.__fileMock?.client;
      const { collections = [] } = (await client?.call("collections.list")) ?? {};
      const id = collections.find((c) => c.name === name)?.id;
      if (!client || !id) throw new Error(`no collection ${name}`);
      if (to) await client.call("collections.update", { id, name: to });
      else await client.call("collections.delete", { id });
    },
    [name, to],
  );

test("dropped on a collection in the sidebar it goes there, and one undo takes it back", async ({
  page,
}) => {
  await openStory(page, "shell-collection-file--on-row");
  await expect(page$(page)).toHaveAccessibleName("Blue kitchen, a collection saved as a file");
  const before = await library(page);
  await expect(add(page)).toHaveText(["Make a New One", "Add to Objects"]);
  await add(page).last().click();
  await expect(page$(page)).toHaveCount(0);
  await expect(page.locator(".sq-opened-question")).toHaveCount(0);
  await expect(page.locator(".sq-shell-head-name")).toHaveText(/^Objects/);
  const after = await library(page);
  expect(after.total).toBe(before.total + 30);
  expect(after.names).not.toContain("Blue kitchen");
  // What is inside the file is inside that one now.
  expect(after.names).toEqual(expect.arrayContaining(["Tiles", "Glass and clay"]));
  await line(page).getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await library(page)).total).toBe(before.total);
  expect((await library(page)).names.sort()).toEqual(before.names.sort());
});

test("dropped on one, it can still be a collection of its own", async ({ page }) => {
  await openStory(page, "shell-collection-file--on-row");
  await other(page).click();
  await expect(page$(page)).toHaveCount(0);
  await expect(page.locator(".sq-shell-head-name")).toHaveText(/^Blue kitchen/);
});

test("the pointer says where it goes, with no number for a file of a kind the page does not know", async ({
  page,
}) => {
  await openStory(page, "shell-collection-file--opened");
  await page.keyboard.press("Escape");
  await expect(page$(page)).toHaveCount(0);
  await dropIt(page, "Objects", ["dragenter", "dragover"]);
  await expect(page.locator(".sq-shell-drop-pointer")).toHaveText("Add to Objects");
});

test("the collection is renamed or deleted while the page is open", async ({ page }) => {
  await openStory(page, "shell-collection-file--on-row");
  await expect(add(page).last()).toHaveText("Add to Objects");
  await change(page, "Objects", "Things");
  await expect(add(page).last()).toHaveText("Add to Things");
  await change(page, "Things", null);
  await expect(add(page)).toHaveText(["Add to Library"]);
  await add(page).click();
  // Until it has gone, both pages have a name at their head.
  await expect(page$(page)).toHaveCount(0);
  await expect(page.locator(".sq-shell-head-name")).toHaveText(/^Blue kitchen/);
});

test("the row it was dropped on goes before a collection of its own name", async ({ page }) => {
  await openStory(page, "shell-collection-file--all-here");
  await expect(add(page)).toHaveText("Show Collection");
  await page.keyboard.press("Escape");
  await expect(page$(page)).toHaveCount(0);
  await dropIt(page, "Objects");
  await expect(add(page).last()).toHaveText("Add to Objects");
  await expect(add(page).last()).not.toHaveAttribute("aria-haspopup");
  await add(page).last().click();
  await expect(page$(page)).toHaveCount(0);
  await expect(page.locator(".sq-opened-question")).toHaveCount(0);
  await expect(page.locator(".sq-shell-head-name")).toHaveText(/^Objects/);
  // On the row of that very collection there is nothing to add.
  await dropIt(page, "Blue kitchen");
  await expect(add(page)).toHaveText(["Show Collection"]);
});

test("a long name is cut in its button, and the smallest window has room for all of it", async ({
  page,
}) => {
  await openStory(page, "shell-collection-file--on-row");
  // Only now: a window this narrow has put the sidebar away, and no row is there to drop on. This is
  // what a small display leaves of one with the largest text.
  await page.setViewportSize({ width: 683, height: 371 });
  const long = "Everything we ever collected for the hotel in Trieste";
  await change(page, "Objects", long);
  await expect(add(page).last()).toHaveAccessibleName(`Add to ${long}`);
  const [back, first, last] = await Promise.all(
    [
      page$(page).getByRole("button", { name: "Library", exact: true }),
      other(page),
      add(page).last(),
    ].map((el) => el.boundingBox()),
  );
  if (!back || !first || !last) throw new Error("not drawn");
  expect(first.x).toBeGreaterThanOrEqual(back.x + back.width);
  expect(last.x).toBeGreaterThanOrEqual(first.x + first.width);
  expect(last.x + last.width).toBeLessThanOrEqual(683);
  expect(last.height).toBeLessThanOrEqual(first.height);
});
