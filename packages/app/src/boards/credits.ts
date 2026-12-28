// The end of a board's PDF, when it is asked for: whose the pictures on its pages are. Each is there
// once, in the order the pages show them: small and whole, with its title, its maker and the site it is
// from. What a picture does not say is left out, and one that says neither its maker nor a site is not
// there, since there is nobody to name. The panel shows this page with the code that prints it.
import type { BoardNode, Item, ItemID } from "@squurl/api/types";
import { tileOf } from "@squurl/data";
import { httpAddress, linkAddress } from "../shell/address.ts";
import { cleanName } from "../shell/labels.ts";
import { makerOf } from "../shell/maker.ts";
import { siteWords } from "../shell/source.ts";
import { setGround } from "./still.ts";

export interface Credit {
  id: ItemID;
  /** Its own title, else its page's; never a file's name, which says nothing to anyone else. */
  title: string;
  maker: string;
  site: string;
  /** Where a click on the site goes. */
  url?: string | undefined;
  /** The size of its picture, 0 for one that has none, and what stands behind it until it is drawn. */
  width: number;
  height: number;
  color: number | null;
}

export interface Credits {
  list: Credit[];
  /** The things on the pages somebody made: all but a note without a maker or a source. */
  of: number;
  /** How many of them say no maker. */
  without: number;
}

/** What is said of the items on these pages. */
export function creditsOf(
  pages: readonly { nodes: readonly BoardNode[] }[],
  record: (id: ItemID) => Item | undefined,
): Credits {
  const seen = new Set<ItemID>();
  const credits: Credits = { list: [], of: 0, without: 0 };
  for (const id of pages.flatMap((p) => p.nodes.flatMap((n) => n.item?.itemId ?? []))) {
    const item = seen.has(id) ? undefined : record(id);
    seen.add(id);
    if (!item) continue;
    const [maker, site] = [makerOf(item), siteWords(item)];
    if (item.kind === "note" && !maker && !site) continue;
    credits.of++;
    if (!maker) credits.without++;
    if (!maker && !site) continue;
    const title = cleanName(item.title, TITLE_MAX) || cleanName(item.sourceTitle, TITLE_MAX);
    credits.list.push({
      id: item.id,
      title: title === site ? "" : title,
      maker,
      site,
      url: httpAddress(linkAddress(item) ?? item.sourceUrl),
      width: item.width ?? 0,
      height: item.height ?? 0,
      color: item.color ?? null,
    });
  }
  return credits;
}

const TITLE_MAX = 200;

/** What a page of credits is laid out by, in its own px, `unit` of which are one of the PDF's points. */
interface Look {
  width: number;
  height: number;
  unit: number;
  columns: number;
  /** Few of them: each picture large, over its words. */
  few: boolean;
}

export interface CreditsPage {
  look: Look;
  list: readonly Credit[];
  at: number;
  of: number;
}

/** A page wider or taller than these beside its height is no page to read a list on. */
const WIDEST = 2;
const TALLEST = 0.6;
const ROOM = { side: 72, top: 60, foot: 56, head: 32, under: 36 };
/** The room of a picture: over its words as wide as they are, or beside them. */
const PICTURE = { few: 150, many: 68 };
const GAP = { few: { x: 40, y: 36 }, many: { x: 40, y: 26 } };
/** So many at most are few, where they fit on one page. */
const FEW = 8;

/** The shape of the pages of credits: that of the page before them, or a usual one. */
function shapeAfter(page: { width: number; height: number }): { width: number; height: number } {
  const wide = page.width / page.height;
  if (wide > WIDEST) return { width: Math.round(page.height * 1.6), height: page.height };
  if (wide < TALLEST) return { width: page.width, height: Math.round(page.width / 0.7) };
  return page;
}

/**
 * The credits on as many pages as they take, laid out for real in `host` to see how tall each row is:
 * a name is never cut, however many people it names.
 */
export function creditPages(
  host: HTMLElement,
  list: readonly Credit[],
  after: { width: number; height: number },
): CreditsPage[] {
  if (list.length === 0) return [];
  const shape = shapeAfter(after);
  const wide = shape.width / shape.height;
  const width = wide > 1.2 ? 1280 : wide > 0.9 ? 1080 : 900;
  const base = { width, height: width / wide, unit: shape.width / width };
  const inner = width - 2 * ROOM.side;
  const looks: Look[] = [];
  if (list.length <= FEW) looks.push({ ...base, few: true, columns: Math.round(inner / 280) });
  looks.push({ ...base, few: false, columns: Math.round(inner / 370) });
  let pages: Credit[][] = [];
  for (const look of looks) {
    pages = split(host, list, look);
    if (pages.length === 1 || !look.few)
      return pages.map((list, at) => ({ look, list, at, of: pages.length }));
  }
  return [];
}

function split(host: HTMLElement, list: readonly Credit[], look: Look): Credit[][] {
  const el = document.createElement("div");
  el.style.cssText = "position:absolute;left:0;top:0;visibility:hidden;pointer-events:none";
  const sheet = document.createElement("div");
  drawCredits(sheet, { look: { ...look, unit: 1 }, list, at: 0, of: 1 }, () => undefined);
  el.append(sheet);
  host.append(el);
  const tall = [...sheet.querySelectorAll<HTMLElement>("li")].map((li) => li.offsetHeight);
  el.remove();
  const most = look.height - ROOM.top - ROOM.head - ROOM.under - ROOM.foot;
  const gap = GAP[look.few ? "few" : "many"].y;
  const pages: Credit[][] = [];
  let left = 0;
  for (let i = 0; i < list.length; i += look.columns) {
    const row = Math.max(...tall.slice(i, i + look.columns));
    if (pages.length === 0 || left < row) {
      pages.push([]);
      left = most;
    }
    left -= row + gap;
    pages.at(-1)?.push(...list.slice(i, i + look.columns));
  }
  return pages;
}

/** The size of a page of credits, in points of the PDF. */
export const creditsSize = ({ look }: CreditsPage): { width: number; height: number } => ({
  width: Math.round(look.width * look.unit),
  height: Math.round(look.height * look.unit),
});

/** What the PDF's outline and the panel call it. */
export const creditsTitle = ({ at, of }: CreditsPage): string =>
  of > 1 ? `Credits, ${at + 1} of ${of}` : "Credits";

const add = (to: HTMLElement, tag: string, name: string, text?: string): HTMLElement => {
  const el = document.createElement(tag);
  el.className = name;
  // A page or a file wrote it: it is only ever text.
  if (text) el.textContent = text;
  to.append(el);
  return el;
};

/** Draws one page of them into `el`, with the picture `src` gives for each. */
export function drawCredits(
  el: HTMLElement,
  { look, list, at, of }: CreditsPage,
  src: (id: ItemID) => string | null | undefined,
): void {
  el.replaceChildren();
  el.className = "sq-credits";
  if (look.few) el.dataset.few = "";
  else delete el.dataset.few;
  const size = look.few ? "few" : "many";
  const gap = GAP[size];
  const most = PICTURE[size];
  const inner = look.width - 2 * ROOM.side;
  const wide = look.few ? (inner - gap.x * (look.columns - 1)) / look.columns : most;
  for (const [name, value] of Object.entries({
    unit: `${look.unit}px`,
    columns: `${look.columns}`,
    width: `${look.width}`,
    height: `${look.height}`,
    "room-side": `${ROOM.side}`,
    "room-top": `${ROOM.top}`,
    head: `${ROOM.head}`,
    under: `${ROOM.under}`,
    "gap-x": `${gap.x}`,
    "gap-y": `${gap.y}`,
    picture: `${most}`,
  }))
    el.style.setProperty(`--${name}`, value);
  const head = add(el, "header", "sq-credits-head");
  add(head, "h2", "sq-credits-title", "Credits");
  if (of > 1) add(head, "span", "sq-credits-at", `${at + 1} of ${of}`);
  const ul = add(el, "ul", "sq-credits-list");
  for (const credit of list) {
    const li = add(ul, "li", "sq-credit");
    const room = add(li, "span", "sq-credit-room");
    const place = add(room, "span", "sq-credit-picture");
    const { width: w, height: h } = credit;
    const shown = w > 0 && h > 0;
    const scale = shown ? Math.min(wide / w, most / h) : 1;
    place.style.setProperty("--w", `${shown ? w * scale : Math.min(wide, most)}`);
    place.style.setProperty("--h", `${shown ? h * scale : most}`);
    const from = shown && src(credit.id);
    // A clear ground has its tile behind it and some room around it, as on its card.
    const tile = tileOf(credit.color);
    if (tile) place.style.background = tile;
    if (from) {
      const img = add(place, "img", tile ? "sq-credit-clear" : "") as HTMLImageElement;
      img.alt = "";
      img.src = from;
    }
    const words = add(li, "span", "sq-credit-words");
    if (credit.title) add(words, "span", "sq-credit-title", credit.title).dir = "auto";
    if (credit.maker) add(words, "span", "sq-credit-maker", `by ${credit.maker}`).dir = "auto";
    if (credit.site) {
      const site = add(words, "span", "sq-credit-site", credit.site);
      if (credit.url) site.dataset.url = credit.url;
    }
  }
}

/** The ground of the frames before it. */
export const creditsGround = (el: HTMLElement, background: "light" | "dark" | "none"): void =>
  setGround(el, background, true);
