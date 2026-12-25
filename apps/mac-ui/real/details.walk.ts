import type { ItemDetail } from "@squurl/api/types";
import { atRest, card } from "./look.ts";
import { added, expect, picture, test } from "./rig.ts";
import { ours } from "./shell.ts";

test("a detail of a picture is made, changed, removed and brought back, and is there at the next start", async ({
  squurl,
}) => {
  const [id] = await added(squurl, picture("print-23", "Risers, issue 12"));
  const kept = async (): Promise<ItemDetail[]> => {
    const { items } = await squurl.core.call("items.get", { ids: id ? [id] : [] });
    return items[0]?.details ?? [];
  };
  const words = async () => (await kept()).map((detail) => detail.words);
  const view = () => squurl.page.getByRole("dialog", { name: "Risers, issue 12" });
  const rows = () => view().locator(".sq-pointed-list").getByRole("listitem");
  const open = async () => {
    await card(squurl.page, "Risers").focus();
    await squurl.page.keyboard.press("Enter");
    await expect(view()).toBeVisible();
    await atRest(squurl.page.locator(".sq-morph-image"));
  };

  await open();
  const { page } = squurl;
  await ours(view(), "button", "addDetail").click();
  const box = await page.locator(".sq-morph-image").boundingBox();
  if (!box) throw new Error("the picture is not there");
  const at = (x: number, y: number) =>
    [Math.round(box.x + x * box.width), Math.round(box.y + y * box.height)] as const;
  await page.mouse.move(...at(0.66, 0.62));
  await page.mouse.down();
  await page.mouse.move(...at(0.75, 0.68), { steps: 3 });
  await page.mouse.move(...at(0.81, 0.72), { steps: 3 });
  await page.mouse.up();
  await page.keyboard.type("One warm line against all that green");
  await page.keyboard.press("Enter");
  await expect(rows()).toHaveCount(1);
  await expect(rows()).toContainText("One warm line against all that green");
  await expect.poll(words).toEqual(["One warm line against all that green"]);
  const [detail] = await kept();
  expect(detail?.place.x).toBeCloseTo(0.66, 2);
  expect(detail?.place.width).toBeCloseTo(0.15, 2);

  const said = rows().getByRole("textbox");
  await said.click();
  await said.fill("The rail");
  await page.keyboard.press("Enter");
  await expect.poll(words).toEqual(["The rail"]);
  await expect(rows()).toContainText("The rail");

  await rows().hover();
  await ours(rows(), "button", "moreForTheRail").click();
  await ours(page, "menuitem", "removeDetail").click();
  await expect(rows()).toHaveCount(0);
  await expect.poll(words).toEqual([]);
  await page.keyboard.press("Meta+z");
  await expect(rows()).toContainText("The rail");
  await expect.poll(words).toEqual(["The rail"]);

  await squurl.quit();
  await squurl.open();
  await open();
  await expect(rows()).toHaveCount(1);
  await expect(rows()).toContainText("The rail");
  expect(await kept()).toMatchObject([{ words: "The rail", place: detail?.place }]);
});
