import { card, place, search, shows } from "./look.ts";
import { added, expect, picture, test } from "./rig.ts";
import { ours } from "./shell.ts";

test("a save is found by a word, a color and a detail's words", async ({ squurl }) => {
  const { page, core } = squurl;
  const [risers, dial, plate, note] = await added(
    squurl,
    picture("print-23", "Risers, issue 12"),
    picture("prod-01", "Orsund dial"),
    picture("food-02", "Plate"),
    { kind: "note", text: "Ask about the uncoated stock." },
  );
  if (!risers || !dial || !plate || !note) throw new Error("four were added");
  await core.call("details.add", {
    itemId: dial,
    place: { x: 0.22, y: 0.57, width: 0.42, height: 0.3 },
    words: "Marmalade against the grey",
  });
  await shows(squurl, 4);

  await search(page).fill("uncoated");
  await shows(squurl, [note], { text: "uncoated" }, "best_match");

  await search(page).fill("marmalade");
  await shows(squurl, [dial], { text: "marmalade" }, "best_match");
  await expect(card(page, "Orsund dial")).toContainText("Marmalade against the grey");

  // A picture's colors are known once it has been read, which the core does behind everything else: a
  // busy Mac lets it wait.
  const read = async () => {
    const { items } = await core.call("items.get", { ids: [risers, dial, plate] });
    return items.map((it) => it.analysis);
  };
  await expect.poll(read, { timeout: 120_000 }).toEqual(["done", "done", "done"]);
  // The table around the plate, which is on neither of the others.
  await search(page).fill("color:c69283");
  await page.keyboard.press("Enter");
  await shows(squurl, [plate], { color: 0xc69283 }, "nearest_color");
});

test("saves are filed in a new collection, sorted, trashed and brought back", async ({
  squurl,
}) => {
  const { page, core } = squurl;
  const [risers, dial, plate] = await added(
    squurl,
    picture("print-23", "Risers, issue 12"),
    picture("prod-01", "Orsund dial"),
    picture("food-02", "Plate"),
  );
  if (!risers || !dial || !plate) throw new Error("three were added");
  await shows(squurl, 3);

  await page.keyboard.press("Meta+n");
  await page.getByRole("textbox").fill("Round things");
  await page.keyboard.press("Enter");
  const collections = async () => (await core.call("collections.list", {})).collections;
  await expect.poll(async () => (await collections()).map((c) => c.name)).toEqual(["Round things"]);
  const [round] = await collections();
  if (!round) throw new Error("the collection is not there");

  await page.keyboard.press("Meta+1");
  await card(page, "Risers").click();
  await card(page, "Plate").click({ modifiers: ["Meta"] });
  await ours(page, "button", "addToCollection").click();
  await page.getByRole("menuitem", { name: "Round things" }).click();
  await expect.poll(async () => (await collections())[0]?.itemCount).toBe(2);
  await place(page, `collection:${round.id}`).click();
  const inside = { collectionIds: [round.id] };
  await shows(squurl, [plate, risers], inside);

  await ours(page, "button", "view").click();
  await ours(page, "menuitemradio", "oldestFirst").click();
  await shows(squurl, [risers, plate], inside, "oldest");

  await card(page, "Risers").click();
  await page.keyboard.press("Meta+Backspace");
  await shows(squurl, [plate], inside, "oldest");
  await place(page, "trash").click();
  await shows(squurl, [risers], { scope: "trash" }, "oldest");
  await card(page, "Risers").click({ button: "right" });
  await ours(page, "menuitem", "restore").click();
  await shows(squurl, [], { scope: "trash" }, "oldest");
  await place(page, `collection:${round.id}`).click();
  await shows(squurl, [risers, plate], inside, "oldest");
});
