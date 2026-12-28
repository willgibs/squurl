import type { ItemID } from "@squurl/api/types";
import { card, place, shows } from "./look.ts";
import { added, expect, picture, test } from "./rig.ts";
import { ours } from "./shell.ts";

test("a collection the person hides is gone for an agent that knows its ids, and comes back", async ({
  squurl,
}) => {
  const { page, core } = squurl;
  const [risers, dial, plate] = (await added(
    squurl,
    picture("print-23", "Risers, issue 12"),
    picture("prod-01", "Orsund dial"),
    picture("food-02", "Plate"),
  )) as [ItemID, ItemID, ItemID];
  const made = async (name: string, itemIds: ItemID[]) => {
    const { collection } = await core.call("collections.create", { name });
    await core.call("collections.addItems", { id: collection.id, itemIds });
    return collection.id;
  };
  const client = await made("Northlight", [risers, dial]);
  const posters = await made("Posters", [dial, plate]);
  const { board } = await core.call("boards.create", { name: "Wall", itemIds: [risers, plate] });
  await shows(squurl, 3);

  await page.keyboard.press("Meta+Comma");
  await place(page, "agents").click();
  await ours(page, "button", "turnOnAgents").click();
  await expect(page.getByRole("switch", { checked: true })).toBeVisible();
  await page.keyboard.press("Escape");
  const agent = await squurl.agent("walker", "Walker");
  const asking = agent.use("list_collections");
  const question = page.getByRole("alertdialog", { name: /^Walker / });
  await expect(question).toBeVisible();
  await ours(question, "radio", "mayOrganize").click();
  await expect(async () => {
    await ours(question, "button", "allow").click();
    await expect(question).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  // It learns every id there is while the collection is in sight.
  expect(JSON.stringify(await asking)).toContain(client);
  const before = await agent.use("get_items", { ids: [risers] });
  expect(JSON.stringify(before.said)).toContain("Risers, issue 12");

  const row = page.getByRole("link", { name: /^Northlight/ }).first();
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Hide", exact: true }).click();
  const said = page.locator(".sq-toast", { hasText: "Northlight is in Hidden now" });
  await expect(said).toContainText("1 of its 2 items is also in Posters");
  await expect(row).toHaveCount(0);
  await shows(squurl, 2);
  await expect(card(page, "Risers, issue 12")).toHaveCount(0);

  const known = [client, risers, "Northlight", "Risers"];
  const asked: [string, object][] = [
    ["list_collections", {}],
    ["search_items", {}],
    ["search_items", { text: "Risers" }],
    ["search_items", { collectionId: client }],
    ["get_items", { ids: [risers, dial] }],
    ["view_image", { id: risers }],
    ["view_sheet", { ids: [risers] }],
    ["view_sheet", { collectionId: client }],
    ["find_similar", { id: risers }],
    ["library_info", {}],
    ["library_colors", {}],
    ["list_tags", {}],
    ["list_activity", { limit: 50 }],
    ["sync_changes", {}],
    ["list_boards", {}],
    ["get_board", { id: board.id }],
    ["update_item", { id: risers, title: "Mine" }],
    ["trash_items", { ids: [risers] }],
    ["organize_items", { action: "add_to_collection", collectionId: client, ids: [plate] }],
    ["edit_collection", { action: "rename", id: client, name: "Mine" }],
    ["edit_collection", { action: "delete", id: client }],
    ["get_selection", {}],
  ];
  for (const [tool, args] of asked) {
    const answer = JSON.stringify(await agent.use(tool, args));
    // What it asked with it may hear again, and nothing else.
    for (const one of known.filter((it) => !JSON.stringify(args).includes(it)))
      expect(answer, `${tool} ${JSON.stringify(args)}`).not.toContain(one);
  }
  expect((await core.call("items.get", { ids: [risers] })).items).toMatchObject([
    { title: "Risers, issue 12", outOfSight: true },
  ]);

  await place(page, "hidden").click();
  const shelf = page.getByRole("link", { name: "Northlight, 2 items" });
  await shelf.click();
  await shows(squurl, 2, { collectionIds: [client] });
  await page.getByRole("button", { name: "Unhide", exact: true }).click();
  await expect(page.getByRole("link", { name: /^Northlight/ }).first()).toBeVisible();
  const after = await agent.use("get_items", { ids: [risers] });
  expect(JSON.stringify(after.said)).toContain("Risers, issue 12");
  expect((await core.call("collections.list", {})).collections.map((c) => c.id)).toEqual([
    client,
    posters,
  ]);
});
