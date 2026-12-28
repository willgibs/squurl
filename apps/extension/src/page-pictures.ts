// What the pictures of a page are: made from what the page wrote (in-page-pictures.ts), which is
// somebody else's text. Each address is cleaned and held to its limits, each picture is there once,
// at the largest size the page offers, and the small ones that are signs or trackers are left out.
import { plain } from "./plain.ts";
import { cleanUrl, onlyStreams } from "./request.ts";

export interface PagePicture {
  kind: "image" | "video";
  /** What is saved: the largest the page offers. */
  address: string;
  /** What the wall shows of it: a lighter size where there is one. Empty: a video with no poster. */
  shown: string;
  /** In pixels, 0 while unknown. */
  width: number;
  height: number;
  /** Width by height as it is shown; the page's own box where the picture's is not known. */
  shape: number;
  /** Shown as text only: its description, or the name of its file. */
  name: string;
  /** Who made it, where the page states it (maker.ts). */
  maker?: string;
}

export interface PagePictures {
  pictures: PagePicture[];
  /** How many more there were than are shown. */
  beyond: number;
  /** Videos that only stream: they are not in the wall, but for their poster. */
  streams: number;
  /** Whether the page goes on below what was looked at. */
  more: boolean;
}

/** The most pictures shown, the largest of them. */
export const MOST_PICTURES = 500;
/** The most things a page is looked at for. */
export const MOST_THINGS = 3000;
/** A size this wide is enough for the wall. */
const SHOWN_WIDTH = 640;
/** A picture is at least so long on one side and so long on the other. */
const LONG_SIDE = 120;
const SHORT_SIDE = 32;
/** What the page itself draws smaller than this is a sign, however large its file. */
const SIGN = 48;
const NAME_MAX = 200;

interface Offer {
  url: string;
  /** Its width in pixels, 0 while unknown. */
  width: number;
  /** The width is only good for telling the larger of two. */
  guessed: boolean;
}

const obj = (raw: unknown): Record<string, unknown> =>
  typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
const str = (raw: unknown): string => (typeof raw === "string" ? raw : "");
const strs = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.filter((one): one is string => typeof one === "string") : [];
const pair = (raw: unknown): [number, number] => {
  const [a, b] = Array.isArray(raw) ? raw : [];
  const fit = (n: unknown) =>
    typeof n === "number" && Number.isFinite(n) && n > 0 && n < 1e6 ? n : 0;
  return fit(a) > 0 && fit(b) > 0 ? [fit(a), fit(b)] : [0, 0];
};

/** A whole http or https address of something the page names, or "". */
function whole(raw: string, base: string): string {
  if (raw === "" || /^(?:data|blob):/i.test(raw)) return "";
  try {
    const target = cleanUrl(new URL(raw, base).href);
    return "url" in target ? target.url : "";
  } catch {
    return "";
  }
}

/** The addresses of a `srcset`, each with what is said of its size: `2x`, `800w` or nothing. */
export function readSet(set: string): { raw: string; by: number; unit: "w" | "x" }[] {
  const found: { raw: string; by: number; unit: "w" | "x" }[] = [];
  let rest = set;
  while (found.length < 100) {
    rest = rest.replace(/^[\s,]+/, "");
    const raw = /^\S+/.exec(rest)?.[0];
    if (raw === undefined) break;
    rest = rest.slice(raw.length);
    // An address may hold a comma; one at its end begins the next.
    if (raw.endsWith(",")) {
      found.push({ raw: raw.replace(/,+$/, ""), by: 1, unit: "x" });
      continue;
    }
    const said = /^[^,]*/.exec(rest)?.[0] ?? "";
    rest = rest.slice(said.length);
    const [, number, unit] = /^\s*([\d.]+)([wx])\s*$/.exec(said) ?? [];
    const by = Number(number);
    found.push(
      by > 0 && Number.isFinite(by)
        ? { raw, by, unit: unit === "w" ? "w" : "x" }
        : { raw, by: 1, unit: "x" },
    );
  }
  return found;
}

/** The pictures of a computed `background-image`: each with its sizes, where it is a set. */
export function readGround(css: string): { raw: string; by: number }[][] {
  const layers: { raw: string; by: number }[][] = [];
  let before = Number.POSITIVE_INFINITY;
  for (const found of css.matchAll(/url\("((?:[^"\\]|\\.)*)"\)(?:\s+([\d.]+)(?:dppx|x))?/g)) {
    const raw = (found[1] ?? "").replace(/\\(.)/g, "$1");
    const by = Number(found[2] ?? 0);
    const last = layers.at(-1);
    // An image-set's sizes go up; one that does not begins the next.
    if (by > before && last !== undefined) last.push({ raw, by });
    else layers.push([{ raw, by: by || 1 }]);
    before = by || Number.POSITIVE_INFINITY;
  }
  return layers;
}

/** What only says how large a picture is sent, in the names sites and their services use. */
const SIZE_NAMES =
  /^(?:w|h|s|q|width|height|size|sz|quality|dpr|fit|crop|auto|fm|format|resize|imwidth|imheight|max-?(?:w|h|width|height))$/i;
const SIZE_FOLDER = /^(?:\d{2,4}x(?:\d{2,4})?|(?:(?:w|h|c|g|q|f|ar|dpr)_[\w:.]+,?)+)$/i;

/** The same for every size of one picture, as far as its address tells. */
export function sameness(address: string): string {
  const url = new URL(address);
  for (const name of [...url.searchParams.keys()]) {
    if (SIZE_NAMES.test(name)) url.searchParams.delete(name);
  }
  const path = url.pathname
    .split("/")
    .filter((folder) => !SIZE_FOLDER.test(folder))
    .join("/")
    .replace(/(?:[-_]\d{2,4}x(?:\d{2,4})?)?(?:@[1-4]x)?\.(?:jpe?g|png|webp|avif|gif|jxl)$/i, "")
    .replace(/=[swh]\d+(?:-[a-z]+\d*)*$/i, "");
  return `${url.host}${path}?${url.searchParams}`;
}

function nameOf(said: string, address: string): string {
  const own = plain(said);
  if (own !== "") return own.slice(0, NAME_MAX).trimEnd();
  const url = new URL(address);
  const file = url.pathname.split("/").findLast((part) => part !== "") ?? "";
  try {
    return (plain(decodeURIComponent(file)) || url.hostname).slice(0, NAME_MAX);
  } catch {
    return (plain(file) || url.hostname).slice(0, NAME_MAX);
  }
}

/** One picture from the sizes there are of it. The first of equals is the one the page prefers. */
function pictureFrom(
  offers: Offer[],
  { size, said, box, name }: Record<"size" | "said" | "box", [number, number]> & { name: string },
): PagePicture | undefined {
  let best: Offer | undefined;
  for (const offer of offers) if (best === undefined || offer.width > best.width) best = offer;
  if (best === undefined) return undefined;
  const enough = offers.filter((offer) => offer.width >= SHOWN_WIDTH);
  const light = enough.reduce((a, b) => (b.width < a.width ? b : a), enough[0] ?? best);
  const [w, h] = [size, said, box].find((one) => one[0] > 0) ?? [0, 0];
  const shape = w > 0 ? w / h : 1;
  const width = best.width > 0 && !best.guessed ? best.width : size[0];
  return {
    kind: "image",
    address: best.url,
    shown: light.url,
    width: Math.round(width),
    height: Math.round(width / shape),
    shape,
    name: nameOf(name, best.url),
  };
}

const isDrawing = (address: string) => /\.svgz?$/i.test(new URL(address).pathname);

/** Whether something is too small to be a picture: a sign, a tracker, a line. */
function isSmall({ address, width, height }: PagePicture, [w, h]: [number, number]): boolean {
  if (w > 0 && Math.max(w, h) < SIGN) return true;
  // A drawing has any size: what counts is how large the page draws it.
  const [long, short] =
    w > 0 && (isDrawing(address) || width === 0)
      ? [Math.max(w, h), Math.min(w, h)]
      : [Math.max(width, height), Math.min(width, height)];
  // Nothing is known of one that is out of sight and not loaded: only its place is.
  return long > 0 && (long < LONG_SIDE || short < SHORT_SIDE);
}

/** The pictures of one thing on the page, each with every address it is known by. */
function picturesIn(raw: unknown): { picture: PagePicture; known: string[]; stream: boolean }[] {
  const thing = obj(raw);
  const base = str(thing["base"]);
  const [size, said, box] = [pair(thing["size"]), pair(thing["said"]), pair(thing["box"])];
  const about = { size, said, box, name: str(thing["name"]) };
  const plains = [str(thing["now"]), ...strs(thing["plain"])];
  const clean = (list: string[]) =>
    list.map((one) => whole(one, base)).filter((address) => address !== "");
  const one = (offers: Offer[], more = about, stream = false) => {
    const picture = pictureFrom(offers, more);
    if (picture === undefined || isSmall(picture, box)) return [];
    return [{ picture, known: offers.map((offer) => offer.url), stream }];
  };

  if (thing["kind"] === "ground") {
    // Its own size is not known; the page's box is how it is cut there.
    return readGround(str(thing["css"])).flatMap((layer) =>
      one(
        layer
          .map(({ raw, by }) => ({ url: whole(raw, base), width: box[0] * by, guessed: true }))
          .filter((offer) => offer.url !== ""),
        { ...about, size: [0, 0], said: [0, 0] },
      ),
    );
  }
  if (thing["kind"] === "video") {
    const file = clean(plains).find((address) => !onlyStreams(address));
    const poster = whole(str(thing["poster"]), base);
    if (file === undefined) {
      // Its poster is a picture like any other.
      return poster === ""
        ? []
        : one(
            [{ url: poster, width: 0, guessed: true }],
            { ...about, size: [0, 0], said: [0, 0] },
            true,
          );
    }
    return one([{ url: file, width: 0, guessed: true }]).map((made) => ({
      ...made,
      picture: { ...made.picture, kind: "video" as const, shown: poster },
    }));
  }
  // What a script keeps for later is the picture; what is there until then only holds its place.
  const later = clean(strs(thing["later"]).filter((raw) => /[/.]/.test(raw)));
  const across = size[0] || said[0] || box[0];
  const offers = strs(thing["sets"])
    .flatMap(readSet)
    .map(({ raw, by, unit }) => ({
      url: whole(raw, base),
      width: unit === "w" ? by : across * by,
      guessed: unit === "x" && size[0] === 0,
    }))
    .filter((offer) => offer.url !== "");
  const loose = later.length > 0 ? later : clean(plains);
  if (offers.length === 0) {
    // Nothing is known of it at all, and the page shows nothing of it: a tracker that was held back.
    if (across === 0 && later.length === 0) return [];
    const [first] = loose;
    if (first !== undefined)
      offers.push({ url: first, width: later.length > 0 ? 0 : size[0], guessed: false });
  }
  // Until it is loaded its size is that of whatever holds its place.
  const waits = later.length > 0 && !later.includes(whole(str(thing["now"]), base));
  return one(offers, waits ? { ...about, size: [0, 0] } : about);
}

const area = ({ width, height }: PagePicture) => width * height;

/** The pictures of a page from what `picturesInPage` answered. */
export function picturesOf(answer: unknown): PagePictures {
  const page = obj(answer);
  const things = Array.isArray(page["things"]) ? page["things"].slice(0, MOST_THINGS) : [];
  const found: { picture: PagePicture; seen: number }[] = [];
  const by = new Map<string, number>();
  let streams = 0;
  for (const thing of things) {
    if (obj(thing)["kind"] === "video") {
      const { now, plain: plains, poster, size, base } = obj(thing);
      const files = [str(now), ...strs(plains)].map((one) => whole(one, str(base)));
      const plays = str(now) !== "" || str(poster) !== "" || pair(size)[0] > 0;
      if (plays && !files.some((one) => one !== "" && !onlyStreams(one))) streams += 1;
    }
    const { box, said } = obj(thing);
    const [w, h] = pair(box)[0] > 0 ? pair(box) : pair(said);
    for (const { picture, known } of picturesIn(thing)) {
      const keys = known.map((address) => `${picture.kind} ${sameness(address)}`);
      const at = keys.map((key) => by.get(key)).find((index) => index !== undefined);
      const there = at === undefined ? undefined : found[at];
      if (there === undefined) {
        for (const key of keys) by.set(key, found.length);
        found.push({ picture, seen: w * h });
        continue;
      }
      for (const key of keys) if (!by.has(key)) by.set(key, at as number);
      there.seen = Math.max(there.seen, w * h);
      const shown = there.picture.shown || picture.shown;
      if (area(picture) > area(there.picture)) there.picture = { ...picture, shown };
    }
  }
  // One whose own size is not known counts as large as the page shows it.
  const order = found.map(({ picture, seen }) => ({ picture, size: area(picture) || seen }));
  order.sort((a, b) => b.size - a.size);
  return {
    pictures: order.slice(0, MOST_PICTURES).map(({ picture }) => picture),
    beyond: Math.max(0, order.length - MOST_PICTURES),
    streams,
    more: page["tall"] === true,
  };
}
