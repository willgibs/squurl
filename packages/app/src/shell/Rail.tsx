import type { Board, BoardID, Collection, CollectionID } from "@squurl/api/types";
import type { CollectionMark, ReadingProgress } from "@squurl/data";
import {
  Icon,
  Kbd,
  RailButton,
  RailHeader,
  RailLink,
  RailNav,
  RailSection,
  SidebarRail,
} from "@squurl/ui";
import {
  Check,
  Delete,
  Ellipsis,
  EyeOff,
  GalleryVerticalEnd,
  Inbox,
  LayoutGrid,
  type LucideIcon,
  Trash2,
} from "lucide-react";
import { memo, type ReactElement, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { BoardMark } from "../boards/BoardMark.tsx";
import { CollectionPicture } from "../collections/CollectionPicture.tsx";
import { displayName, fullName } from "../collections/names.ts";
import { collectionDot, plural } from "./messages.ts";
import { PlaceNote } from "./PlaceNote.tsx";
import { RailToggle } from "./RailToggle.tsx";
import { ReadingNote } from "./ReadingNote.tsx";
import { SampleNote } from "./SampleNote.tsx";
import type { BarAction } from "./SelectionBar.tsx";
import { UpdateNote } from "./UpdateNote.tsx";
import type { UpdateNoteView } from "./updates.ts";
import {
  collectionOf,
  collectionView,
  FIXED_VIEWS,
  type FixedView,
  FOOT_VIEWS,
  type ViewId,
} from "./views.ts";

const ICONS: Record<FixedView, LucideIcon> = {
  all: LayoutGrid,
  inbox: Inbox,
  hidden: EyeOff,
  trash: Trash2,
};

export interface RailProps {
  /** Hides the rail (round 15, R15-1): its toggle sits at the right of the rail's top row. */
  onHide?(): void;
  view: ViewId;
  onView(view: ViewId): void;
  /** Rediscover, which lies over the views: whether it is open, and what opens it. */
  rediscover: { on: boolean; open(): void };
  collections: readonly Collection[];
  inboxCount: number | null;
  sample: boolean;
  /** The note while many pictures wait to be read; none when null or absent. */
  reading?: ReadingProgress | null;
  /** The app runs from a temporary place: the card that asks to move it (R11-4, w4). */
  temporaryPlace?: boolean;
  /** The card's "Show in Finder"; absent where the host cannot show the app. */
  onShowApp?: (() => void) | undefined;
  /** The note when an update is ready or was not installed (round 18, R18-3 B). */
  update?: UpdateNoteView | null;
  /** The sample library opened at run time (round 14, R14-2 w7): its note and Leave. */
  onLeaveSamples?: (() => void) | undefined;
  /** Collections an agent app changed (round 12, board 1, w7 and w8): a dot on their rows. */
  marks?: ReadonlyMap<CollectionID, CollectionMark>;
  /** While a save is being sorted: the collections and the Trash are where it goes. */
  sort?: RailSort | null;
  /** The boards, the one changed last first. */
  boards: readonly Board[];
  onBoard(id: BoardID): void;
  /** To the Boards page, where there are more than the rail lists. */
  onAllBoards(): void;
}

/** The rail as the place things go: a row adds the save on the stage, and the first nine have keys. */
export interface RailSort {
  /** The collections the save is in: ticked. */
  has: readonly CollectionID[];
  /** The collection Return adds to. */
  offer: CollectionID | null;
  /** Adds the save there and goes on, or with `stay` (Shift) keeps it on the stage. */
  onAdd(id: CollectionID, stay: boolean): void;
  onTrash(): void;
}

/** How many rows have a key: 1 to 9, by the rail's own order. */
export const RAIL_KEYS = 9;

/** Boards the rail lists; one more than these needs no row of its own to stand for it. */
const BOARDS_MOST = 7;

/** What a drop on a rail row does (board R11-5): add to a collection, hide, or move to Trash. */
export type RailDrop =
  | Extract<BarAction, { kind: "collection" | "hide" | "trash" }>
  | { kind: "board"; id: BoardID; name: string };

/** The drop a row's `data-drop` stands for; null for a collection that is gone. */
export function railDrop(
  mark: string | undefined,
  collections: readonly Collection[],
  boards: readonly Board[] = [],
): RailDrop | null {
  if (mark === "hidden") return { kind: "hide" };
  if (mark === "trash") return { kind: "trash" };
  if (mark?.startsWith("board:")) {
    const b = boards.find((x) => x.id === mark.slice(6));
    return b ? { kind: "board", id: b.id, name: displayName(b) } : null;
  }
  const id = mark ? collectionOf(mark as ViewId) : null;
  const c = id ? collections.find((x) => x.id === id) : undefined;
  return c ? { kind: "collection", id: c.id, name: displayName(c) } : null;
}

/** The words by the pointer (board R11-5, w4 and w8): what the drop will do. */
export function dropLabel(drop: RailDrop, count: number): string {
  const n = plural(count, "item");
  switch (drop.kind) {
    case "collection":
    case "board":
      return `Add ${n} to ${drop.name}`;
    case "hide":
      return `Hide ${n}`;
    case "trash":
      return `Move ${n} to Trash`;
  }
}

/** Parents first, each followed by the collections inside it (one level of nesting). */
export function railOrder(collections: readonly Collection[]): Collection[] {
  const top = collections.filter((c) => !c.parentId);
  const out: Collection[] = [];
  for (const parent of top) {
    out.push(parent);
    for (const c of collections) if (c.parentId === parent.id) out.push(c);
  }
  // Orphans (a parent that is gone) still show.
  for (const c of collections) if (!out.includes(c)) out.push(c);
  return out;
}

/** Three rows in view (3 x 30 px and two 2 px gaps), the least the list keeps. */
const LIST_MIN_ROWS_HEIGHT = 94;
/** The list's own padding, 4 px above and below, around its rows. */
const LIST_PADDING = 8;

/**
 * Whether the reading note shows its one-line form. `listHeight` is the list's height as it is
 * now; `saved` is what the note's second line takes when unfolded. The rule judges the list as
 * it would be with the note unfolded, so folding never makes it unfold again.
 */
export function readingFolds(listHeight: number, saved: number, folded: boolean): boolean {
  const unfolded = folded ? listHeight - saved : listHeight;
  return unfolded - LIST_PADDING < LIST_MIN_ROWS_HEIGHT;
}

/** Folds the reading note while the list, with the note unfolded, would keep under three rows. */
export function useFoldedReading(
  list: RefObject<HTMLElement | null>,
  foot: RefObject<HTMLElement | null>,
  active: boolean,
): boolean {
  const [folded, setFolded] = useState(false);
  useLayoutEffect(() => {
    const listEl = list.current;
    const footEl = foot.current;
    if (!active || !listEl || !footEl) {
      setFolded(false);
      return;
    }
    const measure = () => {
      const done = footEl.querySelector<HTMLElement>(".sq-shell-reading-done");
      const title = footEl.querySelector<HTMLElement>(".sq-shell-reading-title");
      if (!done || !title) return;
      const saved = done.scrollHeight + 2;
      setFolded((now) => readingFolds(listEl.clientHeight, saved, now));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(listEl);
    watch.observe(footEl);
    return () => watch.disconnect();
  }, [list, foot, active]);
  return folded;
}

/**
 * Marks the foot (`data-edge`) while the list holds more below its visible end, so a hairline
 * shows where the list runs above the notes. It goes when the list is scrolled to its end or fits.
 */
export function useFootEdge(
  list: RefObject<HTMLElement | null>,
  foot: RefObject<HTMLElement | null>,
  watch: unknown,
): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: `watch` re-reads the list's rows.
  useLayoutEffect(() => {
    const listEl = list.current;
    const footEl = foot.current;
    if (!listEl || !footEl) return;
    const set = () => {
      const more = listEl.scrollTop + listEl.clientHeight < listEl.scrollHeight - 1;
      if (more) footEl.setAttribute("data-edge", "");
      else footEl.removeAttribute("data-edge");
    };
    set();
    listEl.addEventListener("scroll", set, { passive: true });
    const sizes = new ResizeObserver(set);
    sizes.observe(listEl);
    for (const child of Array.from(listEl.children)) sizes.observe(child);
    return () => {
      listEl.removeEventListener("scroll", set);
      sizes.disconnect();
    };
  }, [list, foot, watch]);
}

export const Rail = memo(function Rail(props: RailProps): ReactElement {
  const { view, onView, rediscover } = props;
  const listRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  const folded = useFoldedReading(listRef, footRef, Boolean(props.reading));
  const { boards } = props;
  const listed = boards.length > BOARDS_MOST + 1 ? boards.slice(0, BOARDS_MOST) : boards;
  useFootEdge(listRef, footRef, props.collections.length + listed.length);
  const { sort } = props;
  const row = (v: { id: FixedView; label: string }) =>
    v.id === "trash" && sort ? (
      <RailButton
        key={v.id}
        icon={<Icon icon={ICONS.trash} />}
        trail={
          <Kbd variant="key" aria-hidden="true">
            <Icon icon={Delete} size={12} />
          </Kbd>
        }
        aria-label="Move to Trash"
        aria-keyshortcuts="Backspace"
        data-drop="trash"
        onClick={(e) => e.detail <= 1 && sort.onTrash()}
      >
        {v.label}
      </RailButton>
    ) : (
      <RailLink
        key={v.id}
        href={`#${v.id}`}
        icon={<Icon icon={ICONS[v.id]} />}
        current={view === v.id && !rediscover.on}
        onNavigate={() => onView(v.id)}
        // Saves dragged here are hidden or moved to the Trash; from Hidden, Hidden takes nothing.
        data-drop={v.id === "trash" || (v.id === "hidden" && view !== "hidden") ? v.id : undefined}
        {...(v.id === "inbox" && props.inboxCount !== null && props.inboxCount > 0
          ? { count: props.inboxCount }
          : {})}
      >
        {v.label}
      </RailLink>
    );
  return (
    <SidebarRail className="sq-shell-rail">
      {/* The window's own controls sit here in the Mac app; the strip drags the window. */}
      <RailHeader>
        <span className="sq-shell-drag" data-drag-region="" aria-hidden="true" />
        {props.onHide ? <RailToggle hidden={false} onToggle={props.onHide} /> : null}
      </RailHeader>
      <RailNav label="Library views">
        {/* Board R11-2: the list scrolls when collections are many; the two bins stay at the foot. */}
        <div className="sq-shell-rail-list" data-drop-scroll="" ref={listRef}>
          <div className="sq-shell-rail-views">
            {FIXED_VIEWS.map(row)}
            <RailLink
              href="#rediscover"
              icon={<Icon icon={GalleryVerticalEnd} />}
              current={rediscover.on}
              onNavigate={rediscover.open}
            >
              Rediscover
            </RailLink>
          </div>
          {props.collections.length > 0 ? (
            <>
              <RailSection title={sort ? "Add to" : "Collections"} />
              <RailNav label={sort ? "Add to" : "Collections"}>
                {railOrder(props.collections).map((c, i) => {
                  const id = collectionView(c.id);
                  const mark = props.marks?.get(c.id);
                  const name = mark ? (
                    <>
                      <span className="sq-shell-rail-name">{fullName(c)}</span>
                      <span
                        className="sq-shell-rail-dot"
                        role="img"
                        aria-label={collectionDot(mark.clientName, mark.working)}
                        data-working={mark.working ? "" : undefined}
                      />
                    </>
                  ) : (
                    fullName(c)
                  );
                  const icon = <CollectionPicture id={c.id} />;
                  if (sort) {
                    const inIt = sort.has.includes(c.id);
                    return (
                      <RailButton
                        key={c.id}
                        icon={icon}
                        depth={c.parentId ? 1 : 0}
                        offered={sort.offer === c.id}
                        aria-pressed={inIt}
                        aria-keyshortcuts={i < RAIL_KEYS ? String(i + 1) : undefined}
                        data-drop={id}
                        // The second click of a double click would add the next save there.
                        onClick={(e) => e.detail <= 1 && sort.onAdd(c.id, e.shiftKey)}
                        trail={
                          <>
                            {inIt ? <Icon icon={Check} size={14} /> : null}
                            {i < RAIL_KEYS ? (
                              <Kbd variant="key" aria-hidden="true">
                                {i + 1}
                              </Kbd>
                            ) : null}
                          </>
                        }
                      >
                        {name}
                      </RailButton>
                    );
                  }
                  return (
                    <RailLink
                      key={c.id}
                      href={`#${id}`}
                      icon={icon}
                      current={view === id && !rediscover.on}
                      depth={c.parentId ? 1 : 0}
                      onNavigate={() => onView(id)}
                      data-drop={id}
                    >
                      {name}
                    </RailLink>
                  );
                })}
              </RailNav>
            </>
          ) : null}
          {boards.length > 0 ? (
            <>
              <RailSection title="Boards" />
              <RailNav label="Boards">
                {listed.map((b) => (
                  <RailLink
                    key={b.id}
                    href={`#board:${b.id}`}
                    icon={<BoardMark board={b} />}
                    onNavigate={() => props.onBoard(b.id)}
                    // Saves dragged here are put on it.
                    data-drop={`board:${b.id}`}
                  >
                    {fullName(b)}
                  </RailLink>
                ))}
                {listed.length < boards.length ? (
                  <RailLink
                    href="#boards"
                    icon={<Icon icon={Ellipsis} />}
                    onNavigate={props.onAllBoards}
                  >
                    All Boards
                  </RailLink>
                ) : null}
              </RailNav>
            </>
          ) : null}
        </div>
        <div className="sq-shell-rail-foot" ref={footRef}>
          {/* The note that passes sits above the one that stays (the update, or the place; the
              two never show together): a note that appears never moves one already there. */}
          {props.reading ? <ReadingNote reading={props.reading} folded={folded} /> : null}
          {props.onLeaveSamples ? <SampleNote onLeave={props.onLeaveSamples} /> : null}
          {props.temporaryPlace ? <PlaceNote onShow={props.onShowApp} /> : null}
          {props.update ? <UpdateNote key={props.update.key} note={props.update} /> : null}
          {FOOT_VIEWS.map(row)}
        </div>
      </RailNav>
      {props.sample ? (
        // DERIVED: the sample-library marker sits quietly at the foot of the rail.
        // The fuller wording is the note's name rather than visually hidden text: hidden text
        // overflows its 1 px box, so the accessibility tree laid it out far past the rail.
        <p
          className="sq-shell-sample"
          role="note"
          aria-label="Sample library: example items for trying Squurl, not your own library"
        >
          <span aria-hidden="true">Sample library</span>
        </p>
      ) : null}
    </SidebarRail>
  );
});
