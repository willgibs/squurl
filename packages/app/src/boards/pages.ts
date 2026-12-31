// A board laid out for its PDF, page after page: what Present shows at each frame, drawn by the code
// that draws the board. Whoever makes the file (the Mac app's shell) asks for the pages, has one laid
// out at a time, and prints it once it is. Words stay words and lines stay lines there. Three things
// would not come out as they should, and are seen to here: a picture is put into the file whole and
// without loss, so it is cut to what shows of it and to the pixels it needs; the soft shade behind
// words is those words once more, found and copied a second time; and a link has no place of its own.
import type { Item, ItemID, NodeID } from "@squurl/api/types";
import {
  BoardDoc,
  type BoardNode,
  type BoardPageOf,
  BoardPicture,
  type Box,
  boxOf,
  containsPoint,
  hasPicture,
  pagesOf,
  pixelsFor,
  type Still,
  still,
  wordHeights,
} from "@squurl/canvas";
import { cleanUntrustedText } from "@squurl/ui";
import type { LiftedUrl, MediaUse } from "../host.ts";
import { httpAddress, linkAddress } from "../shell/address.ts";
import {
  type CreditsPage,
  creditPages,
  creditsGround,
  creditsOf,
  creditsSize,
  creditsTitle,
  drawCredits,
} from "./credits.ts";
import { boardDrawing } from "./draw.tsx";
import {
  addressesOf,
  itemsAtRest,
  loadLifted,
  loadPictures,
  PAGE_LONGEST,
  type StillBoard,
  setGround,
} from "./still.ts";
import { linksIn } from "./wordLinks.ts";

export interface PagesBoard
  extends Pick<StillBoard, "nodes" | "items" | "records" | "missing" | "background"> {
  /** After the board's own pages those that say who made what is on them (credits.ts). */
  credits?: boolean;
}

/** Pixels in a picture for one of the board's px, and along a page: what a large screen shows. */
const SHARP = { least: 1, usual: 2, most: 4, page: 3200 };
/** All pictures of a board together, in pixels. Past it each has fewer: a file has to go by mail. */
const PIXELS_MOST = 120e6;

/** The same for the pictures beside their credits: the longest side they need, and for one of its px. */
const CREDIT_PIXELS = 600;
const CREDIT_SHARP = 3;

export interface PageLink extends Box {
  url: string;
}

export interface LaidPage {
  /** In px of the page this is drawn in, each of which is a point of the PDF. */
  width: number;
  height: number;
  /** Where a click opens an address, the nearest last. */
  links: PageLink[];
}

export interface PagesOut {
  /** The title of each page's frame, empty for one without. */
  titles: string[];
  /** Lays out this page in place of the one before. */
  lay(at: number): Promise<LaidPage>;
}

/** The board's pages, to be laid out one by one at the top left of `host`, alone in its page. */
export function layPages(
  host: HTMLElement,
  board: PagesBoard,
  mediaUrl: (item: Item, use: MediaUse) => string | undefined,
  liftedUrl?: LiftedUrl,
): PagesOut {
  const items = itemsAtRest(board.items);
  const byID = new Map(items.map((i) => [i.id, i]));
  const records = new Map(board.records.map((r) => [r.id, r]));
  const missing = new Set(board.missing);
  const itemOf = (n: BoardNode) => n.item?.itemId && byID.get(n.item.itemId);
  const tall = wordHeights(host, board.nodes);
  const tallBox = (n: BoardNode): Box => ({ ...boxOf(n), h: tall.get(n.id) ?? n.h });
  const { pages } = pagesOf(BoardDoc.of(board.nodes, items), tallBox);
  const looks = pages.map((page) => lookAt(page, tall));

  /** Pixels for one of the board's px on each page, by its shape and then by what all come to. */
  const wanted = looks.map((look) =>
    look?.isFrame
      ? Math.min(SHARP.most, Math.max(SHARP.usual, SHARP.page / Math.max(look.box.w, look.box.h)))
      : SHARP.usual,
  );
  const pixels = pages.flatMap((page, i) =>
    page.nodes.map((n) => {
      const item = itemOf(n);
      if (!hasPicture(item)) return 0;
      const most = Math.min((wanted[i] as number) ** 2, (item.width * item.height) / (n.w * n.h));
      return n.w * n.h * most;
    }),
  );
  const all = pixels.reduce((a, b) => a + b, 0);
  const less = Math.min(1, Math.sqrt(PIXELS_MOST / Math.max(1, all)));

  const el = document.createElement("div");
  el.className = "sq-still";
  host.append(flatShades(), el);

  const last = looks.at(-1)?.still;
  const credits = board.credits
    ? creditPages(host, creditsOf(pages, (id) => records.get(id)).list, {
        width: last?.width ?? 1280,
        height: last?.height ?? 800,
      })
    : [];

  let shown: BoardPicture | null = null;
  const lay = async (at: number): Promise<LaidPage> => {
    const after = credits[at - pages.length];
    if (after) return layCredits(after);
    const [page, look] = [pages[at], looks[at]];
    if (!page || !look) throw new Error(`no page ${at}`);
    shown?.destroy();
    el.replaceChildren();
    setGround(el, board.background, look.isFrame);
    const { viewport, size, width, height } = look.still;
    const scale = Math.max(SHARP.least, (wanted[at] as number) * less);
    // Of the page's own px, which are fewer than the board's where the page would be too long.
    const density = scale / viewport.zoom;
    const pixelsOf = (n: BoardNode) => pixelsFor(n, itemOf(n) || undefined, scale);
    const cut = await loadLifted(page.nodes, pixelsOf, (id) => records.get(id), liftedUrl);
    const loaded = await loadPictures(page.nodes, pixelsOf, (id: ItemID, needed) => {
      const record = records.get(id);
      return record ? addressesOf(record, needed, missing.has(id), mediaUrl) : [];
    });
    const drawing = boardDrawing({
      records: { get: (id) => records.get(id), subscribe: () => () => {} },
      mediaOf: (item) => loaded.get(item.id)?.src,
      liftedOf: cut,
      size: () => "large",
      isMissing: (id) => missing.has(id),
      atOnce: true,
    });
    el.style.width = `${size.w}px`;
    el.style.height = `${size.h}px`;
    const picture = new BoardPicture(el, {
      draw: drawing.draw,
      size,
      viewport,
      density,
      words: true,
      presented: true,
      ...(look.isFrame && { page: look.box }),
      small: (item) => loaded.get(item.id)?.src ?? null,
      lifted: drawing.lifted,
    });
    shown = picture;
    picture.show(page.nodes, items);
    await picture.inked();
    await cutPictures(el, density);
    const links = linksOn(el, page.nodes, { width, height }, (n) => {
      const id = n.item?.itemId;
      return httpAddress(linkAddress(id && records.get(id)));
    });
    return { width, height, links };
  };
  const layCredits = async (page: CreditsPage): Promise<LaidPage> => {
    shown?.destroy();
    shown = null;
    creditsGround(el, board.background);
    const { width, height } = creditsSize(page);
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;
    const loaded = await loadPictures(
      page.list.map(({ id }) => ({ item: { itemId: id } })),
      () => CREDIT_PIXELS,
      (id, needed) => {
        const record = records.get(id);
        return record ? addressesOf(record, needed, missing.has(id), mediaUrl) : [];
      },
    );
    const sheet = document.createElement("div");
    el.replaceChildren(sheet);
    drawCredits(sheet, page, (id) => loaded.get(id)?.src);
    await cutPictures(el, CREDIT_SHARP / page.look.unit);
    const base = el.getBoundingClientRect();
    const links = [...sheet.querySelectorAll<HTMLElement>("[data-url]")].map((site) => {
      const r = site.getBoundingClientRect();
      return {
        url: site.dataset.url ?? "",
        x: r.x - base.x,
        y: r.y - base.y,
        w: r.width,
        h: r.height,
      };
    });
    return { width, height, links };
  };
  // A page of the whole board needs a name only beside those of its credits.
  const whole = credits.length > 0 ? "Board" : "";
  const titles = pages.map((p) =>
    p.frame ? cleanUntrustedText(p.frame.frame?.title ?? "").trim() : whole,
  );
  return { titles: [...titles, ...credits.map(creditsTitle)], lay };
}

interface Look {
  isFrame: boolean;
  box: Box;
  still: Still;
}

function lookAt(page: BoardPageOf, tall: ReadonlyMap<NodeID, number>): Look | null {
  const box = page.box ?? undefined;
  const laid = still(page.nodes, { scale: 1, maxSide: PAGE_LONGEST, tall, box });
  if (!laid) return null;
  const { width, height, scale } = laid;
  return {
    isFrame: box !== undefined,
    box: box ?? { x: 0, y: 0, w: width / scale, h: height / scale },
    still: laid,
  };
}

/**
 * The shade behind words as a mere picture of itself: a filter that changes nothing makes one of what
 * goes through it, and the words in it are none any more. So with the shadow where a lifted thing
 * stands: as a gradient it has nothing clear on paper, and is a black bar.
 */
function flatShades(): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = `
    <svg width="0" height="0" style="position:absolute" aria-hidden="true">
      <filter id="sq-flat" x="-20%" y="-50%" width="140%" height="200%"
        color-interpolation-filters="sRGB"><feOffset dx="0" dy="0"/></filter>
    </svg>
    <style>
      .sq-still [data-shade]::before,
      .sq-still .sq-node--item[data-cutout]::before { filter: url(#sq-flat); }
    </style>`;
  return el;
}

// ---------------------------------------------------------------- pictures

/** What of its layout a picture's element hands to what takes its place. */
const KEPT = [
  "position",
  "display",
  "width",
  "height",
  "left",
  "top",
  "flex",
  "alignSelf",
  "margin",
  "backgroundColor",
  "borderRadius",
  "opacity",
] as const;

/**
 * Puts in the place of every picture the part of it that shows, at so many pixels for one of the
 * page's px and never more than it has. What a crop or the shape of its box leaves out is then not in
 * the file, where anyone could take it out again; nor is what a camera wrote beside it. `better` may
 * have the same picture with more pixels, which is let go of once it is drawn.
 */
export async function cutPictures(
  el: HTMLElement,
  density: number,
  how: CanvasRenderingContext2DSettings = { colorSpace: "display-p3" },
  better?: (img: HTMLImageElement) => Promise<ImageBitmap | null>,
): Promise<void> {
  for (const img of [...el.querySelectorAll("img")]) {
    // It is in memory: it was loaded before the board was drawn.
    if (!img.complete) await img.decode().catch(() => {});
    if (img.naturalWidth === 0) continue;
    const style = getComputedStyle(img);
    const whole = img.getBoundingClientRect();
    if (whole.width < 0.01 || whole.height < 0.01) continue;
    const bitmap = await better?.(img);
    const [source, size] = bitmap
      ? [bitmap, { w: bitmap.width, h: bitmap.height }]
      : [img, { w: img.naturalWidth, h: img.naturalHeight }];
    const canvas = document.createElement("canvas");
    for (const key of KEPT) canvas.style[key] = style[key];
    canvas.style.maxWidth = "none";
    // A crop lays the picture out larger than the place that cuts it.
    const place = img.classList.contains("sq-picture") ? img.parentElement : null;
    const room = place?.getBoundingClientRect() ?? whole;
    const { from, fit } = partSeen(
      size,
      { x: whole.x - room.x, y: whole.y - room.y, w: whole.width, h: whole.height },
      { w: room.width, h: room.height },
      style.objectFit,
      style.objectPosition,
    );
    canvas.style.objectFit = fit;
    if (place && fit === "fill")
      Object.assign(canvas.style, { left: "0", top: "0", width: "100%", height: "100%" });
    const [w, h] = [room.width / from.w, room.height / from.h];
    const scale = Math.min(1, (fit === "fill" ? Math.max(w, h) : Math.min(w, h)) * density);
    canvas.width = Math.max(1, Math.round(from.w * scale));
    canvas.height = Math.max(1, Math.round(from.h * scale));
    const ink = canvas.getContext("2d", how);
    if (!ink) throw new Error("no room for a picture");
    ink.imageSmoothingQuality = "high";
    ink.drawImage(source, from.x, from.y, from.w, from.h, 0, 0, canvas.width, canvas.height);
    bitmap?.close();
    if (place?.hasAttribute("data-cutout")) castShadow(canvas, place, how);
    img.replaceWith(canvas);
  }
}

/** How far a shadow reaches past what casts it, as shares of the reach of its blur. */
const SHADOW_REACH = 2;

/**
 * Draws the shadow of a lifted thing into its picture, as the page would cast it: on paper the page has
 * no filter as sharp as the picture is.
 */
function castShadow(
  canvas: HTMLCanvasElement,
  place: HTMLElement,
  how: CanvasRenderingContext2DSettings,
): void {
  const shadows = [
    ...getComputedStyle(place).filter.matchAll(
      /drop-shadow\((rgba?\([^)]*\)|color\([^)]*\)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px\)/g,
    ),
  ].map(
    ([, color = "", ...far]) => [color, ...far.map(Number)] as [string, number, number, number],
  );
  if (shadows.length === 0) return;
  const { clientWidth: w, clientHeight: h } = place;
  const room = Math.ceil(
    Math.max(
      ...shadows.map(([, x, y, blur]) => Math.max(Math.abs(x), Math.abs(y)) + blur * SHADOW_REACH),
    ),
  );
  const [across, down] = [canvas.width / w, canvas.height / h];
  let from = canvas;
  for (const [i, [color, x, y, blur]] of shadows.entries()) {
    const next = document.createElement("canvas");
    next.width = Math.round((w + 2 * room) * across);
    next.height = Math.round((h + 2 * room) * down);
    const ink = next.getContext("2d", how);
    if (!ink) return;
    // A filter's blur is the deviation of its curve, a canvas's twice that.
    Object.assign(ink, { shadowColor: color, shadowBlur: blur * 2 * across });
    [ink.shadowOffsetX, ink.shadowOffsetY] = [x * across, y * down];
    const at = i === 0 ? room : 0;
    ink.drawImage(from, at * across, at * down);
    from = next;
  }
  const { width, height } = from;
  [canvas.width, canvas.height] = [width, height];
  canvas.getContext("2d", how)?.drawImage(from, 0, 0);
  Object.assign(canvas.style, {
    ...{ left: `${-room}px`, top: `${-room}px` },
    ...{ width: `${w + 2 * room}px`, height: `${h + 2 * room}px` },
  });
  Object.assign(place.style, { filter: "none", overflow: "visible" });
}

/**
 * Which part of a picture of a size is seen, in its own pixels: it is laid in `at` by the two CSS
 * values, and `room` cuts it, both in one measure. "contain" stays that: all of it is seen.
 */
export function partSeen(
  size: { w: number; h: number },
  at: Box,
  room: { w: number; h: number },
  objectFit: string,
  objectPosition: string,
): { from: Box; fit: "fill" | "contain" } {
  if (objectFit === "contain") return { from: { x: 0, y: 0, ...size }, fit: "contain" };
  let [sx, sy] = [at.w / size.w, at.h / size.h];
  if (objectFit === "cover") sx = sy = Math.max(sx, sy);
  const [px = 0.5, py = 0.5] = objectPosition.split(" ").map((v) => Number.parseFloat(v) / 100);
  const seen = (start: number, scale: number, long: number, end: number) => {
    const from = Math.min(long - 1, Math.max(0, -start / scale));
    return [from, Math.max(1, Math.min(long, (end - start) / scale) - from)] as const;
  };
  // Where the whole picture would begin in `room`, and where the first of the two edges ends it.
  const [x, y] = [at.x + (at.w - size.w * sx) * px, at.y + (at.h - size.h * sy) * py];
  const [fx, fw] = seen(x, sx, size.w, Math.min(room.w, at.x + at.w));
  const [fy, fh] = seen(y, sy, size.h, Math.min(room.h, at.y + at.h));
  return { from: { x: fx, y: fy, w: fw, h: fh }, fit: "fill" };
}

// ---------------------------------------------------------------- links

/**
 * Where a click opens something: a saved link's card (`linkAt`), and an address in words. Not where a
 * picture or a color lies over it.
 */
function linksOn(
  el: HTMLElement,
  nodes: readonly BoardNode[],
  page: { width: number; height: number },
  linkAt: (n: BoardNode) => string | undefined,
): PageLink[] {
  const base = el.getBoundingClientRect();
  const boxIn = (r: DOMRect): Box => ({
    x: r.x - base.x,
    y: r.y - base.y,
    w: r.width,
    h: r.height,
  });
  const elements = new Map(
    [...el.querySelectorAll<HTMLElement>(".sq-node")].map((e) => [e.dataset.nodeId, e]),
  );
  const covers: { z: number; box: Box }[] = [];
  const links: (PageLink & { z: number })[] = [];
  for (const n of nodes) {
    const node = elements.get(n.id);
    if (!node) continue;
    const box = boxIn(node.getBoundingClientRect());
    if (n.item || n.color) covers.push({ z: n.z, box });
    const url = linkAt(n);
    if (url) links.push({ url, z: n.z, ...box });
    const words = n.text && node.querySelector(".sq-node__words")?.firstChild;
    if (!words) continue;
    for (const { url, from, to } of linksIn(n.text?.text ?? "")) {
      const range = document.createRange();
      range.setStart(words, from);
      range.setEnd(words, to);
      for (const r of range.getClientRects()) links.push({ url, z: n.z, ...boxIn(r) });
    }
  }
  return links.flatMap(({ z, url, ...link }) => {
    const [x, y] = [Math.max(0, link.x), Math.max(0, link.y)];
    const w = Math.min(page.width, link.x + link.w) - x;
    const h = Math.min(page.height, link.y + link.h) - y;
    if (w < 1 || h < 1) return [];
    const middle = { x: x + w / 2, y: y + h / 2 };
    return covers.some((c) => c.z > z && containsPoint(c.box, middle)) ? [] : [{ url, x, y, w, h }];
  });
}
