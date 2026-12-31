// A board laid out for its picture: drawn by the code that draws it when it is open, as it looks at
// rest, with each of its pictures from a file large enough for the size it takes. Whoever makes the
// picture (the Mac app's shell) takes it once this has answered.
import type {
  BoardBackground,
  BoardItem,
  BoardLift,
  BoardNode,
  BoardNodeItem,
  Item,
  ItemID,
  NodeID,
} from "@squurl/api/types";
import { BoardPicture, liftKey, pixelsFor, type Size, still, wordHeights } from "@squurl/canvas";
import type { LiftedUrl, MediaUse } from "../host.ts";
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

/**
 * What a picture stands on. "None" is what a light one looks like with its ground taken away. It is
 * marked as handed out, on which Increase Contrast has no say (tokens.css).
 */
export function setGround(el: HTMLElement, background: BoardBackground, frame: boolean): void {
  el.dataset.handedOut = "";
  el.dataset.scheme = background === "dark" ? "dark" : "light";
  el.dataset.ground = background === "none" ? "none" : frame ? "frame" : "board";
}

/** What is in the Trash is said to the board's owner, in the app: a picture shows it as it is. */
export const itemsAtRest = (items: Iterable<BoardItem>): BoardItem[] =>
  [...items].map(({ trashedAt: _, ...item }) => item);

/** The longest side a page of a PDF can have, in points: a board's px is one, or less of it. */
export const PAGE_LONGEST = 14_400;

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
  liftedUrl?: LiftedUrl,
): Promise<LaidStill | null> {
  const el = document.createElement("div");
  el.className = "sq-still";
  setGround(el, board.background, board.frameId !== undefined);
  host.append(el);
  const tall = board.frameId ? undefined : wordHeights(el, board.nodes);
  const laid = still(board.nodes, { ...board, ...(tall ? { tall } : {}) });
  if (!laid) return null;

  const items = itemsAtRest(board.items);
  const missing = new Set(board.missing);
  const byID = new Map(items.map((i) => [i.id, i]));
  const records = new Map(board.records.map((r) => [r.id, r]));
  const needed = (n: BoardNode) =>
    pixelsFor(n, n.item?.itemId && byID.get(n.item.itemId), laid.scale);
  const cut = await loadLifted(laid.nodes, needed, (id) => records.get(id), liftedUrl);
  const loaded = await loadPictures(laid.nodes, needed, (id, pixels) => {
    const record = records.get(id);
    return record ? addressesOf(record, pixels, missing.has(id), mediaUrl) : [];
  });

  const drawing = boardDrawing({
    records: { get: (id) => records.get(id), subscribe: () => () => {} },
    mediaOf: (item) => loaded.get(item.id)?.src,
    liftedOf: cut,
    size: () => "large",
    isMissing: (id) => missing.has(id),
    atOnce: true,
  });
  el.style.width = `${laid.size.w}px`;
  el.style.height = `${laid.size.h}px`;
  const picture = new BoardPicture(el, {
    draw: drawing.draw,
    size: laid.size,
    viewport: laid.viewport,
    density: laid.density,
    words: true,
    small: (item) => loaded.get(item.id)?.src ?? null,
    lifted: drawing.lifted,
  });
  picture.show(laid.nodes, items);
  await picture.inked();
  const { size: page, density, width, height, scale } = laid;
  return { page, density, ratio: window.devicePixelRatio || 1, width, height, scale };
}

/**
 * What is lifted out of the pictures among `nodes`, once it has come, each as large as the largest of
 * its places takes. One that did not come has no address, and shows with its ground.
 */
export async function loadLifted(
  nodes: readonly BoardNode[],
  pixelsOf: (n: BoardNode) => number,
  record: (id: ItemID) => Item | undefined,
  liftedUrl: LiftedUrl | undefined,
): Promise<LiftedUrl> {
  const nameOf = (id: ItemID, lift: BoardLift) => `${id} ${liftKey(lift)}`;
  const needs = new Map<string, { item: Item; lift: BoardLift; pixels: number }>();
  for (const n of nodes) {
    const { itemId, lift } = n.item ?? {};
    const item = itemId && record(itemId);
    if (!item || !lift) continue;
    const name = nameOf(item.id, lift);
    const pixels = Math.max(needs.get(name)?.pixels ?? 0, pixelsOf(n));
    needs.set(name, { item, lift, pixels });
  }
  const loaded = new Map<string, HTMLImageElement>();
  await Promise.all(
    [...needs].map(async ([name, { item, lift, pixels }]) => {
      const address = liftedUrl?.(item, lift, pixels);
      const img = address && (await load(address));
      if (img) loaded.set(name, img);
    }),
  );
  return (item, lift) => loaded.get(nameOf(item.id, lift))?.src;
}

/**
 * The picture of each item among `nodes`, once it has come: kept until the board is drawn, since an
 * address the page has shown is there at once the next time. Each from the first of its `addresses`
 * that shows something, for as many pixels as the largest of its places takes.
 */
export async function loadPictures<N extends { item?: Pick<BoardNodeItem, "itemId"> | undefined }>(
  nodes: readonly N[],
  pixelsOf: (n: N) => number,
  addresses: (id: ItemID, pixels: number) => string[],
): Promise<Map<ItemID, HTMLImageElement>> {
  const needs = new Map<ItemID, number>();
  for (const n of nodes) {
    const id = n.item?.itemId;
    if (id) needs.set(id, Math.max(needs.get(id) ?? 0, pixelsOf(n)));
  }
  const loaded = new Map<ItemID, HTMLImageElement>();
  const waiting = [...needs];
  const loader = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const [id, pixels] = next;
      for (const address of addresses(id, pixels)) {
        const img = await load(address);
        if (!img) continue;
        loaded.set(id, img);
        break;
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, loader));
  return loaded;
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
