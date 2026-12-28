import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeGivenFolders } from "../../../packages/api/conformance/given-folders.ts";
import { line, numbers, onCards, place, shows } from "./look.ts";
import { expect, type Rig, SAMPLES, test } from "./rig.ts";
import { ours } from "./shell.ts";

/** A folder of a person's, with these of the sample pictures in it, each at its place. */
function makeFolder(rig: Rig, name: string, files: Record<string, string>): string {
  const folder = join(rig.folder, name);
  for (const [path, sample] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    cpSync(join(SAMPLES, `${sample}.webp`), join(folder, path));
  }
  return folder;
}

/** The panel that asks whether what was given is to come in. */
async function asked({ page }: Rig) {
  const panel = page.getByRole("dialog").filter({ has: ours(page, "button", "bringIn") });
  await expect(panel).toBeVisible();
  return panel;
}

/** Bring In a Folder…, from the command palette as from anywhere in the window. */
async function choose(rig: Rig, folder: string) {
  const { page, shell } = rig;
  shell.given.folders = [folder];
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("bring in");
  // The list closes up as the words are answered, so by the key, on the row that is chosen then.
  await expect(ours(page, "option", "bringInFolder")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  return asked(rig);
}

/** The same folders let go over the window. The page is told only that there are files. */
async function drop(rig: Rig, ...folders: string[]) {
  rig.shell.given.dropped = folders;
  await rig.page
    .getByRole("listbox")
    .first()
    .evaluate((grid) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["x"], "folder"));
      for (const type of ["dragenter", "dragover", "drop"])
        grid.dispatchEvent(
          new DragEvent(type, {
            dataTransfer,
            bubbles: true,
            cancelable: true,
            clientX: 400,
            clientY: 400,
          }),
        );
    });
  return asked(rig);
}

/** What the core holds beside the saves: the collections and the tags, by name. */
async function filed({ core }: Rig) {
  const names = (list: { name: string }[]) => list.map((it) => it.name).sort();
  return {
    collections: names((await core.call("collections.list", {})).collections),
    tags: names((await core.call("tags.list", {})).tags),
  };
}

test("a folder and an Eagle library come in as they were counted, and one Undo each takes them back", async ({
  squurl,
}) => {
  const { page, core } = squurl;
  const folder = makeFolder(squurl, "Staircases", {
    "Risers.webp": "print-23",
    "Posters/Dial.webp": "prod-01",
    "Posters/Plate.webp": "food-02",
    "Rooms/Hall.webp": "space-02",
  });
  const panel = await choose(squurl, folder);
  await expect(panel).toContainText("Staircases");
  const [pictures, folders] = numbers(await panel.textContent());
  expect([pictures, folders]).toEqual([4, 3]);
  await ours(panel, "button", "bringIn").click();
  await expect(ours(line(page), "button", "undo")).toBeVisible();
  expect(numbers(await line(page).textContent())).toEqual([pictures]);
  await shows(squurl, 4);
  await expect.poll(() => onCards(page)).toEqual(Array(4).fill("picture"));
  const ofFolder = { collections: ["Posters", "Rooms", "Staircases"], tags: [] };
  expect(await filed(squurl)).toEqual(ofFolder);

  const given = join(squurl.folder, "Given");
  makeGivenFolders(given);
  const eagle = await drop(squurl, join(given, "Work.library"));
  await expect(eagle).toContainText("Work");
  // Four pictures, and the five collections of its own that are looked for below.
  expect(numbers(await eagle.textContent())[0]).toBe(4);
  await expect(eagle).toContainText("5 collections");
  await eagle.getByRole("checkbox").click();
  await ours(eagle, "button", "bringIn").click();
  await shows(squurl, 8);
  await expect(ours(line(page), "button", "undo")).toBeVisible();
  expect(numbers(await line(page).textContent())).toEqual([4]);
  await expect.poll(() => onCards(page)).toEqual(Array(8).fill("picture"));
  // Posters is in both, and is one collection. A folder in Swiss is called by its way there.
  expect(await filed(squurl)).toEqual({
    collections: ["Chairs", "Posters", "Rooms", "Staircases", "Swiss", "Swiss / 1950s", "Work"],
    tags: ["1 star", "5 stars", "Seating", "teal"],
  });

  await page.keyboard.press("Meta+Comma");
  await place(page, "activity").click();
  // A line opens what it speaks of: four of the eight, and the way back leads to the line.
  const opens = page.locator(".sq-activity-open");
  await opens.filter({ hasText: "“Work”" }).click();
  await expect.poll(() => onCards(page)).toEqual(Array(4).fill("picture"));
  await page.locator(".sq-shell-head-parent button").click();
  await expect(opens.filter({ hasText: "“Work”" })).toBeFocused();
  for (const [name, items, left] of [
    ["Work", 4, ofFolder],
    ["Staircases", 0, { collections: [], tags: [] }],
  ] as const) {
    // The other button that names it takes it back.
    const move = page
      .getByRole("button", { name: new RegExp(`“${name}”`) })
      .and(page.locator(":not(.sq-activity-open)"));
    await expect(move).toHaveCount(1);
    await move.click();
    await expect(move).toHaveCount(0);
    await expect.poll(async () => (await core.call("library.info", {})).itemCount).toBe(items);
    await expect.poll(() => filed(squurl)).toEqual(left);
  }
  expect((await core.call("items.query", { filter: { scope: "trash" } })).total).toBe(0);
});

test("a folder is taken back after its line has gone, and the next one comes in", async ({
  squurl,
}) => {
  const { page } = squurl;
  const chairs = await choose(squurl, makeFolder(squurl, "Chairs", { "One.webp": "prod-03" }));
  await ours(chairs, "button", "bringIn").click();
  await expect(ours(line(page), "button", "undo")).toBeVisible();
  await shows(squurl, 1);
  await ours(line(page), "button", "close").click();
  await expect(line(page)).toHaveCount(0);
  // The next line comes in the same place, and stays while a pointer is on it.
  await page.mouse.move(2, 2);

  await page.keyboard.press("Meta+z");
  await shows(squurl, 0);
  // It says so, and then goes by itself.
  await expect(line(page)).toHaveCount(0);

  const lamps = await choose(squurl, makeFolder(squurl, "Lamps", { "Two.webp": "prod-04" }));
  await ours(lamps, "button", "bringIn").click();
  await shows(squurl, 1);
  await expect(ours(line(page), "button", "undo")).toBeVisible();
});
