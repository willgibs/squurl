// What the list under the search field offers, in its order. It is one list: the arrow keys walk it,
// Return takes from it and SearchList.tsx draws it, so what is highlighted is what is taken.
import type { KeptSearch } from "@squurl/api/types";
import {
  type Catalog,
  type Choice,
  choices,
  colorBegun,
  FORMS,
  type Form,
  type SaidColor,
  type Search,
  type Typed,
} from "@squurl/data";

export type SearchOption =
  /** A value of the typed form: a tag, a collection, a kind, a time, a color. */
  | { type: "value"; choice: Choice }
  | { type: "manageTags" }
  | { type: "chooseDates" }
  | { type: "chooseColor" }
  /** A color said in plain words. */
  | { type: "said"; said: SaidColor }
  | { type: "kept"; search: KeptSearch }
  | { type: "recent"; search: Search }
  /** A condition to begin, in an empty search. */
  | { type: "form"; form: Form };

export const CHOOSE_DATES = "Choose Dates…";

export interface SearchOffer {
  /** The form the words end in, unless Escape kept them as words. */
  typed: Typed | null;
  catalog: Catalog;
  /** Whether "Manage Tags…" has somewhere to lead. */
  managesTags: boolean;
  said: SaidColor | null;
  /** An empty search whose list is open, with what it shows over the conditions. */
  empty: { kept: readonly KeptSearch[]; recent: readonly Search[] } | null;
}

export function searchOptions({
  typed,
  catalog,
  managesTags,
  said,
  empty,
}: SearchOffer): SearchOption[] {
  if (typed) {
    const list: SearchOption[] = choices(typed, catalog).map((choice) => ({
      type: "value",
      choice,
    }));
    if (typed.form === "tag" && list.length > 0 && managesTags) list.push({ type: "manageTags" });
    if (colorBegun(typed)) list.push({ type: "chooseColor" });
    if (
      typed.form === "added" &&
      CHOOSE_DATES.toLowerCase().includes(typed.value.trim().toLowerCase())
    )
      list.push({ type: "chooseDates" });
    return list;
  }
  if (said) return [{ type: "said", said }];
  if (empty)
    return [
      ...empty.kept.map((search) => ({ type: "kept" as const, search })),
      ...empty.recent.map((search) => ({ type: "recent" as const, search })),
      ...FORMS.map((form) => ({ type: "form" as const, form })),
    ];
  return [];
}

/** Where the highlight goes when the recent search at `at` is forgotten: the next one, else the one before. */
export function afterForgetting(options: readonly SearchOption[], at: number): number {
  const isLast = options[at + 1]?.type !== "recent";
  return isLast && options[at - 1]?.type === "recent" ? at - 1 : at;
}
