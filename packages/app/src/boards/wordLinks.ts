// The web addresses in words a person wrote on a board, for the PDF of it.
import { httpAddress } from "../shell/address.ts";

/** An address in some words: what it opens, and which letters say it. */
export interface Found {
  url: string;
  from: number;
  to: number;
}

const ADDRESS = /(?<![\p{L}\p{N}@])(?:https?:\/\/|www\.)[^\s<>"“”„«»]+/giu;
const PAIRS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/**
 * The addresses in `text` that say themselves they are some: with "http" in front, or "www". Nothing
 * else is taken for one: "notes.md" and "Mr.Smith" are only words.
 */
export function linksIn(text: string): Found[] {
  return [...text.matchAll(ADDRESS)].flatMap((m) => {
    const said = withoutEnd(m[0]);
    const url = httpAddress(/^www\./i.test(said) ? `https://${said}` : said);
    // "www." and "https://x" say nothing one could go to.
    if (!url || !/^https?:\/\/[^/?#]*[^/?#.]\.[^/?#.]/i.test(url)) return [];
    return [{ url, from: m.index, to: m.index + said.length }];
  });
}

/** Without what ends the sentence and not the address: a bracket stays when it was opened there. */
function withoutEnd(said: string): string {
  const count = (mark: string) => said.split(mark).length - 1;
  // How many more of each closing bracket there are than were opened.
  const over = new Map(Object.entries(PAIRS).map(([c, o]) => [c, count(c) - count(o)]));
  let end = said.length;
  for (; end > 0; end--) {
    const last = said[end - 1] as string;
    const more = over.get(last);
    if (more === undefined ? !/[.,;:!?…'’]/.test(last) : more <= 0) break;
    if (more !== undefined) over.set(last, more - 1);
  }
  return said.slice(0, end);
}
