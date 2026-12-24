import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// What a picture is, without opening it: its title and its site in one line at the card's foot,
// under a pointer that rests on it, and on the card where the keys rest.

test.use({ viewport: { width: 1280, height: 800 } });

const card = (page: Page, idx: number) =>
  page.locator(`.sq-shell-grid [role='option'][data-idx='${idx}']`);
/** The line, but not one that is on its way out. */
const line = (at: Page | Locator) => at.locator(".sq-grid-name:not([data-gone])");

async function restOn(page: Page, idx: number): Promise<void> {
  const b = await card(page, idx).boundingBox();
  if (!b) throw new Error("no card");
  const [x, y] = [Math.round(b.x + b.width / 2), Math.round(b.y + 120)];
  await page.mouse.move(x - 8, y);
  await page.mouse.move(x, y);
}

/** Longer than a pointer has to rest: what is not said by now is not. */
async function nothingSaid(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((done, fail) => {
        const seen = new MutationObserver(() => {
          if (document.querySelector(".sq-grid-name")) fail(new Error("a card says its name"));
        });
        seen.observe(document.body, { childList: true, subtree: true });
        setTimeout(() => {
          seen.disconnect();
          done();
        }, 900);
      }),
  );
}

/** Another title or source for the card at a place, as another app would write it. */
async function rename(page: Page, idx: number, to: Record<string, string | undefined>) {
  await page.evaluate(
    ({ idx, to }) => {
      const id = window.__squurlShell?.grid?.controller.rows.idAt(idx);
      const row = [...(window.__rediscover?.library.tables.item.values() ?? [])].find(
        (r) => r.id === id,
      );
      Object.assign(
        row ?? {},
        { title: undefined, sourceUrl: undefined, sourceTitle: undefined },
        to,
      );
    },
    { idx, to },
  );
}

test.beforeEach(async ({ page }) => {
  await openStory(page, "app-rediscover--closed");
  await expect(card(page, 0)).toBeVisible();
});

test("a pointer that rests on a picture is told its title and its site, until it leaves", async ({
  page,
}) => {
  await restOn(page, 0);
  await expect(line(card(page, 0))).toHaveText("Large Turquoise Jarmetmuseum.org");
  // One at a time, and VoiceOver hears it from the card, never from the line.
  await restOn(page, 1);
  await expect(line(card(page, 1))).toBeVisible();
  await expect(line(page)).toHaveCount(1);
  await expect(line(page)).toHaveAttribute("aria-hidden", "true");
  await expect(card(page, 1)).toHaveAccessibleDescription("artic.edu");
  await page.mouse.move(640, 30);
  await expect(line(page)).toHaveCount(0);
});

test.describe("at the width of a large window", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the ink is the one the picture's foot asks for, in every engine", async ({ page }) => {
    // Dark water in fine strokes. An engine that leaves out pixels as it makes the foot small finds
    // a lighter color there, and lays white over the water for dark words.
    await restOn(page, 6);
    await expect(line(card(page, 6))).toContainText("Tsukudajima");
    await expect(line(card(page, 6))).toHaveAttribute("data-ink", "light");
  });
});

test("a long title is cut, the site is whole, and the line stays on its card", async ({ page }) => {
  await restOn(page, 1);
  await expect(line(page)).toBeVisible();
  const at = await line(page).evaluate((el) => {
    const box = (e: Element | null | undefined) => {
      const r = e?.getBoundingClientRect();
      return r
        ? { left: r.left, right: r.right, bottom: r.bottom }
        : { left: 0, right: 0, bottom: 0 };
    };
    const [title, from] = el.querySelectorAll("span");
    return {
      card: box(el.parentElement),
      line: box(el),
      title: box(title),
      from: box(from),
      cut: title ? title.scrollWidth > title.clientWidth : false,
      siteCut: from ? from.scrollWidth > from.clientWidth : true,
    };
  });
  expect(at.cut).toBe(true);
  expect(at.siteCut).toBe(false);
  expect(at.title.right).toBeLessThan(at.from.left);
  expect(Math.abs(at.card.right - at.line.right)).toBeLessThan(1);
  expect(Math.abs(at.card.bottom - at.line.bottom)).toBeLessThan(1);
  expect(at.from.right).toBeLessThan(at.card.right);
});

test("the card where the keys rest says it; those a held arrow passes do not", async ({ page }) => {
  await page.keyboard.press("ArrowRight");
  await expect(line(card(page, 1))).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(line(card(page, 2))).toBeVisible();
  await expect(line(page)).toHaveCount(1);

  // The key is held: a card every 60 ms, twelve of them. Only the last says its name.
  const said = await page.evaluate(async () => {
    const names = new Set<string>();
    const seen = new MutationObserver(() => {
      for (const l of document.querySelectorAll(".sq-grid-name:not([data-gone])"))
        names.add(l.parentElement?.dataset.idx ?? "");
    });
    seen.observe(document.body, { childList: true, subtree: true, attributes: true });
    await new Promise<void>((done) => {
      let n = 0;
      const again = setInterval(() => {
        const down = { key: "ArrowRight", bubbles: true, cancelable: true, repeat: n > 0 };
        document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", down));
        if (++n < 12) return;
        clearInterval(again);
        done();
      }, 60);
    });
    await new Promise((done) => setTimeout(done, 600));
    seen.disconnect();
    names.delete("2");
    return { names: [...names], last: (document.activeElement as HTMLElement).dataset.idx };
  });
  expect(said.last).not.toBe("2");
  expect(said.names).toEqual([said.last]);

  // A press takes the line of the keys away, and its own card has none yet.
  await card(page, Number(said.last)).click();
  expect(await line(page).count()).toBe(0);
});

test("a small card gives its line to the title, and one with no room for words says nothing", async ({
  page,
}) => {
  const choose = async (size: string) => {
    await page.getByRole("button", { name: "View", exact: true }).click();
    await page.getByRole("menuitemradio", { name: size }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
  };
  await choose("Small");
  await restOn(page, 1);
  await expect(line(card(page, 1))).toHaveText(/^The Sea off Satta/);
  await expect(line(page)).not.toContainText("artic.edu");
  await expect(card(page, 1)).toHaveAccessibleDescription("artic.edu");
  // As narrow as no window makes a card.
  await page.mouse.move(640, 30);
  await card(page, 1).evaluate((el) => {
    el.style.width = "140px";
  });
  await restOn(page, 1);
  await nothingSaid(page);
});

test("a pointer that passes, a scroll and a drag say nothing", async ({ page }) => {
  await restOn(page, 0);
  await expect(line(page)).toBeVisible();
  // The page scrolls under a pointer that does not move: the line goes, and none comes.
  await page.mouse.wheel(0, 300);
  await expect(page.locator(".sq-grid-name")).toHaveCount(0);
  await nothingSaid(page);

  const b = await card(page, 4).boundingBox();
  if (!b) throw new Error("no card");
  await page.mouse.move(b.x + 60, b.y + 160);
  await page.mouse.down();
  await page.mouse.move(b.x + 80, b.y + 175, { steps: 3 });
  await expect(page.locator(".sq-drag-picture")).toBeVisible();
  await nothingSaid(page);
  await page.keyboard.press("Escape");
  await page.mouse.up();
});

test("a picture with neither title nor source says nothing; one with a source alone says that", async ({
  page,
}) => {
  await rename(page, 0, {});
  // Its picture does not come either: the line needs none.
  await rename(page, 1, { sourceUrl: "https://www.example.com/a/b?c=d" });
  await rename(page, 2, { title: "<b>Bold</b>\u202Eevil\u0007 name" });
  // Read again, as after any change.
  await page.getByRole("link", { name: "Posters" }).click();
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(page.locator(".sq-shell[data-settling]")).toHaveCount(0);
  await restOn(page, 1);
  await expect(line(page)).toHaveText("example.com");
  await restOn(page, 2);
  await expect(line(card(page, 2))).toHaveText("<b>Bold</b>evil name");
  await page.mouse.move(640, 30);
  await expect(page.locator(".sq-grid-name")).toHaveCount(0);
  await restOn(page, 0);
  await nothingSaid(page);
});

test("the site is heard after the name, but in a search only where the words were found", async ({
  page,
}) => {
  await expect(card(page, 1)).toHaveAccessibleDescription("artic.edu");
  const search = page.locator("input[aria-label='Search this view']");
  await search.fill("Satta");
  await expect(card(page, 0)).toHaveAccessibleName(/Satta/);
  await expect(page.locator(".sq-grid-card[aria-description]")).toHaveCount(0);
  await search.fill("");
  await expect(card(page, 1)).toHaveAccessibleDescription("artic.edu");
});

test("in the Trash a card says how long it stays, and nothing else", async ({ page }) => {
  await card(page, 0).click();
  await page.keyboard.press("Backspace");
  await page.getByRole("link", { name: "Trash", exact: true }).click();
  await expect(page.locator(".sq-shell[data-settling]")).toHaveCount(0);
  await expect(card(page, 0)).toBeVisible();
  await page.mouse.move(640, 30);
  await restOn(page, 0);
  await nothingSaid(page);
});
