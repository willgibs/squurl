// Pictures that arrive from a watched folder or the iPhone (round 17, R17-2 c and d, A): one
// quiet toast per run, "3 pictures arrived from iPhone" with Show, counting up while more arrive.
// An Undo toast of the person's own goes first; while the page is hidden the run gathers and is
// said once when the page is seen. What arrived while Squurl was closed is the difference between
// each folder's `added` and the count kept at the last look.
import type { CollectionID, CollectionRef, ItemID } from "@squurl/api/types";
import { plural } from "./messages.ts";

/** What `inbox.arrived` says, as far as the toast needs it. */
export interface Arrival {
  readonly folderId: string;
  readonly name: string;
  readonly kind: string;
  readonly count: number;
  readonly itemIds: readonly ItemID[];
  /** The collection they went to; the Inbox without. */
  readonly collection?: CollectionRef | undefined;
}

/** Where a run came from: the iPhone, or the folder's name. */
export const arrivalSource = (a: Pick<Arrival, "kind" | "name">): string =>
  a.kind === "phone" ? "iPhone" : a.name;

/**
 * "3 pictures arrived from iPhone", "3 pictures arrived in Trade Show from iPhone"; "12 pictures
 * arrived" when the run mixes sources.
 */
export function arrivalTitle(count: number, sources: readonly string[], into?: string): string {
  const n = `${plural(count, "picture")} arrived${into ? ` in ${into}` : ""}`;
  return sources.length === 1 ? `${n} from ${sources[0]}` : n;
}

export const closedTitle = (count: number, into?: string): string =>
  `${plural(count, "picture")} arrived${into ? ` in ${into}` : ""} while Squurl was closed`;

/** What the run needs from the window. */
export interface ArrivalWindow {
  /** The page is seen (`document.visibilityState`). */
  visible(): boolean;
  /** An Undo toast of the person's own is showing: the run waits until it has gone. */
  waiting(): boolean;
  /**
   * Shows the toast `id`, or updates it in place and starts its timer again; `gone` is called
   * once it has closed.
   */
  show(id: string, title: string, onShow: () => void, gone: () => void): void;
  /** Show: the collection or the Inbox, with these items selected (none for the closed total). */
  open(ids: readonly ItemID[], into: CollectionID | null): void;
}

export interface ArrivalRun {
  arrived(a: Arrival): void;
  /** The total that arrived while Squurl was closed, said once. */
  closed(count: number, into?: CollectionRef): void;
  /** Says what waits, if it may be said now (the page was seen, an Undo toast went). */
  flush(): void;
}

export function createArrivalRun(win: ArrivalWindow): ArrivalRun {
  let run: {
    count: number;
    sources: string[];
    ids: ItemID[];
    closed: boolean;
    /** Null once a run went to more than one place. */
    into: CollectionRef | null | undefined;
  } | null = null;
  let shown: string | null = null;
  let next = 0;
  const flush = () => {
    const r = run;
    if (!r || !win.visible() || win.waiting()) return;
    shown ??= `arrivals-${++next}`;
    const id = shown;
    win.show(
      id,
      r.closed
        ? closedTitle(r.count, r.into?.name)
        : arrivalTitle(r.count, r.sources, r.into?.name),
      () => win.open(r.closed ? [] : r.ids, r.into?.id ?? null),
      () => {
        if (shown !== id) return;
        shown = null;
        run = null;
      },
    );
  };
  return {
    arrived(a) {
      if (!run || run.closed) {
        run = { count: 0, sources: [], ids: [], closed: false, into: a.collection };
        shown = null;
      }
      if (run.into?.id !== a.collection?.id) run.into = null;
      run.count += a.count;
      const source = arrivalSource(a);
      if (!run.sources.includes(source)) run.sources.push(source);
      run.ids.push(...a.itemIds);
      flush();
    },
    closed(count, into) {
      if (count <= 0 || run) return;
      run = { count, sources: [], ids: [], closed: true, into };
      flush();
    },
    flush,
  };
}

/**
 * The pictures that arrived since the last look: each folder's `added` less the count kept for
 * it; a folder not kept yet counts whole. Null on the first run (nothing kept: nothing to say).
 */
export function arrivedWhileClosed(
  folders: readonly { readonly id: string; readonly added: number }[],
  seen: Readonly<Record<string, number>> | null,
): number | null {
  if (!seen) return null;
  let total = 0;
  for (const f of folders) total += Math.max(0, f.added - (seen[f.id] ?? 0));
  return total;
}

/** The counts to keep after a look. */
export const seenCounts = (
  folders: readonly { readonly id: string; readonly added: number }[],
): Record<string, number> => Object.fromEntries(folders.map((f) => [f.id, f.added]));
