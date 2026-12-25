// Saved PDFs, read page by page in the focused view: a brand book, a deck of different sizes, one
// page, a tall page, a catalog of 900, one that opens with a password, one with pages that do not
// draw and one the core has not counted. The pages are drawn here as SVG, whole or in part, as the
// Mac app draws them.
import { App, type HostServices, type InitialState, type PageAsk } from "@squurl/app";
import "@squurl/app/styles.css";
import type { BoardID, Item, ItemID } from "@squurl/api/types";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyHost } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the PDF still being added has been read. */
    __pdfArrive?: () => void;
    /** Test hook: the brand book's file is replaced by one of four sideways pages. */
    __pdfReplace?: () => void;
    /** Test hook: how often a PDF's pages were counted (`items.pages`). */
    __pdfOpened?: number;
    /** Test hook: every page picture asked of the host, in order ("3 w1032", "3 z6000.0.64.10.10"). */
    __pdfAsks?: string[];
    /** Test hook: the Mac's menu bar, as the page described it last. */
    __pdfMenu?: { can(command: string): boolean; choose(command: string): void };
  }
}

interface Pdf {
  title: string;
  pages: { width: number; height: number; text?: string }[];
  locked?: boolean;
  /** Left as a core without pages has it: no count. */
  uncounted?: boolean;
  /** Damaged, or set aside after a crash. */
  broken?: boolean;
  /** Pages that do not draw: nothing is at their address, unless a test puts something there. */
  torn?: readonly number[];
  /** Its card has no picture yet, though it has an address: nothing is there. */
  bare?: boolean;
  /** Just added: it has no picture and no pages until `__pdfArrive`. */
  arriving?: boolean;
}

const many = (n: number, width = 612, height = 792) =>
  Array.from({ length: n }, () => ({ width, height }));
const WORDS = "Colors are named for the kelp they were taken from, and two of them make a page.";
const PDFS: Pdf[] = [
  {
    title: "Orchard Press brand book",
    pages: many(12).map((p, i) => (i === 8 ? { ...p, text: WORDS } : p)),
  },
  {
    title: "Harbor deck",
    pages: [...many(2, 960, 540), ...many(1), ...many(1, 1684, 1190), ...many(1, 298, 420)],
  },
  { title: "Single sheet", pages: many(1) },
  { title: "Long receipt", pages: many(1, 300, 1800) },
  { title: "Winter catalog", pages: many(900) },
  { title: "Sealed contract", pages: many(1), locked: true },
  { title: "Arriving zine", pages: many(6), arriving: true },
  { title: "Broken leaflet", pages: many(1), broken: true },
  { title: "Torn pamphlet", pages: many(4), torn: [2, 4] },
  { title: "Bare pamphlet", pages: many(3), torn: [1], bare: true },
  { title: "Uncounted report", pages: many(1), uncounted: true },
];

const INKS = ["#9C3B2A", "#2F4A3C", "#1F1E1C", "#E3B95B", "#3D4F8A"];

/** Page `n`, whole or the part asked for: its number large, and lines of type under it. */
function draw(pdf: Pdf, n: number, ask: PageAsk): string {
  const { width: w, height: h } = pdf.pages[n - 1] ?? { width: 612, height: 792 };
  const u = Math.min(w, h) / 100;
  const cover = n === 1;
  const ink = INKS[(n + pdf.title.length) % INKS.length] as string;
  const [paper, type] = cover ? [ink, "#F2E6CF"] : [n % 2 ? "#F6F1E6" : "#FFFFFF", ink];
  let body = `<rect width="${w}" height="${h}" fill="${paper}"/><text x="${9 * u}" y="${42 * u}" font-family="Georgia" font-size="${36 * u}" fill="${type}">${cover ? "Aa" : n}</text>`;
  if (cover)
    body += `<text x="${9 * u}" y="${h - 10 * u}" font-family="Helvetica" font-size="${6 * u}" fill="${type}">${pdf.title}</text>`;
  else
    for (let y = 56 * u, i = 0; y < h - 9 * u; y += 3.4 * u, i++)
      if (i % 7 !== 6)
        body += `<text x="${9 * u}" y="${y}" textLength="${(i % 7 === 5 ? 50 : 82) * (w / 100)}" font-family="Georgia" font-size="${2.2 * u}" fill="#3A3936">The mark is drawn once and set small, and it keeps a clear space on every side.</text>`;
  const [box, W, H] =
    "width" in ask
      ? [`0 0 ${w} ${h}`, ask.width, Math.round((ask.width * h) / w)]
      : [[ask.x, ask.y, ask.w, ask.h].map((v) => (v * 1000) / ask.scale).join(" "), ask.w, ask.h];
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${W}" height="${H}">${body}</svg>`,
  )}`;
}

const file = (p: Pdf) =>
  btoa(
    `%PDF-1.4\n%${p.title}\n1 0 obj<</Type/Page/MediaBox[0 0 ${p.pages[0]?.width} ${p.pages[0]?.height}]>>endobj\n${p.locked ? "trailer<</Encrypt 2 0 R>>\n" : ""}%%EOF`,
  );
const pdfOf = (item: Item) => PDFS.find((p) => p.title === item.title);

interface Setup {
  /** What stands in the library beside the PDFs. */
  items?: number;
  /** Two of the PDFs on a board. */
  board?: boolean;
}

function PdfStory({ items = 14, board = false }: Setup): ReactElement {
  const [{ client, host, library }] = useState(() => {
    const library = new MockLibrary({ items, seed: 11 });
    // The newest picture has its preview, and of the one before it none could be made. They stand in
    // the first screenful, right after the PDFs.
    const [drawn, bare] = [...library.tables.item.values()]
      .filter((i) => i.kind === "image")
      .toSorted((a, b) => b.addedAt - a.addedAt);
    if (drawn) drawn.title = "Drawn picture";
    if (bare) Object.assign(bare, { title: "Bare picture", color: undefined });
    const host: HostServices = {
      mediaUrl: (item) => {
        const pdf = pdfOf(item);
        if (pdf?.bare) return "/bare/card.svg";
        return pdf && !pdf.locked && !(pdf.arriving && !item.pageCount)
          ? draw(pdf, 1, { width: 768 })
          : undefined;
      },
      pageUrl: (item, page, ask) => {
        const pdf = pdfOf(item);
        if (!pdf) return undefined;
        const what =
          "width" in ask ? `w${ask.width}` : `z${ask.scale}.${ask.x}.${ask.y}.${ask.w}.${ask.h}`;
        window.__pdfAsks ??= [];
        window.__pdfAsks.push(`${page} ${what}`);
        return pdf.torn?.includes(page) ? `/torn/${page}.svg` : draw(pdf, page, ask);
      },
      setMenuItems: (items) => {
        menu.items = items;
      },
      onMenuCommand: (run) => {
        menu.run = run;
        return () => {
          menu.run = undefined;
        };
      },
    };
    const menu: {
      items: Parameters<NonNullable<HostServices["setMenuItems"]>>[0];
      run?: ((command: string) => void) | undefined;
    } = { items: [] };
    window.__pdfMenu = {
      can: (command) => menu.items.find((i) => i.command === command)?.enabled ?? false,
      choose: (command) => menu.run?.(command),
    };
    const client = createCoreClient(inProcessTransport(library.connect()));
    window.__pdfOpened = 0;
    const call = client.call.bind(client);
    client.call = (name, ...rest) => {
      if (name === "items.pages") window.__pdfOpened = (window.__pdfOpened ?? 0) + 1;
      return call(name, ...rest);
    };
    return { library, host: storyHost(host, true), client };
  });
  const [initial, setInitial] = useState<InitialState | null>(null);
  useEffect(() => {
    void (async () => {
      const saved: ItemID[] = [];
      for (const pdf of PDFS) {
        const { outcomes } = await client.call("items.add", {
          inputs: [
            {
              kind: "data",
              mime: "application/pdf",
              base64: file(pdf),
              fileName: `${pdf.title}.pdf`,
              title: pdf.title,
            },
          ],
        });
        const [added] = outcomes;
        const id = added && "id" in added ? added.id : undefined;
        if (id) saved.push(id);
        if (!id || pdf.locked) continue;
        if (pdf === PDFS[0])
          window.__pdfReplace = () => {
            library.pages.set(id, { pages: many(4, 792, 612) });
            library.mediaReady([id], ["thumbnail"]);
          };
        if (pdf.arriving)
          window.__pdfArrive = () => {
            library.pages.set(id, { pages: pdf.pages });
            library.mediaReady([id], ["thumbnail"]);
          };
        if (pdf.uncounted || pdf.arriving) library.pages.set(id, { state: "pending", pages: [] });
        else if (pdf.broken) library.pages.set(id, { state: "unreadable", pages: [] });
        else library.pages.set(id, { pages: pdf.pages });
      }
      if (!board) return setInitial({ view: "all" });
      const made = (await client.call("boards.create", { name: "Orchard" })).board;
      const id = made.id as BoardID;
      await client.call("boards.addItems", { id, itemIds: saved.slice(0, 2), layout: "rows" });
      setInitial({ mode: "boards" });
    })();
  }, [client, library, board]);
  return initial ? <App client={client} host={host} initial={initial} /> : <div data-settling="" />;
}

export default {
  title: "App/PDF pages",
  component: PdfStory,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
} satisfies Meta<typeof PdfStory>;
export const Library = { args: { items: 14 } };
export const OnABoard = { args: { board: true } };
