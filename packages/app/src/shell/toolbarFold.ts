/**
 * What the toolbar folds as it narrows, decided from the toolbar's own width, never from the
 * window's: first the search, then the buttons of everything at once, whose commands are in the menus
 * and the palette too, then Add's word. Every width here is one that folding does not change (the
 * places and the actions capsule as it is with all of them), so the answer is the same whichever way
 * the toolbar is resized: nothing flickers at an edge.
 */
export interface ToolbarParts {
  /** The toolbar's own width. */
  bar: number;
  /** The places capsule. */
  places: number;
  /** The gap between the toolbar's columns. */
  gap: number;
  /** The actions capsule as it is with Add's word, or New Collection's or New Board's. */
  actions: number;
  /** Of that, the buttons of everything at once with their gaps; 0 where there are none. */
  everything: number;
  /** There is a search between the two: only in the Library. */
  searches: boolean;
}

export interface ToolbarFold {
  /** The search is a button, opened across the toolbar on demand. */
  search: boolean;
  /** The buttons of everything at once have stepped aside. */
  everything: boolean;
  /** Add, New Collection or New Board is its icon alone. */
  add: boolean;
}

/** The search field's least width (the toolbar's middle column, layout.css). */
export const SEARCH_LEAST = 200;
/** The folded search: a 40 px button. */
export const SEARCH_BUTTON = 40;
/** The line between the actions, with its margins (glass.css). */
export const DIVIDER = 8.5;

export function toolbarFold(p: ToolbarParts): ToolbarFold {
  const { bar, places, gap, actions, everything, searches } = p;
  const before = places + 2 * gap + actions;
  const least = before + (searches ? SEARCH_BUTTON : 0);
  return {
    search: searches && bar < before + SEARCH_LEAST,
    everything: everything > 0 && bar < least,
    add: bar < least - everything,
  };
}

/**
 * The count the folded search carries: one for each chip and one more for typed words.
 * Zero while it holds nothing.
 */
export function searchCount(chips: number, words: string): number {
  return chips + (words.trim() === "" ? 0 : 1);
}

/** The folded search's accessible name. */
export function searchButtonName(count: number): string {
  return count === 0 ? "Search" : `Search, ${count} ${count === 1 ? "condition" : "conditions"}`;
}
