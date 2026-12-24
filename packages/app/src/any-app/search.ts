// What the panel over another app shows: the items a text finds, the best first, and before
// anything is typed what was saved and opened last. Everything comes from the core by the commands
// any client has, and only from the library: hidden items and the Trash never come up here.
import type { Item, ItemFilter, ItemID, ItemSort } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type Catalog, type Choice, conditionsFilter } from "@squurl/data";
import { readWords } from "./read.ts";

/** Items shown at most for a text: past these, another word finds sooner than the eye. */
export const SHOWN_MOST = 120;
/** Of what was saved last, and of what was opened last: more than one row of the panel holds. */
export const RECENT_MOST = 12;
const DEBOUNCE_MS = 60;
const TEXT_MAX = 500;

export interface Shown {
  /** The text these are for, trimmed; "" before anything is typed. */
  text: string;
  /** For a text: what it finds. Before: what was saved last. */
  items: readonly Item[];
  /** Before anything is typed: what was opened last, without what `items` holds. */
  opened: readonly Item[];
  /** How many items the text finds in all; null where a color joined them, which has no one count. */
  total: number | null;
  /** The conditions read from the text, and a color it named. */
  read: readonly Choice[];
  /** `waiting` until the first answer; `failed` when the core did not answer. */
  state: "waiting" | "ready" | "failed";
}

const EMPTY: Shown = { text: "", items: [], opened: [], total: 0, read: [], state: "waiting" };

export interface SearchOptions {
  client: CoreClient;
  catalog(): Catalog;
  /** The ids opened last, the newest first, asked for again at each opening. */
  opened(): Promise<readonly string[]>;
  now?(): Date;
  debounceMs?: number;
}

const isItemId = (id: string): id is ItemID => id.startsWith("itm_");
const inLibrary = (item: Item) => item.hiddenAt === undefined && item.trashedAt === undefined;

export class PanelSearch {
  private snap = EMPTY;
  private readonly listeners = new Set<() => void>();
  private wanted = "";
  /** Counts asks; only the latest may write. */
  private seq = 0;
  private due: ReturnType<typeof setTimeout> | undefined;
  private waiting: (() => void)[] = [];

  constructor(private readonly o: SearchOptions) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): Shown => this.snap;
  /** The text asked for last; `getSnapshot().text` is the one answered last. */
  get asked(): string {
    return this.wanted;
  }

  /** The text in the field: asked for once typing pauses; none answers at once. */
  setText(raw: string): void {
    const text = Array.from(raw.trim()).slice(0, TEXT_MAX).join("");
    if (text === this.wanted) return;
    this.wanted = text;
    clearTimeout(this.due);
    this.seq++;
    if (text === "") void this.ask();
    else this.due = setTimeout(() => void this.ask(), this.o.debounceMs ?? DEBOUNCE_MS);
  }

  /**
   * The panel opened: an empty field, and what was saved and opened since. Resolves once that is
   * there, or what was typed meanwhile is.
   */
  start(): Promise<void> {
    clearTimeout(this.due);
    this.wanted = "";
    // What was found the last time is not shown under what is typed now.
    if (this.snap.text !== "") this.put(EMPTY);
    return new Promise((done) => {
      this.waiting.push(done);
      void this.ask();
    });
  }

  /** Something in the library changed: the same question again. */
  refresh(): void {
    clearTimeout(this.due);
    void this.ask();
  }

  /** The item as it is now; undefined when it is no longer to be had here. */
  async itemNow(id: ItemID): Promise<Item | undefined> {
    return (await this.records([id]).catch(() => []))[0];
  }

  private async ask(): Promise<void> {
    const n = ++this.seq;
    const text = this.wanted;
    const next = await (text === "" ? this.recent() : this.find(text)).catch(
      (): Shown => ({ ...EMPTY, text, state: "failed" }),
    );
    if (n !== this.seq) return;
    this.put(next);
    for (const done of this.waiting.splice(0)) done();
  }

  private put(next: Shown): void {
    this.snap = next;
    for (const l of this.listeners) l();
  }

  private async recent(): Promise<Shown> {
    const [saved, ids] = await Promise.all([
      this.query({}, "newest", RECENT_MOST),
      this.o.opened().catch((): readonly string[] => []),
    ]);
    const have = new Set(saved.ids);
    const opened = ids.filter(isItemId).filter((id) => !have.has(id));
    const records = await this.records([...saved.ids, ...opened.slice(0, RECENT_MOST)]);
    return {
      ...EMPTY,
      items: records.filter((r) => have.has(r.id)),
      opened: records.filter((r) => !have.has(r.id)),
      total: saved.total,
      state: "ready",
    };
  }

  private async find(text: string): Promise<Shown> {
    const asked = readWords(text, this.o.catalog());
    const filter = conditionsFilter(asked.conditions, { now: this.o.now?.() ?? new Date() });
    const { color } = asked;
    const words = asked.words ? { ...filter, text: asked.words } : filter;
    const [byWords, byColor] = await Promise.all([
      this.query(words, asked.words ? "best_match" : undefined),
      color &&
        this.query(
          { ...filter, color: color.color, ...(color.words ? { text: color.words } : {}) },
          "nearest_color",
        ),
    ]);
    const ids = [...new Set([...byWords.ids, ...(byColor?.ids ?? [])])].slice(0, SHOWN_MOST);
    return {
      text,
      items: await this.records(ids),
      opened: [],
      total: byColor && byColor.total > 0 ? null : byWords.total,
      read: color
        ? [
            ...asked.read,
            { condition: { type: "color", color: color.color }, name: color.name } as Choice,
          ]
        : asked.read,
      state: "ready",
    };
  }

  private async query(filter: ItemFilter, sort?: ItemSort, limit = SHOWN_MOST) {
    const { rows, total } = await this.o.client.call("items.query", {
      filter,
      ...(sort ? { sort } : {}),
      limit,
    });
    return { ids: rows.map((r) => r[0]), total };
  }

  /** The records in the order asked. What was hidden or trashed meanwhile is left out. */
  private async records(ids: readonly ItemID[]): Promise<Item[]> {
    if (ids.length === 0) return [];
    const { items } = await this.o.client.call("items.get", { ids: [...ids] });
    const byId = new Map(items.filter(inLibrary).map((i) => [i.id, i]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }
}
