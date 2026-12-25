// The words a search knows something about, without Zod, so clients can read them without loading
// the schemas (`@squurl/api/search-words`). The generator writes both lists to Swift.
import type { RGB24 } from "../generated/types.gen.ts";

/**
 * The words that name a color, the common ones first (the order "b" offers them in after
 * `color:`), each with the color a search takes for it: a middle shade of its word rather than the
 * purest one, since a search finds the pictures holding a color near it (`COLOR_MATCH_DISTANCE`).
 * `filter.color` takes a color, never a word; a client turns the word into it, and the core does
 * where it looks for what comes closest (API README, "What comes closest").
 */
export const COLOR_WORDS: readonly (readonly [word: string, color: RGB24])[] = [
  ["red", 0xd32f2f],
  ["orange", 0xf28c28],
  ["yellow", 0xf2c230],
  ["green", 0x43a047],
  ["blue", 0x1e6fd9],
  ["purple", 0x7e3fa6],
  ["pink", 0xf08cb0],
  ["brown", 0x87573a],
  ["black", 0x141414],
  ["white", 0xf5f5f5],
  ["grey", 0x8a8a8a],
  ["gray", 0x8a8a8a],
  ["teal", 0x128c84],
  ["cyan", 0x22b8cf],
  ["navy", 0x1c2e5c],
  ["beige", 0xe3d5b8],
  ["cream", 0xf4ecd6],
  ["tan", 0xc9a47a],
  ["gold", 0xd4a72c],
  ["magenta", 0xc2268f],
  ["violet", 0x8a5cd6],
  ["lavender", 0xb8a6e0],
  ["indigo", 0x3f3fa8],
  ["turquoise", 0x2ec4b6],
  ["mint", 0x9ed9bf],
  ["lime", 0xa6d63a],
  ["olive", 0x7f7f2a],
  ["maroon", 0x7a1f2b],
  ["coral", 0xf2766b],
  ["salmon", 0xf59a85],
  ["peach", 0xf7c2a0],
  ["silver", 0xc0c0c0],
];

/**
 * Words that say nothing of what is looked for. A search asks for them like any other word; only
 * what comes closest leaves them out, so an item is never listed for a "with" alone.
 */
export const FILLER_WORDS: readonly string[] = [
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "into",
  "is",
  "it",
  "its",
  "my",
  "of",
  "on",
  "or",
  "some",
  "that",
  "the",
  "their",
  "these",
  "this",
  "those",
  "to",
  "with",
];

/**
 * Words and their plurals that the rule for plurals would not pair (API README, "One or many"):
 * those that change inside, and those whose plural ends like a singular ("menus" as "bonus").
 */
export const UNEVEN_PLURALS: readonly (readonly [one: string, many: string])[] = [
  ["bikini", "bikinis"],
  ["calf", "calves"],
  ["child", "children"],
  ["emoji", "emojis"],
  ["foot", "feet"],
  ["goose", "geese"],
  ["half", "halves"],
  ["kiwi", "kiwis"],
  ["knife", "knives"],
  ["leaf", "leaves"],
  ["life", "lives"],
  ["loaf", "loaves"],
  ["man", "men"],
  ["menu", "menus"],
  ["mouse", "mice"],
  ["person", "people"],
  ["scarf", "scarves"],
  ["shelf", "shelves"],
  ["ski", "skis"],
  ["taxi", "taxis"],
  ["tooth", "teeth"],
  ["wife", "wives"],
  ["wolf", "wolves"],
  ["woman", "women"],
];

/** Words that end like a plural and are none, or are not the plural of what is left without the "s". */
export const NOT_PLURALS: readonly string[] = [
  "atlas",
  "canvas",
  "chaos",
  "cosmos",
  "does",
  "https",
  "jeans",
  "lens",
  "mars",
  "news",
  "sans",
  "series",
  "species",
];
