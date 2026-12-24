// What a person gives to the window: pictures, videos and PDFs come in by every way, and anything
// else is refused in one sentence. The Mac app names files by path and says which are none; a browser
// reads them itself. Drops are the page's own events with built DataTransfer objects: nothing reaches
// the system.
import { expect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { openStory } from "../helpers/story.ts";

const total = (page: Page) =>
  page.evaluate(
    async () => (await window.__captureMock?.client.call("items.query", { limit: 1 }))?.total ?? -1,
  );
const newest = (page: Page, limit: number) =>
  page.evaluate(async (limit) => {
    const core = window.__captureMock?.client;
    const rows = (await core?.call("items.query", { limit, sort: "newest" }))?.rows ?? [];
    const { items = [] } = (await core?.call("items.get", { ids: rows.map((r) => r[0]) })) ?? {};
    return items.map((item) => item.fileName).sort();
  }, limit);
const countOf = (page: Page, name: string) =>
  page.evaluate(async (n) => {
    const r = await window.__captureMock?.client.call("collections.list", {});
    return r?.collections.find((c) => c.name === n)?.itemCount ?? -1;
  }, name);

/** Real, small files, as a browser hands them over: their type is the browser's own word. */
const FILES = {
  "Catalog.pdf": [
    "application/pdf",
    "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 420]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
  ],
  // One black pixel.
  "Scan.tiff": [
    "image/tiff",
    "II*\0\x0a\0\0\0\0\0\x08\0\0\x01\x03\0\x01\0\0\0\x01\0\0\0\x01\x01\x03\0\x01\0\0\0\x01\0\0\0\x02\x01\x03\0\x01\0\0\0\x08\0\0\0\x03\x01\x03\0\x01\0\0\0\x01\0\0\0\x06\x01\x03\0\x01\0\0\0\x01\0\0\0\x11\x01\x04\0\x01\0\0\0\x08\0\0\0\x15\x01\x03\0\x01\0\0\0\x01\0\0\0\x17\x01\x04\0\x01\0\0\0\x01\0\0\0\0\0\0\0",
  ],
  "Fonts.zip": ["application/zip", "PK\x03\x04"],
  "Letter.docx": ["", "PK\x03\x04 "],
} as const;
type Name = keyof typeof FILES;

const drop = (page: Page, on: string, names: Name[], text?: string) =>
  page.evaluate(
    ([on, files, text]) => {
      const dataTransfer = new DataTransfer();
      for (const [name, type, bytes] of files)
        dataTransfer.items.add(
          new File([Uint8Array.from(bytes, (c) => c.charCodeAt(0))], name, { type }),
        );
      const el = [...document.querySelectorAll(on)].find(
        (e) => text === undefined || e.textContent?.includes(text),
      );
      if (!el) throw new Error(`nothing at ${on}`);
      const r = el.getBoundingClientRect();
      const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      for (const type of ["dragenter", "dragover", "drop"])
        el.dispatchEvent(
          new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true, ...at }),
        );
    },
    [on, names.map((n) => [n, ...FILES[n]] as const), text] as const,
  );

const REFUSED = "only pictures, videos and PDFs can be added.";

test("a PDF and a TIFF dropped by path beside a picture are added, and a ZIP is refused in words", async ({
  page,
}) => {
  await openStory(page, "app-capture--given-by-path");
  const before = await total(page);
  await drop(page, ".sq-shell-grid", ["Catalog.pdf"]);
  const toast = page.locator(FRONT_TOAST);
  await expect(toast.locator(".sq-toast-title")).toHaveText("Added 3 items.");
  await expect(toast.locator(".sq-toast-description")).toHaveText(
    `Could not add Fonts.zip: ${REFUSED}`,
  );
  expect(await total(page)).toBe(before + 3);
  expect(await newest(page, 3)).toEqual(["Catalog.pdf", "Harbor.png", "Scan 004.tiff"]);
});

test("the same goes for a collection's row and a paste", async ({ page }) => {
  await openStory(page, "app-capture--given-by-path");
  const before = await countOf(page, "Interiors");
  await drop(page, ".sq-shell-rail .sq-rail-row", ["Catalog.pdf"], "Interiors");
  await expect(page.locator(FRONT_TOAST)).toContainText("Added 3 items to Interiors.");
  await expect.poll(() => countOf(page, "Interiors")).toBe(before + 3);
  const all = await total(page);
  await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File(["x"], "Catalog.pdf"));
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  await expect(page.locator(FRONT_TOAST)).toContainText("3 items already in your library");
  await expect(page.locator(FRONT_TOAST)).toContainText(`Fonts.zip: ${REFUSED}`);
  expect(await total(page)).toBe(all);
});

test("in a browser, with no host to ask, a PDF and a TIFF are added and nothing shows as broken", async ({
  page,
}) => {
  await openStory(page, "app-capture--playground");
  const before = await total(page);
  await drop(page, ".sq-shell-grid", ["Fonts.zip"]);
  await expect(page.locator(FRONT_TOAST)).toHaveText(`Could not add Fonts.zip: ${REFUSED}`);
  await drop(page, ".sq-shell-grid", ["Catalog.pdf", "Scan.tiff", "Fonts.zip", "Letter.docx"]);
  const toast = page.locator(FRONT_TOAST);
  await expect(toast).toContainText("Added 2 items.");
  await expect(toast).toContainText(`Could not add 2 files: ${REFUSED}`);
  expect(await total(page)).toBe(before + 2);
  expect(await newest(page, 2)).toEqual(["Catalog.pdf", "Scan.tiff"]);
  await expect(page.locator("input[type=file]")).toHaveAttribute(
    "accept",
    "image/*,video/*,application/pdf",
  );
});

test("a PDF dropped on a board stands there in its page's shape, and a ZIP leaves nothing", async ({
  page,
}) => {
  await openStory(page, "app-boards--open-mac");
  const things = page.locator(".sq-board-page .sq-node");
  await expect(things.first()).toBeVisible();
  const before = await things.count();
  const carry = (paths: string[], unsupported: string[]) =>
    page.evaluate(
      (carried) => {
        if (window.__boards) window.__boards.carried = carried;
      },
      { paths, unsupported },
    );
  await carry(["/tmp/Fonts.zip"], ["/tmp/Fonts.zip"]);
  await drop(page, ".sq-board-page [role=listbox]", ["Fonts.zip"]);
  await expect(page.locator(FRONT_TOAST)).toHaveText(`Could not add Fonts.zip: ${REFUSED}`);
  await expect(things).toHaveCount(before);
  await carry(["/tmp/New catalog.pdf"], []);
  await drop(page, ".sq-board-page [role=listbox]", ["Catalog.pdf"]);
  await expect(things).toHaveCount(before + 1);
  // A letter page, as the mock core measures any PDF it is only told the path of.
  await expect
    .poll(async () => {
      const box = await page.locator(".sq-board-page .sq-node[aria-selected=true]").boundingBox();
      return box ? (box.width / box.height).toFixed(2) : "none";
    })
    .toBe("0.77");
});
