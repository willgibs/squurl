// Why a search's results matched (round 11, board 3, w8): `items.matches` for the cards on screen.
// A card whose match came only from the text read in its picture, or from a PDF's own pages, carries a
// caption quoting it.
import type { ItemID, ItemMatch } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";

/** The most ids one `items.matches` call takes. */
export const MATCHES_MAX_IDS = 200;

/**
 * The snippet of a match found ONLY in the picture's text, or null. "Only" means `fields` names
 * `imageText` and nothing else: any other field, one this interface does not know included,
 * stops the caption.
 */
export function pictureTextOnly(
  match: Pick<ItemMatch, "fields" | "imageTextSnippet">,
): string | null {
  const fields: readonly string[] = match.fields;
  if (fields.length === 0 || fields.some((f) => f !== "imageText")) return null;
  return match.imageTextSnippet ?? null;
}

/** What a card found by its picture's words quotes; `page` for a PDF's, the page to open it at. */
export interface FoundWords {
  readonly snippet: string;
  readonly page?: number | undefined;
}

/** The words of a PDF's pages explain a match as a picture's text does, and before it: they name the
 * page, and a first page's picture says the same words. */
export function foundWords(
  match: Pick<ItemMatch, "fields" | "imageTextSnippet" | "page">,
): FoundWords | null {
  const { page } = match;
  if (page && match.fields.every((f) => f === "pageText" || f === "imageText")) return page;
  const snippet = pictureTextOnly(match);
  return snippet === null ? null : { snippet };
}

/**
 * The snippets of the cards on screen for one search's words. `setText` when the words change;
 * `want` with the ids on screen (asked once each, in groups of at most 200). An answer for words
 * that have changed since is dropped. `getSnapshot` changes identity on every new answer.
 */
export class PictureTextMatches {
  private text = "";
  private asked = new Set<ItemID>();
  private snippets = new Map<ItemID, FoundWords>();
  private snap: ReadonlyMap<ItemID, FoundWords> = this.snippets;
  private readonly listeners = new Set<() => void>();
  private disposed = false;

  constructor(readonly client: CoreClient) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  /** The words for each id whose match came only from its picture's text or its pages. */
  getSnapshot = (): ReadonlyMap<ItemID, FoundWords> => this.snap;

  private changed(): void {
    if (this.disposed) return;
    this.snap = new Map(this.snippets);
    for (const l of this.listeners) l();
  }

  /** The search's words, as `filter.text` carries them; "" asks nothing. */
  setText(text: string): void {
    if (text === this.text) return;
    this.text = text;
    this.asked = new Set();
    const had = this.snippets.size > 0;
    this.snippets = new Map();
    if (had) this.changed();
  }

  /** The ids on screen: those not yet asked for these words are asked now. */
  want(ids: readonly ItemID[]): void {
    const text = this.text;
    if (text === "" || this.disposed) return;
    const fresh = [...new Set(ids)].filter((id) => !this.asked.has(id));
    for (const id of fresh) this.asked.add(id);
    for (let i = 0; i < fresh.length; i += MATCHES_MAX_IDS) {
      void this.ask(text, fresh.slice(i, i + MATCHES_MAX_IDS));
    }
  }

  private async ask(text: string, ids: ItemID[]): Promise<void> {
    let found: ItemMatch[];
    try {
      found = (await this.client.call("items.matches", { text, ids })).matches;
    } catch {
      // No caption is the honest answer; these ids may be asked again with the next words.
      if (text === this.text) for (const id of ids) this.asked.delete(id);
      return;
    }
    if (text !== this.text) return;
    let any = false;
    for (const m of found) {
      const found = foundWords(m);
      if (found !== null) {
        this.snippets.set(m.id, found);
        any = true;
      }
    }
    if (any) this.changed();
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }
}
