import type { ItemID } from "@squurl/api/types";
import { card, shows } from "./look.ts";
import { added, expect, picture, test } from "./rig.ts";

test("a picture's Inspector names the boards it is on, and a press opens one at it", async ({
  squurl,
}) => {
  const { page, core } = squurl;
  const [risers, dial, plate] = (await added(
    squurl,
    picture("print-23", "Risers, issue 12"),
    picture("prod-01", "Orsund dial"),
    picture("food-02", "Plate"),
  )) as [ItemID, ItemID, ItemID];
  await core.call("boards.create", { name: "Identity, first round", itemIds: [risers, dial] });
  const { board } = await core.call("boards.create", { name: "Kitchen", itemIds: [risers, plate] });

  const boards = page.locator(".sq-inspector-board");
  await shows(squurl, 3);
  await card(page, "Risers, issue 12").dblclick();
  await expect(boards).toHaveText(["Kitchen", "Identity, first round"]);
  // Put away, a board is not named.
  await core.call("boards.trash", { ids: [board.id] });
  await expect(boards).toHaveText(["Identity, first round"]);

  await boards.first().click();
  const open = page.locator(".sq-board-page");
  await expect(open).toContainText("Identity, first round");
  await expect(open).toContainText("1 selected");
  await expect(open.locator(".sq-node")).toHaveCount(2);
});
