// The pages of a saved PDF, as the real core answers for them (items.pages, items.pageText and
// Item.pageCount). The real core opens the file with PDFKit; the mock reads plain, uncompressed
// PDFs only, which is what the conformance scenarios and the stories send: each page's box and
// turn, and the words its content shows. A PDF it is not given the bytes of has one page.
import { PAGE_TEXT_MAX, PDF_PAGES_MAX, PDF_TEXT_MAX } from "@squurl/api/limits";
import type { ItemID, PagesState } from "@squurl/api/types";
import type { ItemRow } from "./store.ts";

/** What a PDF holds; `MockLibrary.pages.set` gives a saved one other pages. */
export interface MockPdf {
  /** Without it the PDF opens (`ready`). */
  state?: Exclude<PagesState, "none">;
  pages: { width: number; height: number; text?: string }[];
}

export interface PageWords {
  text: string;
  truncated: boolean;
}

const PDF_MIME = "application/pdf";
const LETTER = { width: 612, height: 792 };

/** At most PAGE_TEXT_MAX code points: the last whole line that fits, or a cut in the first line. */
function cutPage(text: string): PageWords {
  const points = Array.from(text);
  if (points.length <= PAGE_TEXT_MAX) return { text, truncated: false };
  const room = points.slice(0, PAGE_TEXT_MAX);
  const end = points[PAGE_TEXT_MAX] === "\n" ? PAGE_TEXT_MAX : room.lastIndexOf("\n");
  return { text: room.slice(0, end > 0 ? end : PAGE_TEXT_MAX).join(""), truncated: true };
}

interface Kept {
  state: Exclude<PagesState, "none">;
  sizes: { width: number; height: number }[];
  words: PageWords[];
  textDone: boolean;
}

export class MockPages {
  private readonly kept = new Map<ItemID, Kept>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    /** Words are read only when `finish` is called, as the analysis is. */
    private readonly manual: boolean,
    private readonly emit: (ids: ItemID[]) => void,
  ) {}

  /** A PDF was saved: its pages are known at once, its words a moment later. */
  begin(row: ItemRow, bytes: Uint8Array | undefined): void {
    if (row.mime !== PDF_MIME) return;
    this.keep(row.id, (bytes && readPdf(bytes)) ?? { pages: [ownPage(row)] }, false);
    if (!this.manual && this.timer === undefined) this.timer = setTimeout(() => this.finish(), 0);
  }

  /** Gives a saved PDF these pages, all read: for stories and tests. */
  set(id: ItemID, pdf: MockPdf): void {
    this.keep(id, pdf, true);
  }

  /** Reads the words of every PDF that waits; returns their ids. */
  finish(): ItemID[] {
    clearTimeout(this.timer);
    this.timer = undefined;
    const done: ItemID[] = [];
    for (const [id, pdf] of this.kept) {
      if (pdf.textDone || pdf.state !== "ready") continue;
      pdf.textDone = true;
      done.push(id);
    }
    if (done.length) this.emit(done);
    return done;
  }

  private keep(id: ItemID, pdf: MockPdf, textDone: boolean): void {
    const state = pdf.state ?? "ready";
    const pages = state === "ready" ? pdf.pages.slice(0, PDF_PAGES_MAX) : [];
    const words: PageWords[] = [];
    let total = 0;
    for (const page of pages) {
      const cut = cutPage((page.text ?? "").trim());
      total += Array.from(cut.text).length;
      if (total > PDF_TEXT_MAX) break;
      words.push(cut);
    }
    this.kept.set(id, {
      state,
      sizes: pages.map(({ width, height }) => ({ width, height })),
      words,
      textDone: textDone || state !== "ready",
    });
  }

  /** What is known of an item's pages; undefined for what is not a PDF. */
  of(row: ItemRow): Kept | undefined {
    if (row.mime !== PDF_MIME) return undefined;
    const kept = this.kept.get(row.id);
    if (kept) return kept;
    const opens = row.ingest === undefined;
    return {
      state: opens ? "ready" : "unreadable",
      sizes: opens ? [ownPage(row)] : [],
      words: opens ? [{ text: "", truncated: false }] : [],
      textDone: true,
    };
  }

  /** The words of the pages read so far, the first page's first. */
  words(row: ItemRow): string[] {
    const kept = this.of(row);
    return kept?.textDone ? kept.words.map((w) => w.text) : [];
  }
}

function ownPage(row: ItemRow): { width: number; height: number } {
  return row.width > 0 && row.height > 0 ? { width: row.width, height: row.height } : LETTER;
}

/** Whether a PDF opens only with a password (the mock knows no other kind of protection). */
export function isLocked(text: string): boolean {
  return /\/Encrypt\b/.test(text);
}

/** The pages of a plain PDF, in the order their objects stand in. */
export function readPdf(bytes: Uint8Array): MockPdf | undefined {
  let file = "";
  for (let i = 0; i < bytes.length; i += 8192)
    file += String.fromCharCode(...bytes.subarray(i, i + 8192));
  if (isLocked(file)) return { state: "locked", pages: [] };
  const objects = new Map<string, string>();
  for (const [, number, body] of file.matchAll(/(\d+) \d+ obj\b([\s\S]*?)\bendobj/g))
    objects.set(number as string, body as string);
  const pages: MockPdf["pages"] = [];
  for (const body of objects.values()) {
    if (!/\/Type\s*\/Page\b/.test(body)) continue;
    const box = /\/(?:CropBox|MediaBox)\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/;
    const parent = objects.get(/\/Parent\s+(\d+)/.exec(body)?.[1] ?? "") ?? "";
    const [x0, y0, x1, y1] = ((box.exec(body) ?? box.exec(parent))?.slice(1) ?? []).map(Number);
    if (x0 === undefined || y0 === undefined || x1 === undefined || y1 === undefined) continue;
    const turned = Number(/\/Rotate\s+(-?\d+)/.exec(body)?.[1] ?? 0) % 180 !== 0;
    const [w, h] = [Math.abs(x1 - x0), Math.abs(y1 - y0)];
    const content = objects.get(/\/Contents\s+(\d+)/.exec(body)?.[1] ?? "") ?? "";
    const text = [...content.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)]
      .map((m) => (m[1] as string).replace(/\\(.)/g, "$1"))
      .join("\n");
    pages.push({ width: turned ? h : w, height: turned ? w : h, text });
  }
  return pages.length ? { pages } : undefined;
}
