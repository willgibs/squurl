import type { Board, BoardID, Collection, CollectionID, KeptSearch } from "@squurl/api/types";
import { type CollectionMark, given, type ReadingProgress } from "@squurl/data";
import {
  Icon,
  Kbd,
  RailButton,
  RailHeader,
  RailLink,
  type RailMenuAnchor,
  RailNaming,
  RailNav,
  RailSection,
  SidebarRail,
  useFades,
} from "@squurl/ui";
import {
  Check,
  Delete,
  Ellipsis,
  EyeOff,
  GalleryVerticalEnd,
  Images,
  Inbox,
  type LucideIcon,
  Trash2,
} from "lucide-react";
import {
  memo,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { BoardMark } from "../boards/BoardMark.tsx";
import { CollectionPicture } from "../collections/CollectionPicture.tsx";
import { CutName } from "../collections/CutName.tsx";
import { displayName, fullName, placesOfTwins } from "../collections/names.ts";
import { onResize } from "../resize.ts";
import { SearchMark } from "../searches/SearchMark.tsx";
import { collectionDot, plural, SAVES_HERE } from "./messages.ts";
import { smallPart } from "./parts.ts";
import { RailToggle } from "./RailToggle.tsx";
import { ReadingNote } from "./ReadingNote.tsx";
import type { Over } from "./railOver.ts";
import { SampleNote } from "./SampleNote.tsx";
import type { BarAction } from "./SelectionBar.tsx";
import {
  collectionOf,
  collectionView,
  FIXED_VIEWS,
  type FixedView,
  FOOT_VIEWS,
  type Mode,
  searchOf,
  searchView,
  type ViewId,
} from "./views.ts";

const ICONS: Record<FixedView, LucideIcon> = {
  all: Images,
  inbox: Inbox,
  hidden: EyeOff,
  trash: Trash2,
};

export interface RailProps {
  /** Hides the rail (round 15, R15-1): its toggle sits at the right of the rail's top row. */
  onHide?(byKey: boolean): void;
  /** It lies over the page, or slides away from there. */
  over: Over;
  view: ViewId;
  onView(view: ViewId): void;
  /** Rediscover, which lies over the views: its row, whether it is open, and what opens it. */
  rediscover: { row: boolean; on: boolean; open(): void };
  collections: readonly Collection[];
  /** The one that new items go to, which has a sign. */
  savesTo: CollectionID | null;
  inboxCount: number | null;
  /** Hidden stands at the foot: something is hidden, or saves are being dragged. */
  hiddenBin: boolean;
  sample: boolean;
  /** The note while many pictures wait to be read; none when null or absent. */
  reading?: ReadingProgress | null;
  /** The note that stays until it was read (StayingNote.tsx), the same element while it is the same. */
  staying?: ReactNode;
  /** The sample library opened at run time (round 14, R14-2 w7): its note and Leave. */
  onLeaveSamples?: (() => void) | undefined;
  /** Collections an agent app changed (round 12, board 1, w7 and w8): a dot on their rows. */
  marks?: ReadonlyMap<CollectionID, CollectionMark>;
  /** While a save is being sorted: the collections and the Trash are where it goes. */
  sort?: RailSort | null;
  /** The kept searches, in the person's own order. */
  searches: readonly KeptSearch[];
  /** Opens the menu of a collection's row, a kept search's or a board's. */
  onRowMenu(of: RailItem, anchor: RailMenuAnchor): void;
  /** The row whose menu is open. */
  menuOf: RailItem["id"] | null;
  /** The row whose name is being written, and its field. */
  naming: { id: RailItem["id"]; field: ReactElement } | null;
  /** To their shelves on the Collections page. */
  onAllSearches(): void;
  /** The boards, the one changed last first. */
  boards: readonly Board[];
  onBoard(id: BoardID): void;
  /** The page that shows, and the ways to the two that the headings name. */
  mode: Mode;
  onAllCollections(): void;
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
/** Kept searches, as for boards. */
const SEARCHES_MOST = 5;

/** The kept searches the rail lists: the first, and the one that is open wherever it stands. */
export function railSearches(
  searches: readonly KeptSearch[],
  open: KeptSearch["id"] | null,
): readonly KeptSearch[] {
  if (searches.length <= SEARCHES_MOST + 1) return searches;
  return searches.filter((s, i) => i < SEARCHES_MOST || s.id === open);
}

/** What a drop on a rail row does (board R11-5): add to a collection, hide, or move to Trash. */
export type RailDrop =
  | Extract<BarAction, { kind: "collection" | "hide" | "trash" }>
  | { kind: "board"; id: BoardID; name: string }
  | { kind: "search"; kept: KeptSearch };

/** What a row of its own stands for. */
export type RailItem = Collection | KeptSearch | Board;

export const isBoardID = (id: RailItem["id"]): id is BoardID => id.startsWith("brd_");

/** The row of a collection, a kept search or a board, as it stands. */
export const rowOf = (id: RailItem["id"]): HTMLElement | null =>
  document.querySelector<HTMLElement>(`.sq-shell-rail .sq-rail-row[href$=":${id}"]`);

/** The drop a row's `data-drop` stands for; null for a collection that is gone. */
export function railDrop(
  mark: string | undefined,
  collections: readonly Collection[],
  boards: readonly Board[] = [],
  searches: readonly KeptSearch[] = [],
): RailDrop | null {
  if (mark === "hidden") return { kind: "hide" };
  if (mark === "trash") return { kind: "trash" };
  if (mark?.startsWith("board:")) {
    const b = boards.find((x) => x.id === mark.slice(6));
    return b ? { kind: "board", id: b.id, name: displayName(b) } : null;
  }
  const search = mark ? searchOf(mark as ViewId) : null;
  if (search) {
    const s = searches.find((x) => x.id === search);
    return s ? { kind: "search", kept: s } : null;
  }
  const id = mark ? collectionOf(mark as ViewId) : null;
  const c = id ? collections.find((x) => x.id === id) : undefined;
  return c ? { kind: "collection", id: c.id, name: displayName(c) } : null;
}

/** The words by the pointer (board R11-5, w4 and w8): what the drop will do. */
export function dropLabel(
  drop: RailDrop,
  count: number,
  collections: readonly Collection[] = [],
): string | null {
  const n = plural(count, "item");
  switch (drop.kind) {
    case "collection":
    case "board":
      return `Add ${n} to ${drop.name}`;
    case "search":
      return smallPart.ready()?.dropWords(drop.kept, collections, count) ?? null;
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
  const measure = useCallback(() => {
    const listEl = list.current;
    const done = foot.current?.querySelector<HTMLElement>(".sq-shell-reading-done");
    if (!active || !listEl || !done) {
      setFolded(false);
      return;
    }
    const saved = done.scrollHeight + 2;
    setFolded((now) => readingFolds(listEl.clientHeight, saved, now));
  }, [list, foot, active]);
  // What the sidebar draws can take room from the list: a note that comes, the bin of the hidden.
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    if (!active) return;
    // What holds both keeps its size when the note folds, which changes the list's and the foot's.
    const ends = onResize([list.current?.parentElement], measure);
    // One of the other notes can change by itself. Then the fold comes a frame later.
    const notes = new ResizeObserver(measure);
    if (foot.current) notes.observe(foot.current);
    return () => {
      ends();
      notes.disconnect();
    };
  }, [list, foot, active, measure]);
  return folded;
}

/** How far in from its top and its end the list fades at most. */
const FADES = { above: 20, below: 20 };

export const Rail = memo(function Rail(props: RailProps): ReactElement {
  const { view, onView, rediscover } = props;
  const listRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  const folded = useFoldedReading(listRef, footRef, Boolean(props.reading));
  const { boards, sort, naming, onRowMenu } = props;
  const listed = boards.length > BOARDS_MOST + 1 ? boards.slice(0, BOARDS_MOST) : boards;
  const searches = sort ? [] : railSearches(props.searches, searchOf(view));
  const places = useMemo(() => placesOfTwins(props.collections), [props.collections]);
  useFades(listRef, FADES);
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
    <SidebarRail
      className={
        props.over === null
          ? "sq-shell-rail"
          : `sq-shell-rail sq-shell-rail-over sq-shell-rail-${props.over}`
      }
    >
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
            {rediscover.row ? (
              <RailLink
                href="#rediscover"
                icon={<Icon icon={GalleryVerticalEnd} />}
                current={rediscover.on}
                onNavigate={rediscover.open}
              >
                Rediscover
              </RailLink>
            ) : null}
          </div>
          {props.collections.length > 0 ? (
            <>
              {sort ? (
                <RailSection title="Add to" />
              ) : (
                <RailSection
                  title="Collections"
                  door={{
                    href: "#collections",
                    current: props.mode === "collections",
                    onOpen: props.onAllCollections,
                  }}
                />
              )}
              <RailNav label={sort ? "Add to" : "Collections"}>
                {railOrder(props.collections).map((c, i) => {
                  const id = collectionView(c.id);
                  const mark = props.marks?.get(c.id);
                  const saves = props.savesTo === c.id && !sort;
                  const place = places.get(c.id);
                  const called =
                    mark || saves ? (
                      <>
                        <span className="sq-shell-rail-name">
                          <CutName name={fullName(c)} />
                        </span>
                        {saves ? (
                          <span className="sq-shell-rail-saves" role="img" aria-label={SAVES_HERE}>
                            <Icon icon={Inbox} size={14} />
                          </span>
                        ) : null}
                        {mark ? (
                          <span
                            className="sq-shell-rail-dot"
                            role="img"
                            aria-label={collectionDot(mark.clientName, mark.working)}
                            data-working={mark.working ? "" : undefined}
                          />
                        ) : null}
                      </>
                    ) : (
                      <CutName name={fullName(c)} />
                    );
                  const name = place ? (
                    <>
                      {called}
                      <span className="sq-visually-hidden">, {place}</span>
                    </>
                  ) : (
                    called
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
                  if (naming?.id === c.id) {
                    return (
                      <RailNaming key={c.id} icon={icon} depth={c.parentId ? 1 : 0}>
                        {naming.field}
                      </RailNaming>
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
                      onMenu={(anchor) => onRowMenu(c, anchor)}
                      menuOpen={props.menuOf === c.id}
                      data-drop={id}
                    >
                      {name}
                    </RailLink>
                  );
                })}
              </RailNav>
            </>
          ) : null}
          {/* A search takes nothing in while the Inbox is sorted: it fills itself. */}
          {searches.length > 0 ? (
            <>
              <RailSection
                title="Searches"
                // Their shelves stand on the Collections page, which has the other heading.
                door={{ href: "#searches", current: false, onOpen: props.onAllSearches }}
              />
              <RailNav label="Searches">
                {searches.map((s) => {
                  const id = searchView(s.id);
                  return naming?.id === s.id ? (
                    <RailNaming key={s.id} icon={<SearchMark id={s.id} />}>
                      {naming.field}
                    </RailNaming>
                  ) : (
                    <RailLink
                      key={s.id}
                      href={`#${id}`}
                      icon={<SearchMark id={s.id} />}
                      current={view === id && !rediscover.on}
                      onNavigate={() => onView(id)}
                      data-drop={id}
                      refuses={given(s) === null}
                      onMenu={(anchor) => onRowMenu(s, anchor)}
                      menuOpen={props.menuOf === s.id}
                    >
                      {fullName(s)}
                    </RailLink>
                  );
                })}
                {searches.length < props.searches.length ? (
                  <RailLink
                    href="#searches"
                    icon={<Icon icon={Ellipsis} />}
                    onNavigate={props.onAllSearches}
                  >
                    All Searches
                  </RailLink>
                ) : null}
              </RailNav>
            </>
          ) : null}
          {boards.length > 0 ? (
            <>
              <RailSection
                title="Boards"
                door={{
                  href: "#boards",
                  current: props.mode === "boards",
                  onOpen: props.onAllBoards,
                }}
              />
              <RailNav label="Boards">
                {listed.map((b) =>
                  naming?.id === b.id ? (
                    <RailNaming key={b.id} icon={<BoardMark board={b} />}>
                      {naming.field}
                    </RailNaming>
                  ) : (
                    <RailLink
                      key={b.id}
                      href={`#board:${b.id}`}
                      icon={<BoardMark board={b} />}
                      onNavigate={() => props.onBoard(b.id)}
                      onMenu={(anchor) => onRowMenu(b, anchor)}
                      menuOpen={props.menuOf === b.id}
                      // Saves dragged here are put on it.
                      data-drop={`board:${b.id}`}
                    >
                      {fullName(b)}
                    </RailLink>
                  ),
                )}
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
          {/* The note that passes sits above the one that stays: it never moves one already there. */}
          {props.reading ? <ReadingNote reading={props.reading} folded={folded} /> : null}
          {props.onLeaveSamples ? <SampleNote onLeave={props.onLeaveSamples} /> : null}
          {props.staying}
          {FOOT_VIEWS.filter((v) => v.id !== "hidden" || props.hiddenBin).map(row)}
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
