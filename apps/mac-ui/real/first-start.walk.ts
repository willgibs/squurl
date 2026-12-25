import { onCards, shows } from "./look.ts";
import { added, expect, SAMPLES, test } from "./rig.ts";
import { ours } from "./shell.ts";

test("what comes into an empty library is on its cards, and at the next start as well", async ({
  squurl,
}) => {
  const { shell } = squurl;
  expect(shell.drawn).toEqual(["welcome"]);

  shell.given.files = [`${SAMPLES}/print-23.webp`, `${SAMPLES}/prod-01.webp`];
  await ours(squurl.page, "button", "add").click();
  await shows(squurl, 2);

  await squurl.page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "https://example.com/letterpress-borders");
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  await shows(squurl, 3);

  // Nobody writes a note in the window: it comes from the browser, a terminal or an agent.
  await added(squurl, { kind: "note", text: "Ask about the uncoated stock." });
  const everything = async () => {
    await shows(squurl, 4);
    await expect
      .poll(() => onCards(squurl.page))
      .toEqual([
        "Askabouttheuncoatedstock.",
        expect.stringContaining("example.com/letterpress-borders"),
        "picture",
        "picture",
      ]);
  };
  await everything();

  await squurl.quit();
  await squurl.open();
  expect(shell.drawn).toEqual(["welcome", "library"]);
  await everything();
});
