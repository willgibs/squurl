// A board laid out for its picture: drawn by the code that draws it when it is open, as it looks at
// rest, with each of its pictures from a file large enough for the size it takes. Whoever makes the
// picture (the Mac app's shell) takes it once this has answered.
import type {
  BoardBackground,
  BoardItem,
  BoardNode,
  Item,
  ItemID,
  NodeID,
} from "@squurl/api/types";
import { BoardPicture, pixelsFor, type Size, still, wordHeights } from "@squurl/canvas";
import type { MediaUse } from "../host.ts";
import { boardDrawing } from "./draw.tsx";

export interface StillBoard {
  nodes: readonly BoardNode[];
  items: readonly BoardItem[];
  /** The records of the items on it. */
  records: readonly Item[];
  /** Those whose file is not in the library: they are drawn as the board shows them. */
  missing: readonly ItemID[];
  frameId?: NodeID | undefined;
  scale: number;
  maxSide: number;
  background: BoardBackground;
}

export interface LaidStill {
  /** The page's own size, from its top left, in its px: the picture and a little more. */
  page: Size;
  /** Pixels in the picture for one of the page's px, and those a px takes where it is drawn. */
  density: number;
  ratio: number;
  width: number;
  height: number;
  scale: number;
}

/** What a picture stands on. "None" is what a light one looks like with its ground taken away. */
export function setGround(el: HTMLElement, background: BoardBackground, frame: boolean): void {
  el.dataset.scheme = background === "dark" ? "dark" : "light";
  el.dataset.ground = background === "none" ? "none" : frame ? "frame" : "board";
}

/** What is in the Trash is said to the board's owner, in the app: a picture shows it as it is. */
export const itemsAtRest = (items: Iterable<BoardItem>): BoardItem[] =>
  [...items].map(({ trashedAt: _, ...item }) => item);

/** Files loaded at once. */
const AT_ONCE = 24;

/**
 * The most pixels each file is good for (`MediaUse`), somewhat under what it has: drawn just at its
 * own size a small file shows how it was made.
 */
const USES: readonly (readonly [most: number, use: MediaUse])[] = [
  [200, "mark"],
  [600, "card"],
  [1200, "board"],
  [Number.POSITIVE_INFINITY, "focus"],
];

/**
 * Lays the board out at the top left of `host`, alone in its page. Answers when every picture on it
 * has loaded or failed, or null when there is nothing on it.
 */
export async function layStill(
  host: HTMLElement,
  board: StillBoard,
  mediaUrl: (item: Item, use: MediaUse) => string | undefined,
): Promise<LaidStill | null> {
  const el = document.createElement("div");
  el.className = "sq-still";
  setGround(el, board.background, board.frameId !== undefined);
  host.append(el);
  const tall = board.frameId ? undefined : wordHeights(el, board.nodes);
  const laid = still(board.nodes, { ...board, ...(tall ? { tall } : {}) });
  if (!laid) return null;

  const items = itemsAtRest(board.items);
  const byID = new Map(items.map((i) => [i.id, i]));
  const records = new Map(board.records.map((r) => [r.id, r]));
  const missing = new Set(board.missing);
  const needs = new Map<ItemID, number>();
  for (const n of laid.nodes) {
    const id = n.item?.itemId;
    if (id) needs.set(id, Math.max(needs.get(id) ?? 0, pixelsFor(n, byID.get(id), laid.scale)));
  }
  // Kept until the board is drawn: an address the page has shown is there at once the next time.
  const loaded = new Map<ItemID, HTMLImageElement>();
  const waiting = [...needs];
  const loader = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const [id, pixels] = next;
      const record = records.get(id);
      if (!record) continue;
      for (const address of addressesOf(record, pixels, missing.has(id), mediaUrl)) {
        const img = await load(address);
        if (!img) continue;
        loaded.set(id, img);
        break;
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, loader));

  const drawing = boardDrawing({
    records: { get: (id) => records.get(id), subscribe: () => () => {} },
    mediaOf: (item) => loaded.get(item.id)?.src,
    size: () => "large",
    isMissing: (id) => missing.has(id),
    atOnce: true,
  });
  el.style.width = `${laid.size.w}px`;
  el.style.height = `${laid.size.h}px`;
  new BoardPicture(el, {
    draw: drawing.draw,
    size: laid.size,
    viewport: laid.viewport,
    density: laid.density,
    words: true,
  }).show(laid.nodes, items);
  await wordsDrawn(el);
  const { size: page, density, width, height, scale } = laid;
  return { page, density, ratio: window.devicePixelRatio || 1, width, height, scale };
}

/**
 * What could show it, the best first: the smallest file that is large enough, then larger ones, since
 * the previews of a picture that was only just added are still being made, then smaller ones. The
 * original of one that is missing is not asked for: the board shows it as gone.
 */
export function addressesOf(
  record: Item,
  pixels: number,
  missing: boolean,
  mediaUrl: (item: Item, use: MediaUse) => string | undefined,
): string[] {
  const enough = USES.findIndex(([most]) => pixels <= most);
  const uses = [...USES.slice(enough), ...USES.slice(0, enough).reverse()];
  const from = missing ? uses.filter(([, use]) => use !== "focus") : uses;
  return [...new Set(from.flatMap(([, use]) => mediaUrl(record, use) ?? []))];
}

function load(address: string): Promise<HTMLImageElement | null> {
  return new Promise((done) => {
    const img = new Image();
    img.onload = () => done(img.naturalWidth > 0 ? img : null);
    img.onerror = () => done(null);
    img.src = address;
  });
}

/** React draws the cards of words in turns of its own. */
async function wordsDrawn(el: HTMLElement): Promise<void> {
  const waits = () =>
    [...el.querySelectorAll("[data-words]")].some((card) => card.childElementCount === 0);
  while (waits()) {
    await new Promise((next) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = next;
      port2.postMessage(null);
    });
  }
}
