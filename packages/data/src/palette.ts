// What the command palette finds. Saves come from the core through the same windowed
// `items.query` the grid uses, with its text filter and a small fixed limit (never the whole
// library), then `items.get` for those few records. Collections, tags and commands are already
// in memory and are matched here by name. Typing is debounced, and an answer for text the person
// has since changed is dropped, so an older answer never replaces a newer one.
import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";

/** The saves shown for one piece of text. */
export interface PaletteSaves {
  /** The (trimmed) text this answer is for. */
  text: string;
  /** In the core's order; null when the core has not answered in time (or failed). */
  items: readonly Item[] | null;
  /** Matching saves across the library. */
  total: number;
  /** The core has not answered yet: this is what there is without it, and its items may still come. */
  coming?: true;
}

export interface PaletteSearchOptions {
  /** Saves shown at most. Default 5. */
  limit?: number;
  /** Quiet time after the last keystroke before the core is asked, ms. Default 120. */
  debounceMs?: number;
  /**
   * How long an answer may take before the rest of the results are shown without it, ms.
   * Default 400. A late answer still lands, unless newer text has been asked for since.
   */
  patienceMs?: number;
}

/** The longest text the core's filter takes, in code points (as the contract counts). */
const TEXT_MAX = 500;

/**
 * The text a search is for: trimmed and cut to what the core's filter takes, by code point so an
 * emoji is never split into a lone surrogate (which the core would refuse). Hosts compare the
 * field's value with an answer's `text` through this.
 */
export function paletteText(raw: string): string {
  const text = raw.trim();
  if (text.length <= TEXT_MAX) return text;
  return Array.from(text).slice(0, TEXT_MAX).join("");
}

/** Whether a text is a filter to the core: white space alone, by Unicode, is none. */
export const holdsWords = (text: string): boolean => /\P{White_Space}/u.test(text);

/**
 * One palette's search for saves. `setText` on every keystroke; `getSnapshot` is the answer the
 * palette should show (for `useSyncExternalStore`). Results for a text are shown all at once, so
 * the list never fills in piece by piece under the pointer.
 */
export class PaletteSearch {
  private snap: PaletteSaves = { text: "", items: [], total: 0 };
  private readonly listeners = new Set<() => void>();
  private wanted = "";
  /** Counts asks; only the latest may write. */
  private seq = 0;
  private debounce: ReturnType<typeof setTimeout> | undefined;
  private patience: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private readonly limit: number;
  private readonly debounceMs: number;
  private readonly patienceMs: number;

  constructor(
    readonly client: CoreClient,
    options: PaletteSearchOptions = {},
  ) {
    this.limit = options.limit ?? 5;
    this.debounceMs = options.debounceMs ?? 120;
    this.patienceMs = options.patienceMs ?? 400;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): PaletteSaves => this.snap;

  private show(next: PaletteSaves): void {
    if (this.disposed) return;
    this.snap = next;
    for (const l of this.listeners) l();
  }

  /** The text in the field. Empty text answers at once and asks the core nothing. */
  setText(raw: string): void {
    const text = paletteText(raw);
    if (text === this.wanted) return;
    this.wanted = text;
    clearTimeout(this.debounce);
    clearTimeout(this.patience);
    if (text === "") {
      this.seq++;
      this.show({ text: "", items: [], total: 0 });
      return;
    }
    // Back to the text already answered (typed past and back): that answer stands, and anything
    // asked for in between is dropped.
    if (text === this.snap.text && this.snap.items !== null) {
      this.seq++;
      return;
    }
    this.debounce = setTimeout(() => void this.ask(text), this.debounceMs);
  }

  /** This answer is still wanted: nothing newer was asked for and the text has not moved on. */
  private current(n: number, text: string): boolean {
    return n === this.seq && text === this.wanted;
  }

  private async ask(text: string): Promise<void> {
    const n = ++this.seq;
    this.patience = setTimeout(() => {
      if (this.current(n, text) && this.snap.text !== text)
        this.show({ text, items: null, total: 0, coming: true });
    }, this.patienceMs);
    try {
      const res = await this.client.call("items.query", {
        filter: { text },
        // White space the field's trim leaves is no filter to the core, and has no best match.
        sort: holdsWords(text) ? "best_match" : "newest",
        limit: this.limit,
      });
      if (!this.current(n, text)) return;
      const ids = res.rows.map((r) => r[0]);
      const items = ids.length > 0 ? await this.records(ids) : [];
      if (!this.current(n, text)) return;
      clearTimeout(this.patience);
      this.show({ text, items, total: res.total });
    } catch {
      if (!this.current(n, text)) return;
      clearTimeout(this.patience);
      this.show({ text, items: null, total: 0 });
    }
  }

  private async records(ids: readonly ItemID[]): Promise<Item[]> {
    const { items } = await this.client.call("items.get", { ids: [...ids] });
    const byId = new Map(items.map((i) => [i.id, i]));
    const out: Item[] = [];
    for (const id of ids) {
      const item = byId.get(id);
      if (item) out.push(item);
    }
    return out;
  }

  dispose(): void {
    this.disposed = true;
    this.seq++;
    clearTimeout(this.debounce);
    clearTimeout(this.patience);
    this.listeners.clear();
  }
}

/**
 * The entries whose name matches `text`, best first, at most `max`: names that start with it,
 * then names with a word that starts with it, then names that contain it. Ties keep the list's
 * order. Case and accents are ignored.
 */
export function matchByName<T>(
  list: readonly T[],
  text: string,
  names: (entry: T) => readonly string[],
  max: number,
): T[] {
  const needle = fold(text.trim());
  if (!needle) return [];
  const scored: { entry: T; score: number; at: number }[] = [];
  list.forEach((entry, at) => {
    let best = 3;
    for (const name of names(entry)) best = Math.min(best, score(fold(name), needle));
    if (best < 3) scored.push({ entry, score: best, at });
  });
  scored.sort((a, b) => a.score - b.score || a.at - b.at);
  return scored.slice(0, max).map((s) => s.entry);
}

function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

function score(name: string, needle: string): number {
  if (name.startsWith(needle)) return 0;
  const at = name.indexOf(needle);
  if (at < 0) return 3;
  return /[\p{L}\p{N}]/u.test(name[at - 1] ?? "") ? 2 : 1;
}
