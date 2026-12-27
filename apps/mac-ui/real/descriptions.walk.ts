import type { ItemID } from "@squurl/api/types";
import { atRest, card, place, search, shows } from "./look.ts";
import { added, expect, picture, SAMPLES, test } from "./rig.ts";
import { ours } from "./shell.ts";

test("an agent looks at the pictures and says what one shows, and a search finds it by that", async ({
  squurl,
}) => {
  const { page, core } = squurl;
  const [stairs, plate] = await added(
    squurl,
    // Without a title, as most pictures are, so that it is read out by what is said of it.
    { kind: "file", path: `${SAMPLES}/print-23.webp` },
    picture("food-02", "Plate"),
  );
  if (!stairs || !plate) throw new Error("two were added");
  // Neither word is in the picture's own text, which is read too.
  const SAID = "A green spiral staircase from above, curled like a snail shell, with a brass rail.";
  const kept = async () => {
    const { items } = await squurl.core.call("items.get", { ids: [stairs] });
    return items[0]?.description;
  };
  const words = () => squurl.page.locator(".sq-inspector-description-words");
  const find = async (these: ItemID[]) => {
    await search(squurl.page).fill("snail shell");
    await shows(squurl, these, { text: "snail shell" }, "best_match");
  };
  await find([]);
  await search(page).fill("");
  await shows(squurl, 2);

  const agent = await squurl.agent("walker", "Walker");
  await page.keyboard.press("Meta+Comma");
  await place(page, "agents").click();
  await ours(page, "button", "turnOnAgents").click();
  await expect(page.getByRole("switch", { checked: true })).toBeVisible();
  await page.keyboard.press("Escape");
  const looking = agent.use("view_sheet", { description: "wanted" });
  const question = page.getByRole("alertdialog", { name: /^Walker / });
  await ours(question, "radio", "mayOrganize").click();
  // It takes no press in its first half second, which could be meant for what it came over.
  await expect(async () => {
    await ours(question, "button", "allow").click();
    await expect(question).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  expect((await looking).refused).toBe(false);

  // Both are on the sheet once their previews are made, the newest first.
  const sheet = async () => {
    const { said } = await agent.use("view_sheet", { description: "wanted" });
    const { entries } = said as { entries: { id: ItemID; shows?: string }[] };
    return entries.map(({ id, shows }) => shows ?? id);
  };
  const newest = (await core.call("items.query", { sort: "newest" })).rows.map(([id]) => id);
  await expect.poll(sheet).toEqual(newest);
  const { refused, said } = await agent.use("describe_pictures", {
    language: "en",
    descriptions: [{ id: stairs, words: SAID }],
  });
  expect({ refused, said }).toMatchObject({ refused: false, said: { written: 1, others: [] } });
  await expect.poll(sheet).toEqual([plate]);

  await find([stairs]);
  const heard = card(page, "Picture: A green spiral staircase");
  await expect(heard).toHaveAccessibleName(/described by \W?Walker\W?$/);
  await heard.focus();
  await page.keyboard.press("Enter");
  await atRest(page.locator(".sq-morph-image"));
  await expect(words()).toHaveText(SAID);

  await page.keyboard.press("Escape");

  // All that agents said of pictures goes at once, and comes back with one Undo.
  await page.keyboard.press("Meta+Comma");
  await place(page, "agents").click();
  await ours(page, "button", "removeAll").click();
  await ours(page, "button", "remove").click();
  await expect.poll(kept).toBeUndefined();
  await ours(page.locator(".sq-toast"), "button", "undo").click();
  await expect
    .poll(kept)
    .toMatchObject({ words: SAID, origin: "agent", madeBy: { clientName: "Walker" } });
  await page.keyboard.press("Escape");
  // As it goes, Settings gives the focus back to the search.
  await expect(page.locator("[data-sq-modal]")).toHaveCount(0);

  // The person's own words come before the agent's, which it cannot write over.
  await heard.focus();
  await page.keyboard.press("Enter");
  await atRest(page.locator(".sq-morph-image"));
  await words().click();
  await page.keyboard.press("Meta+a");
  await page.keyboard.type("The snail shell stairs");
  await page.keyboard.press("Enter");
  await expect.poll(kept).toMatchObject({ words: "The snail shell stairs", origin: "user" });
  const again = await agent.use("describe_pictures", {
    language: "en",
    descriptions: [{ id: stairs, words: "Something else" }],
  });
  expect(again.said).toMatchObject({ written: 0, others: [{ id: stairs, reason: "by_person" }] });

  await squurl.quit();
  await squurl.open();
  await find([stairs]);
  await card(squurl.page, "Picture: The snail shell stairs").focus();
  await squurl.page.keyboard.press("Enter");
  await expect(words()).toHaveText("The snail shell stairs");
});
