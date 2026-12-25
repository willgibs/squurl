import { expect, type Page, test } from "@playwright/test";
import { lacks } from "../helpers/access.ts";
import { listStories, openStory } from "../helpers/story.ts";

// Every control and picture in every story has a name a screen reader can say. Playwright's own
// ARIA snapshot computes the accessible names (no audit library); a line for a named role with
// no name after it is a control nobody can tell apart from its neighbours. Nor can two of one name be
// told apart; and each control can be pressed in 24 by 24 px, wears the one focus ring, uncut, and is
// not one of so many stops that Tab never gets anywhere (helpers/access.ts).

const NAMED = [
  "button",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "checkbox",
  "radio",
  "switch",
  "slider",
  "spinbutton",
  "tab",
  "menuitem",
  "menuitemradio",
  "menuitemcheckbox",
  "option",
  "img",
  "listbox",
  "dialog",
  "alertdialog",
];

const line = new RegExp(
  `^\\s*- (${NAMED.join("|")})(?: "(.*?)"| /(.*)/)?(?: \\[[^\\]]*\\])*:?(?: (.*))?$`,
);

/** Unnamed or symbol-only controls in one ARIA snapshot, as `role "name"` lines. */
function unnamed(snapshot: string): string[] {
  const out: string[] = [];
  for (const raw of snapshot.split("\n")) {
    const m = line.exec(raw);
    if (!m) continue;
    const role = m[1] as string;
    const name = (m[2] ?? m[3] ?? "").trim();
    // A picture or a list may be named by its text child only in the snapshot's inline form.
    const inline = (m[4] ?? "").trim();
    const said = name || (role === "option" || role === "menuitem" ? inline : "");
    // A name must hold a letter or a digit: "×", "…" and "+" are not words anyone can act on.
    if (!/[\p{L}\p{N}]/u.test(said)) out.push(raw.trim());
  }
  return out;
}

/** One round of Tab. A list that needs more is one stop, with the arrows inside (packages/ui, oneStop.ts). */
const MOST_STOPS = 45;

const stories = listStories();
test.describe.configure({ mode: "parallel" });
// What fails here is a name, and the message has it.
test.use({ trace: "off" });

// One page goes from story to story. Each is a new document, and nothing here acts on it; a page of
// its own for each would compile the whole bundle again, which takes longer than all that is asked.
let page: Page;
const ringsSeen = new Set<string>();
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
});
test.afterAll(() => page?.close());

for (const story of stories) {
  test(`every control is named and can be used: ${story.id}`, async () => {
    // As the screenshot matrix allows: the library's busy state settles only after its retries.
    test.setTimeout(120_000);
    // The window the screenshot matrix gives the story: a narrow layout names other controls.
    const width = Number(story.tags.find((t) => t.startsWith("snap-width-"))?.slice(11)) || 1280;
    const height = Number(story.tags.find((t) => t.startsWith("snap-height-"))?.slice(12)) || 800;
    await page.setViewportSize({ width, height });
    await openStory(page, story.id);
    const snap = await page.locator("#storybook-root").ariaSnapshot();
    const portals = await page
      .locator("body > :not(#storybook-root, #storybook-docs, script)")
      .evaluateAll((els) => els.length);
    const extra = portals > 0 ? await page.locator("body").ariaSnapshot() : "";
    const missing = [...new Set([...unnamed(snap), ...unnamed(extra)])];
    expect(missing, `unnamed in ${story.id}`).toEqual([]);
    const { small, twins, stops, ringless } = await lacks(page, ringsSeen);
    expect.soft(small, "pressed in less than 24 by 24 px: give it the class sq-reach").toEqual([]);
    // A sheet of one part in all its states has them side by side under one name.
    if (!story.id.startsWith("ui-")) expect.soft(twins, "two of one name in one group").toEqual([]);
    expect.soft(stops, "stops of Tab").toBeLessThanOrEqual(MOST_STOPS);
    expect.soft(ringless, "no focus ring, or a ring that is cut off").toEqual([]);
  });
}
