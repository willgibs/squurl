// The window: its layout, and how its parts reach each other. Each part owns its own state and says
// what it gives the others:
//
//   useLibraryView    where the window is and what it asks for; everything that moves it calls `go`
//   useLibraryRows    what the core answers to that, and the changes that reach it
//   useStart          what an empty library shows, and how it gives way to the first saves
//   useReveal         showing saves where they are, going there first when they are elsewhere
//   useStage          the save shown large, and the verbs that open, step and close it
//   useRediscover     a few old saves a day, over whatever was there
//   usePlay           what the grid shows, one after another over the window
//   useUndoLog        every toast, and the session's changes behind Undo
//   useSelection, useItemActions, useTrash, useFileCommands    what is selected, what is done to it
//   useBoards         every board, and the one that is open over the window
//   useIntake, useDragOut    saves coming in from outside, and dragged from the grid
//   useShellKeys      the window's keys
//   useShelfFlight    the pictures' way between a shelf and its collection's page
//
// A new mode is a row in MODES (views.ts) and its page here. A page that takes the whole window is
// drawn over the rest while useWholeWindow keeps what is behind it still, and has its keys asked
// for first in useShellKeys. Another way of showing one save at a time opens the stage on its own
// `Way` (useStage.ts), and what stands around the save is the StageLayer's children.
import type {
  BoardID,
  Collection,
  CollectionID,
  Item,
  ItemID,
  ItemKind,
  KeptSearch,
  NodeID,
  RGB24,
} from "@squurl/api/types";
import type { BoardView } from "@squurl/canvas";
import { setPageZoom } from "@squurl/canvas/density";
import type { CoreClient } from "@squurl/core-client";
import {
  type ChangeCondition,
  type Condition,
  type FoundWords,
  isSearchID,
  type LibraryStoreOptions,
  type ShelfID,
} from "@squurl/data";
import {
  closeMenus,
  createToastManager,
  type SettingsPage,
  ToastProvider,
  watchBars,
} from "@squurl/ui";
import {
  type CSSProperties,
  type ReactElement,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { BoardPanel } from "../boards/BoardLibrary.tsx";
import { BoardMarksContext } from "../boards/BoardMark.tsx";
import { useFocusBack } from "../boards/focusBack.ts";
import { leftAt, lookAgain } from "../boards/lookedAt.ts";
import { fromCards, useBoards } from "../boards/useBoards.ts";
import { CollectionPicturesContext, useKeptPicks } from "../collections/CollectionPicture.tsx";
import { type ItemMenuActions, useCardMenu, useCollections } from "../collections/index.ts";
import { displayName } from "../collections/names.ts";
import type { GridHandle } from "../grid/index.ts";
import { browserHost, connectHost, type FirstScreen, type HostServices } from "../host.ts";
import { usePart, usePreload } from "../lazy.ts";
import { usePictures } from "../links/usePictures.ts";
import type { MenuItemTurn } from "../menuBar.ts";
import type { InTheWay } from "../moves/words.ts";
import type { Place } from "../palette/here.ts";
import { ShellPalette } from "../palette/index.tsx";
import { useRecent } from "../palette/recent.ts";
import { type PaletteCommand, paletteCommands, usePaletteCommands } from "../palette/registry.ts";
import type { LeftAt } from "../place/leftAt.ts";
import { isAway, type WhereItIs } from "../place/usePlace.ts";
import { PREFERENCES, usePreference } from "../preferences.ts";
import { useRediscover } from "../rediscover/useRediscover.ts";
import { useKeptSearches } from "../searches/useKeptSearches.ts";
import { useSearchPictures } from "../searches/useSearchPictures.ts";
import { useSort } from "../sort/useSort.ts";
import type { WallHandle } from "../wall/KeepAsPicture.tsx";
import type { ChangePage } from "./ActivityHead.tsx";
import { BoardAgents } from "./AgentAtWork.tsx";
import type { AgentsPanelProps } from "./AgentsPanel.tsx";
import { type AgentsAtWorkOptions, useAgentsAtWork } from "./AgentsPopover.tsx";
import { useAnnouncer } from "./Announcer.tsx";
import { afterActs, doWith, onLost } from "./acts.ts";
import { useAppearance } from "./appearance.ts";
import { useCollectionMarks } from "./CollectionMark.tsx";
import { onlyWordsAreChosen } from "./choosing.ts";
import { firstScreen, useFirstFrame } from "./firstFrame.ts";
import { focusIsFree } from "./focus.ts";
import type { FocusKeeper } from "./focusKept.ts";
import { focusGridAfter } from "./gridFocus.ts";
import { useEvent, useLibrary } from "./hooks.ts";
import { useHostChoice } from "./hostChoice.ts";
import { pictureRoom } from "./inspectorPlace.ts";
import { isTextField } from "./keys.ts";
import { LibraryPage, narrowed, useColumns } from "./LibraryPage.tsx";
import { itemLabel, tagName } from "./labels.ts";
import { useLifted, useMedia, usePageMedia } from "./media.ts";
import { AT_ONCE, errorText, foundWords } from "./messages.ts";
import { usePairingStore } from "./pairingStore.ts";
import {
  afterPart,
  awayPart,
  boardPart,
  chosenPart,
  comparePart,
  doingPart,
  everythingPart,
  filePart,
  linksPart,
  movesPart,
  openAnotherPart,
  otherLibrariesPart,
  pairingPromptPart,
  playPart,
  rediscoverPart,
  SHELL_PARTS,
  settingsPart,
  smallPart,
  sortPart,
  stagePart,
} from "./parts.ts";
import { Rail } from "./Rail.tsx";
import { RailToggle } from "./RailToggle.tsx";
import { useReadingNote } from "./ReadingNote.tsx";
import type { BarAction } from "./SelectionBar.tsx";
import type { SettingsProps } from "./Settings.tsx";
import { SettingsPart } from "./SettingsPart.tsx";
import { ShellToolbar } from "./ShellToolbar.tsx";
import { ErrorState, LoadingState, PageComing } from "./States.tsx";
import { showItemView } from "./show-item.ts";
import { textSizesFor } from "./textSizes.ts";
import type { UpdateNoteView } from "./updateNote.ts";
import { useUpdateState } from "./updates.ts";
import { useAnyAppOffer } from "./useAnyAppOffer.ts";
import { useAppPlace } from "./useAppPlace.ts";
import { useCompare } from "./useCompare.ts";
import { useDragOut } from "./useDragOut.ts";
import { EVERYTHING_MOST, everythingDraws, useEverything } from "./useEverything.ts";
import { useFileCommands } from "./useFileCommands.ts";
import { useFirstDays } from "./useFirstDays.tsx";
import { useHasPosts } from "./useHasPosts.ts";
import { useInputKind } from "./useInputKind.ts";
import { useInspectorPlace } from "./useInspectorPlace.ts";
import { type BoardIntake, type Given, IntakeLayer, useIntake } from "./useIntake.tsx";
import { useItemActions } from "./useItemActions.ts";
import { useLibraryFailure } from "./useLibraryFailure.ts";
import { useLibraryRows } from "./useLibraryRows.ts";
import { useLibraryView } from "./useLibraryView.ts";
import { useLikeChip } from "./useLikeChip.ts";
import { useMended } from "./useMended.ts";
import { useFileCheck } from "./useMissingFiles.ts";
import { usePlay } from "./usePlay.ts";
import { useRail } from "./useRail.ts";
import { useReveal } from "./useReveal.ts";
import { useRowMenu } from "./useRowMenu.tsx";
import { samplesHost, useRealCounts, useSampleLibrary } from "./useSampleLibrary.ts";
import { useSaveEdits } from "./useSaveEdits.ts";
import { NO_SEARCH, type SearchClockOptions, viewSearch } from "./useSearchConditions.tsx";
import { useSelection } from "./useSelection.ts";
import { useSettingsControls } from "./useSettingsControls.ts";
import { useShelfFlight } from "./useShelfFlight.ts";
import { useShellKeys } from "./useShellKeys.ts";
import { useStage } from "./useStage.ts";
import { useStart } from "./useStart.tsx";
import { useToResults } from "./useToResults.ts";
import { useTrash } from "./useTrash.tsx";
import { useUndoLog } from "./useUndoLog.ts";
import { useViewTeller } from "./useViewTeller.ts";
import { useWholeWindow } from "./useWholeWindow.ts";
import type { ViewChoices } from "./ViewMenus.tsx";
import {
  collectionOf,
  collectionView,
  MODES,
  type Mode,
  searchOf,
  searchView,
  tagOf,
  tagView,
  type ViewId,
  WALL_SORTS,
  type WallOrder,
} from "./views.ts";

/** Where the shell starts; for stories, tests and deep links. */
export interface InitialState {
  mode?: Mode;
  view?: ViewId;
  /** A board open over the window. */
  board?: BoardID;
  search?: string;
  /** How far the grid is scrolled, once its view has loaded. */
  scrollTop?: number;
  /** Select the first n items once they are laid out. */
  select?: number;
  /** The kinds the library shows (not remembered between launches); none is every kind. */
  kinds?: ItemKind[];
  /** The search's conditions beside the words, kinds apart. */
  conditions?: Condition[];
  /** The page Settings opens on the first time (default General). */
  settings?: SettingsPage;
}

export interface AppProps {
  client: CoreClient;
  host?: HostServices;
  initial?: InitialState;
  library?: LibraryStoreOptions;
  /** The toolbar's agents button: its clock (stories pin it). */
  agents?: AgentsAtWorkOptions;
  /** The search's clock for its dates (stories pin it). */
  search?: SearchClockOptions;
  /** The grid's first wait before it asks again for a page that failed (stories shorten it). */
  pageRetryMs?: number;
}

export interface ShellProps extends AppProps {
  /** Where the library is; null until that is known. */
  where: WhereItIs | null;
  /** Where the person stood in this library before it went, when it did. */
  left: LeftAt | null;
  /** The window ends, since its library went: where the person stood in it. */
  onLeave(left: LeftAt): void;
  /** One was open in this window before. */
  wasOpen: boolean;
}

/** Test and probe hook: the grid, for scripted checks. Never read by the interface. */
export interface ShellProbe {
  grid: GridHandle<ItemID, Item> | null;
}
declare global {
  interface Window {
    __squurlShell?: ShellProbe;
  }
}

const NO_COLLECTIONS: readonly Collection[] = [];
const NO_SEARCHES: readonly KeptSearch[] = [];
const NO_COMMANDS: readonly PaletteCommand[] = [];
/** The open picture waits so long at most for its place among those like it, ms. */
const LIKE_WAIT_MS = 700;

function placeOf(view: ViewId): "library" | "hidden" | "trash" {
  return view === "trash" ? "trash" : view === "hidden" ? "hidden" : "library";
}

export function Shell({
  client: real,
  host: realHost = browserHost,
  initial: asked,
  library,
  agents: agentOptions,
  search: searchClock,
  pageRetryMs,
  where,
  left,
  onLeave,
  wasOpen,
}: ShellProps): ReactElement {
  // Once: what the window began with.
  const [initial] = useState(left?.start ?? asked);
  const shell = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLElement>(null);
  const grid = useRef<GridHandle<ItemID, Item>>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const focusSearch = useCallback(() => {
    requestAnimationFrame(() => searchField.current?.focus());
  }, []);
  const focusGrid = useCallback(() => grid.current?.focus(), []);

  const toasts = useMemo(() => createToastManager(), []);
  const notice = useCallback((title: string) => void toasts.add({ title }), [toasts]);
  const [announcer, announce] = useAnnouncer();
  useEffect(() => onLost(() => notice("This could not be done. Try again.")), [notice]);

  // ------------------------------------------------------------ the library

  // While the samples show, `client` and `host` are theirs. The person's own library stays open
  // underneath on `real`, which Settings, pairing, the agents and every add keep using.
  const samples = useSampleLibrary(realHost, notice);
  const client = samples.session?.client ?? real;
  const host = useMemo(
    () => (samples.session ? samplesHost(realHost, samples.session) : realHost),
    [realHost, samples.session],
  );
  // Opening an address and copying go through the host where it has commands for them.
  useEffect(() => connectHost(host, notice), [host, notice]);
  const { store, snap } = useLibrary(client, library);
  const collections = snap?.collections ?? NO_COLLECTIONS;
  const hidden = snap?.hidden ?? NO_COLLECTIONS;
  // Those out of sight too, for what the person has open or set: never for a list to choose from.
  const everyCollection = useMemo(
    () => (hidden.length > 0 ? [...collections, ...hidden] : collections),
    [collections, hidden],
  );
  const closed = snap?.status === "error";
  // The library is somewhere else, or on its way: nothing failed.
  const away =
    where && where.place.state !== "open" && where.place.state !== "failed" ? where : null;
  const libraryError = closed && !isAway(snap.error) ? snap.error : null;
  const mediaOf = useMedia(host, store);
  const liftedOf = useLifted(host, store);
  const pageMedia = usePageMedia(host, store);
  const searchPictures = useSearchPictures(client, store, !!snap?.searches.length, searchClock);
  const collectionPictures = useMemo(
    () => ({
      pictures: store?.pictures ?? null,
      searches: searchPictures,
      mediaOf,
    }),
    [store, searchPictures, mediaOf],
  );
  // The samples' marks are theirs for the run alone, like everything in them.
  useKeptPicks(
    store?.pictures ?? null,
    searchPictures,
    samples.session ? undefined : snap?.info?.id,
  );
  // The parts the first screen does not draw are fetched once it is drawn, just after it.
  const [drawn, setDrawn] = useState(false);
  const After = usePart(afterPart, drawn);
  const files = useFileCheck(real, After, realHost.reveal !== undefined, samples.session !== null);
  const openBoard = useRef<BoardID | null>(null);
  const boardNow = useCallback(() => openBoard.current, []);
  const undo = useUndoLog({ toasts, real, shown: client, board: boardNow, announce });
  const { toast } = undo;
  // Drawn again when there is something to undo or redo, or no longer, for the menu bar.
  useSyncExternalStore(undo.onChange, () => `${undo.canUndo()} ${undo.canRedo()}`);
  // Files found again (the same files were added): said once, with no Undo.
  useEffect(() => files.own?.onFound((ids) => toast(foundWords(ids.length))), [files.own, toast]);

  // ------------------------------------------------------ where the window is

  const posts = useHasPosts(client, snap?.info?.itemCount, drawn);
  const at = useLibraryView({
    initial: {
      ...initial,
      search: {
        words: initial?.search ?? "",
        kinds: initial?.kinds ?? [],
        chips: initial?.conditions ?? [],
      },
    },
    snap,
    keepRecents: !samples.session,
    posts,
    focusSearch,
    clock: searchClock,
  });
  const { mode, view, go, search } = at;
  openBoard.current = at.board;
  const rows = useLibraryRows({
    client,
    store,
    grid,
    query: at.query,
    searched: at.searched,
    place: at.view,
    like: at.like,
    files: files.files,
  });
  const toResults = useToResults({ search, rows, grid, field: searchField });
  const flight = useShelfFlight(area, grid);
  const showMode = useCallback(
    (to: Mode) => {
      // Asked for first: the window turns whatever becomes of the flight, which is only for the eye
      // and still finds the old page here.
      const board = openBoard.current;
      go({ mode: to });
      // From a board there is no page in sight that the pictures could travel from.
      if (to === "collections" && !board) flight()?.close();
    },
    [flight, go],
  );
  const showView = useEvent((to: ViewId) => {
    // The Inbox itself, from inside one of its stacks.
    if (to === view) rows.stacks.close();
    go({ view: to });
  });
  // A shelf opens at the picture that was pressed, and the keyboard goes on from there.
  const openShelf = useEvent((id: ShelfID, item?: ItemID) => {
    // Asked for first, so the grid stands where it opens before the flight measures it.
    requestAnimationFrame(() => (item ? grid.current?.startAt(item) : grid.current?.focus()));
    showRow(isSearchID(id) ? searchView(id) : collectionView(id));
    flight()?.open(id);
  });
  const showCollections = useCallback(() => go({ mode: "collections" }), [go]);
  // To the first of the kept searches' shelves.
  const [goToShelf, setGoToShelf] = useState<ShelfID | null>(null);
  const showSearches = useEvent(() => {
    showCollections();
    setGoToShelf(snap?.searches[0]?.id ?? null);
  });
  const inTrash = mode === "library" && view === "trash";
  const openId = collectionOf(view);
  const openCollection = (openId && everyCollection.find((c) => c.id === openId)) || null;
  const isUnseen = openCollection !== null && hidden.includes(openCollection);
  // Deleted or hidden while it shows, a collection gives way to the library, with what was searched for in it.
  const { become } = at;
  const wasShown = useRef<{ id: CollectionID; hidden: boolean } | null>(null);
  const isListed = snap?.status === "ready";
  useEffect(() => {
    const was = wasShown.current?.id === openId ? wasShown.current : null;
    if (openCollection && !(isUnseen && was?.hidden === false))
      wasShown.current = { id: openCollection.id, hidden: isUnseen };
    else if (was && isListed) {
      wasShown.current = null;
      become("all");
    }
  }, [openCollection, isUnseen, openId, isListed, become]);
  const error = libraryError ?? (isAway(rows.error) ? null : rows.error);

  const [size, setSize] = usePreference(PREFERENCES.cardSize);
  const columns = useColumns(area, size, mode);
  const place = useAppPlace(real);
  const settings = useSettingsControls(realHost);
  const { open: openSettings } = settings;
  const partsHere = usePreload(SHELL_PARTS, drawn);
  const AwayPart = usePart(awayPart, away !== null);
  // Something can be chosen as soon as there are cards.
  const Chosen = usePart(chosenPart, drawn);
  const chooseFolders = useRef<(() => void) | undefined>(undefined);
  const start = useStart({
    view: at,
    rows,
    snap,
    error,
    samples,
    client,
    host,
    store,
    mediaOf,
    grid,
    columns,
    size,
    note: !!place,
    drawn: partsHere,
    ways: {
      onBrowser: () => openSettings("browser"),
      onAgents: () => openSettings("agents"),
      onFolder: host.intake?.chooseFolders && (() => chooseFolders.current?.()),
    },
  });

  // ------------------------------------------------- the saves and their stage

  const stage = useStage({
    client,
    store,
    grid,
    mediaOf,
    size,
    files: files.files,
    announce,
  });
  const Stage = usePart(stagePart, drawn);
  const inspector = useInspectorPlace(shell, Stage !== null, stage.id !== null);
  const selected = useRef<() => void>(() => {});
  const selection = useSelection(
    grid,
    client,
    useCallback(() => selected.current(), []),
  );
  const act = useItemActions({ client, items: rows.items, toast });
  const selectedIds = selection.ids;
  const libraryMenu = useCardMenu(grid, mode === "library" && !inTrash);
  const trashMenu = useCardMenu(grid, inTrash);
  const actOnSelection = useCallback(
    async (action: BarAction) => void (await act(action, selectedIds())),
    [act, selectedIds],
  );
  const rediscover = useRediscover({
    store,
    libraryId: snap?.info?.id,
    keep: !samples.session,
    stage,
    mediaOf,
    act,
    inspector,
    visits: at.visits,
    settled: partsHere,
    focusGrid,
    clock: searchClock,
  });
  const RediscoverPart = usePart(rediscoverPart, rediscover.on);
  const fileCommands = useFileCommands({
    host,
    grid,
    selection,
    files,
    inGrid: mode === "library" && stage.id === null && !rediscover.on,
    place: `${mode} ${view}`,
    notice,
  });
  const collectionsPage = useCollections({
    client,
    store,
    toast,
    clock: searchClock,
    showCollections,
  });
  const { startCreate, sort: shelfOrder, setSort: setShelfOrder } = collectionsPage;
  // The saves a new collection is being named for.
  const [newFor, setNewFor] = useState<ItemID[]>([]);
  const newCollectionForSelection = useCallback(() => setNewFor(selectedIds()), [selectedIds]);
  /** Those whose maker is asked for. */
  const [makerFor, setMakerFor] = useState<ItemID[]>([]);
  const askMaker = useCallback(() => setMakerFor(selectedIds()), [selectedIds]);

  // The rail is the place things go while the Inbox is sorted, so Sort needs it and it needs Sort.
  const [sorting, setSorting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [filesOver, setFilesOver] = useState(false);
  const rail = useRail(shell, grid, {
    temporary: !!place,
    needed: sorting,
    closed,
    away: start.whole,
    samples: samples.session !== null,
    dragging: dragging || filesOver,
    visits: at.visits,
  });
  const sort = useSort({
    client,
    library: store,
    libraryId: snap?.info?.id,
    collections,
    stage,
    undo,
    view: at,
    cards: () => grid.current?.morphHost() ?? null,
    apart: rows.stacks.apart,
    mediaOf,
    inspector,
    railHidden: rail.hidden,
    closed,
    notice,
    announce,
    focusGrid,
    makeWay: rediscover.leave,
  });
  if (sorting !== (sort.session !== null)) setSorting(sort.session !== null);
  const { leave: leaveSort } = sort;
  // The page of a collection file takes the whole window as well (moves/MovesLayer.tsx).
  const [fileOpen, setFileOpen] = useState(false);
  useFocusBack(at.board !== null || fileOpen, () => {
    // Rediscover and the stage take the focus themselves.
    if (mode === "library" && !rediscover.on && !stage.shown()) focusGridAfter(grid);
  });
  const compare = useCompare({
    grid,
    few: selection.few,
    here:
      mode === "library" && !inTrash && at.board === null && !rediscover.on && !sorting && !closed,
    place: { mode, view, board: at.board, query: at.query },
  });
  const ComparePage = usePart(comparePart, compare.open !== null);
  const play = usePlay({
    view: at,
    rows,
    away:
      closed ||
      at.board !== null ||
      sorting ||
      rediscover.on ||
      start.whole ||
      stage.id !== null ||
      compare.on ||
      fileOpen,
  });
  const PlayPart = usePart(playPart, play.on);
  useEffect(() => onlyWordsAreChosen(window), []);
  useLayoutEffect(watchBars, []);
  useWholeWindow({
    shell,
    open:
      (stage.id !== null && !sorting) ||
      rediscover.whole ||
      at.board !== null ||
      fileOpen ||
      compare.on ||
      play.on,
    besideRail: sorting || (rediscover.on && !rediscover.whole),
    railHidden: !rail.shown,
    setWindowButtons: host.setWindowButtons,
  });
  // What stood last has the keys as Play ends, once what it covered can take them: after this change,
  // since the grid draws at once what is asked of it.
  const playedLast = useRef<ItemID | null>(null);
  useLayoutEffect(() => {
    if (play.on) return;
    queueMicrotask(() => {
      const last = playedLast.current;
      playedLast.current = null;
      if (last && focusIsFree()) grid.current?.startAt(last);
    });
  }, [play.on]);
  // While searching, or with some kinds hidden, the grid's total is not the Trash's.
  const trashCount = narrowed(at) ? (snap?.info?.trashCount ?? 0) : rows.status.total;
  const { clear: clearSelection } = selection;
  const boards = useBoards({
    client,
    library: store,
    ready: drawn || at.board !== null,
    at: at.board,
    go: useCallback(
      (board) => {
        if (board) leaveSort();
        go({ board });
      },
      [leaveSort, go],
    ),
    undo,
    mediaOf,
    liftedOf,
    size,
    files,
    clearSelection,
  });
  const { list: boardList, show: showBoard, create: createBoard, add: addToBoard } = boards;
  const { drawing: boardDrawing, records: boardRecords } = boards;
  const boardMarks = useMemo(
    () => ({
      items: boardList.items,
      drawing: boardDrawing,
      want: (ids: readonly ItemID[]) => void boardRecords?.want(ids),
    }),
    [boardList.items, boardDrawing, boardRecords],
  );
  const boardView = useRef<BoardView | null>(null);
  // The focus is never lost (focusKept.ts). Where it goes when what had it has left, and nothing
  // stands beside it: to what the keys act on, from the front to the back, else to the page.
  const focusHome = useEvent(() => {
    if (at.board) boardView.current?.root.focus({ preventScroll: true });
    else if (stage.shown()) stage.morph.current?.focus();
    else if (mode === "library" && rows.status.total > 0 && !start.showing)
      grid.current?.focus(true);
    // Cards, an error or nothing: it is asked again once one of them is there.
    else if (mode !== "library" || rows.status.state !== "loading") return area.current;
    return null;
  });
  const Small = usePart(smallPart, partsHere);
  const keepFocus = Small?.keepFocus;
  const keeper = useRef<FocusKeeper | null>(null);
  useEffect(() => {
    const kept = keepFocus?.(focusHome) ?? null;
    keeper.current = kept;
    return () => kept?.stop();
  }, [keepFocus, focusHome]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs as the page changes.
  useEffect(() => keeper.current?.turned(), [mode]);
  const tidyBoard = useRef<(() => void) | null>(null);
  const [lookedAt, setLookedAt] = usePreference(PREFERENCES.boardsLookedAt);
  const [boardOrder, setBoardOrder] = usePreference(PREFERENCES.boardOrder);
  const showBoards = useCallback(() => go({ mode: "boards" }), [go]);
  const { shown, close, closeInto } = stage;
  const lookingBack = rediscover.on;
  // From the Inspector: a board with this item on it chosen and in view.
  const lookFor = useRef<{ board: BoardID; item: ItemID } | null>(null);
  const openBoardAt = useEvent((board: BoardID, item: ItemID) => {
    if (shown()) close();
    const here = boardView.current;
    if (here && shownBoard?.id === board && BoardPart)
      BoardPart.showItem(here, shownBoard, item, true);
    else {
      lookFor.current = { board, item };
      go({ board });
    }
  });
  /** Of what is selected in the grid, whose pictures fly onto it, or empty. */
  const newBoard = useCallback(() => {
    // What is selected under a board or Rediscover is out of sight.
    const inSight = mode === "library" && view !== "trash" && !openBoard.current && !lookingBack;
    const ids = inSight && !shown() ? selectedIds() : [];
    if (shown()) close();
    if (ids.length === 0) createBoard();
    else {
      const rows = grid.current?.controller.rows;
      createBoard(
        { itemIds: ids },
        fromCards(area, (id) => rows?.indexOf(id) ?? -1),
      );
    }
  }, [mode, view, lookingBack, shown, close, selectedIds, createBoard]);
  const toBoard = useMemo(
    () => ({
      boards: boardList.boards,
      onNew: newBoard,
      onAdd: (b: (typeof boardList.boards)[number]) => addToBoard(b, selectedIds()),
    }),
    [boardList, newBoard, addToBoard, selectedIds],
  );
  // Undo waits until the core has answered what a hand just did on the open board.
  const boardEngine = boards.open?.session.engine;
  const { undoLatest, redoLatest } = undo;
  const undoNow = useCallback(
    () => afterActs(() => void (boardEngine?.settled() ?? Promise.resolve()).then(undoLatest)),
    [boardEngine, undoLatest],
  );
  const redoNow = useCallback(
    () => afterActs(() => void (boardEngine?.settled() ?? Promise.resolve()).then(redoLatest)),
    [boardEngine, redoLatest],
  );
  const trash = useTrash({
    client,
    items: rows.items,
    grid,
    selection,
    toast,
    announce,
    count: trashCount,
    boards: boardList.trashed,
    // The Trash's row in the rail, where the person is; the search field while the rail is hidden.
    focusWhenEmpty: () =>
      (rail.hidden
        ? null
        : shell.current?.querySelector<HTMLElement>(".sq-shell-rail a[href='#trash']")) ??
      searchField.current,
  });

  // From the card's menu or the Inspector: the grid under a search for what is like this picture,
  // or for a color of it.
  const { showLike, showColor } = at;
  /** Closes the stage and acts on the save it showed. */
  const actOnShown = async (action: BarAction) => {
    const id = shown();
    if (!id) return;
    close();
    await act(action, [id]);
  };
  // From an item on a board the window goes to the whole library: what it was on would narrow it.
  const toLibrary = useCallback(() => {
    if (shown()) close();
    if (openBoard.current) go({ view: "all", search: NO_SEARCH });
  }, [shown, close, go]);
  const moreLike = useCallback(
    (id: ItemID) => {
      // The picture that is open goes on to its place among them: it is the first.
      const ctl = openBoard.current || shown() !== id ? null : grid.current?.controller;
      if (ctl) closeInto(ctl.nextRows(LIKE_WAIT_MS));
      else toLibrary();
      showLike(id);
    },
    [toLibrary, shown, closeInto, showLike],
  );
  const itemsOfColor = useCallback(
    (color: RGB24) => {
      toLibrary();
      showColor(color);
    },
    [toLibrary, showColor],
  );
  const itemsBy = useCallback(
    (name: string) => {
      if (shown()) close();
      go({ view: "all", search: { ...NO_SEARCH, words: name }, asWords: true });
    },
    [shown, close, go],
  );
  // From an old save the window goes to the whole library first: what it was on would narrow it.
  const moreLikeOld = useCallback(
    (id: ItemID) => {
      go({ view: "all", search: NO_SEARCH });
      moreLike(id);
    },
    [go, moreLike],
  );
  // The words a search found a save by, on a page of a PDF or of a detail: the grid's cards know, and
  // the stage asks as it opens.
  const foundBy = useRef<(id: ItemID) => FoundWords | undefined>(() => undefined);
  const foundOn = useCallback((id: ItemID) => foundBy.current(id), []);
  const onFoundOn = useCallback((is: typeof foundOn) => {
    foundBy.current = is;
  }, []);
  const { open, show } = stage;
  const { records } = selection;
  const { showOnce: showInspectorOnce } = inspector;
  const pictures = usePictures({
    host,
    real,
    selection,
    recordOf: (id) => grid.current?.controller.records?.get(id),
    stage,
    notice,
  });
  const { stacks } = rows;
  // A stack opens in the page, any other card in the focused view.
  const openCard = useCallback(
    (id: ItemID) => {
      if (!stacks.open(id)) open(id);
    },
    [stacks, open],
  );
  const menuActions = useMemo<ItemMenuActions>(
    () => ({
      ...fileCommands.menu,
      open: openCard,
      takeApart: stacks.takeApart,
      rename: (id) => {
        showInspectorOnce();
        open(id, { rename: true });
      },
      selectedIds: () => selectedIds().slice(0, AT_ONCE),
      records,
      moreLike,
      setMaker: askMaker,
      ...(pictures.menu ? { pictures: pictures.menu } : {}),
    }),
    [
      fileCommands.menu,
      openCard,
      stacks.takeApart,
      open,
      showInspectorOnce,
      selectedIds,
      records,
      moreLike,
      askMaker,
      pictures.menu,
    ],
  );

  // ---------------------------------------------- saves shown, added and dragged

  // Sort stands over the Inbox and ends as anything else is shown: another view by itself, and by
  // these where the view stays the Inbox. Rediscover lies over any view, and ends the same way.
  // A kept search brings its own words and conditions along (useKeptSearches.ts).
  const showRow = useEvent((to: ViewId) => {
    const search = searchOf(to);
    if (to === "inbox") leaveSort();
    if (search) kept.open(search);
    else showView(to);
  });
  const playRow = useEvent((to: ViewId) => {
    play.startNext(to);
    showRow(to);
  });
  const { on: inRediscover, open: beginRediscover, leave: leaveRediscover } = rediscover;
  const openRediscover = useCallback(() => {
    leaveSort();
    if (openBoard.current) go({ board: null });
    beginRediscover();
  }, [leaveSort, go, beginRediscover]);
  const showSave = useCallback(
    (id: ItemID, known?: Item) => {
      leaveSort();
      leaveRediscover();
      show(id, known);
    },
    [leaveSort, leaveRediscover, show],
  );
  // What is open for the palette's list: an item hidden or in the Trash is not noted, and neither is
  // one that Sort or Rediscover brings along.
  const shownItem = stage.item?.id === stage.id ? stage.item : null;
  const recent = useRecent({
    libraryId: snap?.info?.id,
    keep: !samples.session,
    now:
      stage.id !== null
        ? shownItem &&
          !shownItem.hiddenAt &&
          !shownItem.outOfSight &&
          !shownItem.trashedAt &&
          !sorting &&
          !rediscover.on
          ? shownItem.id
          : null
        : (at.board ??
          (mode === "library" && !isUnseen ? (collectionOf(view) ?? searchOf(view)) : null)),
  });
  const palettePlace: Place =
    stage.id !== null
      ? "item"
      : at.board
        ? "board"
        : mode !== "library"
          ? mode
          : selection.count > 0
            ? "selection"
            : view === "inbox"
              ? "inbox"
              : collectionOf(view)
                ? "collection"
                : "library";
  const firstDays = useFirstDays({
    library: (!samples.session && snap?.info) || undefined,
    inAll:
      mode === "library" &&
      view === "all" &&
      !at.like &&
      !narrowed(at) &&
      !start.showing &&
      rows.status.state === "ready",
    area,
    onBrowser: () => openSettings("browser"),
    onFolder: () => openSettings("capture"),
  });
  const reveal = useReveal({
    view: at,
    isHere: rows.isCurrent,
    stacks,
    grid,
    samples,
    open: showSave,
  });
  const { openSave, onLoaded, showOwn: showOwnNow } = reveal;
  const showOwn = useCallback<typeof showOwnNow>(
    (...where) => {
      leaveSort();
      showOwnNow(...where);
    },
    [leaveSort, showOwnNow],
  );
  // What a line of Activity speaks of, wherever its items are now, and the way back to the line.
  const openChange = useEvent(async (c: ChangeCondition) => {
    const at = await Small?.whereabouts(real, c).catch(() => null);
    showOwn(at && Small ? Small.viewFor(at) : "all", {}, { ...NO_SEARCH, chips: [c] });
    requestAnimationFrame(() => grid.current?.focus());
  });
  const changePage = useMemo<ChangePage>(
    () => ({
      client: real,
      onBack: (row) => openSettings("activity", row),
      onUndone: undo.record,
      notice,
      ...(agentOptions?.clock ? { now: agentOptions.clock.now } : {}),
    }),
    [real, openSettings, undo.record, notice, agentOptions?.clock],
  );
  // What was in a collection file is in the library: its collection stands where its page stood.
  const showAdded = (id: CollectionID) => showOwn(collectionView(id), {});
  const initialSelect = useRef(initial?.select ?? 0);
  const initialScroll = useRef(initial?.scrollTop ?? 0);
  const onGridLoaded = () => {
    onLoaded();
    const ctl = grid.current?.controller;
    const down = initialScroll.current;
    initialScroll.current = 0;
    if (down > 0) ctl?.scrollBy(down);
    if (!ctl || ctl.rows.count === 0 || initialSelect.current === 0) return;
    const first = ctl.rows.rows.slice(0, initialSelect.current).map((r) => r[0]);
    initialSelect.current = 0;
    ctl.setSelection(ctl.selection.union(first));
  };
  // Another library in the same place has nothing of what was looked at in the one before.
  const libraryId = snap?.info?.id;
  const isAnother = left !== null && libraryId !== undefined && libraryId !== left.libraryId;
  const { go: goTo } = at;
  useEffect(() => {
    if (!isAnother) return;
    initialScroll.current = 0;
    goTo({ mode: "library", view: "all", search: NO_SEARCH });
  }, [isAnother, goTo]);
  const leave = useEvent(() => {
    if (!where || away || !libraryId || samples.session) return;
    const { words, kinds, chips } = at.search;
    onLeave({
      libraryId,
      displayPath: where.place.displayPath,
      start: {
        mode,
        view,
        search: words,
        kinds: [...kinds],
        conditions: [...chips],
        scrollTop: grid.current?.controller.scrollTop ?? 0,
        ...(at.board && { board: at.board }),
      },
    });
  });
  // Before the page is taken apart, while the grid still knows how far it is scrolled.
  useLayoutEffect(() => () => leave(), [leave]);
  // Show in Squurl, from the browser extension (the window has already come forward).
  useEffect(
    () =>
      realHost.onShowItem?.((id, open) => {
        void real.call("items.get", { ids: [id] }).then(
          (r) => {
            const where = showItemView(r.items[0]);
            if (where === null) return;
            if (open) {
              leaveSort();
              openSave(id);
            } else showOwn(where, { show: id });
          },
          () => {},
        );
      }),
    [realHost, real, showOwn, openSave, leaveSort],
  );
  const ownId = samples.session ? undefined : snap?.info?.id;
  const showArrived = useEvent((ids: readonly ItemID[], into: CollectionID | null) =>
    showOwn(into ? collectionView(into) : "inbox", { select: ids }),
  );
  const dragOut = useDragOut({
    grid,
    selection,
    collections,
    boards: boardList.boards,
    searches: snap?.searches ?? NO_SEARCHES,
    addToBoard: (id, ids) => {
      const board = boardList.boards.find((b) => b.id === id);
      if (board) addToBoard(board, ids);
    },
    giveTo: (to, ids) =>
      void doWith(smallPart, (s) => s.giveTo({ client, toast }, to, collections, ids)),
    dragOut: useAnyAppOffer(host, toasts, () => openSettings("general")),
    isMissing: files.isMissing,
    onDragging: setDragging,
    act,
    toast,
  });
  // A picture of a board that is dragged out over that board is not offered a place on it.
  const { carry } = dragOut;
  const boardPicture = useMemo(() => {
    const out = host.boardPicture;
    return (
      out && ({ ...out, dragOut: (...of) => carry(() => out.dragOut(...of)) } satisfies typeof out)
    );
  }, [host.boardPicture, carry]);
  const collectionFile = useMemo(() => {
    const out = host.collectionFile;
    if (!out) return undefined;
    return { ...out, dragOut: (...of) => carry(() => out.dragOut(...of)) } satisfies typeof out;
  }, [host.collectionFile, carry]);
  const lifted = useMemo(() => {
    const out = host.lifted;
    if (!out || !liftedOf) return undefined;
    const dragOut = (...of: Parameters<typeof out.dragOut>) => carry(() => out.dragOut(...of));
    return { url: liftedOf, out: { ...out, dragOut } };
  }, [host.lifted, liftedOf, carry]);
  const boardIntake = useRef<BoardIntake | null>(null);
  // Folders just given: counted and asked about by their own part, which follows every move.
  const [given, setGiven] = useState<Given | null>(null);
  // One that the next takes the place of before that part is here is never opened, so its copy goes.
  const untaken = useRef<Given | null>(null);
  const bringIn = useCallback((next: Given) => {
    untaken.current?.taken?.();
    untaken.current = next;
    setGiven(next);
  }, []);
  // Its line says that the pictures are read: the sidebar says so once the line has gone.
  const [moveTells, setMoveTells] = useState(false);
  const MovesLayer = usePart(movesPart, partsHere || given !== null);
  const OpenAnother = usePart(openAnotherPart, partsHere);
  const LinksLayer = usePart(linksPart, pictures.presses.length > 0);
  const intake = useIntake({
    real,
    // What is given to the app while the library is away is for the window that opens with it.
    host: away ? undefined : host.intake,
    samplesOpen: samples.isOpen,
    files: files.own,
    collections,
    open:
      mode === "library" && openCollection
        ? { id: openCollection.id, name: displayName(openCollection) }
        : null,
    closed,
    board: at.board ? boardIntake : null,
    ownDrag: dragOut.isOut,
    toast,
    toasts,
    showOwn,
    bringIn,
    pictures: pictures.offer,
    opensFiles: realHost.opened !== undefined,
    finds: {
      on:
        realHost.findsLike === true &&
        mode === "library" &&
        !(away || at.board || start.showing || samples.session || sorting || rediscover.on),
      view: at,
    },
  });
  chooseFolders.current = intake.chooseFolders;
  const receiving = intake.dragging !== null && !samples.session;
  // The sidebar takes them, unless they are on the search.
  const forRail = receiving && !intake.dragging?.atSearch;
  if (filesOver !== forRail) setFilesOver(forRail);

  // The samples opened or left: All at its top on a new grid, with nothing open or selected.
  const [generation, setGeneration] = useState(0);
  const { onSwap } = samples;
  const startAgain = useEffectEvent(() => {
    fileCommands.closeQuickLook();
    close();
    setGeneration((g) => g + 1);
    go({ view: "all", search: NO_SEARCH });
  });
  useEffect(() => onSwap(() => startAgain()), [onSwap]);
  // The samples opened or left with nothing in the focus (by the pointer, from the palette): the new
  // grid takes it, and so it does from a control that went with the swap (Try, Leave).
  useLayoutEffect(() => {
    if (generation === 0) return;
    const frame = requestAnimationFrame(() => {
      if (focusIsFree()) focusGrid();
    });
    return () => cancelAnimationFrame(frame);
  }, [generation, focusGrid]);

  // ------------------------------------------------ agents, Settings and notes

  const manageTags = useCallback(() => openSettings("tags"), [openSettings]);
  // One pairing store for the panel and for Settings, whose "Review Request" brings the panel up.
  const pairing = usePairingStore(real, After);
  // A request can come at any time: its panel is here just after the first screen.
  const PairingPrompt = usePart(pairingPromptPart, partsHere);
  const SortPage = usePart(sortPart, sorting)?.SortPage;
  // The agents button, the collection marks and Settings act on the person's own library. An undo
  // made there is a change too, on the same log; they show its result themselves, with no toast.
  const { record } = undo;
  const agents = useAgentsAtWork(real, After, {
    clock: agentOptions?.clock,
    announce,
    onUndone: record,
    notice,
    icon: realHost.appIcon,
  });
  const changed = useCollectionMarks(real, agents, {
    current: mode === "library" ? openId : null,
    collections,
    announce,
    onUndone: record,
    notice,
  });
  const settingsChanged = useCallback<NonNullable<SettingsProps["onChanged"]>>(
    (undoable, said) => {
      if (said) toast(said.title, undoable, { on: real, onUndone: said.onUndone });
      else record(undoable);
    },
    [toast, record, real],
  );
  const setAgentsOpen = agents.setOpen;
  const openFromAgents = useCallback<AgentsPanelProps["onOpenPage"]>(
    (page) => {
      setAgentsOpen(false);
      // After the popover hands focus back to the agents button, so Settings returns it there.
      requestAnimationFrame(() =>
        typeof page === "string" ? openSettings(page) : void openChange(page),
      );
    },
    [setAgentsOpen, openSettings, openChange],
  );
  // Settings' Library line counts the person's own library while the samples show.
  const realCounts = useRealCounts(real, !!samples.session, library?.countInbox ?? true);
  useReadingNote(store, snap?.reading ?? null, announce);
  const [updateNote, setUpdateNote] = useState<UpdateNoteView | null>(null);
  const { updates } = host;
  const phase = useUpdateState(host)?.phase;
  // Settings, General says what the check found. A frame later, once what asked for it has closed.
  const lookForUpdate =
    updates && (phase === "idle" || phase === "failed")
      ? () => {
          void updates.check().catch(() => {});
          requestAnimationFrame(() => openSettings("general"));
        }
      : undefined;

  // ---------------------------------------------------- the search, everywhere

  const likeChip = useLikeChip({
    client,
    store,
    id: at.like?.id ?? null,
    mediaOf,
    remove: search.remove,
  });
  const kept = useKeptSearches({
    client,
    store,
    snap,
    view: at,
    rows,
    likeTitle: likeChip?.title,
    pictures: searchPictures,
    undo,
    notice,
  });
  const savesTo = everyCollection.find((c) => c.id === snap?.savesTo) ?? null;
  const endSaves = () => void collectionsPage.saveHere(null);
  const rowMenu = useRowMenu({
    collections,
    hidden,
    savesTo: savesTo?.id ?? null,
    ctl: collectionsPage,
    searches: snap?.searches ?? NO_SEARCHES,
    kept,
    boards,
    showRow,
    onSaveFile: host.collectionFile && ((id, shelf) => setSaving({ id, shelf })),
    onPlay: playRow,
    focusGrid,
  });
  const { keep: keepSearch } = kept;
  const keepNow = useEvent(keepSearch);
  const { searching: canKeep, offered: keepOffered, gone: goneFromSearch } = kept;
  const isKept = kept.shown !== null;
  // The live session's batch, kept the same object while its values are (the line is rebuilt on
  // every render), so the capsule's conditions change only when the count or time does.
  const lineBatch = changed.line?.batch;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the batch's values are its identity
  const liveBatch = useMemo(
    () => lineBatch,
    [lineBatch?.batchId, lineBatch?.items, lineBatch?.at, lineBatch?.clientName],
  );
  const searchConditions = useMemo(
    () => ({
      ...search.props,
      onResults: toResults,
      onManageTags: manageTags,
      like: likeChip,
      loadColors: () =>
        client.call("library.colors").then((answer) => answer.colors.map((c) => c.color)),
      sampleColor: host.sampleColor,
      liveBatch,
      gone: goneFromSearch,
      kept: isKept,
      keeping: canKeep ? { offered: keepOffered, onKeep: keepNow } : null,
    }),
    [
      search.props,
      toResults,
      manageTags,
      likeChip,
      client,
      host.sampleColor,
      liveBatch,
      goneFromSearch,
      isKept,
      canKeep,
      keepOffered,
      keepNow,
    ],
  );
  const { words, kinds, chips, setKinds } = search;
  // The kind chip's remove button: every kind again, focus back in the field it sat in.
  const clearKinds = useCallback(() => {
    setKinds([]);
    focusSearch();
  }, [setKinds, focusSearch]);
  // A tag view is the library narrowed to one tag: the rail shows All and the search field shows
  // the tag as a removable token, so the narrowing is always on screen with a way out.
  const tagId = tagOf(view);
  const tag = tagId ? snap?.tags.find((t) => t.id === tagId) : undefined;
  const clearTag = useCallback(() => {
    go({ view: "all" });
    focusSearch();
  }, [go, focusSearch]);
  // The palette carries the toolbar's search over and runs its own.
  const paletteSearch = useMemo(
    () => ({
      view,
      words,
      conditions: [
        ...chips,
        ...(kinds.length > 0 ? [{ type: "kinds" as const, kinds: [...kinds] }] : []),
      ],
    }),
    [view, words, chips, kinds],
  );
  const { onRemember } = search.props;
  const runSearch = useCallback(
    (s: { view: ViewId; words: string; conditions: readonly Condition[] }) => {
      const asked = { words: s.words, conditions: [...s.conditions] };
      go({ view: s.view, search: viewSearch(asked) });
      onRemember(asked);
    },
    [go, onRemember],
  );

  // ------------------------------------------------------- everything at once

  const everything = useEverything({
    view: at,
    rows,
    grid,
    away: closed || at.board !== null || sorting || rediscover.on || start.whole,
    size,
    onSize: setSize,
  });
  const { visitOrder } = at;
  const visitAsWall = useCallback(
    (order: WallOrder | null) => visitOrder(order && WALL_SORTS[order]),
    [visitOrder],
  );
  const EverythingPart = usePart(everythingPart, partsHere || everything.open);
  const wall = useRef<WallHandle | null>(null);
  // Whoever asks what is open and selected is told what is in sight. The samples are nobody's items.
  const engine = boards.open?.session.engine ?? null;
  // A page of the window's own lies over the grid and its notes.
  const overGrid =
    stage.id !== null || compare.on || sorting || rediscover.on || at.board !== null || play.on;
  const covered = at.board !== null || rediscover.on || everything.open || sorting || play.on;
  selected.current = useViewTeller(real, After, engine, () =>
    samples.session
      ? {}
      : {
          item: stage.id,
          board: at.board,
          collection: mode === "library" ? openId : null,
          things: engine?.selection,
          grid: covered || mode !== "library" ? null : grid.current?.controller,
          query: at.like ? null : at.query,
        },
  );
  // Where the host has no way for it, it is saved as a browser saves things. Dragged out over the
  // window it is not offered to that.
  const keptPicture = useMemo(() => {
    const out = host.keptPicture ?? EverythingPart?.downloads;
    const drag = out?.dragOut;
    if (!out || !drag) return out;
    return { ...out, dragOut: (at: { x: number; y: number }) => carry(() => drag(at)) };
  }, [host.keptPicture, EverythingPart, carry]);
  // Its panel, which goes with what it is of.
  const [keeping, setKeeping] = useState(false);
  useEffect(() => {
    if (!everything.open) setKeeping(false);
  }, [everything.open]);
  // Of nothing but words there is none.
  const [pictured, setPictured] = useState(false);
  const keepAsPicture =
    everything.open && pictured && EverythingPart && keptPicture
      ? () => setKeeping(true)
      : undefined;
  // What is selected in the grid is out of sight under it.
  const chosen = rediscover.on || everything.open ? 0 : selection.count;

  // Play begins with what is chosen, the first of several.
  const firstChosen = (): ItemID | undefined => {
    const ctl = grid.current?.controller;
    if (!ctl || everything.open || selection.count === 0) return undefined;
    const first = selectedIds().reduce(
      (least, id) => Math.min(least, ctl.rows.indexOf(id)),
      ctl.rows.count,
    );
    return ctl.rows.idsAt(first)[0];
  };

  // ------------------------------------------------------- keys and commands

  const closeBoard = useCallback(() => go({ board: null }), [go]);
  const searchLibrary = () => {
    // On a board the search is the library's beside it.
    if (openBoard.current) {
      boardPanel.current?.search();
      return;
    }
    leaveSort();
    // It lights what it finds there.
    if (!everything.open) go({ mode: "library" });
    focusSearch();
  };
  // The library is what the keys act on, and nothing is being written but the search itself.
  const keepsSearch = () => {
    const on = document.activeElement;
    return (
      mode === "library" &&
      at.board === null &&
      stage.id === null &&
      !sorting &&
      !rediscover.on &&
      !start.whole &&
      !closed &&
      (!isTextField(on) || on === searchField.current || !!on?.closest(".sq-palette-layer"))
    );
  };
  const trashSelection = () => void actOnSelection({ kind: "trash" });
  useShellKeys({
    view: at,
    stage,
    rediscover: { ...rediscover, open: openRediscover },
    sort,
    collections,
    inspector,
    focusByKey: useInputKind(shell),
    grid,
    selection,
    stacks,
    fileCommands,
    closed,
    showMode,
    newCollection: startCreate,
    newBoard,
    board: at.board ? { view: boardView, tidy: tidyBoard, close: closeBoard } : null,
    everything,
    compare,
    play: play.start,
    searchLibrary,
    keepSearch: () => {
      if (keepsSearch()) keepSearch();
    },
    undoLatest: undoNow,
    redoLatest: redoNow,
    trash: trashSelection,
  });
  const [appearance, chooseAppearance] = useAppearance(host.setAppearance);
  // The commands come with what they do. Their keys are the window's own (useShellKeys) and work before; in
  // the menu bar their items can be chosen from then on.
  const Doing = usePart(doingPart, drawn);
  usePaletteCommands(Doing?.appearanceCommands(() => appearance, chooseAppearance) ?? NO_COMMANDS);
  const { setTextSize } = host;
  const [textSize, chooseTextSize] = useHostChoice(PREFERENCES.textSize, setTextSize);
  usePaletteCommands(
    (setTextSize &&
      Doing?.textSizeCommands(
        () => textSize,
        () => textSizesFor(window.screen, textSize),
        chooseTextSize,
      )) ??
      NO_COMMANDS,
  );
  // What is drawn on a canvas, and a picture at 100%, go by the screen's pixels. Told before the first
  // of them is drawn.
  const textZoom = setTextSize ? textSize / 100 : 1;
  useState(() => setPageZoom(textZoom));
  useLayoutEffect(() => setPageZoom(textZoom), [textZoom]);
  // Sort has the Inspector away until it is asked for, and forgets that as it closes. While a day of
  // Rediscover goes on, it is there only as the label it brings.
  const day = rediscover.on && rediscover.steps;
  const label = sort.session
    ? sort.inspector
    : day
      ? {
          ...inspector,
          shown: inspector.shown && rediscover.labelled,
          toggle: rediscover.toggleLabel,
        }
      : inspector;
  const inspectorState = stage.id === null ? "none" : label.shown ? "shown" : "hidden";
  const { sole } = fileCommands;
  const { reveal: revealFiles, openFile, inSight } = fileCommands.menu;
  usePaletteCommands(
    Doing?.windowCommands({
      inLibrary: () => mode === "library" && at.board === null,
      newCollection: startCreate,
      newBoard,
      search: {
        can: keepsSearch,
        changed: kept.changed,
        keep: keepSearch,
        keepAsNew: kept.keepAsNew,
      },
      saveCollection: host.collectionFile && {
        can: () =>
          !rediscover.on && !everything.open && !sorting && (openCollection?.itemCount ?? 0) > 0,
        run: () => openCollection && setSaving({ id: openCollection.id, shelf: null }),
      },
      saveHere: {
        // In the Inbox it is what has them come there again.
        can: () =>
          !rediscover.on &&
          !sorting &&
          (openCollection !== null || (view === "inbox" && !!savesTo)),
        on: () => openCollection !== null && openCollection.id === savesTo?.id,
        run: () =>
          void collectionsPage.saveHere(
            openCollection && openCollection.id !== savesTo?.id ? openCollection : null,
          ),
      },
      // What is compared lies over what is chosen.
      selected: () => (compare.on ? 0 : chosen),
      inTrash: () => view === "trash",
      clearSelection: selection.clear,
      inHidden: () => view === "hidden",
      setMaker: askMaker,
      hide: () => void actOnSelection({ kind: view === "hidden" ? "unhide" : "hide" }),
      trash: trashSelection,
      reveal: revealFiles && {
        can: () => !everything.open && fileCommands.selected().length > 0,
        run: () => revealFiles(fileCommands.selected()),
      },
      inSight: inSight && {
        can: () => !everything.open && fileCommands.sights().length > 0,
        run: () => inSight(fileCommands.sights()),
      },
      compare: { can: compare.can && !everything.open && !compare.on, start: compare.start },
      openFile: openFile && {
        can: () => !everything.open && sole !== null && sole.app !== false,
        run: () => sole && openFile(sole.id),
        app: sole?.app || null,
      },
      pictures: everything.open ? undefined : pictures.command,
      inspector: inspectorState,
      toggleInspector: label.toggle,
      order: () => at.order,
      alike: () => at.alike,
      searchOrders: () => at.orders,
      setOrder: at.setOrder,
      kinds: () => kinds,
      setKinds,
      posts: () => posts,
    }) ?? NO_COMMANDS,
  );
  // The menu bar's items run the registry's commands. A menu left open in the page would stay
  // where it was while the command changes what is under it: it closes first, as another would.
  const { onMenuCommand, setMenuItems, revealApp } = host;
  const runChosen = useEffectEvent((id: string) => {
    // Go's pages can be chosen from the first screen on, and their commands come with the palette's
    // code just after it: until then the window turns by itself, as it does for their keys.
    const page = MODES.find((m) => id === `mode.${m.id}`);
    if (page && !paletteCommands.has(id)) showMode(page.id);
    else paletteCommands.run(id);
  });
  useEffect(() => onMenuCommand?.((id) => closeMenus(() => runChosen(id))), [onMenuCommand]);
  const menuBarSays = ({ viewChecks, openInTitle }: NonNullable<typeof After>) => {
    const turns: Record<string, MenuItemTurn> = {
      ...viewChecks(
        at.order,
        kinds,
        size,
        rediscover.on ? "library" : mode,
        rediscover.on ? "rediscover" : view,
      ),
      "rail.toggle": { on: !rail.shown },
      "board.new": {
        on: mode === "library" && !at.board && chosen > 0,
      },
      "everything.see": { checked: everything.open },
      "search.keep": { on: kept.changed },
      "collection.saveHere": {
        checked: openCollection !== null && openCollection.id === savesTo?.id,
      },
      "focus.inspector": { on: inspectorState === "shown" },
      "selection.openFile": { title: openInTitle(sole?.app) },
      "selection.hide": { on: view === "hidden" },
    };
    return { closed, editing: isTextField(document.activeElement), turns };
  };

  // ------------------------------------------------------------------ render

  const failure = useLibraryFailure(closed, store, host);
  const retry = () => {
    if (closed) failure.onRetry();
    rows.retry();
  };
  const { chooseLibrary } = realHost;
  const Others = usePart(otherLibrariesPart, libraryError !== null && !!chooseLibrary);
  const offers = {
    ...failure.offers,
    onRetry: retry,
    // One that was only just chosen never was.
    wasOpen: wasOpen && !failure.offers.onBack,
  };
  if (libraryError && chooseLibrary && !offers.onBack)
    offers.others = Others ? (
      <Others
        earlier={where?.earlier ?? []}
        client={real}
        chooseLibrary={chooseLibrary}
        copies={realHost}
        onDamaged={failure.onDamaged}
      />
    ) : null;
  const problem = { ...(libraryError ? offers : { onRetry: retry }), error };
  // The Mac app's window appears once this first screen has been drawn, and the parts follow it.
  const { firstFrame } = host;
  const onDrawn = useCallback(
    (screen: FirstScreen) => {
      firstFrame?.(screen);
      setDrawn(true);
    },
    [firstFrame],
  );
  useFirstFrame(
    firstScreen({
      error: !!error || (away !== null && AwayPart !== null),
      mode,
      libraryReady: snap?.status === "ready" && !start.undecided,
      grid: rows.status,
      starting: start.showing,
    }),
    onDrawn,
  );
  // Settled: first loads done (tests and screenshots wait for it; nothing visible reads it).
  const counting = (library?.countInbox ?? true) && snap?.inboxCount === null;
  const settled =
    partsHere &&
    (!!error ||
      (away !== null && AwayPart !== null) ||
      (rediscover.row !== undefined &&
        (mode !== "library" ||
          (rows.status.state !== "loading" &&
            snap?.status === "ready" &&
            !counting &&
            place !== undefined))));
  const onShowApp = useMemo(
    () => (revealApp ? () => void revealApp().catch(() => {}) : undefined),
    [revealApp],
  );
  // Any of these can be wanted at any time: they are here just after the first screen.
  const StayingNote = usePart(settingsPart, partsHere)?.StayingNote;
  const failing = snap?.info?.backup?.failing ? snap.info : null;
  const onMendedTold = useMended(snap?.status === "ready", host);
  // Over the page the rail is the same rail, and has its notes.
  const railHere = !rail.hidden || rail.over !== null;
  const staying = useMemo(
    () =>
      StayingNote ? (
        <StayingNote
          onMendedTold={onMendedTold}
          failing={failing}
          toasts={railHere ? null : toasts}
          place={!!place}
          onShowApp={onShowApp}
          update={updateNote}
          onSettings={openSettings}
          announce={announce}
        />
      ) : null,
    [
      StayingNote,
      onMendedTold,
      failing,
      railHere,
      toasts,
      place,
      onShowApp,
      updateNote,
      openSettings,
      announce,
    ],
  );
  const saveEdits = useSaveEdits({
    client,
    stage,
    toast,
    act,
    newCollectionFor: setNewFor,
    manageTags,
  });
  const showByColor = useEvent(() => {
    if (samples.session) samples.leave();
    // Everything by color, where this Mac can draw it; else the grid in that order.
    const { itemCount = 0 } = snap?.info ?? {};
    if (everythingDraws(itemCount)) {
      everything.setOrder("color");
      everything.openNext("all");
    }
    go({ view: "all", search: NO_SEARCH });
    if (!everythingDraws(itemCount)) at.setOrder("by_color");
  });
  const openOwn = useEvent((id: ItemID) => showOwn("all", { show: id }));
  // What stands in the way of taking folders back: how it is called, and the way there.
  const nameOf = useEvent(async ({ kind, id }: Omit<InTheWay, "name">): Promise<string> => {
    if (kind === "item") {
      const { items } = await real.call("items.get", { ids: [id as ItemID] });
      return items[0] ? itemLabel(items[0]) : "";
    }
    if (kind === "board") return boardList.boards.find((b) => b.id === id)?.name ?? "";
    const c = collections.find((one) => one.id === id);
    return c ? displayName(c) : "";
  });
  const showWay = useEvent(({ kind, id }: InTheWay) => {
    if (kind === "item") openOwn(id as ItemID);
    else if (kind === "board") go({ board: id as BoardID });
    else showView(collectionView(id as CollectionID));
  });

  // Test hook.
  useEffect(() => {
    window.__squurlShell = {
      get grid() {
        return grid.current;
      },
    };
  }, []);

  const rediscoverRow = rediscover.row === true;
  const railRediscover = useMemo(
    () => ({ row: rediscoverRow, on: inRediscover, open: openRediscover }),
    [rediscoverRow, inRediscover, openRediscover],
  );
  // An Inbox that is empty offers it where there is something to see.
  const offerRediscover = rediscoverRow ? openRediscover : undefined;
  const boardsInTrash = inTrash && boardList.trashed.length > 0;
  const BoardPart = usePart(boardPart, mode === "boards" || at.board !== null || boardsInTrash);
  // The collection that is saved as a file, and what its panel stands at: a shelf, a row of the
  // sidebar, or its own name.
  const [saving, setSaving] = useState<{ id: CollectionID; shelf: HTMLElement | null } | null>(
    null,
  );
  const savedOne = saving && collections.find((c) => c.id === saving.id);
  const FilePart = usePart(filePart, saving !== null);
  const Asked = usePart(smallPart, mode === "collections" || newFor.length + makerFor.length > 0);
  const shownBoard = boards.open?.session;
  const { left: letBoardGo } = boards;
  const boardLeft = useCallback(
    () => shownBoard && letBoardGo(shownBoard),
    [shownBoard, letBoardGo],
  );
  const boardPanel = useRef<BoardPanel | null>(null);
  const besideBoard = useMemo(
    () => ({
      client,
      store,
      libraryId: snap?.info?.id,
      keepRecents: !samples.session,
      tags: snap?.tags ?? [],
      collections,
      searches: snap?.searches ?? NO_SEARCHES,
      posts,
      mediaOf,
      files,
      clock: searchClock,
    }),
    [client, store, snap, samples.session, collections, posts, mediaOf, files, searchClock],
  );
  const [boardBar, setBoardBar] = useState(false);
  const [barStands, setBarStands] = useState(false);
  const openOnBoard = (node: NodeID, view: BoardView) => {
    const id = shownBoard?.engine.doc.get(node)?.item?.itemId;
    if (shownBoard && BoardPart && id)
      open(id, { way: BoardPart.throughBoard(shownBoard, view, node) });
  };

  const pages: Record<Mode, () => ReactElement> = {
    library: () => (
      <LibraryPage
        firstDays={firstDays}
        client={client}
        store={store}
        onFoundOn={onFoundOn}
        snap={snap}
        view={at}
        rows={rows}
        grid={grid}
        area={area}
        generation={generation}
        columns={columns}
        size={size}
        pageRetryMs={pageRetryMs}
        mediaOf={start.mediaOf}
        files={files}
        visits={pictures.board}
        selection={selection}
        collection={openCollection}
        collections={collections}
        hidden={hidden}
        shelves={collectionsPage.shelves}
        onUnhide={(c) => void collectionsPage.unhide(c)}
        kept={kept}
        onMenu={rowMenu.onPage}
        savesTo={savesTo}
        onSavesEnd={endSaves}
        agentLine={openId ? changed.line : null}
        change={changePage}
        problem={problem}
        trashCount={trashCount + boardList.trashed.length}
        trashedBoards={
          boardsInTrash && BoardPart ? <BoardPart.TrashedBoards boards={boards} /> : null
        }
        deleting={trash.deleting?.(snap?.info?.trashCount ?? 0)}
        onEmptyTrash={trash.askEmpty}
        onLoaded={onGridLoaded}
        onOpen={openCard}
        onDragStart={dragOut.onStart}
        onSort={sort.open}
        onSaveAsked={intake.saveAsked}
        onRediscover={offerRediscover}
        announce={announce}
      />
    ),
    collections: () =>
      libraryError ? (
        <ErrorState message={errorText(libraryError)} {...offers} />
      ) : !Asked ? (
        <PageComing part={smallPart} />
      ) : (
        <Asked.CollectionsView
          collections={collections}
          hidden={hidden}
          savesTo={savesTo?.id ?? null}
          searches={snap?.searches ?? NO_SEARCHES}
          kept={kept}
          goTo={goToShelf}
          onThere={() => setGoToShelf(null)}
          catalog={search.props.catalog}
          clock={search.props.clock}
          status={snap?.status ?? "loading"}
          ctl={collectionsPage}
          size={size}
          hiddenCount={snap?.info?.hiddenCount}
          // The samples' collections take nothing.
          receiving={receiving}
          marks={changed.marks}
          mediaOf={mediaOf}
          onNewBoard={rowMenu.newBoard}
          onPlay={playRow}
          onSaveFile={host.collectionFile && ((id, shelf) => setSaving({ id, shelf }))}
          onOpen={openShelf}
        />
      ),
    boards: () =>
      libraryError ? (
        <ErrorState message={errorText(libraryError)} {...offers} />
      ) : !BoardPart ? (
        <PageComing part={boardPart} />
      ) : (
        <BoardPart.BoardsView
          boards={boards}
          sort={boardOrder}
          onOpen={showBoard}
          onRetry={boards.retry}
        />
      ),
  };

  const sizes = { size, onSize: setSize };
  const viewChoices: Record<Mode, () => ViewChoices | null> = {
    library: () => ({
      of: "library",
      order: at.order,
      onOrder: at.setOrder,
      alike: at.alike,
      searchOrders: at.orders,
      kinds,
      onKinds: setKinds,
      posts,
      everything: everything.choice,
      keepAsPicture,
      play: play.start,
      ...sizes,
    }),
    collections: () =>
      collections.length > 0
        ? { of: "collections", sort: shelfOrder, onSort: setShelfOrder, ...sizes }
        : null,
    boards: () =>
      boardList.boards.length > 1
        ? { of: "boards", sort: boardOrder, onSort: setBoardOrder }
        : null,
  };

  const page = (
    <ToastProvider
      toastManager={toasts}
      // The start's one button stands where the bar does.
      aboveSelectionBar={at.board ? boardBar : barStands || sorting || start.button}
    >
      <div
        ref={shell}
        className="sq-shell"
        // The window's own buttons do not grow with the page.
        style={setTextSize && ({ "--sq-text-zoom": textZoom } as CSSProperties)}
        data-settling={settled ? undefined : ""}
        data-window-controls={host.windowControls ? "" : undefined}
        data-no-window-controls={host.windowControls === false ? "" : undefined}
        data-board-open={boards.open && !boards.open.leaving ? "" : undefined}
        data-rail-hidden={rail.hidden ? "" : undefined}
        // The save that the keys act on is on the stage; or it is not yet, or no more.
        data-sort={
          sort.view ? (sort.view.current?.id === stage.id && stage.id ? "save" : "none") : undefined
        }
        {...start.attributes}
      >
        <main ref={area} className="sq-shell-grid-area">
          {away ? (
            AwayPart && away.place.state !== "opening" ? (
              <AwayPart
                place={away.place}
                earlier={away.earlier}
                client={real}
                chooseLibrary={realHost.chooseLibrary}
                copies={realHost}
              />
            ) : (
              <LoadingState opening={away.place.state === "opening"} />
            )
          ) : (
            <>
              {mode === "library" && EverythingPart ? (
                <EverythingPart.Everything
                  handle={wall}
                  client={client}
                  store={store}
                  grid={grid}
                  area={area}
                  whole={everything.whole}
                  items={rows.items}
                  ready={rows.status.state === "ready"}
                  narrowed={narrowed(at)}
                  most={EVERYTHING_MOST}
                  mediaOf={mediaOf}
                  smallPictures={host.smallPictures}
                  offered={everything.offered}
                  open={everything.open}
                  onOpen={everything.setOpen}
                  order={everything.order}
                  onOrder={everything.setOrder}
                  onVisit={visitAsWall}
                  onPictured={setPictured}
                  size={size}
                  onSize={setSize}
                />
              ) : null}
              {pages[mode]()}
            </>
          )}
          {start.layer}
        </main>
        {/* What acts on the page comes right after it, for Tab: before the sidebar and the toolbar. */}
        {mode === "library" && Chosen ? (
          <Chosen.SelectionBar
            count={chosen}
            sole={chosen > 0 ? selection.sole : null}
            onStands={setBarStands}
            place={placeOf(view)}
            collections={collections}
            inCollection={openCollection}
            tags={snap?.tags ?? []}
            onAction={actOnSelection}
            onNewCollection={newCollectionForSelection}
            toBoard={toBoard}
            onClear={selection.clear}
            onCompare={compare.can ? compare.start : undefined}
            onDeleteForever={trash.askDelete}
            onFocusLeaving={focusGrid}
            blocked={overGrid}
          />
        ) : null}
        {MovesLayer ? (
          <MovesLayer
            client={real}
            ownId={ownId}
            given={given}
            onGiven={() => {
              untaken.current = null;
            }}
            collections={samples.session ? NO_COLLECTIONS : collections}
            pending={samples.session ? null : (snap?.info?.analysisPendingCount ?? null)}
            undo={undo}
            announce={announce}
            notice={notice}
            covered={overGrid}
            opened={realHost.opened}
            size={size}
            onFile={setFileOpen}
            onAdded={showAdded}
            onUpdate={lookForUpdate}
            onChoose={intake.chooseFolders}
            onTelling={setMoveTells}
            onByColor={showByColor}
            onOpenItem={openOwn}
            nameOf={nameOf}
            onShow={showWay}
          />
        ) : null}
        {rail.hidden ? (
          <div className="sq-shell-rail-hidden">
            {/* The rail's drag strip went with it: the window drags by its top left. */}
            <span className="sq-shell-drag" data-drag-region="" aria-hidden="true" />
            {rail.shown ? null : <RailToggle hidden onToggle={rail.onToggle} />}
            {railHere ? null : staying}
          </div>
        ) : null}
        {railHere ? (
          <Rail
            over={rail.over}
            onHide={rail.onToggle}
            view={
              mode !== "library" ? ("none" as ViewId) : tagId ? "all" : isUnseen ? "hidden" : view
            }
            onView={showRow}
            rediscover={railRediscover}
            collections={collections}
            savesTo={savesTo?.id ?? null}
            inboxCount={sort.view?.left ?? snap?.inboxCount ?? null}
            sort={sort.rail}
            hiddenBin={
              (snap?.info?.hiddenCount ?? 0) > 0 ||
              hidden.length > 0 ||
              dragging ||
              (mode === "library" && view === "hidden")
            }
            sample={host.sample === true}
            reading={moveTells ? null : (snap?.reading ?? null)}
            staying={staying}
            marks={changed.marks}
            onLeaveSamples={samples.session ? samples.leave : undefined}
            searches={snap?.searches ?? NO_SEARCHES}
            onRowMenu={rowMenu.open}
            menuOf={rowMenu.menuOf}
            naming={rowMenu.naming}
            onAllSearches={showSearches}
            boards={boardList.boards}
            onBoard={showBoard}
            mode={mode}
            onAllCollections={showCollections}
            onAllBoards={showBoards}
          />
        ) : null}
        {/* The toolbar holds nothing that works without a library; the window is dragged by its
            top all the same. */}
        {away ? (
          <div className="sq-shell-away-drag" data-drag-region="" aria-hidden="true" />
        ) : (
          <div className="sq-shell-toolbar-wrap">
            <ShellToolbar
              mode={mode}
              onMode={showMode}
              search={words}
              onSearch={search.setWords}
              searchRef={searchField}
              view={viewChoices[mode]()}
              everything={everything.button}
              keep={
                keepAsPicture && EverythingPart && keptPicture
                  ? (aside) => (
                      <EverythingPart.KeepAsPicture
                        wall={wall}
                        out={keptPicture}
                        toast={toast}
                        open={keeping}
                        onOpen={setKeeping}
                        aside={aside}
                      />
                    )
                  : undefined
              }
              kinds={kinds}
              onKinds={setKinds}
              onClearKinds={clearKinds}
              onAdd={inTrash ? undefined : intake.choose}
              libraryControls={mode === "library"}
              addOnly={start.whole}
              create={
                mode === "collections"
                  ? { label: "New Collection", run: startCreate }
                  : mode === "boards"
                    ? { label: "New Board", run: newBoard }
                    : undefined
              }
              tag={tagId ? (tag ? tagName(tag) : "Tag") : null}
              onClearTag={clearTag}
              agents={boards.open ? { ...agents, open: false } : agents}
              onOpenAgents={openFromAgents}
              conditions={searchConditions}
              closed={!!libraryError}
            />
          </div>
        )}
        {inTrash && Chosen ? (
          <Chosen.TrashMenu
            grid={grid}
            menu={trashMenu}
            selected={selection.count}
            onRestore={() => void actOnSelection({ kind: "restore" })}
            onDeleteForever={() => trash.askDelete()}
            onOpen={open}
          />
        ) : null}
        {mode === "library" && !inTrash && Chosen ? (
          <Chosen.ItemMenu
            grid={grid}
            menu={libraryMenu}
            collections={collections}
            inCollection={openCollection}
            selected={selection.count}
            hidden={view === "hidden"}
            onAction={actOnSelection}
            onNewCollection={newCollectionForSelection}
            toBoard={toBoard}
            actions={menuActions}
          />
        ) : null}
        {trash.question}
        {rowMenu.menu}
        {Asked ? (
          <Asked.NewCollectionDialog
            count={newFor.length}
            onCreate={(name) => void collectionsPage.createWith(name, newFor)}
            onClose={() => setNewFor([])}
          />
        ) : null}
        {Asked ? (
          <Asked.MakerDialog
            ids={makerFor}
            records={records}
            onSave={(ids, name) => void Asked.saveMakers({ client, toast }, ids, name)}
            onClose={() => setMakerFor([])}
          />
        ) : null}
        {Chosen ? <Chosen.DragStack ref={dragOut.stack} /> : null}
        {Chosen ? <Chosen.CardNames grid={grid} on={mode === "library" && !inTrash} /> : null}
        {rediscover.on && RediscoverPart ? (
          <RediscoverPart.RediscoverPage
            place={rediscover}
            covered={stage.id}
            mediaOf={mediaOf}
            isMissing={files.isMissing}
            onMakeBoard={(itemIds, from) => createBoard({ itemIds }, from)}
          />
        ) : null}
        {play.on && PlayPart ? (
          <PlayPart
            client={client}
            ids={() => grid.current?.controller.rows.ids() ?? []}
            start={firstChosen()}
            recordOf={(id) => grid.current?.controller.records?.current(id)}
            // Under See Everything no card is in sight.
            cards={() => (everything.open ? null : (grid.current?.morphHost() ?? null))}
            mediaOf={mediaOf}
            size={size}
            name={search.props.place}
            hideWindowButtons={host.hideWindowButtons}
            presentingBoard={host.presentingBoard}
            onEnd={(id) => {
              playedLast.current = everything.open ? null : id;
              play.end();
            }}
          />
        ) : null}
        {boards.open && boards.drawing && BoardPart ? (
          <BoardPart.BoardPage
            key={boards.open.session.opening}
            open={boards.open}
            drawing={boards.drawing}
            covered={stage.id !== null}
            view={boardView}
            tidyKey={tidyBoard}
            onClose={closeBoard}
            onLeft={boardLeft}
            onRename={(name) => shownBoard && boards.rename(shownBoard.board, name)}
            onNamed={boards.named}
            onTrash={() => shownBoard && boards.trash(shownBoard.board)}
            onRestoreItems={boards.restoreItems}
            onBar={setBoardBar}
            onOpenItem={openOnBoard}
            library={besideBoard}
            panel={boardPanel}
            onAdd={boards.addHere}
            onTidy={boards.tidyHere}
            intake={boardIntake}
            agents={(back) => (
              <BoardAgents agents={agents} onOpenPage={openFromAgents} back={back} />
            )}
            picture={boardPicture}
            pdf={host.boardPDF}
            movie={host.boardMovie}
            hideWindowButtons={host.hideWindowButtons}
            presentingBoard={host.presentingBoard}
            toast={toast}
            create={createBoard}
            lookAgain={(size) => (shownBoard ? lookAgain(lookedAt, shownBoard.id, size) : null)}
            lookFor={lookFor}
            onLeftAt={(v, size) =>
              shownBoard && setLookedAt(leftAt(lookedAt, shownBoard.id, v, size))
            }
          />
        ) : null}
        {compare.open && ComparePage ? (
          <ComparePage
            key={compare.open.items.map((i) => i.id).join(" ")}
            opening={compare.open}
            stage={stage}
            grid={grid}
            client={client}
            store={store}
            mediaOf={mediaOf}
            pageMedia={pageMedia}
            size={size}
            announce={announce}
            onLeaving={compare.onLeaving}
            onEnd={compare.end}
            handle={compare.handle}
          />
        ) : null}
        {Stage ? (
          <Stage.StageLayer
            stage={stage}
            client={client}
            undo={undo}
            grid={grid}
            mediaOf={mediaOf}
            size={size}
            pageMedia={pageMedia}
            // The search is the library's: a save opened on a board was not found by it.
            foundOn={at.board === null ? foundOn : undefined}
            files={files}
            room={pictureRoom(inspector.shown)}
            openingRoom={inspector.room}
            inspector={label}
            openFile={openFile}
            defaultApp={fileCommands.menu.defaultApp}
            isTooLarge={host.isTooLarge}
            onReveal={fileCommands.reveal}
            onKeepInSight={inSight}
            onNote={saveEdits.onNote}
            pictures={pictures.stage}
            onDragOut={dragOut.onStageDrag}
            lifted={lifted}
            onTrash={() => {
              // In Sort and in Rediscover it goes on; else the stage closes.
              if (sort.session) sort.session.trash();
              else if (day) void rediscover.trash();
              else void actOnShown({ kind: "trash" });
            }}
            announce={announce}
          >
            {(page) =>
              rediscover.steps && !rediscover.labelled && RediscoverPart ? (
                <RediscoverPart.RediscoverAround
                  place={rediscover}
                  mediaOf={mediaOf}
                  paged={page !== undefined}
                  onMoreLike={moreLikeOld}
                />
              ) : (
                <Stage.FocusInspector
                  {...saveEdits}
                  // As `foundOn`: a save opened on a board was not found by the library's search.
                  search={at.board === null ? (at.query?.filter.text ?? "") : ""}
                  client={client}
                  // A similar one is opened in the focused view, not in Sort or among the day's saves.
                  stage={sorting || day ? { ...stage, show: showSave } : stage}
                  inspector={label}
                  page={page}
                  // A hidden collection is named on an item only from within one.
                  collections={isUnseen ? everyCollection : collections}
                  tags={snap?.tags ?? []}
                  library={store}
                  mediaOf={mediaOf}
                  fileMissing={stage.id !== null && files.missing.has(stage.id)}
                  onReveal={fileCommands.reveal}
                  onRestore={() => actOnShown({ kind: "restore" })}
                  onMoreLike={moreLike}
                  onCompare={sorting || day || compare.open ? undefined : compare.begin}
                  boards={boardList.boards}
                  onOpenBoard={openBoardAt}
                  onShowColor={itemsOfColor}
                  onShowMaker={itemsBy}
                />
              )
            }
          </Stage.StageLayer>
        ) : null}
        {sort.session && sort.view && SortPage ? (
          <SortPage
            session={sort.session}
            view={sort.view}
            client={client}
            collections={collections}
            mediaOf={mediaOf}
            right={pictureRoom(label.shown)}
            onRediscover={offerRediscover}
          />
        ) : null}
        {LinksLayer ? (
          <LinksLayer
            client={real}
            presses={pictures.presses}
            board={pictures.board}
            undo={undo}
            announce={announce}
            covered={overGrid}
            over={moveTells}
            onOpenItem={openOwn}
            onStop={pictures.onStop}
          />
        ) : null}
        {savedOne && collectionFile && FilePart ? (
          <FilePart
            key={savedOne.id}
            collection={savedOne}
            client={client}
            mediaOf={mediaOf}
            out={collectionFile}
            toast={toast}
            shelf={saving.shelf}
            onClosed={() => setSaving(null)}
          />
        ) : null}
        <IntakeLayer intake={intake} starting={start.showing} />
        <ShellPalette
          client={client}
          store={store}
          snap={snap}
          mediaOf={mediaOf}
          openItem={openSave}
          openCollection={(c) => showView(collectionView(c.id))}
          openSearch={(s) => kept.open(s.id)}
          openTag={(t) => showView(tagView(t.id))}
          recent={recent}
          boards={boardList.boards}
          openBoard={(id) => go({ board: id })}
          place={palettePlace}
          onFocusLost={focusGrid}
          search={paletteSearch}
          chipContext={searchConditions}
          onRunSearch={runSearch}
          actions={{
            mode: () => (at.board ? null : mode),
            setMode: showMode,
            showView,
            rediscover: openRediscover,
            inRediscover: () => rediscover.on,
            setSize,
            everything: everything.choice,
            keepAsPicture,
            play: play.start,
            add: intake.choose,
            bringIn: intake.chooseFolders,
            undo: undoNow,
            canUndo: undo.canUndo,
            redo: redoNow,
            canRedo: undo.canRedo,
            focusSearch: searchLibrary,
            canSearch: () => !start.whole,
            searchPlace: () => (at.board ? "the library" : search.props.place),
            selectAll: () => {
              const board = boardView.current;
              if (boardPanel.current?.selectAll()) return;
              if (board) board.engine.select(board.engine.doc.paint);
              else if (!everything.open) grid.current?.controller.selectAll();
            },
            hasFocused: () =>
              !shown() &&
              !sorting &&
              !everything.open &&
              (grid.current?.controller.focusIdx ?? -1) >= 0,
            openFocused: () => {
              const ctl = grid.current?.controller;
              if (ctl && ctl.focusIdx >= 0) openCard(ctl.rows.idAt(ctl.focusIdx));
            },
            settings: openSettings,
            samples: () => (samples.session ? "open" : samples.offered ? "closed" : null),
            toggleSamples: () => (samples.session ? samples.leave() : samples.open()),
          }}
        />
        {After ? (
          <>
            <After.MenuBar setMenuItems={setMenuItems} read={() => menuBarSays(After)} />
            <After.ArrivalNotices
              real={real}
              ownId={ownId}
              toasts={toasts}
              undo={undo}
              into={samples.session ? null : savesTo}
              onShow={showArrived}
            />
            {ownId && snap?.status === "ready" ? (
              <After.SavesNotice
                library={store}
                libraryId={ownId}
                collections={everyCollection}
                savesTo={savesTo}
                toast={toast}
              />
            ) : null}
            <After.UpdateNotice
              host={host}
              toasts={toasts}
              announce={announce}
              openWhatsNew={settings.openWhatsNew}
              onNote={setUpdateNote}
            />
          </>
        ) : null}
        {PairingPrompt ? (
          <PairingPrompt
            store={pairing}
            icon={realHost.appIcon}
            onError={toast}
            announce={announce}
          />
        ) : null}
        {OpenAnother ? <OpenAnother client={real} host={realHost} where={where} /> : null}
        <SettingsPart
          client={real}
          host={settings.host}
          pairing={pairing}
          where={where}
          onChanged={settingsChanged}
          onTookBack={undo.tookBack}
          onOpenChange={openChange}
          ownId={ownId}
          library={samples.session ? null : store}
          itemCount={realCounts ? realCounts.itemCount : (snap?.info?.itemCount ?? null)}
          inboxCount={realCounts ? realCounts.inboxCount : (snap?.inboxCount ?? null)}
          {...(initial?.settings ? { initialPage: initial.settings } : {})}
        />
        {announcer}
      </div>
    </ToastProvider>
  );
  return (
    <CollectionPicturesContext value={collectionPictures}>
      <BoardMarksContext value={boardMarks}>{page}</BoardMarksContext>
    </CollectionPicturesContext>
  );
}
