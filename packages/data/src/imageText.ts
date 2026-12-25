// The text Squurl read in a picture (`items.imageText`), for the Inspector. It is read when an
// item is focused (the Inspector asks once per focus) and kept for the last few items, as the
// shell keeps their records; `analysis.ready` and a reconnect read again what is kept, so a text
// arrives without a reload. The production CoreClient does not validate answers: an answer
// outside the contract counts as no text, and a text is never kept longer than the contract's.
import { IMAGE_TEXT_MAX } from "@squurl/api/limits";
import type { ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { LibraryStore } from "./library.ts";

export interface ImageTextValue {
  /** Lines joined by "\n", at most IMAGE_TEXT_MAX code points. Untrusted: shown as text only. */
  readonly text: string;
  /** The core cut the text at its limit. */
  readonly truncated: boolean;
  /** BCP 47 tags as the core gave them, most text first. Untrusted. */
  readonly languages: readonly string[];
}

/** What is known of an item's text: still to be read, none, or the text. */
export type ImageTextState =
  | { readonly status: "pending" }
  | { readonly status: "none" }
  | { readonly status: "text"; readonly value: ImageTextValue };

/** How many items' texts are kept: the focused one and the last ones stepped through. */
export const IMAGE_TEXTS_KEPT = 20;

const NONE: ImageTextState = { status: "none" };
const PENDING: ImageTextState = { status: "pending" };

/** One item's state in an `items.imageText` answer, checked against the contract. */
export function imageTextState(answer: unknown, id: ItemID): ImageTextState {
  const r = (answer && typeof answer === "object" ? answer : {}) as Record<string, unknown>;
  for (const entry of Array.isArray(r.texts) ? r.texts : []) {
    const e = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    if (e.id !== id || typeof e.text !== "string" || e.text === "") continue;
    // A code point is at most two UTF-16 units, so this bounds the work before counting.
    const head = e.text.slice(0, IMAGE_TEXT_MAX * 2);
    const points = Array.from(head);
    const cut = head.length < e.text.length || points.length > IMAGE_TEXT_MAX;
    const languages = Array.isArray(e.languages)
      ? e.languages.filter((l): l is string => typeof l === "string").slice(0, 10)
      : [];
    return {
      status: "text",
      value: {
        text: cut ? points.slice(0, IMAGE_TEXT_MAX).join("") : e.text,
        truncated: cut || e.truncated === true,
        languages,
      },
    };
  }
  return Array.isArray(r.pending) && r.pending.includes(id) ? PENDING : NONE;
}

function same(a: ImageTextState | undefined, b: ImageTextState): boolean {
  if (!a || a.status !== b.status) return false;
  if (a.status !== "text" || b.status !== "text") return true;
  return (
    a.value.text === b.value.text &&
    a.value.truncated === b.value.truncated &&
    a.value.languages.join("\n") === b.value.languages.join("\n")
  );
}

export class ImageTextStore {
  private readonly kept = new Map<ItemID, ImageTextState>();
  /** The latest read asked for each item: an older answer that arrives later is dropped. */
  private readonly reading = new Map<ItemID, number>();
  private readonly listeners = new Set<() => void>();
  private asked = 0;
  private disposed = false;

  constructor(private readonly client: CoreClient) {}

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** What is kept for the item: undefined until its text has been read. */
  get = (id: ItemID): ImageTextState | undefined => this.kept.get(id);

  /**
   * Reads the items' texts now (at most 20, the command's limit). What was kept shows until the
   * answer comes; a read that is refused or fails keeps it too.
   */
  async load(ids: readonly ItemID[]): Promise<void> {
    const asking = [...new Set(ids)].slice(0, IMAGE_TEXTS_KEPT);
    if (this.disposed || asking.length === 0) return;
    const n = ++this.asked;
    for (const id of asking) this.reading.set(id, n);
    let answer: unknown;
    try {
      answer = await this.client.call("items.imageText", { ids: asking });
    } catch {
      for (const id of asking) if (this.reading.get(id) === n) this.reading.delete(id);
      return;
    }
    if (this.disposed) return;
    let changed = false;
    for (const id of asking) {
      if (this.reading.get(id) !== n) continue;
      this.reading.delete(id);
      changed = this.keep(id, imageTextState(answer, id)) || changed;
    }
    if (changed) for (const fn of this.listeners) fn();
  }

  /** `analysis.ready` names these items (`all`: too many to list, or a reconnect): read again. */
  reread(ids: readonly ItemID[] | "all"): void {
    const named = ids === "all" ? [...this.kept.keys()] : Array.isArray(ids) ? ids : [];
    void this.load(named.filter((id) => this.kept.has(id)));
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.kept.clear();
    this.reading.clear();
  }

  /** Keeps a state as the newest; true when it differs from what was kept. */
  private keep(id: ItemID, state: ImageTextState): boolean {
    const before = this.kept.get(id);
    const unchanged = same(before, state);
    this.kept.delete(id);
    this.kept.set(id, unchanged && before ? before : state);
    for (const old of this.kept.keys()) {
      if (this.kept.size <= IMAGE_TEXTS_KEPT) break;
      this.kept.delete(old);
    }
    return !unchanged;
  }
}

const made = new WeakMap<LibraryStore, ImageTextStore>();

/**
 * The texts of a library's pictures: made for whoever asks first, which is the Inspector, whose code comes
 * after the first screen, and kept for as long as the library's store is.
 */
export function imageTextsOf(library: LibraryStore): ImageTextStore {
  const known = made.get(library);
  if (known) return known;
  const texts = new ImageTextStore(library.client);
  made.set(library, texts);
  // `analysis.ready` and a reconnect both come as a change to the text of items.
  library.onItemsChanged((change) => {
    if (change.entities.includes("item_text"))
      texts.reread(change.truncated ? "all" : change.itemIds);
  });
  return texts;
}
