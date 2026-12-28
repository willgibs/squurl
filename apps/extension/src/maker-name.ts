// The name of whoever made something, out of what a page says in the field for it: somebody else's
// text, so cleaned, cut to what an item keeps, and never more than a name.
import { plain } from "./plain.ts";

/** The longest name an item keeps, in code points (`author` in `items.add`). */
const MOST = 200;
/** Names in one field that are looked at. */
export const MOST_NAMES = 32;
/** What cameras and programs write where nobody has put a name. */
const NOBODY = new Set([
  "unknown",
  "unknown artist",
  "unknown author",
  "unknown photographer",
  "none",
  "n/a",
  "null",
  "undefined",
  "artist",
  "author",
  "photographer",
  "your name",
  "user",
  "admin",
  "picasa",
]);

/** Something with a letter in it that is no address and does not stand for nobody. */
const isName = (text: string) =>
  /\p{Alphabetic}/u.test(text) &&
  !NOBODY.has(text.toLowerCase()) &&
  !text.includes("://") &&
  !/^(?:mailto:)?[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);

/** At the end of a character. */
function cut(text: string): string {
  let out = "";
  let length = 0;
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    length += Array.from(segment).length;
    if (length > MOST) break;
    out += segment;
  }
  return out.trimEnd();
}

/**
 * One name out of all that a field says: several makers with commas between them, each once, as many
 * as there is room for. The app reads files by the same rule (`SaidMaker`); both are held to
 * `conformance/maker-names.json`.
 */
export function makerName(said: string[]): string | undefined {
  const names: string[] = [];
  let length = 0;
  for (const part of said.flatMap((one) => one.split(";").slice(0, MOST_NAMES))) {
    const name = plain(part);
    if (!isName(name) || names.includes(name)) continue;
    const size = Array.from(name).length + (names.length === 0 ? 0 : 2);
    if (length + size > MOST) {
      if (names.length === 0) names.push(cut(name));
      break;
    }
    names.push(name);
    length += size;
  }
  return names.length === 0 ? undefined : names.join(", ");
}
