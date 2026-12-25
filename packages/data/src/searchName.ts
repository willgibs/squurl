// The name a search is proposed as it is kept, made from what it asks for, in the order a person
// would say it: "Teal packaging, this year", "Night architecture in Spaces", "Like Shell chair".
import type { ItemKind } from "@squurl/api/types";
import { type Catalog, type Condition, conditionName, type Search, spanOf } from "./conditions.ts";
import type { SearchClock } from "./days.ts";

const KIND_WORDS: Record<ItemKind, string> = {
  image: "images",
  gif: "GIFs",
  video: "videos",
  url: "links",
  post: "posts",
  note: "notes",
  file: "files",
};

/** Longer than this a name is cut: a row of the sidebar shows about 20 characters of it. */
const MOST = 60;

const first = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const joined = (list: readonly string[]) =>
  list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;

/** A color by its word, and by its digits only where those were typed: "teal", "color 2F7D4F". */
const colorSaid = (word: string | undefined, name: string) =>
  word && /^[\da-f]{6}$/i.test(word) ? `color ${word}` : name.toLowerCase();

export function searchName(
  s: Search,
  catalog: Catalog,
  clock: SearchClock,
  /** The title of the picture a "Like" chip stands for. */
  like?: string | null,
): string {
  const of = <T extends Condition["type"]>(type: T) =>
    s.conditions.filter((c): c is Extract<Condition, { type: T }> => c.type === type);
  const named = (c: Condition) => conditionName(c, catalog, clock) ?? "";
  const color = of("color")[0];
  const tags = of("tag").map(named).filter(Boolean);
  // What describes, then the first thing named, then what kind of thing it is.
  const said = [
    of("untagged").length > 0 ? "untagged" : "",
    color ? colorSaid(color.word, named(color)) : "",
    s.words.trim(),
    tags[0] ?? "",
  ].filter((x, i, all) => x && all.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);
  const kinds = of("kinds").flatMap((c) => c.kinds.map((k) => KIND_WORDS[k]));
  const alone = said.length === 0 && s.conditions.length === 1;
  // Three kinds and more are a list that hides what else is asked for.
  if (kinds.length < 3 || alone) said.push(joined(kinds));
  const parts = [said.filter(Boolean).join(" "), ...tags.slice(1)];
  const likes = of("like").length > 0 ? `like ${like || "this picture"}` : "";
  const places = of("collection").map(named).filter(Boolean);
  let name = [likes, ...parts].filter(Boolean).join(", ");
  if (places.length > 0) name = `${name} in ${joined(places)}`.trim();
  const added = of("added")[0];
  if (added) {
    const when = named(added);
    // A day keeps its capital: "since Mar 9", but "Mar 9 – 27".
    const plain = spanOf(added)
      ? when.replace(/^(Since|Until) /, (w) => w.toLowerCase())
      : when.toLowerCase();
    name = name ? `${name}, ${plain}` : when;
  }
  // Only what is deleted, or a long list of kinds with a day: it still needs a name.
  const chars = Array.from(first(name) || "Search");
  return chars.length > MOST
    ? `${chars
        .slice(0, MOST - 1)
        .join("")
        .trimEnd()}…`
    : chars.join("");
}
