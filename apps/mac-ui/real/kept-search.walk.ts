import { place, search, shows } from "./look.ts";
import { added, expect, picture, test } from "./rig.ts";
import { ours } from "./shell.ts";

test("a search is kept under a name, fills itself, is changed and put back, and is there at the next start", async ({
  squurl,
}) => {
  const { page, core } = squurl;
  const note = (text: string) => ({ kind: "note", text }) as const;
  const [first] = await added(squurl, note("Ask about the uncoated stock."));
  await added(squurl, picture("food-02", "Plate"));
  if (!first) throw new Error("two were added");
  const kept = async () =>
    (await core.call("searches.list", {})).searches.map(({ name, words }) => ({ name, words }));

  await search(page).fill("uncoated");
  await shows(squurl, [first], { text: "uncoated" }, "best_match");
  await ours(page, "button", "keep").click();
  await expect(ours(page, "textbox", "searchName")).toBeFocused();
  await page.keyboard.type("Paper to order");
  await page.keyboard.press("Enter");
  await expect.poll(kept).toEqual([{ name: "Paper to order", words: "uncoated" }]);
  const [paper] = (await core.call("searches.list", {})).searches;
  if (!paper) throw new Error("the search is not there");
  await expect(place(page, `search:${paper.id}`)).toHaveText("Paper to order");

  // Saved while another page shows, a second one is in it by itself.
  await place(page, "all").click();
  await shows(squurl, 2);
  await added(squurl, note("The uncoated one is in the drawer."));
  await place(page, `search:${paper.id}`).click();
  await shows(squurl, 2, paper.filter, "best_match");

  await search(page).fill("uncoated stock");
  await shows(squurl, [first], { text: "uncoated stock" }, "best_match");
  await ours(page, "button", "keepChange").click();
  await expect.poll(kept).toEqual([{ name: "Paper to order", words: "uncoated stock" }]);
  // Straight after it the key is the window's, not the field's: it takes the change back.
  await page.keyboard.press("Meta+z");
  await expect.poll(kept).toEqual([{ name: "Paper to order", words: "uncoated" }]);
  await expect(search(page)).toHaveValue("uncoated");
  await shows(squurl, 2, paper.filter, "best_match");

  await squurl.quit();
  await squurl.open();
  await place(squurl.page, `search:${paper.id}`).click();
  await shows(squurl, 2, paper.filter, "best_match");
});

test("a kept search follows its tag, and says so once that is deleted", async ({ squurl }) => {
  const { page, core } = squurl;
  const [plate] = await added(squurl, picture("food-02", "Plate"), picture("prod-01", "Dial"));
  if (!plate) throw new Error("two were added");
  const { tag } = await core.call("tags.add", { name: "stoneware", itemIds: [plate] });
  // Made elsewhere, as on the command line: the open window hears of it.
  const { search: made } = await core.call("searches.create", {
    name: "Glazes",
    conditions: [
      { type: "tag", id: tag.id },
      { type: "added", range: "this_year" },
    ],
  });
  await place(page, `search:${made.id}`).click();
  await shows(squurl, [plate], made.filter);

  await core.call("tags.delete", { id: tag.id });
  await expect(page.getByRole("status").filter({ hasText: "deleted tag" })).toBeVisible();
  const [now] = (await core.call("searches.list", {})).searches;
  expect(now?.conditions[0]).toMatchObject({ type: "tag", name: "stoneware", gone: true });
  await shows(squurl, [], now?.filter);
});
