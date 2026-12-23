import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A collection's mark in the sidebar is one picture from it: the cover while it can be shown there,
// else one that is recognized at its size. Which one, and what it asks of the core, is
// collectionPictures.test.ts; here is what needs a window: marks load as they come into sight, what
// one shows without a picture, and that it is the same after a launch.

type Answer = {
  collections?: { id: string; name: string }[];
  collection?: { id: string };
  rows?: [string, number, number, number | null][];
  outcomes?: { id: string }[];
};

/** Sends one command to the story's mock core, as any client would. */
const call = (page: Page, command: string, params: object) =>
  page.evaluate(
    async ([c, p]) => {
      const lib = window.__footMock?.library;
      if (!lib) throw new Error("no story library");
      const reply = (await lib.connect().handle({ v: 1, id: c, command: c, params: p })) as {
        result?: Answer;
      };
      return reply.result ?? {};
    },
    [command, params] as const,
  );

const mark = (page: Page, name: string) =>
  page.locator(".sq-shell-rail-list .sq-rail-row", { hasText: name }).locator(".sq-picture-mark");

const css = (color: number) => `rgb(${color >> 16}, ${(color >> 8) & 255}, ${color & 255})`;

const literal = (text: string) => text.replaceAll(/[()]/g, "\\$&");

const make = async (page: Page, name: string, itemIds: string[]) => {
  const id = (await call(page, "collections.create", { name })).collection?.id as string;
  if (itemIds.length > 0) await call(page, "collections.addItems", { id, itemIds });
  return id;
};

/** Pictures in the library, newest first, with the color each mark stands on. */
const pictures = async (page: Page) =>
  ((await call(page, "items.query", { filter: { kinds: ["image"] } })).rows ?? []).flatMap((r) =>
    r[3] === null ? [] : [{ id: r[0], color: css(r[3]) }],
  );

test("a mark follows its cover, then a picture in it; with none it is an outline icon or lines of text", async ({
  page,
}) => {
  await openStory(page, "app-rail-foot--none");
  const two = (await pictures(page)).slice(0, 2);
  const id = await make(
    page,
    "Zinc",
    two.map((x) => x.id),
  );
  const zinc = mark(page, "Zinc");
  await zinc.scrollIntoViewIfNeeded();
  await expect(zinc).toHaveCSS(
    "background-color",
    new RegExp(two.map((x) => literal(x.color)).join("|")),
  );
  const color = await zinc.evaluate((e) => getComputedStyle(e).backgroundColor);
  const stands = two.find((x) => x.color === color);
  const cover = two.find((x) => x.color !== color);
  if (!stands || !cover) throw new Error("no two pictures of different colors");
  await call(page, "collections.update", { id, coverItemId: cover.id });
  await expect(zinc).toHaveCSS("background-color", cover.color);
  // A cover in the Trash or hidden stands for nothing.
  await call(page, "items.trash", { ids: [cover.id] });
  await expect(zinc).toHaveCSS("background-color", stands.color);
  await call(page, "items.hide", { ids: [stands.id] });
  await expect(zinc).not.toHaveCSS("background-color", stands.color);

  await make(page, "Yarrow", []);
  await expect(mark(page, "Yarrow")).toBeAttached();
  await expect(mark(page, "Yarrow").locator("img")).toHaveCount(0);
  await expect(mark(page, "Yarrow").locator("svg.lucide-layers")).toHaveCount(1);
  const note = (await call(page, "items.add", { inputs: [{ kind: "note", text: "Warmer red" }] }))
    .outcomes?.[0]?.id as string;
  await make(page, "Xylem", [note]);
  const xylem = mark(page, "Xylem");
  await xylem.scrollIntoViewIfNeeded();
  await expect(xylem.locator("svg")).toHaveCount(1);
});

test("a mark far down the list waits until it is near", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await openStory(page, "app-rail-foot--none");
  const [picture] = await pictures(page);
  if (!picture) throw new Error("no pictures");
  for (let i = 0; i < 40; i++)
    await make(page, `Shelf ${String(i).padStart(2, "0")}`, [picture.id]);
  const last = mark(page, "Shelf 39");
  await expect(last).toBeAttached();
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
  const colored = (name: string) =>
    mark(page, name).evaluate((e) => (e as HTMLElement).style.backgroundColor !== "");
  expect(await colored("Shelf 39")).toBe(false);
  await last.scrollIntoViewIfNeeded();
  await expect.poll(() => colored("Shelf 39")).toBe(true);
});

test("a mark is the same after a launch, whatever was put in since", async ({ page }) => {
  await openStory(page, "app-boards--library");
  const add = (from: number, to: number, id?: string) =>
    page.evaluate(
      async ([start, end, into]) => {
        const client = window.__boards?.client;
        if (!client) throw new Error("no story library");
        const { rows } = await client.call("items.query", { limit: 60 });
        const itemIds = rows.slice(start, end).map(([item]) => item);
        const at =
          into ?? (await client.call("collections.create", { name: "Zinc" })).collection.id;
        await client.call("collections.addItems", { id: at as never, itemIds });
        return at as string;
      },
      [from, to, id] as const,
    );
  const src = () => mark(page, "Zinc").locator("img").getAttribute("src");
  const id = await add(0, 5);
  await mark(page, "Zinc").scrollIntoViewIfNeeded();
  await expect.poll(src).toBeTruthy();
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
  const learned = await src();
  // All of them older, as when the Inbox is sorted from the newest on.
  await add(5, 60, id);
  await expect(page.locator(".sq-shell-rail-list .sq-rail-row", { hasText: "Zinc" })).toBeVisible();
  await page.evaluate(() => {
    document.querySelector(".sq-shell")?.setAttribute("data-before", "");
    window.__boards?.again();
  });
  await expect(page.locator(".sq-shell[data-before]")).toHaveCount(0);
  await mark(page, "Zinc").scrollIntoViewIfNeeded();
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
  expect(await src()).toBe(learned);
});
