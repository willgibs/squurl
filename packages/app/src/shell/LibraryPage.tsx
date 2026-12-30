import type { Collection, Item, ItemID, KeptSearch } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  batchOf,
  changeOf,
  type FoundWords,
  type LibrarySnapshot,
  type LibraryStore,
  likeEnd,
  pictureOf,
  unreadColor,
} from "@squurl/data";
import { AgentMark, Button, Icon, once } from "@squurl/ui";
import { FileQuestion } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { fullName } from "../collections/names.ts";
import type { MenuAnchor } from "../collections/Shelf.tsx";
import type { Shelves } from "../collections/shelves.ts";
import { stillMotion } from "../collections/stillMotion.ts";
import { type GridHandle, MasonryGrid } from "../grid/index.ts";
import { usePart } from "../lazy.ts";
import type { VisitsBoard } from "../links/board.ts";
import { playsOf } from "../plays.ts";
import { onResize } from "../resize.ts";
import type { KeptSearches } from "../searches/useKeptSearches.ts";
import { SORT_LABEL } from "../sort/words.ts";
import type { ChangePage } from "./ActivityHead.tsx";
import type { CollectionLineView } from "./CollectionMark.tsx";
import { cardWordsOf, noteHeightOf, PAGE_RULE, plainHeight } from "./cardWords.tsx";
import { type GridStatus, waitingForRows } from "./firstFrame.ts";
import { whichEmpty } from "./firstLaunch.ts";
import { GAP, HEAD_ROOM, LINED_TOP, PAD, PAD_TOP } from "./gridRoom.ts";
import { spoken, spokenLabel } from "./labels.ts";
import type { MediaOf } from "./media.ts";
import {
  daysLeft,
  errorText,
  missingLabel,
  plural,
  TRASH_BOARDS_LINE,
  TRASH_LINE,
  trashedByLine,
} from "./messages.ts";
import { findPart, runsPart, smallPart } from "./parts.ts";
import {
  EmptyState,
  ErrorState,
  type ErrorStateProps,
  LoadingState,
  NoKindResults,
  NoResults,
  ViewLine,
} from "./States.tsx";
import { isGone } from "./searchChip.tsx";
import { runWords, saidAfterName, siteWords } from "./source.ts";
import type { DragOut } from "./useDragOut.ts";
import { useFoundSaid } from "./useFoundSaid.ts";
import type { LibraryRows } from "./useLibraryRows.ts";
import type { LibraryView } from "./useLibraryView.ts";
import type { FileCheck } from "./useMissingFiles.ts";
import { usePictureCaptions } from "./usePictureCaptions.tsx";
import { NO_SEARCH } from "./useSearchConditions.tsx";
import type { GridSelection } from "./useSelection.ts";
import {
  type CardSize,
  collectionOf,
  collectionView,
  columnsFor,
  type FixedView,
  type Mode,
  noKindsTitle,
  placeName,
  tagOf,
  viewLine,
} from "./views.ts";

const GRID_OPTIONS = { gap: GAP, padding: PAD, paddingTop: PAD_TOP };
const LINED_GRID_OPTIONS = { ...GRID_OPTIONS, paddingTop: LINED_TOP };

/** The missing glyph in a missing file's mark. */
const MISSING_MARK = <Icon icon={FileQuestion} size={14} />;
/** A trashed card's hover caption: its days left, after a clock. */
export const pagesOf = (item: Item): string | null =>
  item.pageCount && item.pageCount > 1 ? plural(item.pageCount, "page") : null;
const trashCaption = (item: Item): string | null => daysLeft(item.trashedAt, Date.now());
/** Over the days, the agent that moved it there, after the agents' icon. */
const trashedByOf = (item: Item): string | null => trashedByLine(item.trashedBy);
const AGENT = <AgentMark size={12} />;
const CLOCK = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);

/** The search or the View menu's kinds leave some of the view out; `of` chips do not count. */
export function narrowed({ search }: LibraryView, of = 0): boolean {
  return !!search.text || search.kinds.length > 0 || search.chips.length > of;
}

/** The library is empty and nothing is searched: the start shows (useStart.tsx). */
export function isStart(view: LibraryView, { state, total }: GridStatus): boolean {
  return (
    view.mode === "library" &&
    view.view === "all" &&
    state !== "loading" &&
    total === 0 &&
    !narrowed(view)
  );
}

/** The columns that fit the page at a card size; measured again when the page does. */
export function useColumns(
  area: RefObject<HTMLElement | null>,
  size: CardSize,
  mode: Mode,
): number {
  const [columns, setColumns] = useState(4);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again as the mode changes.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    return onResize([el], () => setColumns(columnsIn(el, size)));
  }, [area, size, mode]);
  return columns;
}

const columnsIn = (area: HTMLElement, size: CardSize) =>
  columnsFor(area.clientWidth - PAD * 2, size, GAP);

export interface LibraryPageProps {
  /** What stands after the last card of a library that is nearly empty. */
  firstDays: ReactNode;
  client: CoreClient;
  /** Says what changed, here or elsewhere. */
  store: LibraryStore | null;
  snap: LibrarySnapshot | null;
  view: LibraryView;
  rows: LibraryRows;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  /** The page's own element, which the lines over the grid find it by. */
  area: RefObject<HTMLElement | null>;
  /** A new number is a new grid, at its top. */
  generation: number;
  columns: number;
  size: CardSize;
  pageRetryMs: number | undefined;
  mediaOf: MediaOf;
  files: FileCheck;
  selection: GridSelection;
  /** The links whose pages are visited for a picture. */
  visits: VisitsBoard;
  /** The collection that shows, or null; and all of them, for those inside it. */
  collection: Collection | null;
  collections: readonly Collection[];
  /** Those out of sight; what the Hidden view shows of them, on top; and what brings one back. */
  hidden: readonly Collection[];
  shelves: Shelves | null;
  onUnhide(c: Collection): void;
  /** The kept search that shows, and what is done with it. */
  kept: KeptSearches;
  /** Opens the menu of the collection or the kept search that shows. */
  onMenu(of: KeptSearch | Collection, from: MenuAnchor): void;
  /** The collection that new items go to, and what ends that. */
  savesTo: Collection | null;
  onSavesEnd(): void;
  /** What an agent just did in the collection that shows, or null. */
  agentLine: CollectionLineView | null;
  /** What the page of a line of Activity does. */
  change: ChangePage;
  /** The error that shows in place of the grid's saves, and what can be done about it. */
  problem: Omit<ErrorStateProps, "message"> & { error: unknown; message?: string };
  /** How many saves the Trash holds. */
  trashCount: number;
  /** The boards there, which stand over its items in one row; null when there are none. */
  trashedBoards: ReactNode | null;
  /** What the Trash's line says while a long deletion is under way; the action goes meanwhile. */
  deleting: string | undefined;
  onEmptyTrash(from: HTMLElement): void;
  onLoaded(): void;
  onOpen(id: ItemID): void;
  /** Hands over what says the words a save was found by. */
  onFoundOn(foundOn: (id: ItemID) => FoundWords | undefined): void;
  onDragStart: DragOut["onStart"];
  /** Sorts the Inbox, one save at a time. */
  onSort(): void;
  /** Saves the picture that the search asks about. */
  onSaveAsked(): void;
  /** What an Inbox that is empty offers, where there is something to see. */
  onRediscover: (() => void) | undefined;
  announce(text: string): void;
}

/** The library's page: the view's line, its grid, and what shows where there is nothing to draw. */
export function LibraryPage(p: LibraryPageProps): ReactElement {
  const { view: at, rows, grid, area, size, mediaOf, files, collection, agentLine } = p;
  const { view, search } = at;
  const { status, likeAnswer } = rows;
  const { error, ...remedies } = p.problem;
  const inTrash = view === "trash";
  const words = at.query?.filter.text ?? "";
  // A text search may show a picture-text chip at rest, and the Trash its captions, on a card.
  const captioned = inTrash || words !== "";
  const notes = usePictureCaptions(p.client, words, p.store);

  // The card size goes with the address: a host may serve Large a larger file (the samples).
  const imageOf = useCallback((r: Item) => mediaOf(r, "card", size), [mediaOf, size]);
  const plays = useCallback((r: Item) => playsOf(r, mediaOf), [mediaOf]);
  const { missing } = files;
  const { onFoundOn } = p;
  useEffect(() => {
    onFoundOn(notes.foundOn);
    return () => onFoundOn(() => undefined);
  }, [onFoundOn, notes.foundOn]);
  const isMissing = useCallback((id: ItemID) => missing.has(id), [missing]);
  const labelOf = useCallback(
    (r: Item, id: ItemID, count: number) => {
      if (count > 1) return runWords(count, siteWords(r));
      // `aboutOf` says the rest of a long one, where it says anything.
      const name = captioned ? spokenLabel(r) : spoken(r).name;
      return missing.has(id) ? missingLabel(name) : name;
    },
    [missing, captioned],
  );
  const { waiting } = useSyncExternalStore(p.visits.subscribe, p.visits.get);
  // A save without a picture shows its own words, laid out for the card size.
  const wordsOf = useCallback(
    (r: Item) => cardWordsOf(r, size, missing.has(r.id), waiting.has(r.id)),
    [size, missing, waiting],
  );
  // A card's picture failed: its file may have gone since it was asked about. The card shows its
  // mark as soon as the core says so, with no check of every file at launch.
  const onImageFailed = (id: ItemID) => {
    const rec = grid.current?.controller.records?.get(id);
    if (rec) files.files()?.failed([rec]);
  };

  const { trashedBoards } = p;
  const withBoards = inTrash && trashedBoards !== null;
  const withHidden = view === "hidden" && p.hidden.length > 0 && !narrowed(at);
  const deleting = inTrash ? p.deleting : undefined;
  const { closest } = rows;
  const closestLine = usePart(smallPart, closest !== null)?.closestLine;
  const here = view !== "all" || search.kinds.length > 0 || search.chips.length > 0;
  // A picture that is not saved is asked about: what was found has a line of its own from the start,
  // so that the cards do not move under it, and its words with the answer.
  const asked = pictureOf(search.chips) !== null;
  const foundLine = usePart(findPart, asked)?.foundLine;
  const found = asked ? (foundLine?.(likeAnswer, narrowed(at, 1)) ?? null) : null;
  const nearLine =
    closest && closestLine ? closestLine(closest, here) : asked ? (found ?? "\u00a0") : null;
  useFoundSaid({
    view: at,
    rows,
    near: asked ? found : nearLine,
    waits: (closest !== null && !closestLine) || (asked && !(foundLine && likeAnswer)),
    announce: p.announce,
  });
  const loaded = useRef(false);
  if (rows.answered) loaded.current = true;
  const ownLine = withBoards ? TRASH_BOARDS_LINE : inTrash ? TRASH_LINE : viewLine(view);
  const line = nearLine ?? ownLine;
  // The Trash's line shows once its items have loaded, never in the empty Trash; Empty Trash… is
  // there whenever the Trash holds anything (also while searching or showing some kinds).
  const lineShown =
    !inTrash ||
    (status.state === "ready" && !error && (status.total > 0 || withBoards || narrowed(at)));
  // The end of a "More Like This" grid, with how many pictures are still to be read, if any.
  const reading = p.snap?.reading ? p.snap.reading.total - p.snap.reading.done : null;
  const likeLine =
    at.like && likeAnswer && status.state === "ready" && !error
      ? likeEnd(likeAnswer.asked, likeAnswer.got, likeAnswer.state, reading)
      : null;
  // What comes closest has an order of its own.
  const byColor = at.query?.sort === "by_color" && !closest;
  const LikeEndLine = usePart(smallPart, likeLine !== null)?.LikeEndLine;
  const ColorStrip = usePart(smallPart, byColor)?.ColorStrip;
  const kept = p.kept.shown;
  // A line of Activity whose items show is the head of its page, where nothing else has one.
  const change = collection || kept ? null : changeOf(search.chips);
  const further = search.text !== "" || search.kinds.length > 0 || search.chips.length > 1;
  const headed =
    collection !== null || kept !== null || withBoards || withHidden || change !== null;
  const Heads = usePart(smallPart, headed);
  // A collection's name, and the line under it, take the room they measure; so do the boards in
  // the Trash.
  const [headRoom, setHeadRoom] = useState(HEAD_ROOM);
  // An opened stack is inside the page it lay on: the same grid, with its own name over it.
  const { opened, close, takeApart } = rows.stacks;
  const RunHead = usePart(runsPart, opened !== null)?.RunHead;
  const [runRoom, setRunRoom] = useState(HEAD_ROOM);
  const { announce } = p;
  const openedCount = opened?.ids.length ?? 0;
  const openedApp = opened?.app;
  const wasOpen = useRef(false);
  useEffect(() => {
    const isOpen = openedCount > 0;
    if (isOpen && !wasOpen.current) announce(runWords(openedCount, openedApp));
    wasOpen.current = isOpen;
  }, [openedCount, openedApp, announce]);
  const options = {
    ...(line ? LINED_GRID_OPTIONS : GRID_OPTIONS),
    ...(headed ? { paddingTop: headRoom } : opened ? { paddingTop: runRoom } : {}),
    ...(p.pageRetryMs === undefined ? {} : { pageRetryMs: p.pageRetryMs }),
  };

  // A new grid for each swap of the samples. All else goes on in the one there is: its cards make room
  // for a name or a line over them, and travel to where they are in the view gone to.
  const over = headed ? "headed" : line ? "lined" : "plain";
  const gridKey = String(p.generation);
  // It is read once the cards that stood in its place have gone.
  const stood = useRef(over);
  useLayoutEffect(() => {
    const comes = stood.current === "plain" && over !== "plain";
    stood.current = over;
    if (!comes || stillMotion()) return;
    area.current
      ?.querySelector(".sq-shell-head, .sq-shell-view-line")
      ?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], 180);
  }, [over, area]);
  // What it asks for is deleted, a tag or a picture: nothing is found, or the core refuses to look.
  const gone = kept ? search.chips.find((c) => isGone(c, p.kept.gone)) : undefined;
  // The Inbox says that new items do not come to it.
  const elsewhere = view === "inbox" ? p.savesTo : null;
  const SavesElsewhere = usePart(smallPart, elsewhere !== null)?.SavesElsewhere;
  const says = deleting ? (
    <span className="sq-shell-deleting">{deleting}</span>
  ) : nearLine ? (
    nearLine
  ) : elsewhere && SavesElsewhere ? (
    <SavesElsewhere
      c={elsewhere}
      isHidden={p.hidden.some((x) => x.id === elsewhere.id)}
      onOpen={() => {
        at.go({ view: collectionView(elsewhere.id) });
        requestAnimationFrame(() => grid.current?.focus());
      }}
      onEnd={p.onSavesEnd}
    />
  ) : (
    line
  );
  const saveIt =
    found && likeAnswer && !likeAnswer.same ? (
      <Button variant="neutral" size="sm" onClick={once(p.onSaveAsked)}>
        Save Picture
      </Button>
    ) : undefined;
  const isOut = (c: Collection) => p.hidden.some((x) => x.id === c.id);
  const openCollection = (c: Collection) => {
    at.go({ view: collectionView(c.id) });
    // The link pressed goes with the page it was on.
    requestAnimationFrame(() => grid.current?.focus());
  };
  const emptyTrash = deleting ? undefined : (
    <Button variant="neutral" size="sm" onClick={(e) => p.onEmptyTrash(e.currentTarget)}>
      Empty Trash…
    </Button>
  );

  return (
    <>
      {/* Before the grid, so a screen reader meets the line before the cards it describes. */}
      {headed && !Heads ? null : opened ? (
        RunHead && (
          <RunHead
            run={opened}
            grid={grid}
            area={area}
            onRoom={setRunRoom}
            onBack={close}
            onTakeApart={() => takeApart()}
          />
        )
      ) : collection && Heads ? (
        <Heads.CollectionHead
          key={collection.id}
          c={collection}
          collections={isOut(collection) ? [...p.collections, ...p.hidden] : p.collections}
          total={status.state === "ready" && !error ? status.total : null}
          narrowed={narrowed(at)}
          onOpen={openCollection}
          hidden={
            isOut(collection)
              ? {
                  onUnhide: collection.hiddenAt ? () => p.onUnhide(collection) : undefined,
                  onUp: () => {
                    at.go({ view: "hidden" });
                    requestAnimationFrame(() => grid.current?.focus());
                  },
                }
              : undefined
          }
          area={area}
          onRoom={setHeadRoom}
          onMenu={(from) => p.onMenu(collection, from)}
          onSavesEnd={p.savesTo?.id === collection.id ? p.onSavesEnd : undefined}
        >
          {nearLine ? (
            <>
              {says}
              {saveIt}
            </>
          ) : agentLine ? (
            <Heads.CollectionLineContent
              line={agentLine}
              only={
                agentLine.batch !== undefined && batchOf(search.chips) === agentLine.batch.batchId
              }
              onShowOnly={search.add}
            />
          ) : null}
        </Heads.CollectionHead>
      ) : withHidden && Heads ? (
        <Heads.HiddenHead
          collections={p.collections}
          hidden={p.hidden}
          searches={p.snap?.searches ?? []}
          shelves={p.shelves}
          hiddenCount={p.snap?.info?.hiddenCount}
          area={area}
          onRoom={setHeadRoom}
          onOpen={openCollection}
          onMenu={p.onMenu}
        />
      ) : change && Heads ? (
        <Heads.ActivityHead
          key={change.row}
          c={change}
          page={p.change}
          view={view}
          total={status.state === "ready" && !error ? status.total : null}
          narrowed={further}
          area={area}
          onRoom={setHeadRoom}
        />
      ) : kept && Heads ? (
        <Heads.SearchHead
          key={kept.id}
          kept={kept}
          // Of pictures like one there are always the nearest fifty: that says nothing of the search.
          total={status.state === "ready" && !error && !at.like && !closest ? status.total : null}
          changed={p.kept.changed}
          naming={p.kept.naming}
          onNamed={(name, left) => {
            p.kept.onNamed(name);
            if (!left) requestAnimationFrame(() => grid.current?.focus());
          }}
          onKeepChange={p.kept.onKeepChange}
          onPutBack={p.kept.onPutBack}
          onMenu={(from) => p.onMenu(kept, from)}
          says={nearLine ? says : null}
          area={area}
          onRoom={setHeadRoom}
        />
      ) : line && lineShown && withBoards && Heads ? (
        <Heads.TrashHead area={area} onRoom={setHeadRoom} line={says} action={emptyTrash}>
          {trashedBoards}
        </Heads.TrashHead>
      ) : line && lineShown ? (
        <ViewLine
          key={view}
          text={says}
          area={area}
          action={
            asked ? (
              saveIt
            ) : inTrash && p.trashCount > 0 ? (
              emptyTrash
            ) : view === "inbox" && status.total > 0 && !narrowed(at) ? (
              <Button variant="neutral" size="sm" onClick={once(p.onSort)}>
                {SORT_LABEL}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      <MasonryGrid<ItemID, Item>
        key={gridKey}
        ref={grid}
        className="sq-shell-grid"
        source={rows.source}
        columns={p.columns}
        columnsNow={() => (p.area.current ? columnsIn(p.area.current, size) : p.columns)}
        options={options}
        under={over}
        imageOf={imageOf}
        labelOf={labelOf}
        wordsOf={wordsOf}
        onImageFailed={onImageFailed}
        missingOf={missing.size > 0 ? isMissing : undefined}
        missingIcon={MISSING_MARK}
        plainHeight={plainHeight(size, captioned)}
        textHeight={noteHeightOf(size, captioned)}
        pageRule={PAGE_RULE[size]}
        {...(inTrash
          ? {
              captionOf: trashCaption,
              captionIcon: CLOCK,
              captionLeadOf: trashedByOf,
              captionLeadIcon: AGENT,
            }
          : {})}
        noteOf={notes.noteOf}
        // After its name a card found by its picture's words says where they stand, and nothing else
        // does then, or a site would sound like the reason a card was found.
        aboutOf={captioned ? undefined : saidAfterName}
        pagesOf={pagesOf}
        playsOf={plays}
        onVisibleIds={notes.onVisibleIds}
        aria-label={collectionOf(view) ? "Collection" : "Library"}
        onProgress={rows.onProgress}
        onLoaded={p.onLoaded}
        onError={rows.onError}
        onSelectionChange={p.selection.onChange}
        onOpen={p.onOpen}
        // Dragging is offered in every view but the Trash (an item is restored first).
        {...(inTrash ? {} : { onItemDragStart: p.onDragStart })}
      />
      {byColor && ColorStrip ? (
        <ColorStrip key={`strip:${gridKey}`} client={p.client} store={p.store} grid={grid} />
      ) : null}
      {p.firstDays}
      {likeLine && LikeEndLine ? (
        <LikeEndLine end={likeLine} area={area} onMore={at.setLikeLimit} />
      ) : null}
      {kept?.newer && Heads ? (
        <Heads.NewerSearch
          // What can be read of it goes on as a search in the library, and the kept one stays.
          onLeaveOut={
            search.words.trim() || search.chips.length > 0 || search.kinds.length > 0
              ? () => {
                  at.become("all");
                  requestAnimationFrame(() => grid.current?.focus());
                }
              : undefined
          }
        />
      ) : gone && kept && Heads ? (
        <Heads.GoneCondition
          kept={kept}
          onLeaveOut={() => {
            search.remove(gone);
            requestAnimationFrame(() => grid.current?.focus());
          }}
        />
      ) : change &&
        !further &&
        Heads &&
        !error &&
        status.state === "ready" &&
        status.total === 0 ? (
        <Heads.NoneLeft onBack={() => p.change.onBack(change.row)} />
      ) : error ? (
        <ErrorState message={errorText(error)} {...remedies} />
      ) : waitingForRows(status) ? (
        // Nothing answers before the library has opened, not even where it is.
        <LoadingState
          silent={loaded.current}
          opening={!loaded.current && (p.snap?.status ?? "loading") === "loading"}
        />
      ) : status.state !== "loading" && status.total === 0 && kept && !p.kept.changed ? (
        // Pictures are still being read: the line at the end stands alone, as in any search.
        Heads && likeAnswer?.state !== "pending" && <Heads.NothingYet />
      ) : status.state !== "loading" && status.total === 0 && !withBoards && !withHidden ? (
        <Nothing
          view={at}
          rows={rows}
          grid={grid}
          collection={collection}
          onRediscover={p.onRediscover}
        />
      ) : null}
    </>
  );
}

/** What shows in place of the cards where the view holds none, with the way out of a search. */
function Nothing({
  view: at,
  rows,
  grid,
  collection,
  onRediscover,
}: Pick<LibraryPageProps, "view" | "rows" | "grid" | "collection"> & {
  /** Absent where the library holds nothing. */
  onRediscover: (() => void) | undefined;
}): ReactElement | null {
  const { view, search, go } = at;
  const { text, kinds, chips } = search;
  // The picture is still being read: no rows yet is not "No results". The line at the end stands
  // alone, and the rows are asked again once it has been read.
  if (at.like && rows.likeAnswer?.state === "pending") return null;
  // The change, then the focus on the grid that replaces the button.
  const thenGrid = (change: () => void) => () => {
    change();
    requestAnimationFrame(() => grid.current?.focus());
  };
  const allKinds = thenGrid(() => search.setKinds([]));
  switch (whichEmpty({ searching: !!text || chips.length > 0, kinds: kinds.length > 0 })) {
    case "no-results":
      return (
        <NoResults
          text={text}
          unreadColor={unreadColor(text, search.props.catalog)}
          // The kinds keep their own way out.
          onClear={() => go({ search: { ...NO_SEARCH, kinds } })}
          onShowAllKinds={kinds.length > 0 ? allKinds : undefined}
        />
      );
    case "no-kinds":
      return (
        <NoKindResults
          title={noKindsTitle(kinds, placeName(view, fullName(collection ?? { name: "" })))}
          onShowAll={allKinds}
          onSearchLibrary={
            view === "all" || tagOf(view) ? undefined : thenGrid(() => go({ view: "all" }))
          }
        />
      );
    case "empty": {
      const kind = collectionOf(view) ? "collection" : tagOf(view) ? "tag" : (view as FixedView);
      // An empty library shows the start (useStart.tsx), over this page.
      return kind === "all" ? null : <EmptyState view={kind} onRediscover={onRediscover} />;
    }
  }
}
