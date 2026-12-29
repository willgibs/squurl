// Round 15, R15-1: the rail hides by hand (its toggle, the 40 px toggle, ⌃⌘S, a menu bar item),
// remembered as the card size is. A stand-in for the Mac host records what the page tells the
// menu bar and the window buttons (`window.__menuMock`); the story's preferences are in memory.
// Keys are the page's own (Playwright's), never a key posted to the Mac.
import { expect as baseExpect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

const SHOWN = "app-rail-hidden--shown-720";
const HIDDEN = "app-rail-hidden--hidden-720";

const rail = (page: Page) => page.locator(".sq-shell-rail");
const hideToggle = (page: Page) => page.getByRole("button", { name: "Hide Sidebar", exact: true });
const showToggle = (page: Page) => page.getByRole("button", { name: "Show Sidebar", exact: true });
const stored = (page: Page) =>
  page.evaluate(() => window.__storyPreferencesKept?.initial["rail.hidden"] ?? null);
const lastItems = (page: Page) =>
  page.evaluate(() =>
    window.__menuMock?.items
      .at(-1)
      ?.filter((i) => i.command === "rail.toggle")
      .map((i) => `${i.title}:${i.enabled}`),
  );
const buttons = (page: Page) => page.evaluate(() => window.__menuMock?.buttons ?? []);

/** The cards' left edges in the first row, from the window's left. */
async function firstRow(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const cards = [...document.querySelectorAll<HTMLElement>(".sq-grid [aria-setsize]")].map((c) =>
      c.getBoundingClientRect(),
    );
    const top = Math.min(...cards.map((r) => r.top));
    return cards
      .filter((r) => Math.abs(r.top - top) < 1)
      .map((r) => Math.round(r.left))
      .sort((a, b) => a - b);
  });
}

/** Wide enough that the rail stands beside the page (rail-over.spec.ts has the narrow window). */
async function open(page: Page, story: string, height = 800, width = 960) {
  await page.setViewportSize({ width, height });
  await openStory(page, story);
  await expect(page.locator(".sq-grid [aria-setsize]").first()).toBeVisible();
}

test("the rail's toggle hides the rail and the 40 px toggle shows it, remembered and told to the host", async ({
  page,
}) => {
  await open(page, SHOWN);
  await expect(rail(page)).toBeVisible();
  await expect(hideToggle(page)).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => lastItems(page)).toEqual(["Hide Sidebar:true"]);
  expect(await buttons(page)).toEqual([null]);
  expect(await stored(page)).toBeNull();

  await hideToggle(page).click();
  await expect(rail(page)).toHaveCount(0);
  await expect(showToggle(page)).toHaveAttribute("aria-expanded", "false");
  const box = await showToggle(page).boundingBox();
  expect(box && [box.x, box.y, box.width, box.height]).toEqual([92, 12, 40, 40]);
  // The grid's first card at 16, three columns at 720; the toolbar from 144.
  await expect.poll(() => firstRow(page).then((r) => r[0])).toBe(16);
  await expect.poll(() => firstRow(page).then((r) => r.length)).toBe(3);
  const toolbar = await page.locator(".sq-shell-toolbar-wrap").boundingBox();
  expect(toolbar?.x).toBe(144);
  expect(await stored(page)).toBe("true");
  await expect.poll(() => lastItems(page)).toEqual(["Show Sidebar:true"]);
  expect(await buttons(page)).toEqual([null, 32]);

  await showToggle(page).click();
  await expect(rail(page)).toBeVisible();
  expect(await stored(page)).toBe("false");
  await expect.poll(() => lastItems(page)).toEqual(["Hide Sidebar:true"]);
  expect(await buttons(page)).toEqual([null, 32, null]);
  await expect.poll(() => firstRow(page).then((r) => r[0])).toBe(220);
});

test("a double click on a toggle turns the rail once", async ({ page }) => {
  await open(page, SHOWN);
  await hideToggle(page).dblclick();
  await expect(rail(page)).toHaveCount(0);
  await expect(showToggle(page)).toBeVisible();
  // Guard: the second click must not turn the rail back; only its absence can be checked.
  await page.waitForTimeout(300);
  await expect(rail(page)).toHaveCount(0);
  expect(await buttons(page)).toEqual([null, 32]);
});

test("Control-Command-S turns the rail both ways, but not while a dialog is open", async ({
  page,
}) => {
  // Wide enough that the search shows as a field.
  await open(page, SHOWN, 800, 1280);
  await page.keyboard.press("Control+Meta+s");
  await expect(rail(page)).toHaveCount(0);
  await page.keyboard.press("Control+Meta+s");
  await expect(rail(page)).toBeVisible();
  // From inside the search field too.
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.getByRole("searchbox", { name: "Search the library" })).toBeFocused();
  await page.keyboard.press("Control+Meta+s");
  await expect(rail(page)).toHaveCount(0);
  await page.keyboard.press("Control+Meta+s");
  await expect(rail(page)).toBeVisible();
  // It types nothing there.
  await expect(page.getByRole("searchbox", { name: "Search the library" })).toHaveValue("");
  // The palette is open: the key does nothing.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Control+Meta+s");
  // Guard: the key does nothing while the palette is open; only its absence can be checked.
  await page.waitForTimeout(300);
  await expect(rail(page)).toBeVisible();
  expect(await stored(page)).toBe("false");
});

test("a rail brought back behind the focused view takes no focus until the view closes", async ({
  page,
}) => {
  await open(page, HIDDEN);
  await page.locator(".sq-grid [aria-setsize]").first().dblclick();
  await expect(page.locator("[role='dialog'].sq-morph")).toHaveCount(1);
  await page.keyboard.press("Control+Meta+s");
  await expect(rail(page)).toHaveCount(1);
  await expect(rail(page)).toHaveJSProperty("inert", true);
  await page.keyboard.press("Escape");
  await expect(rail(page)).toHaveJSProperty("inert", false);
});

test("a menu bar item for rail.toggle turns the rail, and the palette's row turns with it", async ({
  page,
}) => {
  await open(page, SHOWN);
  await page.evaluate(() => window.__menuMock?.choose("rail.toggle"));
  await expect(rail(page)).toHaveCount(0);
  await expect.poll(() => lastItems(page)).toEqual(["Show Sidebar:true"]);
  // An id no command has does nothing.
  await page.evaluate(() => window.__menuMock?.choose("rail.nope"));
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("rail");
  await expect(page.getByRole("option", { name: /Show Sidebar/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(rail(page)).toBeVisible();
  await page.evaluate(() => window.__menuMock?.choose("rail.toggle"));
  await expect(rail(page)).toHaveCount(0);
  await page.evaluate(() => window.__menuMock?.choose("rail.toggle"));
  await expect(rail(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("sidebar");
  await expect(page.getByRole("option", { name: /Hide Sidebar/ })).toBeVisible();
});

test("a stored rail.hidden is read back on reload; a value this build cannot read shows the rail", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__storyPreferences = { "rail.hidden": "true" };
  });
  await open(page, SHOWN, 500);
  await expect(rail(page)).toHaveCount(0);
  await expect(showToggle(page)).toBeVisible();
  await expect.poll(() => buttons(page)).toEqual([32]);

  const odd = await page.context().newPage();
  await odd.addInitScript(() => {
    window.__storyPreferences = { "rail.hidden": '"yes"' };
  });
  await open(odd, SHOWN);
  await expect(rail(odd)).toBeVisible();
  // Kept as it was until the person toggles.
  expect(await stored(odd)).toBe('"yes"');
  await hideToggle(odd).click();
  expect(await stored(odd)).toBe("true");
});

test("from a temporary place the rail shows whatever is stored; the toggle hides it and writes nothing", async ({
  page,
}) => {
  await open(page, "app-rail-hidden--hidden-stored-temporary-place");
  await expect(rail(page)).toBeVisible();
  await expect(page.getByText("Move Squurl to Applications")).toBeVisible();
  expect(await stored(page)).toBe("true");
  await hideToggle(page).click();
  await expect(rail(page)).toHaveCount(0);
  await showToggle(page).click();
  await expect(rail(page)).toBeVisible();
  expect(await stored(page)).toBe("true");
});

test("a drop onto the window still adds while the rail is hidden", async ({ page }) => {
  await open(page, HIDDEN);
  await expect(rail(page)).toHaveCount(0);
  const total = () => page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);
  const before = await total();
  await page.evaluate(() => {
    const b64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    bytes[bytes.length - 20] = 77;
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "rail-hidden.png", { type: "image/png" }));
    const target = document.querySelector(".sq-grid") ?? document.body;
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }),
      );
    }
  });
  await expect.poll(total).toBe(before + 1);
});

test("the toggle works while the library loads, and the empty library centers in the wider area", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, "app-rail-hidden--hidden-loading");
  await showToggle(page).click();
  await expect(rail(page)).toBeVisible();
  await openStory(page, "app-rail-hidden--hidden-empty");
  const state = page.locator(".sq-shell-start-words");
  await expect(state).toBeVisible();
  const box = await state.boundingBox();
  // The start is over the whole window: its center is the window's.
  expect(box && Math.abs(box.x + box.width / 2 - 640)).toBeLessThan(2);
});

test("a held Control-Command-S turns the rail once; its repeats are taken and do nothing", async ({
  page,
}) => {
  await open(page, SHOWN);
  await page.keyboard.down("Control");
  await page.keyboard.down("Meta");
  // A second and a third keydown of a key still down are repeats.
  await page.keyboard.down("s");
  await page.keyboard.down("s");
  await page.keyboard.down("s");
  await page.keyboard.up("s");
  await page.keyboard.up("Meta");
  await page.keyboard.up("Control");
  await expect(rail(page)).toHaveCount(0);
  // Guard: the held key's repeats must not turn the rail back; only their absence can be checked.
  await page.waitForTimeout(300);
  await expect(rail(page)).toHaveCount(0);
  expect(await buttons(page)).toEqual([null, 32]);
});

test("a held Return on each toggle turns the rail once, and the focus moves to the other toggle", async ({
  page,
}) => {
  await open(page, SHOWN);
  await hideToggle(page).focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(rail(page)).toHaveCount(0);
  await expect(showToggle(page)).toBeFocused();
  // Guard: the held key's repeats must not turn the rail back; only their absence can be checked.
  await page.waitForTimeout(300);
  await expect(rail(page)).toHaveCount(0);
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(rail(page)).toBeVisible();
  await expect(hideToggle(page)).toBeFocused();
  // Guard: the held key's repeats must not turn the rail back; only their absence can be checked.
  await page.waitForTimeout(300);
  await expect(rail(page)).toBeVisible();
  expect(await buttons(page)).toEqual([null, 32, null]);
});

/**
 * Where things stand in each frame from the press on, by the window. Looked at once the sizes that
 * changed have been answered, as the grid lays itself out only then, and before the frame is drawn.
 *
 * A frame in which a flight came to its end while it was looked at is left out: WebKit then says
 * where that flight was at its start, and draws where it ends. The last number of each is when it was.
 */
async function film(page: Page, press: string): Promise<number[][]> {
  return page.evaluate(
    (label) =>
      new Promise<number[][]>((done) => {
        const at = () =>
          [
            ".sq-grid-card[data-idx='0']",
            ".sq-mode",
            ".sq-shell-rail",
            ".sq-shell-toolbar-end .sq-toolbar-actions",
            ".sq-shell-grid",
          ]
            .flatMap((what) => {
              const r = document.querySelector(what)?.getBoundingClientRect();
              return [Math.round(r?.left ?? -999), Math.round(r?.width ?? 0)];
            })
            .concat(performance.now());
        /** By the clock and not by the frame's own time, which stands still within the frame. */
        const ended = () =>
          document.getAnimations().some((a) => {
            const end = Number(a.startTime) + Number(a.effect?.getComputedTiming().endTime);
            return (
              a.playState === "running" && a.startTime !== null && end <= performance.now() + 1
            );
          });
        const frames = [at()];
        let looks = 0;
        document.querySelector<HTMLElement>(`[aria-label='${label}']`)?.click();
        // Another size in each frame, and answered last: whoever is asked first looks first.
        const ruler = document.body.appendChild(document.createElement("div"));
        ruler.style.cssText = "position:fixed;top:0;left:0;width:10px;height:1px;visibility:hidden";
        const answered = new ResizeObserver(() => {
          const now = at();
          if (!ended()) frames.push(now);
          if (++looks < 60) {
            requestAnimationFrame(() => {
              ruler.style.width = ruler.offsetWidth === 10 ? "11px" : "10px";
            });
            return;
          }
          answered.disconnect();
          ruler.remove();
          done(frames);
        });
        answered.observe(ruler);
      }),
    press,
  );
}

for (const [what, width] of [
  ["one column more", 1440],
  ["as many columns", 1200],
] as const)
  test(`the sidebar, the toolbar and the cards go together, with ${what}`, async ({ page }) => {
    await open(page, SHOWN, 800, width);
    for (const press of ["Hide Sidebar", "Show Sidebar"]) {
      const frames = await film(page, press);
      const col = (i: number) => frames.map((f) => f[i] as number);
      for (const [name, i] of [
        ["the first card", 0],
        ["its width", 1],
        ["the places", 2],
        ["the sidebar", 4],
      ] as const) {
        const there = frames.filter((f) => f[i] !== -999);
        const seen = there.map((f) => f[i] as number);
        const [first, second] = there.map((f) => f.at(-1) as number);
        const [from, to] = [seen[0] as number, seen.at(-1) as number];
        // On its way in every frame, one way and never past its end: no jump first, and back.
        const way = Math.sign(to - from);
        for (const [n, v] of seen.entries())
          if (n > 0 && way !== 0)
            expect(
              (v - (seen[n - 1] as number)) * way,
              `${press}, ${name}: ${seen}`,
            ).toBeGreaterThanOrEqual(-1);
        // A busy machine draws its second frame when the way is nearly done.
        if (way !== 0 && (second as number) - (first as number) < 50)
          expect(Math.abs((seen[1] as number) - from), `${press}, ${name}`).toBeLessThan(
            Math.abs(to - from) / 2,
          );
      }
      // The first column is whole: the grid's box never begins to the right of it.
      for (const [n, left] of col(8).entries())
        expect(left, `${press}, frame ${n}`).toBeLessThanOrEqual(col(0)[n] as number);
      // What stands at the other edge does not move.
      expect(new Set(col(6).map((v, n) => v + (col(7)[n] as number))).size).toBe(1);
    }
    await expect(page.locator(".sq-shell-rail-likeness")).toHaveCount(0);
  });

/** What stands in the middle of a page, at its right end or runs off it, page by page. */
const STANDS = {
  "app-boards--bare": [".sq-shell-state-title", ".sq-shell-state .sq-button"],
  "app-trash--empty": [".sq-shell-state-title", ".sq-shell-state-text"],
  "app-trash--open": [".sq-shell-view-line .sq-button"],
  "app-agents-at-work--collection-opened": [
    ".sq-shell-head-name",
    ".sq-shell-view-line .sq-button",
  ],
  "app-first-launch--empty-with-collection": [".sq-shell-start-title", ".sq-shell-start-try"],
  "app-rediscover--young": [".sq-shell-state-title"],
  "app-sort--choosing": [".sq-sort-count", ".sq-sort-bar-glass"],
  "app-collections--board": [".sq-shelf-picture", ".sq-shelf-edge[data-dir='1']"],
};
for (const [story, stands] of Object.entries(STANDS))
  test(`nothing jumps as the sidebar turns, also halfway: ${story}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await openStory(page, story);
    for (const what of stands) await expect(page.locator(what).first()).toBeVisible();
    // The movement begins in the press, so what is read right after that is its first frame. What
    // is on its way by then is held for that long: it would go on between the two looks.
    const { jumps, off } = await page.evaluate(async (stands) => {
      const at = () => [
        ...stands.map((what) => document.querySelector(what)?.getBoundingClientRect().left ?? NaN),
        // Where the first shelf ends, or the window before that.
        Math.min(
          innerWidth,
          document.querySelector(".sq-shelf-strip")?.getBoundingClientRect().right ?? innerWidth,
        ),
      ];
      // A shelf that is whole in the wider window has no button at its end.
      const between = (a: number[], b: number[]) =>
        Math.max(...a.map((v, i) => Math.abs(v - (b[i] as number)) || 0));
      const running = () => document.getAnimations().filter((a) => !(a instanceof CSSAnimation));
      const first = at();
      const jumps: number[] = [];
      for (const label of ["Hide Sidebar", "Show Sidebar", "Hide Sidebar", "Show Sidebar"]) {
        const held = running();
        for (const a of held) {
          a.pause();
          a.currentTime = Number(a.currentTime);
        }
        const was = at();
        document.querySelector<HTMLElement>(`:not([inert] *)[aria-label='${label}']`)?.click();
        jumps.push(between(at(), was));
        for (const a of held) if (a.playState === "paused") a.play();
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      }
      await Promise.all(running().map((a) => a.finished.catch(() => {})));
      return { jumps, off: between(at(), first) };
    }, stands);
    for (const jump of jumps) expect(jump, `${jumps}`).toBeLessThan(1);
    // The sidebar is there again, and all of it stands where it began.
    expect(off).toBeLessThan(1);
  });

test("a page that is scrolled stays where it is as the sidebar goes and comes", async ({
  page,
}) => {
  await open(page, SHOWN, 800, 1200);
  const grid = page.locator(".sq-shell-grid");
  const top = () => grid.evaluate((el) => el.scrollTop);
  await grid.evaluate((el) => el.scrollTo({ top: 400 }));
  await expect.poll(top).toBe(400);
  for (const press of ["Hide Sidebar", "Show Sidebar"]) {
    await page.getByRole("button", { name: press, exact: true }).click();
    await expect(page.locator(".sq-shell-rail-likeness")).toHaveCount(0);
    // The card first in view keeps its place, so the page scrolls with the size of the cards alone.
    expect(await top()).toBeGreaterThan(300);
  }
  // What the grid borrowed for the slide it gives back.
  await expect.poll(() => grid.evaluate((el) => el.style.left + el.style.paddingLeft)).toBe("");
});

test("turned again and again, there is one sidebar, and it is the one to use", async ({ page }) => {
  await open(page, SHOWN, 800, 1440);
  await page.evaluate(async () => {
    const press = (label: string) =>
      document.querySelector<HTMLElement>(`:not([inert] *)[aria-label='${label}']`)?.click();
    const frames = async (n: number) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    for (let i = 0; i < 3; i++) {
      press("Hide Sidebar");
      await frames(4);
      press("Show Sidebar");
      await frames(4);
    }
  });
  await expect(page.locator(".sq-shell-rail-likeness")).toHaveCount(0);
  await expect(rail(page)).toHaveCount(1);
  await hideToggle(page).click();
  await expect(rail(page)).toHaveCount(0);
});

test("chosen in the palette it slides as well, and leaves nothing behind", async ({ page }) => {
  await open(page, SHOWN, 800, 1440);
  await page.evaluate(() => {
    const seen = { slides: 0 };
    Object.assign(window, { __slides: seen });
    new MutationObserver((changes) => {
      for (const c of changes)
        for (const n of c.addedNodes)
          if (n instanceof Element && n.classList.contains("sq-shell-rail-likeness")) seen.slides++;
    }).observe(document.querySelector(".sq-shell") as Element, { childList: true });
  });
  const slides = () =>
    page.evaluate(() => (window as unknown as { __slides: { slides: number } }).__slides.slides);
  for (const [name, left] of [
    ["Hide Sidebar", 0],
    ["Show Sidebar", 1],
  ] as const) {
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type(name);
    await expect(page.getByRole("option", { name })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(rail(page)).toHaveCount(left);
    await expect(page.locator(".sq-shell-rail-likeness")).toHaveCount(0);
  }
  // Only a sidebar that goes leaves a likeness of itself.
  expect(await slides()).toBe(1);
});

test("pressed with the pointer, no toggle says a hint or has a ring as the sidebar goes or comes; by keys the next has both", async ({
  page,
}) => {
  await open(page, SHOWN, 800, 1440);
  const hint = page.locator(".sq-tooltip");
  // It has one, and the code that shows it is here.
  await hideToggle(page).hover();
  await expect(hint).toHaveText(/^Hide Sidebar/);
  await page.mouse.move(700, 500);
  await expect(hint).toHaveCount(0);
  const ringed = (toggle: Locator) => toggle.evaluate((el) => el.matches(":focus-visible"));
  for (const [toggle, other] of [
    [hideToggle(page), showToggle(page)],
    [showToggle(page), hideToggle(page)],
  ] as const) {
    await toggle.click();
    // As long as the slide and a hint's delay after it take.
    const seen = await page.evaluate(async () => {
      const said = new Set<string>();
      const end = performance.now() + 1600;
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        for (const el of document.querySelectorAll(".sq-tooltip")) said.add(el.textContent ?? "");
      }
      return [...said];
    });
    expect(seen).toEqual([]);
    await expect(other).toBeFocused();
    expect(await ringed(other)).toBe(false);
  }
  await page.keyboard.press("Enter");
  await expect(showToggle(page)).toBeFocused();
  expect(await ringed(showToggle(page))).toBe(true);
  await expect(hint).toHaveText(/^Show Sidebar/);
});
