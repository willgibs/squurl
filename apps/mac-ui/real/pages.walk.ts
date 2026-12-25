import { card } from "./look.ts";
import { added, expect, picture, test } from "./rig.ts";
import { ours } from "./shell.ts";

test("a page chosen in the menu bar comes, at a slow start and just as something has closed", async ({
  squurl,
}) => {
  const { core, shell } = squurl;
  await added(squurl, picture("print-23", "Risers, issue 12"));
  await core.call("collections.create", { name: "Chairs" });
  await core.call("boards.create", { name: "Plinths" });
  const main = () => squurl.page.getByRole("main");
  const pages = [
    ["mode.collections", () => main().getByRole("link", { name: /^Chairs/ })],
    ["mode.boards", () => main().getByRole("link", { name: /^Plinths/ })],
    ["mode.library", () => card(squurl.page, "Risers")],
  ] as const;
  const turnThrough = async (before: () => Promise<void>) => {
    for (const [command, shown] of pages) {
      await before();
      await shell.choose(command);
      await expect(shown().first(), command).toBeVisible();
    }
  };

  // The commands come with the palette's code, which can be a good while after the window.
  await squurl.quit();
  shell.late = /\/Palette-/;
  await squurl.open();
  await turnThrough(async () => {});

  const { page } = squurl;
  await turnThrough(async () => {
    await page.keyboard.press("Meta+k");
    await expect(page.getByRole("combobox")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("combobox")).toBeHidden();
  });
  await turnThrough(async () => {
    const settings = page.locator("[data-sq-modal]");
    shell.say("shell.settings", null);
    await expect(settings).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();
  });
  // A menu that is still open closes for the command.
  await ours(page, "button", "view").click();
  await expect(page.getByRole("menu")).toBeVisible();
  await shell.choose("mode.collections");
  await expect(
    main()
      .getByRole("link", { name: /^Chairs/ })
      .first(),
  ).toBeVisible();
  await expect(page.getByRole("menu")).toBeHidden();
});
