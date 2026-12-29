// The one picture that stands for a kept search in the sidebar and wherever else its mark is drawn.
//
// The rule: among the first the search finds, in its own order, the first with clear color that no
// other search has; for a search by color the one that holds the most of that color. It is chosen
// once, as the search first finds something, and stays: more that is found, another order and the
// next launch change nothing, since a mark is learned. It changes only when the picture is no longer
// among what the search finds, also after the person has kept a change to it.
//
// It costs next to no search: a picture is chosen from what the search is found to hold where
// somebody looks at it anyway, in the grid and on the Collections page (`found`), and stays, from one
// launch to the next (`remember`). So a sidebar of kept searches asks one `items.get` as it is first
// drawn, and an import or an app at work asks nothing of it. One search is asked, once, for a mark
// that nobody has opened yet, as when an agent kept it: it has its picture from the first, not a
// magnifier until then. And one where a picture has left, deleted or hidden.
//
// A search for pictures like one has that picture. Once that is deleted for good the mark keeps what
// it shows until the search is opened, which says why it finds nothing.
import type { Item, ItemID, KeptSearch, RGB24, SearchID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { SearchClock } from "./days.ts";
import type { ItemChange, LibraryStore } from "./library.ts";
import { chunk, LIMITS } from "./limits.ts";
import { CLEAR, recognized, SEARCH_PICKS_MOST, type SearchPicks, showable } from "./markPick.ts";
import { near } from "./near.ts";
import { type Clock, systemClock } from "./reading.ts";
import { searchQuery } from "./searchQuery.ts";

/** The least time between two readings of pictures already shown. */
const GAP_MS = 1000;
/** Of what a search finds, this many of the first are looked at for its picture. */
const ROWS = 24;
/** A mark's picture; "none" for a search that has none; undefined until it is known. */
export type SearchPicture = Item | "none" | undefined;

const likeIn = (s: KeptSearch): ItemID | undefined => s.likeId;
const colorIn = (s: KeptSearch): RGB24 | undefined => s.filter.color;

/** What a search asks for, whatever its tags and collections are called now. */
const asksOf = (s: KeptSearch): string =>
  JSON.stringify([s.words, s.conditions], (key, v) =>
    key === "name" || key === "gone" ? undefined : v,
  );

export class SearchPictures {
  private searches = new Map<SearchID, KeptSearch>();
  private readonly pictures = new Map<SearchID, Item | "none">();
  /** The version of its media each picture was read at: its address changes with it. */
  private readonly versions = new Map<SearchID, number>();
  private picks = new Map<SearchID, ItemID>();
  private save: (picks: SearchPicks) => void = () => {};
  private kept: SearchPicks = [];
  /** Marks in sight, by search. */
  private readonly wanted = new Map<SearchID, number>();
  /** Those that ask for something else since they were last found: their picture has to be among it. */
  private readonly anew = new Set<SearchID>();
  /** Those whose picture is to be read. */
  private readonly due = new Set<SearchID>();
  private lastRead = Number.NEGATIVE_INFINITY;
  private waiting: (() => void) | null = null;
  private loading = false;
  /** A mark came into sight while others were read. */
  private more = false;
  private listed = false;
  /** What earlier launches chose is known: before that none is looked for. */
  private remembered = false;
  private followed: readonly KeptSearch[] = [];
  private disposed = false;
  private readonly offs: (() => void)[] = [];
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly client: CoreClient,
    private readonly mediaVersion: (id: ItemID) => number = () => 0,
    private readonly clock: Clock = systemClock,
    /** By which a search's days are reckoned. */
    private readonly today: () => SearchClock = () => ({ now: new Date() }),
  ) {}

  /** Those of a library's kept searches, in step with them and their items until `dispose`. */
  static over(
    client: CoreClient,
    library: LibraryStore,
    today?: () => SearchClock,
  ): SearchPictures {
    const made = new SearchPictures(client, (id) => library.mediaVersion(id), undefined, today);
    const follow = () => {
      const { status, searches } = library.getSnapshot();
      if (status === "ready") made.follow(searches);
    };
    made.offs.push(
      library.subscribe(follow),
      library.onItemsChanged((change) => made.changed(change)),
    );
    follow();
    return made;
  }

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  get = (id: SearchID): SearchPicture => this.pictures.get(id);

  /** The picks of earlier launches, and where to keep those of this one. */
  remember(picks: SearchPicks, save: (picks: SearchPicks) => void): void {
    this.save = save;
    this.remembered = true;
    this.picks = new Map([...picks, ...this.picks]);
    this.kept = picks;
    this.keepPicks();
    this.soon();
  }

  /** The kept searches as just read. */
  follow(searches: readonly KeptSearch[]): void {
    if (this.listed && this.followed === searches) return;
    this.followed = searches;
    for (const s of searches) {
      const was = this.searches.get(s.id);
      if (was && asksOf(was) !== asksOf(s)) this.anew.add(s.id);
    }
    this.listed = true;
    this.searches = new Map(searches.map((s) => [s.id, s]));
    for (const id of this.pictures.keys()) if (!this.searches.has(id)) this.pictures.delete(id);
    this.keepPicks();
    this.soon();
  }

  /** A mark came into sight: its picture is read, and kept up to date until released. */
  want(id: SearchID): () => void {
    this.wanted.set(id, (this.wanted.get(id) ?? 0) + 1);
    this.soon();
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      const n = (this.wanted.get(id) ?? 1) - 1;
      if (n > 0) this.wanted.set(id, n);
      else this.wanted.delete(id);
    };
  }

  /** Items changed: only the pictures that are shown matter. */
  changed({ itemIds, truncated }: ItemChange): void {
    for (const [id, item] of this.pictures) {
      if (typeof item === "object" && (truncated || itemIds.includes(item.id))) this.due.add(id);
    }
    if (this.due.size > 0) this.soon();
  }

  /**
   * What a search was found to hold where somebody looks at it, the first of it first; `whole` when
   * that is all of it. A picture that is no longer among it makes way for one that is.
   */
  found(id: SearchID, ids: readonly ItemID[], whole: boolean): void {
    const s = this.searches.get(id);
    if (!s) return;
    const like = likeIn(s);
    if (like) {
      // Opened, the page says that the picture is gone; the mark no longer shows it.
      if (s.conditions.some((c) => c.type === "like" && c.gone)) this.show(id, "none");
      return;
    }
    const pick = this.picks.get(id);
    const anew = this.anew.delete(id);
    if (pick && (ids.includes(pick) || (!whole && !anew && ids.length > 0))) return;
    if (ids.length === 0) {
      this.picks.delete(id);
      this.show(id, "none");
      this.keepPicks();
      return;
    }
    void this.items(ids.slice(0, ROWS)).then(
      (items) => {
        // Meanwhile it was given one of these (`find`).
        const now = this.picks.get(id);
        if (now === pick || !now || !ids.includes(now)) this.pick(s, [...items.values()]);
      },
      () => {},
    );
  }

  dispose(): void {
    this.disposed = true;
    for (const off of this.offs) off();
    this.waiting?.();
    this.listeners.clear();
  }

  /** Reads what is due, at most once in a while: an import changes items several times a second. */
  private soon(): void {
    if (this.disposed) return;
    // A mark that has nothing to show yet waits for nothing.
    const isNew = [...this.wanted.keys()].some((id) => !this.pictures.has(id));
    if (this.waiting && !isNew) return;
    this.waiting?.();
    const wait = isNew ? 0 : Math.max(0, this.lastRead + GAP_MS - this.clock.now());
    this.waiting = this.clock.after(wait, () => {
      this.waiting = null;
      void this.load();
    });
  }

  private async load(): Promise<void> {
    this.more = this.loading;
    if (this.loading || this.disposed || !this.listed) return;
    const now = [...this.wanted.keys()].flatMap((id) => {
      const s = this.searches.get(id);
      if (!s || !(this.due.has(id) || !this.pictures.has(id))) return [];
      return this.remembered || likeIn(s) || this.picks.has(id) ? [s] : [];
    });
    if (now.length === 0) return;
    this.loading = true;
    this.lastRead = this.clock.now();
    for (const s of now) this.due.delete(s.id);
    const idOf = (s: KeptSearch) => likeIn(s) ?? this.picks.get(s.id);
    try {
      const items = await this.items([...new Set(now.flatMap((s) => idOf(s) ?? []))]);
      const left: KeptSearch[] = [];
      for (const s of now) {
        const id = idOf(s);
        const item = id && items.get(id);
        if (item && (showable(item) || (likeIn(s) && item.hiddenAt === undefined))) {
          this.show(s.id, item);
        } else if (!likeIn(s)) left.push(s);
        // The picture it is about has gone. What the mark shows stays until the search is opened.
        else if (item || !this.pictures.has(s.id)) this.show(s.id, "none");
      }
      for (const s of left) {
        await this.find(s).catch(() => {
          // One that cannot be asked keeps none of the others from theirs.
          if (!this.pictures.has(s.id)) this.show(s.id, "none");
        });
      }
    } catch {
      // The pictures shown stay; the next change asks again.
    } finally {
      this.loading = false;
    }
    if (this.due.size > 0 || this.more) this.soon();
  }

  /** It has no picture yet, or that has left: the search is asked for one. */
  private async find(s: KeptSearch): Promise<void> {
    const had = this.picks.get(s.id);
    const { filter, sort } = searchQuery(s, this.today());
    const { rows } = await this.client.call("items.query", {
      filter,
      limit: ROWS,
      ...(sort ? { sort } : {}),
    });
    const items = await this.items(rows.map(([id]) => id));
    // Meanwhile somebody opened it (`found`).
    if (this.picks.get(s.id) !== had) return;
    this.picks.delete(s.id);
    this.pick(s, [...items.values()]);
  }

  /** For a color the picture that holds the most of it, else the first that is recognized. */
  private pick(s: KeptSearch, items: readonly Item[]): void {
    if (this.disposed || !this.searches.has(s.id)) return;
    const some = items.filter(showable);
    const color = colorIn(s);
    const others = new Set([...this.picks].filter(([id]) => id !== s.id).map(([, item]) => item));
    const most = (list: readonly Item[], by: (item: Item) => number) =>
      list.reduce<Item | undefined>((a, x) => (a && by(a) >= by(x) ? a : x), undefined);
    const clear = some.filter((x) => recognized(x) >= CLEAR);
    const best =
      color === undefined
        ? (clear.find((x) => !others.has(x.id)) ?? clear[0] ?? most(some, recognized))
        : most(some, (x) => near(x.palette, color));
    if (best) this.picks.set(s.id, best.id);
    else this.picks.delete(s.id);
    this.show(s.id, best ?? "none");
    this.keepPicks();
  }

  private show(id: SearchID, item: Item | "none"): void {
    if (this.disposed || !this.searches.has(id)) return;
    const version = typeof item === "string" ? 0 : this.mediaVersion(item.id);
    const was = this.pictures.get(id);
    const same =
      typeof item === "string" || typeof was !== "object"
        ? was === item
        : was.id === item.id && was.color === item.color && was.rev === item.rev;
    if (same && this.versions.get(id) === version) return;
    this.pictures.set(id, item);
    this.versions.set(id, version);
    for (const fn of this.listeners) fn();
  }

  /** Hands on the picks of the searches there are; an undo can bring a deleted one back. */
  private keepPicks(): void {
    if (!this.listed) return;
    const now = [...this.picks].filter(([id]) => this.searches.has(id)).slice(-SEARCH_PICKS_MOST);
    const was = new Map(this.kept);
    if (now.length === was.size && now.every(([id, item]) => was.get(id) === item)) return;
    this.kept = now;
    this.save(now);
  }

  private async items(ids: readonly ItemID[]): Promise<Map<ItemID, Item>> {
    const got = new Map<ItemID, Item>();
    for (const part of chunk(ids, LIMITS.getIds)) {
      const answer = await this.client.call("items.get", { ids: part });
      for (const item of answer.items) got.set(item.id, item);
    }
    // In the order they were asked for: the first found is looked at first.
    return new Map(
      ids.flatMap((id) => {
        const item = got.get(id);
        return item ? [[id, item] as const] : [];
      }),
    );
  }
}
