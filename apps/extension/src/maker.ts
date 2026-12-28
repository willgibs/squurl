// Who made a picture or wrote a page, from what the page states about itself for machines
// (in-page-makers.ts). It counts only where it is said of this very picture or this very page, and is
// somebody else's text all the same: cleaned, cut to what an item keeps, never more than a name.
import { MOST_NAMES, makerName } from "./maker-name.ts";
import { readSet, sameness } from "./page-pictures.ts";
import { cleanUrl } from "./request.ts";

/** Things in the page's JSON-LD that are looked at. */
const MOST_THINGS = 5000;

/** The makers a page names. */
export interface Makers {
  /** Of the picture or video with this address. */
  of(address: string): string | undefined;
  /** Of the page itself. */
  page: string | undefined;
}

type Thing = Record<string, unknown>;
const isThing = (raw: unknown): raw is Thing =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw);
const listOf = (raw: unknown): unknown[] =>
  Array.isArray(raw) ? raw.slice(0, MOST_NAMES) : raw === undefined ? [] : [raw];
const texts = (raw: unknown): string[] =>
  listOf(raw).flatMap((one) => {
    const said = isThing(one) ? one["@value"] : one;
    return typeof said === "string" ? [said] : [];
  });

/** Everything the page's JSON-LD speaks of, whatever it is inside of. */
function thingsIn(ld: string[]): Thing[] {
  const found: Thing[] = [];
  for (const text of ld) {
    const next: unknown[] = [];
    try {
      next.push(JSON.parse(text));
    } catch {
      continue;
    }
    while (next.length > 0 && found.length < MOST_THINGS) {
      const one = next.shift();
      if (Array.isArray(one)) next.push(...one.slice(0, MOST_THINGS));
      else if (isThing(one)) {
        found.push(one);
        next.push(...Object.values(one).filter((value) => typeof value === "object"));
      }
    }
  }
  return found;
}

const isKind = (thing: Thing, kinds: RegExp) =>
  texts(thing["@type"]).some((type) => kinds.test(type.replace(/^(?:.*[/#]|schema:)/, "")));
const SHOWN = /^(?:ImageObject|VideoObject)$/;
const WORK = /^VisualArtwork$/;
const ARTICLE = /^(?:\w*Article|BlogPosting)$/;
/** What a page can be of, as a whole. */
const WHOLE = /^(?:ImageObject|VideoObject|VisualArtwork|CreativeWork|Photograph|WebPage)$/;

/** The page's own address, whatever part of it is shown. */
function pageOf(raw: unknown): string | undefined {
  const target = cleanUrl(raw);
  return "url" in target ? target.url.replace(/#.*$/, "").replace(/\/$/, "") : undefined;
}

const strings = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.filter((one): one is string => typeof one === "string") : [];

/** From what `makersInPage` answered for the page at `address`. */
export function makersFrom(answer: unknown, address: string | undefined): Makers {
  const page = isThing(answer) ? answer : {};
  const things = thingsIn(strings(page["ld"]));
  const named = new Map<string, Thing>();
  for (const thing of things) {
    const id = thing["@id"];
    if (typeof id === "string" && thing["name"] !== undefined) named.set(id, thing);
  }
  /** Who is named in a property: by name, as a person with one, or as somebody the page tells of. */
  const people = (raw: unknown): string[] =>
    listOf(raw).flatMap((one) => {
      if (!isThing(one)) return texts(one);
      const own = texts(one["name"]);
      if (own.length > 0) return own;
      return texts(named.get(String(one["@id"]))?.["name"]);
    });
  const makerOf = (thing: Thing) =>
    makerName(people(thing["creator"])) ?? makerName(people(thing["author"]));

  const same = (raw: string, base = address): string | undefined => {
    try {
      const target = cleanUrl(new URL(raw, base).href);
      return "url" in target ? sameness(target.url) : undefined;
    } catch {
      return undefined;
    }
  };
  /** The makers by the pictures they are named for, for each way of naming them. */
  const ways = [new Map<string, Set<string>>(), new Map<string, Set<string>>()];
  const say = (way: number, raw: string, maker: string, base?: string) => {
    const key = same(raw, base);
    if (key === undefined) return;
    const there = ways[way]?.get(key);
    if (there === undefined) ways[way]?.set(key, new Set([maker]));
    else there.add(maker);
  };
  for (const thing of things) {
    const isWork = isKind(thing, WORK);
    if (!isWork && !isKind(thing, SHOWN)) continue;
    const maker = makerOf(thing);
    if (maker === undefined) continue;
    for (const raw of [thing["contentUrl"], thing["url"], isWork ? thing["image"] : undefined]) {
      for (const one of listOf(raw)) {
        const shown = isThing(one)
          ? [...texts(one["contentUrl"]), ...texts(one["url"])]
          : texts(one);
        for (const found of shown) say(isWork ? 1 : 0, found, maker);
      }
    }
  }
  const beside = (Array.isArray(page["beside"]) ? page["beside"] : []).filter(isThing);
  for (const one of beside) {
    const maker = makerName(strings(one["by"]));
    if (maker === undefined) continue;
    const base = typeof one["base"] === "string" ? one["base"] : address;
    const sets = strings(one["sets"]).flatMap((set) => readSet(set).map(({ raw }) => raw));
    for (const raw of new Set([...strings(one["shows"]), ...sets])) say(0, raw, maker, base);
  }

  const here = pageOf(address);
  const isHere = (thing: Thing) =>
    here !== undefined &&
    [thing["url"], thing["mainEntityOfPage"], thing["@id"]].some((raw) =>
      listOf(raw).some((one) => pageOf(isThing(one) ? (one["@id"] ?? one["url"]) : one) === here),
    );
  const ofPage = (): string | undefined => {
    const articles = things.filter((thing) => isKind(thing, ARTICLE));
    // A page of many articles has many authors and none of its own.
    const own = articles.length === 1 ? articles : articles.filter(isHere);
    const whole = things.filter((thing) => isKind(thing, WHOLE) && isHere(thing));
    for (const thing of [...own, ...whole]) {
      const maker = makerOf(thing);
      if (maker !== undefined) return maker;
    }
    return makerName(strings(page["authors"])) ?? makerName(strings(page["author"]));
  };

  return {
    of: (raw) => {
      const key = same(raw);
      const said = key === undefined ? undefined : ways.map((way) => way.get(key)).find(Boolean);
      // Two that contradict each other say nothing.
      return said?.size === 1 ? [...said][0] : undefined;
    },
    page: ofPage(),
  };
}
