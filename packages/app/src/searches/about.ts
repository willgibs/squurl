// What a kept search asks for, in the words it would be named by.
import type { KeptSearch } from "@squurl/api/types";
import { askedBy, type Catalog, likeTitleOf, type SearchClock, searchName } from "@squurl/data";
import { cleanName } from "../shell/labels.ts";

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Undefined where the name says all of it, "Posters" for the tag poster, and where not all of it can
 * be said: a newer Squurl made it.
 */
export function about(kept: KeptSearch, catalog: Catalog, clock: SearchClock): string | undefined {
  if (kept.newer) return undefined;
  const says = cleanName(searchName(askedBy(kept), catalog, clock, likeTitleOf(kept)));
  const name = wordsOf(kept.name);
  const isSaid = wordsOf(says).every((word) => name.some((x) => x.startsWith(word)));
  return isSaid ? undefined : says;
}
