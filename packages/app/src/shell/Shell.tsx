// The app shell: the rail, the floating toolbar, the grid, the selection bar, the focused view
// and every state around them, wired to the Core API through @squurl/data.
import type {
  ActivityID,
  Collection,
  Item,
  ItemID,
  ItemKind,
  ItemSort,
  RGB24,
  SimilarState,
  Tag,
} from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import {
  type AddReport,
  addCondition,
  addFiles,
  addLinks,
  addPaths,
  addTag,
  addToCollection,
  batchOf,
  type Condition,
  changeState,
  colorOf,
  deleteForever,
  emptyTrash,
  type IngestFile,
  type IngestLink,
  LIKE_FIRST,
  type LibraryStoreOptions,
  likeEnd,
  likeOf,
  PartialChangeError,
  removeCondition,
  removeFromCollection,
  removeTag,
  SimilarQuery,
  searchWords,
  undo,
  unreadColor,
  updateCollection,
  withOptimisticRemoval,
} from "@squurl/data";
import {
  AgentMark,
  Button,
  closeMenus,
  createToastManager,
  Icon,
  modalOpen,
  type SettingsPage,
  ToastProvider,
} from "@squurl/ui";
import { FileQuestion, PanelLeft } from "lucide-react";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CollectionsView,
  hasFile,
  ItemMenu,
  type ItemMenuActions,
  NewCollectionDialog,
  useCollections,
} from "../collections/index.ts";
import { displayName, fullName } from "../collections/names.ts";
import { DRAG_OUT_MAX, dragOutSaves } from "../grid/drop.ts";
import {
  DragStack,
  type DragStackHandle,
  type FocusMorphHandle,
  FocusMorphLayer,
  followDrop,
  type GridHandle,
  type ItemDragSession,
  type ItemDragStart,
  MasonryGrid,
  neighbor,
  Selection,
} from "../grid/index.ts";
import { TrashMenu } from "../grid/TrashMenu.tsx";
import {
  browserHost,
  connectHost,
  type HostFiles,
  type HostServices,
  type LibraryFailure,
  type MediaUse,
  type SettingsControls,
} from "../host.ts";
import { usePart, usePreload } from "../lazy.ts";
import { type MenuItemTurn, openInTitle, useMenuBar, viewChecks } from "../menuBar.ts";
import { appearanceCommands, windowCommands } from "../palette/builtins.ts";
import { ShellPalette } from "../palette/index.tsx";
import { paletteCommands, usePaletteCommands } from "../palette/registry.ts";
import { PREFERENCES, perLibrary, usePreference } from "../preferences.ts";
import { type AgentsAtWorkOptions, useAgentsAtWork } from "./AgentsPopover.tsx";
import { useAnnouncer } from "./Announcer.tsx";
import { openAddress } from "./address.ts";
import { useAppearance } from "./appearance.ts";
import { arrivedWhileClosed, createArrivalRun, seenCounts } from "./arrivals.ts";
import { CollectionHead, HEAD_ROOM } from "./CollectionHead.tsx";
import { CollectionLineContent, useCollectionMarks } from "./CollectionMark.tsx";
import { cardWordsOf, plainHeight } from "./cardWords.tsx";
import { copyPictures } from "./clipboard.ts";
import { addedWords } from "./details.ts";
import {
  addedToasts,
  carriesSaves,
  type DropInto,
  draggedFiles,
  droppedLinks,
  dropTarget,
  dropWords,
  pastedAddress,
  placeDropLabel,
  withMissing,
} from "./dropIn.ts";
import type { FocusStageHandle, StagePage } from "./FocusStage.tsx";
import {
  firstScreen,
  GRID_LOADING,
  type GridStatus,
  progressed,
  useFirstFrame,
  waitingForRows,
} from "./firstFrame.ts";
import { START_DROP, whichEmpty } from "./firstLaunch.ts";
import { pageOf } from "./focusPage.ts";
import { useDebounced, useItemQuery, useLibrary } from "./hooks.ts";
import type { SimilarSource } from "./InspectorSimilar.tsx";
import { inspectorPlace, pictureRoom } from "./inspectorPlace.ts";
import { LikeEndLine } from "./LikeEnd.tsx";
import { cleanName, tagName as cleanTagName, itemLabel, itemName } from "./labels.ts";
import {
  AT_ONCE,
  daysLeft,
  deletedForever,
  FILE_MISSING_PANEL,
  foundWords,
  missingLabel,
  missingWords,
  onlyFirst,
  plural,
  TRASH_LINE,
  trashedByLine,
} from "./messages.ts";
import { takeOpenedFiles } from "./opened.ts";
import { useAppPlace } from "./PlaceNote.tsx";
import { usePairingStore } from "./pairingStore.ts";
import { focusStagePart, inspectorPart, pairingPromptPart, SHELL_PARTS } from "./parts.ts";
import { playerOf } from "./player.ts";
import { dropLabel, Rail, railDrop } from "./Rail.tsx";
import { RailToggle } from "./RailToggle.tsx";
import { useReadingNote } from "./ReadingNote.tsx";
import { type BarAction, SelectionBar } from "./SelectionBar.tsx";
import type { SettingsProps } from "./Settings.tsx";
import { SettingsPart } from "./SettingsPart.tsx";
import { ShellToolbar } from "./ShellToolbar.tsx";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  NoKindResults,
  NoResults,
  type StartWays,
  ViewLine,
} from "./States.tsx";
import { showItemView } from "./show-item.ts";
import { onlyFirstReturn, type TrashAsk, TrashQuestion } from "./Trash.tsx";
import { type UpdateNoteView, updatedToast, updateNote, useUpdateState } from "./updates.ts";
import { focusViewWidth, useInspectorPlace } from "./useInspectorPlace.ts";
import { checkedSource, useMissingFiles, useMissingSet } from "./useMissingFiles.ts";
import { usePictureCaptions } from "./usePictureCaptions.tsx";
import { samplesHost, useRealCounts, useSampleLibrary } from "./useSampleLibrary.ts";
import { type SearchClockOptions, useSearchConditions } from "./useSearchConditions.tsx";
import {
  type CardSize,
  type ColorSort,
  collectionOf,
  collectionView,
  colorOrder,
  columnsFor,
  type FixedView,
  type Mode,
  noKindsTitle,
  placeName,
  queryFor,
  tagOf,
  tagView,
  type ViewId,
  type ViewOrder,
  viewLine,
} from "./views.ts";
import { openingRect, type Size } from "./zoom.ts";

/** Where the shell starts; for stories, tests and deep links. */
export interface InitialState {
  mode?: Mode;
  view?: ViewId;
  search?: string;
  /** Select the first n items once they are laid out. */
  select?: number;
  /** The kinds the library shows (not remembered between launches); none is every kind. */
  kinds?: ItemKind[];
  /** The search's conditions beside the words (round 11, board 3), kinds apart. */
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

/** Test and probe hook: the grid, for scripted checks. Never read by the interface. */
export interface ShellProbe {
  grid: GridHandle<ItemID, Item> | null;
}
declare global {
  interface Window {
    __squurlShell?: ShellProbe;
  }
}

const NONE: never[] = [];
const NO_MOSAICS = new Map();
/** The missing glyph in a missing file's mark (lane MF1, board R14-3's `missing`). */
const MISSING_MARK = <Icon icon={FileQuestion} size={14} />;
const GAP = 16; // --sq-grid-gutter
const PAD = 16;
// DERIVED: the grid's top inset clears the floating toolbar (12 + 40 + 12).
const PAD_TOP = 64;
const NO_COLLECTIONS: readonly Collection[] = [];
const GRID_OPTIONS = { gap: GAP, padding: PAD, paddingTop: PAD_TOP };
// A view's line under the toolbar: its 40 px box and an 8 px gap above the cards (board R11-2).
const LINED_GRID_OPTIONS = { ...GRID_OPTIONS, paddingTop: PAD_TOP + 48 };
const gridOptions = (line: boolean, head: number | null, pageRetryMs: number | undefined) => {
  // A collection's name, and the line under it, take the room they measure (CollectionHead).
  const options =
    head !== null
      ? { ...GRID_OPTIONS, paddingTop: head }
      : line
        ? LINED_GRID_OPTIONS
        : GRID_OPTIONS;
  return pageRetryMs === undefined ? options : { ...options, pageRetryMs };
};

/** The window buttons' centers, from the window's top: on the toolbar's line, or the counter's. */
const TOOLBAR_LINE = 32;
const FOCUS_COUNTER_LINE = 32;
/** Board R11-1 w1: a trashed card's hover caption, its days left, after the board's clock. */
const trashCaption = (item: Item): string | null => daysLeft(item.trashedAt, Date.now());
/** Board R13-2 w1: over the days, the agent that moved it there, after the agents' icon. */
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

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

const isMeta = (e: KeyboardEvent) => e.metaKey || e.ctrlKey;

const TEXT_FIELD = "input, textarea, [contenteditable='true'], [contenteditable='']";

/** The event's target takes typing (a field), so keys and pastes belong to it. */
function isTextField(target: EventTarget | null): boolean {
  return !!(target as HTMLElement | null)?.closest?.(TEXT_FIELD);
}

/** One change this session made, undoable from its toast or with Cmd+Z. */
interface UndoEntry {
  /** The client the change was made on (the person's library, or the samples). */
  client: CoreClient;
  /** Oldest first; each leaves as it is undone, so trying again sends only the rest. */
  activityIds: ActivityID[];
  /** Undone, or on its way: nothing sends it again. */
  undone: boolean;
  /** The toast that offers it, closed once it is sent. */
  toastId?: string;
  /** Runs once it has been undone, from the toast or by Cmd+Z alike. */
  onUndone?: (() => void) | undefined;
}

/**
 * The core will not undo this change however often it is asked (something changed since, or its
 * record is gone). Kept on the log, it would stand before every earlier change.
 */
const refusedForGood = (e: unknown) =>
  e instanceof CoreError && (e.code === "CONFLICT" || e.code === "NOT_FOUND");

/** How many of this session's changes Cmd+Z can reach back through. */
const UNDO_LIMIT = 100;

/** Adds `v=<version>` to an image address once the item's media has become ready. */
export function withVersion(url: string | undefined, version: number): string | undefined {
  if (!url || version === 0 || /^(data|blob):/.test(url)) return url;
  const hash = url.indexOf("#");
  const [base, frag] = hash < 0 ? [url, ""] : [url.slice(0, hash), url.slice(hash)];
  return `${base}${base.includes("?") ? "&" : "?"}v=${version}${frag}`;
}

function placeOf(view: ViewId): "library" | "hidden" | "trash" {
  return view === "trash" ? "trash" : view === "hidden" ? "hidden" : "library";
}

export function Shell({
  client: real,
  host: realHost = browserHost,
  initial,
  library,
  agents: agentOptions,
  search: searchClock,
  pageRetryMs,
}: AppProps): ReactElement {
  // The sample library at run time (round 14, R14-2): while it shows, `client` and `host` are its
  // own; the person's library stays open underneath on `real`, which Settings, the pairing
  // prompt, the agents capsule and every add keep using.
  const swapped = useRef<(open: boolean) => void>(() => {});
  const sampleFailed = useRef<(title: string) => void>(() => {});
  const samples = useSampleLibrary(
    realHost,
    useCallback((open: boolean) => swapped.current(open), []),
    useCallback((title: string) => sampleFailed.current(title), []),
  );
  const client = samples.session?.client ?? real;
  const host = useMemo(
    () => (samples.session ? samplesHost(realHost, samples.session) : realHost),
    [realHost, samples.session],
  );
  const samplesOpen = useRef(false);
  samplesOpen.current = samples.session !== null;
  // A save whose file went missing (lane MF1): asked about only in the person's own library in
  // the Mac app; the sample library and a browser have no files to miss.
  const fileCheck = useMissingFiles(real, realHost.reveal !== undefined);
  const fileCheckNow = useRef(fileCheck);
  fileCheckNow.current = fileCheck;
  const missingIds = useMissingSet(samples.session ? null : fileCheck);
  const isMissing = useCallback((id: ItemID) => missingIds.has(id), [missingIds]);
  /** Whether a command that needs the file must leave this save out (read when it runs). */
  const missingNow = useCallback(
    (id: ItemID) => !samplesOpen.current && !!fileCheckNow.current?.isMissing(id),
    [],
  );
  /** A host command refused these saves: their files may have gone since they were asked about. */
  const refused = useCallback((ids: readonly ItemID[]) => {
    if (!samplesOpen.current) void fileCheckNow.current?.recheck(ids);
  }, []);
  const cardLabel = useCallback(
    (r: Item, id: ItemID) => (missingIds.has(id) ? missingLabel(itemLabel(r)) : itemLabel(r)),
    [missingIds],
  );
  const { store, snap } = useLibrary(client, library);
  // One pairing store for the panel and for Settings, whose "Review Request" brings the panel up.
  const pairing = usePairingStore(real);
  const PairingPrompt = usePart(pairingPromptPart);
  const FocusStage = usePart(focusStagePart);
  const Inspector = usePart(inspectorPart);
  // The parts the first frame does not draw, fetched just after it; counted in the first loads.
  const partsHere = usePreload(SHELL_PARTS);
  const [mode, setMode] = useState<Mode>(initial?.mode ?? "library");
  const [view, setView] = useState<ViewId>(initial?.view ?? "all");
  const [search, setSearch] = useState(initial?.search ?? "");
  const [size, setSize] = usePreference(PREFERENCES.cardSize);
  // One order and one set of kinds for every view of the library (board R11-2, as chosen).
  const [order, setOrder] = usePreference(PREFERENCES.order);
  const [kinds, setKinds] = useState<readonly ItemKind[]>(initial?.kinds ?? []);
  const debounced = useDebounced(search, 150);
  const raw = search.trim() === "" ? "" : debounced;
  const searchRef = useRef<HTMLInputElement>(null);
  const focusField = useCallback(() => {
    requestAnimationFrame(() => searchRef.current?.focus());
  }, []);
  const onViewRef = useRef<(v: ViewId) => void>(() => {});
  const conditions = useSearchConditions({
    initial: initial?.conditions,
    libraryId: snap?.info?.id,
    keepRecents: !samples.session,
    tags: snap?.tags ?? NONE,
    collections: snap?.collections ?? NONE,
    mosaics: snap?.mosaics ?? NO_MOSAICS,
    view,
    onView: useCallback((v: ViewId) => onViewRef.current(v), []),
    search,
    setSearch,
    setKinds,
    focusSearch: focusField,
    clock: searchClock,
  });
  const chipFilter = conditions.filter;
  // The core never sees a typed form still being written; Escape keeps it as words (round 11, board 3).
  const words =
    raw !== "" && raw === conditions.props.dismissed
      ? raw
      : searchWords(raw, conditions.props.catalog);
  const text = words.trim() === "" ? "" : words;
  const clearChips = conditions.setChips;
  // A Color chip (round 14) sends `nearest_color` and shows "Closest Color" in the Order; another
  // order chosen under it re-sorts the same set and leaves the stored order as it was. A new
  // color starts nearest first again; under a "Like" chip "Most Alike" rules.
  const chipColor = likeOf(conditions.chips) === null ? colorOf(conditions.chips) : null;
  const [colorSort, setColorSort] = useState<ColorSort | null>(null);
  // Removing the chip forgets the order chosen under it: the same color again starts nearest.
  if (colorOf(conditions.chips) === null && colorSort !== null) setColorSort(null);
  const chipOrder = colorOrder(conditions.chips, colorSort);
  const sentOrder = chipOrder ?? order;
  const viewQuery = useMemo(
    () => (mode === "library" ? queryFor(view, text, sentOrder, kinds, chipFilter) : null),
    [mode, view, text, sentOrder, kinds, chipFilter],
  );
  // More like this (round 14, R14-1 A): a "Like" chip makes the grid the pictures nearest to
  // one, the other conditions narrowing them. "Show 50 More" and another order are this chip's
  // own: a new chip starts at the 50 nearest, most alike first.
  const like = likeOf(conditions.chips);
  const [likeAsk, setLikeAsk] = useState<{ id: ItemID; limit: number; sort: ItemSort | null }>();
  const likeQ = useMemo(
    () =>
      like === null
        ? null
        : likeAsk?.id === like
          ? likeAsk
          : { id: like, limit: LIKE_FIRST, sort: null },
    [like, likeAsk],
  );
  // The limit is not part of the query's key: Show 50 more asks again in place (below).
  const query = useItemQuery(client, viewQuery, likeQ);
  const gridSource = useMemo(
    () => query && checkedSource(query, () => (samplesOpen.current ? null : fileCheckNow.current)),
    [query],
  );
  const [likeAnswer, setLikeAnswer] = useState<{
    state: SimilarState;
    got: number;
    asked: number;
  } | null>(null);
  useEffect(() => {
    setLikeAnswer(null);
    if (!(query instanceof SimilarQuery)) return;
    return query.subscribeState(() => {
      if (query.state)
        setLikeAnswer({ state: query.state, got: query.got, asked: query.like.limit });
    });
  }, [query]);
  useEffect(() => {
    if (query instanceof SimilarQuery && likeQ) void query.more(likeQ.limit);
  }, [query, likeQ]);
  // The picture the chip stands for: its title and image for the chip. Trashed or deleted
  // meanwhile, the chip goes and the search goes on with what is left (decision 8).
  const [likeItem, setLikeItem] = useState<Item | null>(null);
  const chipsNow = useRef(conditions.chips);
  chipsNow.current = conditions.chips;
  const clearLike = conditions.setChips;
  useEffect(() => {
    setLikeItem(null);
    if (like === null) return;
    let live = true;
    const gone = () => {
      if (live) clearLike(removeCondition(chipsNow.current, { type: "like", id: like }));
    };
    const read = () =>
      void client.call("items.get", { ids: [like] }).then(
        (r) => {
          const item = r.items[0];
          if (!live) return;
          if (!item || item.trashedAt) gone();
          else setLikeItem(item);
        },
        (e) => {
          if (e instanceof CoreError && e.code === "NOT_FOUND") gone();
        },
      );
    read();
    const off = store?.onItemsChanged((c) => {
      if (c.truncated || c.itemIds.includes(like)) read();
    });
    return () => {
      live = false;
      off?.();
    };
  }, [client, store, like, clearLike]);
  const pictureNotes = usePictureCaptions(client, viewQuery?.filter.text ?? "");

  const grid = useRef<GridHandle<ItemID, Item>>(null);
  const morph = useRef<FocusMorphHandle<ItemID>>(null);
  const stage = useRef<FocusStageHandle>(null);
  const shellRoot = useRef<HTMLDivElement>(null);
  // Which input came last, for the focus ring on a card. A press focuses its card from script, which
  // browsers count as keyboard focus, so :focus-visible alone would ring a card only clicked. Kept
  // here, not by the grid: a new grid (the samples opened, a mode changed) must know it too.
  // Asked as focus lands, the same says whether the focused control was reached by keyboard:
  // `:focus-visible` cannot, as the next key turns it on for a control that a click focused.
  const focusByKey = useRef(false);
  useEffect(() => {
    const el = shellRoot.current;
    if (!el) return;
    const onPointer = () => {
      el.dataset.byPointer = "";
    };
    const onKey = (e: KeyboardEvent) => {
      // A modifier held for a click is still the pointer's.
      if (!["Meta", "Shift", "Control", "Alt"].includes(e.key)) delete el.dataset.byPointer;
    };
    const onFocus = () => {
      focusByKey.current = el.dataset.byPointer === undefined;
    };
    window.addEventListener("pointerdown", onPointer, { capture: true });
    window.addEventListener("keydown", onKey, { capture: true });
    window.addEventListener("focusin", onFocus);
    return () => {
      window.removeEventListener("focusin", onFocus);
      window.removeEventListener("pointerdown", onPointer, { capture: true });
      window.removeEventListener("keydown", onKey, { capture: true });
    };
  }, []);
  // Set when the focused view opens; focus moves into it once it has rendered.
  const focusDialog = useRef(false);
  // Set by Rename… in the card's menu: the focused view opens with focus in the title field.
  const renameNext = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLElement>(null);
  const toasts = useMemo(() => createToastManager(), []);
  // Opening an address and copying go through the host where it has commands for them.
  useEffect(() => connectHost(host, (title) => void toasts.add({ title })), [host, toasts]);
  const reveal = host.reveal;
  const onReveal = useMemo(
    () =>
      reveal
        ? (id: ItemID) => {
            if (missingNow(id)) {
              toasts.add({ title: missingWords(1) });
              return Promise.resolve();
            }
            return reveal(id).catch(() => {
              refused([id]);
              toasts.add({ title: "Could not show the file in Finder" });
            });
          }
        : undefined,
    [reveal, toasts, missingNow, refused],
  );
  const [announcer, announce] = useAnnouncer();
  useReadingNote(store, snap?.reading ?? null, announce);
  const place = useAppPlace(real);
  // Round 15, R15-1: the rail hidden by hand, remembered as the card size is. While the app runs
  // from a temporary place the rail shows whatever is stored (its note says how to move the app);
  // the toggle still hides it for the session and writes nothing.
  const [storedRailHidden, setStoredRailHidden] = usePreference(PREFERENCES.railHidden);
  const [sessionRailHidden, setSessionRailHidden] = useState<boolean | null>(null);
  const temporary = !!place;
  const railHidden = sessionRailHidden ?? (temporary ? false : storedRailHidden);
  const railHiddenNow = useRef(railHidden);
  railHiddenNow.current = railHidden;
  const toggleRail = useCallback(() => {
    const next = !railHiddenNow.current;
    if (temporary) setSessionRailHidden(next);
    else setStoredRailHidden(next);
  }, [temporary, setStoredRailHidden]);
  // A toggle that was clicked is gone once the rail turns: the other one takes the focus.
  const toggleRailByButton = useCallback(() => {
    const hiding = !railHiddenNow.current;
    toggleRail();
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body && active.isConnected) return;
      const other = shellRoot.current?.querySelector<HTMLElement>(
        hiding ? ".sq-shell-rail-show" : ".sq-shell-rail-hide",
      );
      other?.focus({ preventScroll: true });
    });
  }, [toggleRail]);
  const [appearance, chooseAppearance] = useAppearance(host.setAppearance);
  usePaletteCommands(appearanceCommands(() => appearance, chooseAppearance));
  usePaletteCommands([
    {
      id: "rail.toggle",
      label: railHidden ? "Show Sidebar" : "Hide Sidebar",
      keywords: ["rail"],
      shortcut: ["⌃", "⌘", "S"],
      icon: PanelLeft,
      run: toggleRail,
      order: 45,
    },
  ]);
  // ⌃⌘S from anywhere in the window but under a dialog; taken, so View › Hide Sidebar does not
  // run too (WebKit offers the key to the page first).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !e.ctrlKey || !e.metaKey || e.shiftKey || e.altKey) return;
      if (e.code !== "KeyS" && e.key.toLowerCase() !== "s") return;
      if (modalOpen()) return;
      e.preventDefault();
      if (!e.repeat) toggleRail();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleRail]);
  // The menu bar: a chosen item runs the registry's command of its id, if available now (its
  // titles and states: `useMenuBar` below). A menu left open in the page would stay where it was
  // while the command changes what is under it: it closes first, as another menu would.
  const { onMenuCommand, setMenuItems, setWindowButtons } = host;
  useEffect(
    () => onMenuCommand?.((id) => closeMenus(() => void paletteCommands.run(id))),
    [onMenuCommand],
  );
  const revealApp = host.revealApp;
  const onShowApp = useMemo(
    () => (revealApp ? () => void revealApp().catch(() => {}) : undefined),
    [revealApp],
  );

  const [status, setStatus] = useState<GridStatus>(GRID_LOADING);
  const [gridError, setGridError] = useState<unknown>(null);
  const [selected, setSelected] = useState(0);
  // The one selected save, for File › Open in Default App.
  const [sole, setSole] = useState<ItemID | null>(null);
  const [columns, setColumns] = useState(4);
  // A drop from outside on its way: where it goes, the words by the pointer over a collection.
  const [dropping, setDropping] = useState<{
    into: DropInto | null;
    label: string | null;
    over: boolean;
  } | null>(null);
  // No library is open: the window takes no drop, no paste and no library key.
  const closed = useRef(false);
  closed.current = snap?.status === "error";
  const [focusId, setFocusId] = useState<ItemID | null>(null);
  // The window buttons sit on the toolbar's line while the rail is hidden (the board's 32: the
  // toolbar's top plus half its height), and on the focused view's counter line while it is open
  // (FX4 decision 12: its top, 12, plus half its 40); back to what was asked before as it closes.
  const focusOpen = focusId !== null;
  useEffect(() => {
    setWindowButtons?.(focusOpen ? FOCUS_COUNTER_LINE : railHidden ? TOOLBAR_LINE : null);
  }, [setWindowButtons, railHidden, focusOpen]);
  const [focusItem, setFocusItem] = useState<Item | null>(null);
  // Under 832 the Inspector is aside and the picture takes the focused view (round 15, B).
  const inspector = useInspectorPlace(shellRoot, focusId !== null);
  const { current: inspectorAt, toggle: toggleInspector } = inspector;
  // The item the focused view shows, set at once (state lags a render). Answers for an item the
  // person has already moved on from (J/K, close) are dropped.
  const focusShown = useRef<ItemID | null>(null);
  const takeFocusItem = useCallback((id: ItemID, item: Item | null) => {
    if (focusShown.current === id) setFocusItem(item);
  }, []);

  // A new query starts loading.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per query.
  useLayoutEffect(() => {
    setStatus(GRID_LOADING);
    setGridError(null);
  }, [query]);

  // Columns follow the grid width and the chosen card size (the area remounts with the mode).
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measured when the mode changes.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const update = () => setColumns(columnsFor(el.clientWidth - PAD * 2, size, GAP));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size, mode]);

  // Rows the core changed after the first load replace the grid's rows in place.
  useEffect(() => {
    if (!query) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      const ctl = grid.current?.controller;
      if (!ctl) return;
      // Still laying out the first load: try again shortly with the latest rows.
      if (!ctl.replaceRows(query.rows(), query.total)) timer = setTimeout(apply, 100);
    };
    const off = query.subscribe(() => {
      clearTimeout(timer);
      apply();
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [query]);

  // Changes from any client: refresh the view if they can touch it, refetch changed records.
  useEffect(() => {
    if (!store || !query) return;
    return store.onItemsChanged((change) => {
      if (query.affectedBy(change.entities)) void query.refresh();
      // A truncated change lists only some of the items it touched: any record may be stale.
      grid.current?.controller.invalidateRecords(change.truncated ? "all" : change.itemIds);
      if (focusId && (change.truncated || change.itemIds.includes(focusId))) {
        void client.call("items.get", { ids: [focusId] }).then(
          (r) => takeFocusItem(focusId, r.items[0] ?? null),
          () => {},
        );
      }
    });
  }, [store, query, client, focusId, takeFocusItem]);

  // Test hook.
  useEffect(() => {
    window.__squurlShell = {
      get grid() {
        return grid.current;
      },
    };
  }, []);

  // ------------------------------------------------------------------ toasts

  // Changes made in this session, oldest first, for Cmd+Z. Each is undone once, from its toast
  // or from the keyboard, whichever comes first; undos run one after another.
  const undoLog = useRef<UndoEntry[]>([]);
  // The person's own log, set aside while the samples show (decision 11).
  const realLog = useRef<UndoEntry[] | null>(null);
  // One chain per client: an undo in the samples that never answers (they were left while it
  // ran, and their core ended) never holds up one in the person's library.
  const undoChains = useRef(new WeakMap<CoreClient, Promise<void>>());
  // Pictures arriving from a watched folder or the iPhone (round 17, R17-2 c): one quiet toast
  // per run, after any Undo toast of the person's own (counted here) has gone.
  const undoShowing = useRef(0);
  const showArrivals = useRef<(ids: readonly ItemID[]) => void>(() => {});
  // Called as an arrival toast is shown: the kept counts take what it says (R17-2 d).
  const arrivalsSaid = useRef<() => void>(() => {});
  const arrivals = useMemo(
    () =>
      createArrivalRun({
        visible: () => document.visibilityState !== "hidden",
        waiting: () => undoShowing.current > 0,
        show: (id, title, onShow, gone) => {
          // Show acts once (a double click opens the Inbox once) and the toast then goes.
          let shown = false;
          toasts.add({
            id,
            title,
            actionProps: {
              children: "Show",
              onClick: () => {
                if (shown) return;
                shown = true;
                toasts.close(id);
                onShow();
              },
            },
            onClose: gone,
          });
          arrivalsSaid.current();
        },
        open: (ids) => showArrivals.current(ids),
      }),
    [toasts],
  );
  const runUndo = useRef<(entry: UndoEntry) => void>(() => {});
  /** A toast whose button undoes `entry`. Arrivals wait until it has gone. */
  const offerUndo = useCallback(
    (entry: UndoEntry, title: string, button: string, description?: readonly string[]) => {
      undoShowing.current++;
      entry.toastId = toasts.add({
        title,
        ...(description ? { description } : {}),
        actionProps: { children: button, onClick: () => runUndo.current(entry) },
        onClose: () => {
          undoShowing.current = Math.max(0, undoShowing.current - 1);
          arrivals.flush();
        },
      });
    },
    [toasts, arrivals],
  );
  runUndo.current = (entry) => {
    if (entry.undone) return;
    entry.undone = true;
    if (entry.toastId) toasts.close(entry.toastId);
    const send = async () => {
      for (let id = entry.activityIds.at(-1); id; id = entry.activityIds.at(-1)) {
        await undo(entry.client, [id]);
        entry.activityIds.pop();
      }
    };
    const chain = undoChains.current.get(entry.client) ?? Promise.resolve();
    undoChains.current.set(
      entry.client,
      chain.then(send).then(
        () => {
          entry.onUndone?.();
          announce("Undone");
        },
        (e: unknown) => {
          const title = `Could not undo: ${message(e)}`;
          if (refusedForGood(e)) {
            toasts.add({ title });
            return;
          }
          // Still on the log in its own place: Cmd+Z or the toast sends it again.
          entry.undone = false;
          offerUndo(entry, title, "Try Again");
        },
      ),
    );
  };
  const undoLatest = useCallback(() => {
    const entry = undoLog.current.findLast((e) => !e.undone);
    if (entry) runUndo.current(entry);
  }, []);

  // The client that shows now (the samples' while they are open).
  const shownClient = useRef<CoreClient>(real);
  shownClient.current = client;
  /**
   * Puts a change on its own client's log: the person's (set aside while the samples show) or the
   * samples' while they are open. Null for a change of samples already left, which has none.
   */
  const record = useCallback(
    (
      activityIds: readonly ActivityID[],
      on: CoreClient,
      onUndone?: () => void,
    ): UndoEntry | null => {
      const log =
        on === real
          ? (realLog.current ?? undoLog.current)
          : on === shownClient.current
            ? undoLog.current
            : null;
      if (!log || activityIds.length === 0) return null;
      const entry: UndoEntry = {
        client: on,
        activityIds: [...activityIds],
        undone: false,
        onUndone,
      };
      log.push(entry);
      if (log.length > UNDO_LIMIT) log.splice(0, log.length - UNDO_LIMIT);
      return entry;
    },
    [real],
  );
  const toast = useCallback(
    (
      title: string,
      activityIds: readonly ActivityID[] = [],
      on: CoreClient = client,
      description?: readonly string[],
      onUndone?: () => void,
    ) => {
      const entry = record(activityIds, on, onUndone);
      if (entry) offerUndo(entry, title, "Undo", description);
      else toasts.add({ title, ...(description ? { description } : {}) });
    },
    [toasts, offerUndo, record, client],
  );
  // An undo made in Settings' activity feed: the person's own change, on the same log, so Cmd+Z
  // (once Settings is closed) takes it back. No toast: the feed itself shows the result.
  // Settings, the agents capsule and the collection marks act on the person's library.
  const recordUndo = useCallback(
    (activityIds: readonly ActivityID[]) => void record(activityIds, real),
    [record, real],
  );
  const settingsChanged = useCallback<NonNullable<SettingsProps["onChanged"]>>(
    (activityIds, said) => {
      if (said) toast(said.title, activityIds, real, undefined, said.onUndone);
      else recordUndo(activityIds);
    },
    [toast, recordUndo, real],
  );

  // The toolbar's agents button (round 12, board 1): an undo from its popover goes on the same log.
  const notice = useCallback((title: string) => void toasts.add({ title }), [toasts]);
  const agents = useAgentsAtWork(real, {
    clock: agentOptions?.clock,
    announce,
    onUndone: recordUndo,
    notice,
  });
  // A collection an agent app changed (round 12, board 1, w7 to w9): its dot and its line. The
  // line gone with focus on its Undo, focus goes to the grid, as when the selection bar closes.
  const focusGrid = useCallback(() => {
    // A Return still held from the Undo must not open the card that focus lands on.
    const held = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !e.repeat) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const released = (e: KeyboardEvent) => {
      if (e.key !== "Enter") return;
      window.removeEventListener("keydown", held, true);
      window.removeEventListener("keyup", released, true);
    };
    window.addEventListener("keydown", held, true);
    window.addEventListener("keyup", released, true);
    // For a second, as the undone items leave the grid (focus may land on one of them first).
    const until = performance.now() + 1000;
    const keep = () => {
      const a = document.activeElement;
      if (!a || a === document.body) grid.current?.focus();
      if (performance.now() < until) requestAnimationFrame(keep);
    };
    requestAnimationFrame(keep);
  }, []);
  const changed = useCollectionMarks(real, agents.watch, {
    current: mode === "library" ? collectionOf(view) : null,
    collections: snap?.collections ?? NO_COLLECTIONS,
    announce,
    onUndone: recordUndo,
    notice,
    onFocusLeaving: focusGrid,
  });
  // "Open Agents Page": Settings' own controls, as its menu item and Cmd+, use them.
  const settings = useRef<SettingsControls | null>(null);
  const settingsHost = useMemo<HostServices>(
    () => ({
      ...realHost,
      connectSettings: (controls) => {
        settings.current = controls;
        const off = realHost.connectSettings?.(controls);
        return () => {
          if (settings.current === controls) settings.current = null;
          off?.();
        };
      },
    }),
    [realHost],
  );
  // Settings' Library line counts the person's library while the samples show (decision 10).
  const realCounts = useRealCounts(real, !!samples.session, library?.countInbox ?? true);
  // Squurl's own updates (round 18): the note at the rail's foot and the toast once after one.
  const update = useUpdateState(host);
  // Notes put away with "Later" in this run, by note and version.
  const [later, setLater] = useState<ReadonlySet<string>>(() => new Set());
  const updates = host.updates;
  const noteWords = updateNote(update, later);
  const version = update?.available ?? "";
  const { key: nk, title: nt, text: nx, act: na } = noteWords ?? {};
  const note = useMemo<UpdateNoteView | null>(() => {
    if (!nk || !nt || !nx || !na || !updates) return null;
    const ready = nk.startsWith("ready:");
    return {
      key: nk,
      title: nt,
      text: nx,
      act: na,
      // A refused restart or check says nothing: no board gives words for it.
      onAct: () => void (ready ? updates.restart() : updates.check()).catch(() => {}),
      onLater: () => {
        setLater((was) => new Set(was).add(nk));
        // The ready note is put away for its version; the failed one only for this run.
        if (ready) void updates.dismissNote(version).catch(() => {});
      },
    };
  }, [nk, nt, nx, na, version, updates]);
  // Said once when a note appears, as the reading note is.
  const said = note ? `${note.title}. ${note.text}` : null;
  useEffect(() => {
    if (said) announce(said);
  }, [said, announce]);
  const toastTitle = updatedToast(update);
  const toasted = useRef(false);
  useEffect(() => {
    if (!toastTitle || toasted.current || !updates) return;
    toasted.current = true;
    toasts.add({
      title: toastTitle,
      actionProps: { children: "What’s New", onClick: () => settings.current?.openWhatsNew?.() },
    });
    void updates.acknowledgeUpdated().catch(() => {});
  }, [toastTitle, updates, toasts]);
  // "Manage Tags…" at the foot of the Inspector's and the search's lists of tags (R16-2).
  const manageTags = useCallback(() => settings.current?.open("tags"), []);
  const likeChip = useMemo(
    () =>
      likeItem
        ? {
            // Titles are untrusted (pages and agents write them): cleaned as every name is.
            title: cleanName(itemName(likeItem)) || null,
            src: withVersion(
              host.mediaUrl(likeItem, "card"),
              store?.mediaVersion(likeItem.id) ?? 0,
            ),
            color:
              likeItem.color == null
                ? "var(--sq-fill-control)"
                : `#${likeItem.color.toString(16).padStart(6, "0")}`,
          }
        : null,
    [likeItem, host, store],
  );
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
      ...conditions.props,
      onManageTags: manageTags,
      like: likeChip,
      loadColors: () =>
        client.call("library.colors").then((answer) => answer.colors.map((c) => c.color)),
      sampleColor: host.sampleColor,
      liveBatch,
    }),
    [conditions.props, manageTags, likeChip, client, host.sampleColor, liveBatch],
  );
  // Under a "Like" chip the View menu's Order holds "Most Alike" first; another order re-sorts
  // the same set and leaves the window's stored order as it was (decision 7).
  const onOrder = useCallback(
    (o: ViewOrder) => {
      if (likeQ) setLikeAsk({ ...likeQ, sort: o === "alike" ? null : o });
      else if (chipColor !== null)
        setColorSort({ color: chipColor, sort: o === "alike" ? "nearest_color" : o });
      else if (o !== "alike") setOrder(o);
    },
    [likeQ, chipColor, setOrder],
  );
  const setAgentsOpen = agents.setOpen;
  const openAgentsPage = useCallback(() => {
    setAgentsOpen(false);
    // After the popover hands focus back to the agents button, so Settings returns it there.
    requestAnimationFrame(() => settings.current?.open("agents"));
  }, [setAgentsOpen]);

  // ----------------------------------------------------------------- actions

  const idsIn = useCallback((s: Selection<ItemID>): ItemID[] => {
    const ctl = grid.current?.controller;
    if (!ctl) return [];
    return s.all ? s.toArray(ctl.rows.rows.map((r) => r[0])) : s.toArray(s.set);
  }, []);
  const selectedIds = useCallback(
    (): ItemID[] => (grid.current ? idsIn(grid.current.controller.selection) : []),
    [idsIn],
  );

  // One action on some items, said in a toast with its Undo (also Cmd+Z). Resolves true once the
  // core has made the change, false when it was refused (the toast says why).
  const act = useCallback(
    async (action: BarAction, ids: ItemID[]): Promise<boolean> => {
      if (ids.length === 0) return false;
      const done = (k: number) => {
        const n = plural(k, "item");
        switch (action.kind) {
          case "trash":
            return `Moved ${n} to Trash`;
          case "restore":
            return `Restored ${n}`;
          case "hide":
            return `Hid ${n}`;
          case "unhide":
            return `Unhid ${n}`;
          case "collection":
            return `Added ${n} to ${action.name}`;
          case "uncollect":
            return `Removed ${n} from ${action.name}`;
          case "cover":
            return `Set the cover of ${action.name}`;
          case "tag":
            return `Tagged ${n} “${cleanTagName(action)}”`;
        }
      };
      try {
        let r: { activityIds: ActivityID[] };
        switch (action.kind) {
          case "trash":
          case "restore":
          case "hide":
          case "unhide":
            r = await withOptimisticRemoval(query, ids, () =>
              changeState(client, action.kind, ids),
            );
            break;
          case "collection": {
            const added = await addToCollection(client, action.id, ids);
            // Dropping saves on the collection they are already in changes nothing: say so,
            // rather than claim they were added (and offer no Undo for a change not made).
            if (added.changed === 0) {
              toast(
                ids.length === 1
                  ? `Already in ${action.name}`
                  : `${plural(ids.length, "item")} are already in ${action.name}`,
              );
              return true;
            }
            r = added;
            toast(done(added.changed), r.activityIds);
            return true;
          }
          case "uncollect":
            r = await withOptimisticRemoval(query, ids, () =>
              removeFromCollection(client, action.id, ids),
            );
            break;
          case "cover":
            r = await updateCollection(client, action.id, { coverItemId: ids[0] ?? null });
            break;
          case "tag":
            r = await addTag(client, action.name, ids);
            break;
        }
        toast(done(ids.length), r.activityIds);
        return true;
      } catch (e) {
        if (e instanceof PartialChangeError) {
          // Part of a large selection went through: say how much, and offer to undo that part.
          const rest = plural(e.requested - e.doneIds.length, "item");
          toast(`${done(e.doneIds.length)}. ${rest} could not be changed: ${message(e)}`, [
            ...e.done.activityIds,
          ]);
        } else toast(`Could not change ${plural(ids.length, "item")}: ${message(e)}`);
        return false;
      }
    },
    [client, query, toast],
  );
  const runAction = useCallback(
    async (action: BarAction) => void (await act(action, selectedIds())),
    [act, selectedIds],
  );

  const clearSelection = useCallback(() => grid.current?.controller.clearSelection(), []);

  // The Trash (board R11-1, A): its two questions, then a toast with no Undo. Nothing leaves the
  // grid until the core has deleted it; then it leaves at once, before the grid's next read.
  const [ask, setAsk] = useState<TrashAsk | null>(null);
  const asker = useRef<HTMLElement | null>(null);
  // The answered question leaves the Trash empty: focus then goes where it shows (focusAfter).
  const emptied = useRef(false);
  const askDelete = useCallback(
    (from?: HTMLElement) => {
      const ids = selectedIds();
      if (ids.length === 0) return;
      const one = ids.length === 1 ? ids[0] : undefined;
      const rec = one ? grid.current?.controller.records?.get(one) : undefined;
      asker.current = from ?? null;
      const name = rec ? itemName(rec) : "";
      setAsk({ kind: "delete", ids, ...(name ? { title: name } : {}) });
    },
    [selectedIds],
  );
  const leave = useCallback(
    (ids: readonly ItemID[]) => {
      if (query && ids.length > 0) query.commit(query.removeOptimistic(ids));
    },
    [query],
  );
  const answer = useCallback(
    async (a: TrashAsk) => {
      const n = a.kind === "empty" ? a.count : a.ids.length;
      try {
        if (a.kind === "empty") {
          const deleted = await emptyTrash(client);
          leave(query?.rows().map((r) => r[0]) ?? []);
          toast(deletedForever(deleted));
        } else {
          const r = await deleteForever(client, a.ids);
          leave(r.deletedIds);
          toast(deletedForever(r.deleted));
        }
      } catch (e) {
        if (e instanceof PartialChangeError) {
          leave(e.doneIds);
          const rest = plural(e.requested - e.doneIds.length, "item");
          toast(`${deletedForever(e.done.changed)}. ${rest} could not be changed: ${message(e)}`);
        } else toast(`Could not change ${plural(n, "item")}: ${message(e)}`);
      }
    },
    [client, query, leave, toast],
  );

  // Collections: the mode's controller, a new collection for the selection, dragging onto one.
  const showCollections = useCallback(() => setMode("collections"), []);
  const collections = useCollections({ client, store, toast, showCollections });
  const [newFor, setNewFor] = useState<ItemID[]>([]);
  const onNewCollectionFor = useCallback(() => setNewFor(selectedIds()), [selectedIds]);

  // Dragging saves onto the rail (board R11-5): a collection, Hidden or Trash. The rows mark
  // themselves; nothing is sent before the drop, and the drop is the built action with its toast.
  const stack = useRef<DragStackHandle>(null);
  const railCollections = useRef(snap?.collections);
  railCollections.current = snap?.collections;
  // A drag of our own went out of the window (`host.dragOut`): until the host answers, or the
  // next press in the page, the window takes no drop, so a drag that comes back adds nothing.
  const draggedOut = useRef(false);
  useEffect(() => {
    const clear = () => {
      draggedOut.current = false;
    };
    window.addEventListener("pointerdown", clear, { capture: true });
    return () => window.removeEventListener("pointerdown", clear, { capture: true });
  }, []);
  // The records of some saves: the grid's, and the rest read from the core (`items.get`, at most
  // DRAG_OUT_MAX ids, its own limit). A save that cannot be read is left out of the map, and a
  // read that fails is handed to `failed`.
  const recordsFor = useCallback(
    async (
      ids: readonly ItemID[],
      failed?: (e: unknown) => void,
    ): Promise<ReadonlyMap<ItemID, Item>> => {
      const cached = grid.current?.controller.records;
      const out = new Map<ItemID, Item>();
      const missing: ItemID[] = [];
      for (const id of ids) {
        const r = cached?.get(id);
        if (r) out.set(id, r);
        else missing.push(id);
      }
      if (missing.length) {
        const r = await client.call("items.get", { ids: missing }).catch((e: unknown) => {
          failed?.(e);
          return null;
        });
        for (const item of r?.items ?? []) out.set(item.id, item);
      }
      return out;
    },
    [client],
  );
  // Cmd+C and Edit > Copy: the selected saves that have a file (at most 500), as the card's
  // menu's Copy. The time of the last Cmd+C keeps the copy event it may cause from copying twice.
  const copiedByKey = useRef(0);
  const saidFirst = useCallback(
    (command: string, selected: number) => {
      const title = onlyFirst(command, selected);
      if (title) toasts.add({ title });
    },
    [toasts],
  );
  const copySelection = useCallback(async () => {
    const all = selectedIds();
    const ids = all.slice(0, AT_ONCE);
    const records = await recordsFor(ids);
    const files = ids.filter((id) => hasFile(records.get(id)));
    // A missing file is left out; when every file is missing, that is said (lane MF1).
    const there = files.filter((id) => !missingNow(id));
    if (there.length > 0) {
      // A refusal may mean a file went since it was asked about: asked again.
      if (await copyPictures(there)) saidFirst("Copy", all.length);
      else refused(there);
    } else if (files.length > 0) toasts.add({ title: missingWords(files.length) });
  }, [recordsFor, selectedIds, missingNow, toasts, refused, saidFirst]);
  const onItemDragStart = useCallback(
    (info: ItemDragStart<ItemID>, e: PointerEvent): ItemDragSession | undefined => {
      const total = grid.current?.controller.total ?? 0;
      const count = info.selection.size(total);
      const drop = (el: HTMLElement | null) =>
        el ? railDrop(el.dataset.drop, railCollections.current ?? []) : null;
      // Over the rail what travels is drawn small, and its words start clear of the rail.
      const rail = document.querySelector(".sq-shell-rail")?.getBoundingClientRect();
      const inRail = (x: number, y: number) =>
        !!rail && x >= rail.left && x <= rail.right && y >= rail.top && y <= rail.bottom;
      const { pictures, grab } = info;
      let saidTooMany = false;
      let saidMissing = false;
      // A read of the records that failed (then nothing may leave the window), said once.
      let unread: { error: unknown } | null = null;
      let saidUnread = false;
      const readFailed = (error: unknown) => {
        unread = { error };
      };
      // What a drag out would carry is read now, while the pointer is still in the window: a
      // save whose record the grid has not loaded (off screen) is fetched, so a link goes as a
      // link and a note as its text, never as a missing original.
      let known: Promise<ReadonlyMap<ItemID, Item>> | undefined;
      const ids = () => [...idsIn(info.selection).filter((id) => id !== info.id), info.id];
      if (host.dragOut && count <= DRAG_OUT_MAX) known = recordsFor(ids(), readFailed);
      stack.current?.start({
        pictures,
        count,
        grab,
        x: e.clientX,
        y: e.clientY,
        labelFrom: (rail?.right ?? 0) + 10,
      });
      return followDrop(document, {
        move(x, y, target) {
          const d = drop(target);
          stack.current?.move(x, y, d ? dropLabel(d, count) : null, inRail(x, y));
        },
        drop(target) {
          stack.current?.end();
          const d = drop(target);
          // A consent panel that appeared mid-drag owns the window: the drop does nothing.
          if (d && !modalOpen()) void act(d, idsIn(info.selection));
        },
        cancel: () => stack.current?.end(),
        out() {
          const dragOut = host.dragOut;
          if (!dragOut) return undefined;
          if (count > DRAG_OUT_MAX) {
            if (!saidTooMany) toast(`Drag out up to ${DRAG_OUT_MAX} items at a time.`);
            saidTooMany = true;
            return undefined;
          }
          // The pressed save goes last and is named, so it stays on top of the system's picture.
          // A save whose file is missing is left out; when every one is, that is said, once.
          const all = ids();
          const order = all.filter((id) => !missingNow(id));
          if (order.length === 0) {
            if (!saidMissing) toast(missingWords(all.length));
            saidMissing = true;
            return undefined;
          }
          const records = known ?? recordsFor(order, readFailed);
          return () => {
            draggedOut.current = true;
            const clear = () => {
              draggedOut.current = false;
            };
            records
              .then((r) => dragOut({ ...dragOutSaves(order, (id) => r.get(id), info.id), grab }))
              .then(clear, () => {
                clear();
                // The records could not be read and nothing left the window: say so, once.
                const why = unread;
                if (why && !saidUnread) toast(`Could not drag: ${message(why.error)}`);
                if (why) saidUnread = true;
              });
          };
        },
      });
    },
    [act, idsIn, host.dragOut, toast, recordsFor, missingNow],
  );

  // ------------------------------------------------------------ getting in

  // `native` asks the host for paths (added by path); with none, the event's files are read.
  // `into` is the collection a drop went to; `links` are addresses the page read itself (a paste,
  // or a drop in a browser), used when the host gave nothing.
  // "Added 3 items to your library" · Show: the samples go and All shows them (w9).
  const showAdded = useRef<(ids: readonly ItemID[]) => void>(() => {});
  const showToast = useCallback(
    (title: string, ids: readonly ItemID[], description?: readonly string[]) => {
      let shown = false;
      const id = toasts.add({
        title,
        ...(description ? { description } : {}),
        actionProps: {
          children: "Show",
          onClick: () => {
            if (shown) return;
            shown = true;
            toasts.close(id);
            showAdded.current(ids);
          },
        },
      });
    },
    [toasts],
  );
  const ingest = useCallback(
    async (
      files: readonly IngestFile[],
      native?: () => Promise<HostFiles>,
      into: DropInto | null = null,
      pageLinks: readonly IngestLink[] = [],
    ) => {
      let fromFiles: AddReport | null = null;
      let fromLinks: AddReport | null = null;
      // While the samples show, every add goes to the person's own library (decision 8): a sample
      // collection is not theirs.
      const target = samplesOpen.current ? null : into;
      const collectionId = target?.id;
      const client = real;
      // Adding the same file as a save whose file is missing puts it back (MF0).
      const check = fileCheckNow.current;
      const before = check?.mark() ?? 0;
      try {
        const named = native ? await native() : null;
        if (named && named.paths.length > 0) {
          try {
            fromFiles = await addPaths(client, named.paths, { collectionId, source: named.source });
          } finally {
            named.done?.();
          }
        } else if (files.length > 0) {
          fromFiles = await addFiles(client, files, { collectionId });
        }
        const links = named ? (named.links ?? []) : fromFiles ? [] : pageLinks;
        if (links.length > 0 && !fromFiles)
          fromLinks = await addLinks(client, links, { collectionId });
        fromFiles = withMissing(fromFiles, named?.missing);
      } catch (e) {
        toast(`Could not add: ${message(e)}`);
        return;
      }
      // A duplicate of a save held as missing is asked about again; one found again since the add
      // began is said by the found toast (below), not as a duplicate.
      const back = fromFiles && check;
      if (back && fromFiles) {
        await back.recheck(
          fromFiles.duplicates.map((d) => d.id).filter((id) => back.isMissing(id)),
        );
        const duplicates = fromFiles.duplicates.filter((d) => !back.foundSince(d.id, before));
        fromFiles = { ...fromFiles, duplicates };
      }
      // The toasts say what shows as the add ends (the samples may have opened or gone since).
      const yours = samplesOpen.current;
      const t = addedToasts(fromFiles, fromLinks, yours ? null : target, yours);
      if (t?.show) showToast(t.title, t.show, t.description);
      else if (t) toast(t.title, t.activityIds, real, t.description);
    },
    [real, toast, showToast],
  );

  // A drop from outside the window (files, a link, a picture from a browser) anywhere on it, or
  // on a collection; a paste of files, a picture or one address anywhere but a text field.
  const dropLabelEl = useRef<HTMLDivElement | null>(null);
  const dropPoint = useRef({ x: 0, y: 0 });
  const dropOpen = useRef<DropInto | null>(null);
  useEffect(() => {
    let depth = 0;
    let lit: HTMLElement | null = null;
    const light = (el: HTMLElement | null) => {
      if (lit === el) return;
      lit?.removeAttribute("data-drop-target");
      el?.setAttribute("data-drop-target", "");
      lit = el;
    };
    const blocked = () => modalOpen() || closed.current || draggedOut.current;
    // While the samples show, their collections are not the person's: none takes a drop.
    const outsideTarget = (target: EventTarget | null) =>
      samplesOpen.current
        ? dropTarget(target, [], null)
        : dropTarget(target, railCollections.current ?? [], dropOpen.current);
    const end = () => {
      depth = 0;
      light(null);
      setDropping(null);
    };
    const onEnter = (e: DragEvent) => {
      if (!carriesSaves(e.dataTransfer) || blocked()) return;
      depth++;
    };
    const onOver = (e: DragEvent) => {
      if (!carriesSaves(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = blocked() ? "none" : "copy";
      if (blocked()) return;
      const { el, into } = outsideTarget(e.target);
      light(el);
      const label = el && into ? dropWords(into, draggedFiles(e.dataTransfer?.items)) : null;
      setDropping((d) =>
        d?.label === label && d?.into?.id === into?.id ? d : { into, label, over: !!el },
      );
      dropPoint.current = { x: e.clientX, y: e.clientY };
      placeDropLabel(dropLabelEl.current, e.clientX, e.clientY);
    };
    const onLeave = (e: DragEvent) => {
      if (!carriesSaves(e.dataTransfer)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) end();
    };
    const onDrop = (e: DragEvent) => {
      if (!carriesSaves(e.dataTransfer)) return;
      e.preventDefault();
      end();
      if (blocked()) return;
      const { into } = outsideTarget(e.target);
      const files = [...(e.dataTransfer?.files ?? [])];
      void ingest(files, host.intake?.drop, into, droppedLinks(e.dataTransfer));
    };
    const onPaste = (e: ClipboardEvent) => {
      // A paste into a text field belongs to the field, even when the clipboard also has files
      // (Finder puts the file and its name there); elsewhere files come first, then one address.
      if (isTextField(e.target) || modalOpen() || closed.current) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length > 0) {
        e.preventDefault();
        void ingest(files, host.intake?.paste);
        return;
      }
      const url = pastedAddress(e.clipboardData);
      if (!url) return;
      e.preventDefault();
      void ingest([], undefined, null, [{ url }]);
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("paste", onPaste);
    return () => {
      light(null);
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("paste", onPaste);
    };
  }, [ingest, host.intake]);

  // Files opened with the app take the drop's path (opened.ts).
  useEffect(
    () => takeOpenedFiles(host.intake, (native) => void ingest([], native)),
    [ingest, host.intake],
  );

  // Held while a picker Add opened is open: every Add (toolbar, palette, menu bar, the start's
  // button) passes here, so a second one opens nothing and asks the host for no second panel.
  const choosing = useRef(false);
  const onAdd = useCallback(() => {
    const intake = host.intake;
    if (!intake) {
      fileInput.current?.click();
      return;
    }
    if (choosing.current) return;
    choosing.current = true;
    const release = () => {
      choosing.current = false;
    };
    // Released when the picker settles (chosen, canceled or refused), and whatever ingest does.
    void ingest([], () => intake.choose().finally(release)).finally(release);
  }, [ingest, host.intake]);

  // -------------------------------------------------------------- focus view

  // An item's image, asked for again (a new address) each time its media becomes ready.
  const mediaOf = useCallback(
    (r: Item, use: MediaUse, at?: CardSize) =>
      withVersion(host.mediaUrl(r, use, at), store?.mediaVersion(r.id) ?? 0),
    [host, store],
  );

  const recordOf = useCallback(
    (id: ItemID): Item | undefined => grid.current?.controller.records?.get(id),
    [],
  );

  const [pictureFailed, setPictureFailed] = useState<ItemID | null>(null);
  const showFocusNow = useCallback(
    (id: ItemID, how: "open" | "go", rec: Item) => {
      // The card's image stands in if the focus image cannot be shown.
      const card = mediaOf(rec, "card", size);
      // A missing file has no full size to ask for (lane MF1): the card's image stands in.
      const gone = !samplesOpen.current && fileCheckNow.current?.isMissing(id);
      const src = (gone ? card : mediaOf(rec, "focus")) ?? card ?? "";
      if (!samplesOpen.current) fileCheckNow.current?.want([rec]);
      // A save that opens as a page (lane KC2) has no picture to fly: it opens without the flight.
      const still = !gone && pageOf(rec, !card || !!grid.current?.showsWords(id)) !== null;
      if (how === "open") morph.current?.open(id, src, card, still);
      else morph.current?.go(id, src, card, still);
      focusShown.current = id;
      // A picture that failed once is asked for again each time its save opens.
      setPictureFailed(null);
      setFocusId(id);
      setFocusItem(rec);
      // Opening moves focus into the dialog, which reads its name; a step (J/K) does not.
      if (how === "open") focusDialog.current = true;
      else announce(itemLabel(rec));
      void client.call("items.get", { ids: [id] }).then(
        (r) => takeFocusItem(id, r.items[0] ?? null),
        () => {},
      );
    },
    [client, mediaOf, takeFocusItem, announce, size],
  );
  // An open or a step asked for before the save's record or the view's parts are here (a card
  // double-clicked as it arrives, an open in the first moment after launch): the view waits for
  // them and then opens on the save, so it is never empty. A later open or step, or a close,
  // replaces the wait; a save that left the grid meanwhile, or is gone, opens nothing.
  const waiting = useRef<ItemID | null>(null);
  const showFocus = useCallback(
    (id: ItemID, how: "open" | "go", known?: Item) => {
      const rec = known ?? recordOf(id);
      if (rec && focusStagePart.ready() && inspectorPart.ready()) {
        waiting.current = null;
        showFocusNow(id, how, rec);
        return;
      }
      if (waiting.current === id) return;
      waiting.current = id;
      const item = rec
        ? Promise.resolve(rec)
        : client.call("items.get", { ids: [id] }).then((r) => r.items[0]);
      void Promise.all([item, focusStagePart.load(), inspectorPart.load()]).then(
        ([got]) => {
          if (waiting.current !== id) return;
          waiting.current = null;
          if (!got || (!known && (grid.current?.controller.rows.indexOf(id) ?? -1) < 0)) return;
          // A step whose view closed meanwhile goes nowhere.
          if (how === "go" && !focusShown.current) return;
          showFocusNow(id, how, got);
        },
        () => {
          if (waiting.current === id) waiting.current = null;
        },
      );
    },
    [client, recordOf, showFocusNow],
  );

  // A card's picture failed: its file may have gone since it was asked about. The card shows its
  // mark as soon as the core says so, with no check of every file at launch (lane FC1).
  const onCardFailed = useCallback(
    (id: ItemID) => {
      const rec = recordOf(id);
      if (rec && !samplesOpen.current) fileCheckNow.current?.failed([rec]);
    },
    [recordOf],
  );

  // Focus that was in the focused view (or nowhere) goes back to the grid once the card is back
  // in place: the card is hidden while the image flies, and a hidden card cannot take focus.
  const refocusGrid = useRef(false);
  // The focused view is a modal dialog: focus moves in once it is named, then everything behind
  // it goes inert (in that order: inert on an ancestor of the focused card drops focus to the
  // body). The selection bar keeps its own inert prop. Toasts stay reachable.
  useLayoutEffect(() => {
    if (focusId && focusDialog.current) {
      focusDialog.current = false;
      // Rename… in the card's menu: the Inspector's title, its text selected.
      const title = renameNext.current
        ? shellRoot.current?.querySelector<HTMLTextAreaElement>(".sq-shell-inspector-title")
        : null;
      renameNext.current = false;
      if (title) {
        title.focus();
        title.select();
      } else morph.current?.focus();
    }
    const root = shellRoot.current;
    if (!root) return;
    for (const el of root.querySelectorAll<HTMLElement>(
      ":scope > .sq-shell-grid-area, :scope > .sq-shell-rail, :scope > .sq-shell-toolbar-wrap",
    )) {
      el.inert = focusId !== null;
    }
  }, [focusId]);
  // No library is open: the rail's views take no click and no focus (drawn disabled in CSS).
  const noLibrary = snap?.status === "error";
  useLayoutEffect(() => {
    const nav = shellRoot.current?.querySelector<HTMLElement>(
      ":scope > .sq-shell-rail > .sq-rail-nav",
    );
    if (nav) nav.inert = noLibrary;
  }, [noLibrary]);
  const closeFocus = useCallback(() => {
    waiting.current = null;
    const a = document.activeElement;
    refocusGrid.current = !a || a === document.body || !!a.closest(".sq-morph");
    morph.current?.close();
    focusShown.current = null;
    setFocusId(null);
  }, []);

  const onOpen = useCallback((id: ItemID) => showFocus(id, "open"), [showFocus]);

  // A missing file in the focused view (lane MF1): its picture faded and gray, and a full size
  // that fails to load asks about the file again.
  const focusMissing = focusId !== null && missingIds.has(focusId);
  useLayoutEffect(() => {
    if (focusId) morph.current?.image?.toggleAttribute("data-missing", focusMissing);
  }, [focusId, focusMissing]);
  // The focused picture failed for good (lane KC2): the focus address and then the card's. A link
  // or a file then opens as its page. Looked at once the event is over: by then the morph's own
  // handler has asked for the card's address, and an image still loading is not complete.
  useEffect(() => {
    const img = focusId ? morph.current?.image : null;
    const failed = () => {
      const id = focusShown.current;
      if (id && !samplesOpen.current) void fileCheckNow.current?.recheck([id]);
      setTimeout(() => {
        if (!img?.complete || img.naturalWidth > 0 || img.onerror !== null) return;
        if (id && focusShown.current === id) setPictureFailed(id);
      });
    };
    img?.addEventListener("error", failed);
    return () => img?.removeEventListener("error", failed);
  }, [focusId]);
  // Found again (MF0 put it back when the same file was added): said once, with no Undo, and the
  // focused view shows its full size.
  useEffect(
    () =>
      fileCheck?.onFound((ids) => {
        toast(foundWords(ids.length));
        const id = focusShown.current;
        const rec = id && ids.includes(id) ? recordOf(id) : undefined;
        const full = rec && mediaOf(rec, "focus");
        const img = morph.current?.image;
        if (img && full) img.src = full;
      }),
    [fileCheck, toast, recordOf, mediaOf],
  );
  const trashFocused = useCallback(() => {
    const id = focusShown.current;
    if (!id) return;
    closeFocus();
    void act({ kind: "trash" }, [id]);
  }, [closeFocus, act]);

  // More like this, from the card's menu or the Inspector: the grid shows the pictures nearest
  // to this one as a search, with a "Like" chip (one at a time; asking again replaces it).
  const moreLike = useCallback(
    (id: ItemID) => {
      if (focusShown.current) closeFocus();
      setLikeAsk({ id, limit: LIKE_FIRST, sort: null });
      clearChips(addCondition(chipsNow.current, { type: "like", id }));
    },
    [closeFocus, clearChips],
  );
  // "Show Items of This Color" from the Inspector's palette (round 14): the grid under that chip.
  const showColor = useCallback(
    (color: RGB24) => {
      if (focusShown.current) closeFocus();
      clearChips(addCondition(chipsNow.current, { type: "color", color }));
    },
    [closeFocus, clearChips],
  );
  // The Inspector's four nearest (decision 3): the library, not the window's search.
  const similarSection = useMemo<SimilarSource>(
    () => ({
      load: async (id) => {
        const near = await client.call("items.similar", { id, limit: 4 });
        if (near.rows.length === 0) return [];
        const got = await client.call("items.get", { ids: near.rows.map((r) => r[0]) });
        const byId = new Map(got.items.map((i) => [i.id, i]));
        return near.rows.flatMap((r) => byId.get(r[0]) ?? []);
      },
      srcOf: (item) => mediaOf(item, "card"),
      onOpen: (item) => showFocus(item.id, "go", item),
      onMore: moreLike,
    }),
    [client, mediaOf, showFocus, moreLike],
  );

  const quickLook = useRef(false);
  // Quick Look of the selection (several), else of the focused card: Space and the card's menu.
  const openQuickLook = useCallback(() => {
    const ctl = grid.current?.controller;
    if (!ctl || !host.quickLook) return;
    const ids = selectedIds();
    const focused = ctl.focusIdx >= 0 ? ctl.rows.idAt(ctl.focusIdx) : null;
    const all = ids.length > 1 ? ids : focused ? [focused] : ids;
    // A missing file has nothing to show: left out, and said when nothing is left (lane MF1).
    const list = all.filter((id) => !missingNow(id));
    if (list.length === 0) {
      if (all.length > 0) toasts.add({ title: missingWords(all.length) });
      return;
    }
    quickLook.current = true;
    host.quickLook(list.slice(0, 500), Math.max(0, focused ? list.indexOf(focused) : 0));
  }, [host, selectedIds, missingNow, toasts]);

  // The card's menu's rows that are not collection actions (R17-3 A); each host command is
  // absent where the host has none.
  const { copyPicture: hostCopy, share, revealItems, openFile, defaultApp } = host;
  const menuActions = useMemo<ItemMenuActions>(
    () => ({
      open: onOpen,
      rename: (id) => {
        renameNext.current = true;
        onOpen(id);
      },
      selectedIds: () => selectedIds().slice(0, AT_ONCE),
      records: recordsFor,
      ...(host.quickLook ? { quickLook: openQuickLook } : {}),
      ...(hostCopy
        ? {
            copy: (ids: readonly ItemID[]) => {
              const selected = selectedIds().length;
              void copyPictures(ids).then((ok) => {
                if (ok) saidFirst("Copy", selected);
                else refused(ids);
              });
            },
          }
        : {}),
      ...(share
        ? {
            share: (what, at) => {
              saidFirst("Share", selectedIds().length);
              void share(what, at).catch(() => {});
            },
          }
        : {}),
      ...(revealItems || reveal
        ? {
            reveal: (ids: readonly ItemID[]) => {
              const selected = selectedIds().length;
              const shown =
                ids.length === 1 && reveal ? reveal(ids[0] as ItemID) : revealItems?.(ids);
              void shown?.then(
                () => saidFirst("Show in Finder", selected),
                () => {
                  refused(ids);
                  toasts.add({ title: "Could not show the file in Finder" });
                },
              );
            },
          }
        : {}),
      ...(openFile
        ? {
            openFile: (id: ItemID) =>
              void openFile(id).catch(() => {
                refused([id]);
                toasts.add({ title: "Could not open the file" });
              }),
          }
        : {}),
      ...(defaultApp ? { defaultApp } : {}),
      moreLike,
      isMissing: missingNow,
    }),
    [
      moreLike,
      onOpen,
      selectedIds,
      recordsFor,
      host.quickLook,
      openQuickLook,
      hostCopy,
      share,
      revealItems,
      reveal,
      openFile,
      defaultApp,
      toasts,
      missingNow,
      refused,
      saidFirst,
    ],
  );

  // A save with no picture opens as what it is (lane KC2): a note as a page, a link as a card, a
  // file as a panel. A missing file keeps MF1's panel, which wins over every page.
  const focusPage = focusItem
    ? pageOf(
        focusItem,
        !mediaOf(focusItem, "card", size) ||
          pictureFailed === focusItem.id ||
          !!grid.current?.showsWords(focusItem.id),
      )
    : null;
  const pageOpen = menuActions.openFile;
  const pageApp = menuActions.defaultApp;
  const pageFile = useMemo(
    () =>
      focusId
        ? {
            open: pageOpen && (() => pageOpen(focusId)),
            app: pageApp && (() => pageApp(focusId)),
            reveal: onReveal && (() => void onReveal(focusId)),
          }
        : {},
    [focusId, pageOpen, pageApp, onReveal],
  );
  // A save that became a page after it opened (its picture failed for good) steps and closes as
  // a page does, its card in place, never a blank place under a picture that is not there.
  const asPage = focusPage !== null && !focusMissing;
  useLayoutEffect(() => {
    if (focusId && asPage) morph.current?.standStill();
  }, [focusId, asPage]);
  const stagePage: StagePage | undefined =
    focusPage && !focusMissing
      ? { page: focusPage, file: pageFile, onOpenLink: openAddress }
      : undefined;

  // A save chosen in the command palette opens in the focused view from its card. When it is not
  // in this view, the library's All view loads first and it opens once laid out.
  const pendingOpen = useRef<ItemID | null>(null);
  const openFromGrid = useRef((_id: ItemID): boolean => false);
  openFromGrid.current = (id: ItemID) => {
    const ctl = grid.current?.controller;
    const at = ctl ? ctl.rows.indexOf(id) : -1;
    if (!ctl || at < 0) return false;
    ctl.setFocus(at, { scroll: true, domFocus: true });
    requestAnimationFrame(() => showFocus(id, focusShown.current ? "go" : "open"));
    return true;
  };
  const openItem = useCallback(
    (id: ItemID) => {
      if (state.current.mode === "library" && openFromGrid.current(id)) return;
      pendingOpen.current = id;
      setMode("library");
      setView("all");
      setSearch("");
      setKinds([]);
      clearChips([]);
    },
    [clearChips],
  );

  // Arrivals: each `inbox.arrived` feeds the run; the page being seen says what waited. When a
  // library opens, what arrived while Squurl was closed is said once (R17-2 d); the counts kept
  // for that are written after that look and moved by each arrival.
  const realLibraryId = useRef<string | undefined>(undefined);
  if (!samples.session && snap?.info?.id) realLibraryId.current = snap.info.id;
  const libraryId = realLibraryId.current;
  const [seen, setSeen] = usePreference(
    useMemo(() => perLibrary(PREFERENCES.arrivalsSeen, libraryId ?? "none"), [libraryId]),
  );
  const seenNow = useRef({ seen, setSeen });
  seenNow.current = { seen, setSeen };
  // Each folder's arrivals not yet said by a toast; the kept counts take them when one is shown
  // (an arrival gathered while hidden, or waiting behind an Undo toast, is not yet seen).
  const unsaid = useRef<Record<string, number>>({});
  arrivalsSaid.current = () => {
    const kept = seenNow.current.seen;
    const add = unsaid.current;
    unsaid.current = {};
    if (!kept || Object.keys(add).length === 0) return;
    const next = { ...kept };
    for (const [id, n] of Object.entries(add)) next[id] = (next[id] ?? 0) + n;
    seenNow.current.seen = next;
    seenNow.current.setSeen(next);
  };
  useEffect(() => {
    if (!libraryId) return;
    let live = true;
    const look = async () => {
      const r = await real.call("inbox.folders", {}).catch(() => null);
      if (!r || !live) return;
      const n = arrivedWhileClosed(r.folders, seenNow.current.seen);
      // The look's counts hold every arrival so far, said or not.
      unsaid.current = {};
      const kept = seenCounts(r.folders);
      seenNow.current.seen = kept;
      seenNow.current.setSeen(kept);
      if (n) arrivals.closed(n);
    };
    void look();
    const off = real.subscribe((e) => {
      if (e.event !== "inbox.arrived") return;
      // The event's `count` moves the folder's `added` by as much (both count a file already in
      // the library), so the kept count moves by it once the toast says it: no read is added
      // to Settings' own.
      unsaid.current[e.folderId] = (unsaid.current[e.folderId] ?? 0) + e.count;
      arrivals.arrived(e);
    });
    const seenAgain = () => arrivals.flush();
    document.addEventListener("visibilitychange", seenAgain);
    return () => {
      live = false;
      off();
      document.removeEventListener("visibilitychange", seenAgain);
    };
  }, [real, libraryId, arrivals]);

  // ----------------------------------------------------------------- keyboard

  const state = useRef({ mode, view, selected, focusId });
  state.current = { mode, view, selected, focusId };

  // Show in Squurl, from the browser extension (the shell's `shell.showItem`): the save selected
  // and scrolled into view in the Inbox, or in All once it is filed; a trashed or hidden one, or
  // one that is not there, is not shown (the window has already come forward).
  const pendingShow = useRef<ItemID | null>(null);
  // Show on an arrival toast: the Inbox, with the run's items selected once it has loaded.
  const pendingSelect = useRef<readonly ItemID[] | null>(null);
  showArrivals.current = (ids) => {
    const now = state.current;
    const ctl = grid.current?.controller;
    // Arrivals are the person's: the samples go first (decision 8).
    if (!samplesOpen.current && now.mode === "library" && now.view === "inbox" && ctl) {
      if (ids.length > 0) ctl.setSelection(Selection.of(ids));
      return;
    }
    samples.leave();
    pendingSelect.current = ids;
    setMode("library");
    setView("inbox");
    setSearch("");
    setKinds([]);
    clearChips([]);
  };
  const showFromGrid = useRef<(id: ItemID) => boolean>(() => false);
  showFromGrid.current = (id: ItemID) => {
    const ctl = grid.current?.controller;
    const at = ctl ? ctl.rows.indexOf(id) : -1;
    if (!ctl || at < 0) return false;
    ctl.click(at, { toggle: false, shift: false });
    ctl.setFocus(at, { scroll: true, domFocus: true });
    return true;
  };
  useEffect(
    () =>
      realHost.onShowItem?.((id) => {
        void real.call("items.get", { ids: [id] }).then(
          (r) => {
            const target = showItemView(r.items[0]);
            if (target === null) return;
            const now = state.current;
            if (
              !samplesOpen.current &&
              now.mode === "library" &&
              now.view === target &&
              showFromGrid.current(id)
            )
              return;
            // A save of the person's own: the samples go first, as Leave takes them.
            samples.leave();
            pendingShow.current = id;
            setMode("library");
            setView(target);
            setSearch("");
            setKinds([]);
            clearChips([]);
          },
          () => {},
        );
      }),
    [realHost, real, clearChips, samples.leave],
  );
  showAdded.current = (ids) => {
    const first = ids[0];
    const now = state.current;
    const ctl = grid.current?.controller;
    if (!samplesOpen.current && now.mode === "library" && now.view === "all" && ctl && first) {
      if (showFromGrid.current(first)) {
        ctl.setSelection(Selection.of(ids));
        return;
      }
    }
    samples.leave();
    pendingShow.current = first ?? null;
    pendingSelect.current = ids;
    setMode("library");
    setView("all");
    setSearch("");
    setKinds([]);
    clearChips([]);
  };
  // The swap (decision 5): All at the top, nothing focused or selected, the log of the client
  // that shows. The samples' own log goes with them.
  const [generation, setGeneration] = useState(0);
  swapped.current = (open) => {
    if (open) {
      realLog.current = undoLog.current;
      undoLog.current = [];
    } else {
      for (const entry of undoLog.current) {
        entry.undone = true;
        if (entry.toastId) toasts.close(entry.toastId);
      }
      undoLog.current = realLog.current ?? [];
      realLog.current = null;
    }
    // Quick Look and the focused view close first (FX4 decision 7). Quick Look is the Mac's own
    // panel, opened on the real host; the samples' host cannot close it.
    if (quickLook.current) {
      quickLook.current = false;
      realHost.closeQuickLook?.();
    }
    closeFocus();
    setGeneration((g) => g + 1);
    setStatus(GRID_LOADING);
    setSelected(0);
    setMode("library");
    setView("all");
    setSearch("");
    setKinds([]);
    clearChips([]);
  };
  sampleFailed.current = (title) => void toasts.add({ title });
  // A control that went with the swap (the start's Try, the palette's grid) leaves the focus in
  // the window: on the new grid, unless the rail's foot already took it.
  useEffect(() => {
    if (generation === 0) return;
    const frame = requestAnimationFrame(() => {
      const a = document.activeElement;
      if (!a || a === document.body) grid.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [generation]);

  const { startCreate } = collections;
  // The focused view steps through the view behind: J/K and the arrows, ‹ › and the edge arrows.
  const step = useCallback(
    (dir: 1 | -1 | "up" | "down") => {
      const ctl = grid.current?.controller;
      // From the save a step still waits for, so a held key walks on while records arrive.
      const id = state.current.focusId && (waiting.current ?? state.current.focusId);
      if (!ctl || !id) return;
      const at = ctl.rows.indexOf(id);
      if (at < 0) return;
      const next =
        typeof dir === "number"
          ? Math.max(0, Math.min(ctl.rows.count - 1, at + dir))
          : neighbor(ctl.layout, at, dir);
      if (next === at || next < 0) return;
      ctl.setFocus(next);
      showFocus(ctl.rows.idAt(next), "go");
    },
    [showFocus],
  );
  useEffect(() => {
    // Capture: the focused view and Quick Look take keys before the grid sees them.
    const onCapture = (e: KeyboardEvent) => {
      if (modalOpen()) return;
      const t = e.target as HTMLElement;
      const typing = isTextField(t);
      if (state.current.focusId) {
        // Cmd+I brings the Inspector over the picture and sends it away, under 832 only, from
        // anywhere in the view (a field left in the Inspector saves as leaving does).
        if (
          isMeta(e) &&
          !e.shiftKey &&
          !e.altKey &&
          e.key.toLowerCase() === "i" &&
          inspectorAt.current !== "beside"
        ) {
          e.preventDefault();
          e.stopPropagation();
          toggleInspector();
          return;
        }
        if (typing) return;
        // A menu, list or dialog opened inside the focused view keeps its keys: the arrows move
        // in it, Return chooses, and Escape closes it before the view.
        if (t.closest?.("[role='menu'], [role='listbox'], [role='dialog']:not(.sq-morph)")) return;
        // An open menu has the keys even before focus has moved into it (it moves a frame late).
        if (document.querySelector("[role='menu']:not([hidden])")) return;
        // Space presses the button or link reached by keyboard, and closes the view from anywhere
        // else: after a click too, which can leave the focus on a button.
        const control = e.key === " " ? t.closest?.<HTMLElement>("button, a[href]") : null;
        if (control && focusByKey.current) {
          // A browser presses a button itself, once the key is up, but never a link.
          if (control.tagName === "A") {
            e.preventDefault();
            if (!e.repeat) control.click();
          }
          return;
        }
        // Escape sends a brought-over Inspector away before the view's own Escape rules.
        if (
          e.key === "Escape" &&
          inspectorAt.current === "over" &&
          !isMeta(e) &&
          !e.altKey &&
          !e.shiftKey
        ) {
          e.preventDefault();
          e.stopPropagation();
          toggleInspector();
          return;
        }
        // A slider (the video's time and volume) moves with ↑ and ↓, Home, End and the pages;
        // ← and → still step items there, and Shift-← and Shift-→ move the video 5 seconds.
        if (t.closest?.("[role='slider']") && /^(ArrowUp|ArrowDown|Page|Home$|End$)/.test(e.key))
          return;
        // Delete and Select All would act on the grid's selection, which is out of sight here.
        if (e.key === "Backspace" || e.key === "Delete" || (isMeta(e) && e.key === "a")) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        // Zoom, moving a zoomed picture and Escape back to Fit come first.
        if (stage.current?.key(e)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const keys: Record<string, 1 | -1 | "up" | "down"> = {
          j: 1,
          k: -1,
          ArrowRight: 1,
          ArrowLeft: -1,
          ArrowDown: "down",
          ArrowUp: "up",
        };
        const dir = keys[e.key];
        if (e.key === "Escape" || e.key === " ") closeFocus();
        else if (dir !== undefined && !e.metaKey && !e.ctrlKey) step(dir);
        else return;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // Space in the grid: Quick Look where the host has it (Enter still opens the focused view).
      if (e.key === " " && host.quickLook && t.closest?.(".sq-grid")) {
        e.preventDefault();
        e.stopPropagation();
        if (quickLook.current) {
          quickLook.current = false;
          host.closeQuickLook?.();
          return;
        }
        openQuickLook();
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || modalOpen() || closed.current) return;
      // Control and Command together are the Mac's own keys (⌃⌘F is full screen), or ⌃⌘S above.
      if (e.metaKey && e.ctrlKey) return;
      const t = e.target as HTMLElement;
      const meta = e.metaKey || e.ctrlKey;
      if (meta && !e.shiftKey && !e.altKey && ["1", "2", "3"].includes(e.key)) {
        // While the focused view is open these keys are its own (zoom), never the modes behind.
        // Cmd+3 chooses no mode: Boards is not in 1.0.
        const next = (["library", "collections"] as const)[Number(e.key) - 1];
        if (!state.current.focusId && next) setMode(next);
        e.preventDefault();
        return;
      }
      if (meta && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") {
        // Not from inside a dialog or a menu: the new card would open behind it.
        if (!t.closest?.("[role='menu'], [role='dialog']")) startCreate();
        e.preventDefault();
        return;
      }
      if (meta && !e.shiftKey && e.key.toLowerCase() === "f") {
        setMode("library");
        requestAnimationFrame(() => searchRef.current?.focus());
        e.preventDefault();
        return;
      }
      // The focused view is a dialog too, but the shell's own: Cmd+Z still undoes there.
      if (isTextField(t)) return;
      if (t.closest?.("[role='menu'], [role='dialog']:not(.sq-morph)")) {
        // Inside a menu or a popover the keys that act on saves do nothing, and are taken so the
        // menu bar's Undo, Select All and Move to Trash do not act behind it either. A key a
        // menu's row shows has already run that row (MenuContent) and arrives taken.
        const key = e.key.toLowerCase();
        const undo = !e.shiftKey && !e.altKey && key === "z";
        const all = !e.shiftKey && key === "a";
        if (meta && (undo || all || e.key === "Backspace" || e.key === "Delete"))
          e.preventDefault();
        return;
      }
      // Cmd+Z undoes this session's latest change not yet undone, the toast's own call. Always
      // taken outside text fields, so the menu's Undo never reaches WebKit's text undo for a
      // field that no longer has focus. There is no redo command in the contract yet.
      if (meta && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undoLatest();
        return;
      }
      if (state.current.mode !== "library") return;
      const ctl = grid.current?.controller;
      if (meta && !e.shiftKey && e.key.toLowerCase() === "a") {
        ctl?.selectAll();
        e.preventDefault();
      } else if (
        meta &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "c" &&
        host.copyPicture &&
        state.current.selected > 0 &&
        !state.current.focusId &&
        (document.getSelection()?.toString() ?? "") === ""
      ) {
        // Cmd+C copies the selection's files as the card's menu does; taken, so the menu bar's
        // Copy is not sent too. A selection with no file copies nothing and says nothing.
        e.preventDefault();
        copiedByKey.current = Date.now();
        void copySelection();
      } else if (
        (e.key === "Backspace" || e.key === "Delete") &&
        state.current.selected > 0 &&
        state.current.view !== "trash"
      ) {
        void runAction({ kind: "trash" });
        e.preventDefault();
      } else if (e.key === "Escape" && state.current.selected > 0) {
        ctl?.clearSelection();
        e.preventDefault();
      } else if (
        !meta &&
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) &&
        !t.closest?.("[role='toolbar'], nav")
      ) {
        // Arrows from outside the grid start in the grid.
        grid.current?.focus();
        if (ctl?.key(e)) e.preventDefault();
      }
    };
    window.addEventListener("keydown", onCapture, { capture: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onCapture, { capture: true });
      window.removeEventListener("keydown", onKey);
    };
  }, [
    closeFocus,
    host,
    runAction,
    step,
    undoLatest,
    startCreate,
    openQuickLook,
    copySelection,
    inspectorAt,
    toggleInspector,
  ]);

  // The window's commands for the palette and the menu bar: what ⌘N, Escape, ⌘⌫, the card's
  // menu, the Inspector button and the View menu call. Open in <app> names the default app of
  // the one selected file, asked once per kind of file.
  const soleRecord = sole ? grid.current?.controller.records?.get(sole) : undefined;
  const soleFile = sole && hasFile(soleRecord) && !missingNow(sole) ? sole : null;
  const appKey = soleRecord?.mime ?? sole ?? "";
  const [appNames, setAppNames] = useState<ReadonlyMap<string, string | null>>(new Map());
  useEffect(() => {
    if (!soleFile || !defaultApp || appNames.has(appKey)) return;
    let live = true;
    defaultApp(soleFile).then(
      (name) => live && setAppNames((m) => new Map(m).set(appKey, name)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [soleFile, appKey, defaultApp, appNames]);
  const soleApp = soleFile ? (appNames.get(appKey) ?? null) : null;
  const selectedFiles = useCallback((): ItemID[] => {
    const records = grid.current?.controller.records;
    return selectedIds()
      .slice(0, AT_ONCE)
      .filter((id) => hasFile(records?.get(id)) && !missingNow(id));
  }, [selectedIds, missingNow]);
  const inspectorButton =
    focusId !== null && inspector.place !== "beside" ? inspector.place : "none";
  const viewOrder: ViewOrder = likeQ ? (likeQ.sort ?? "alike") : sentOrder;
  const { reveal: revealSaves, openFile: openSave } = menuActions;
  usePaletteCommands(
    windowCommands({
      inLibrary: () => state.current.mode === "library",
      newCollection: startCreate,
      selected: () => state.current.selected,
      inTrash: () => state.current.view === "trash",
      clearSelection,
      trash: () => void runAction({ kind: "trash" }),
      reveal: revealSaves && {
        can: () => selectedFiles().length > 0,
        run: () => revealSaves(selectedFiles()),
      },
      openFile: openSave && {
        can: () => soleFile !== null,
        run: () => soleFile && openSave(soleFile),
        app: soleApp,
      },
      inspector: inspectorButton,
      toggleInspector,
      order: () => viewOrder,
      alike: () => likeQ !== null,
      closest: () => chipOrder !== null,
      setOrder: onOrder,
      kinds: () => kinds,
      setKinds,
    }),
  );
  useMenuBar(setMenuItems, () => {
    const turns: Record<string, MenuItemTurn> = {
      ...viewChecks(viewOrder, kinds, size, mode, view),
      "rail.toggle": { on: railHidden },
      "focus.inspector": { on: inspectorButton === "over" },
      "selection.openFile": { title: openInTitle(soleApp) },
    };
    return { closed: closed.current, editing: isTextField(document.activeElement), turns };
  });

  // Edit > Copy chosen with the pointer: the window's copy event outside a text field.
  useEffect(() => {
    if (!host.copyPicture) return;
    const onCopy = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (modalOpen() || state.current.mode !== "library" || state.current.selected === 0) return;
      if (t && (isTextField(t) || t.closest?.("[role='dialog']"))) return;
      if (state.current.focusId || Date.now() - copiedByKey.current < 500) return;
      if ((document.getSelection()?.toString() ?? "") !== "") return;
      e.preventDefault();
      void copySelection();
    };
    window.addEventListener("copy", onCopy);
    return () => window.removeEventListener("copy", onCopy);
  }, [host, copySelection]);

  // Close Quick Look when the view or mode changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on view and mode changes.
  useEffect(() => {
    if (quickLook.current) {
      quickLook.current = false;
      host.closeQuickLook?.();
    }
  }, [host, view, mode]);

  // ------------------------------------------------------------------ initial

  const initialSelect = useRef(initial?.select ?? 0);
  const onProgress = useCallback((loaded: number, total: number) => {
    setStatus((s) => progressed(s, loaded, total));
  }, []);
  // What waited for the view: a save to open or show, and the saves to select.
  const onLoaded = useCallback(() => {
    const pending = pendingOpen.current;
    pendingOpen.current = null;
    if (pending) openFromGrid.current(pending);
    const shown = pendingShow.current;
    pendingShow.current = null;
    if (shown) showFromGrid.current(shown);
    const ctl = grid.current?.controller;
    const arrived = pendingSelect.current;
    pendingSelect.current = null;
    if (arrived?.length) ctl?.setSelection(Selection.of(arrived));
    const n = initialSelect.current;
    if (n > 0 && ctl && ctl.rows.count > 0) {
      initialSelect.current = 0;
      const ids: ItemID[] = [];
      for (let i = 0; i < Math.min(n, ctl.rows.count); i++) ids.push(ctl.rows.idAt(i));
      ctl.setSelection(ctl.selection.union(ids));
    }
  }, []);

  const onSelectionChange = useCallback(
    (s: Selection<ItemID>) => {
      const ctl = grid.current?.controller;
      const n = s.size(ctl?.total ?? 0);
      setSelected(n);
      setSole(n === 1 ? (idsIn(s)[0] ?? null) : null);
    },
    [idsIn],
  );

  const onGridError = useCallback((e: unknown) => {
    setGridError(e);
    setStatus((s) => ({ ...s, state: "error" }));
  }, []);

  // A library that did not open: "Try Again" starts the app again where the host can (the
  // library is opened once per launch); it stays busy until the window closes.
  const [relaunching, setRelaunching] = useState(false);
  const retry = useCallback(() => {
    if (snap?.status === "error") {
      const relaunch = host.relaunch;
      if (!relaunch) void store?.retry();
      else if (!relaunching) {
        setRelaunching(true);
        relaunch().catch(() => setRelaunching(false));
      }
    }
    if (gridError) {
      setGridError(null);
      setStatus((s) => ({ ...s, state: "loading" }));
      grid.current?.retry();
    }
  }, [snap?.status, store, gridError, host, relaunching]);

  // A damaged library: the host offers the newest copy that passes the check (lane SN1).
  const libraryFailed = snap?.status === "error";
  const [copyDate, setCopyDate] = useState<string | null>(null);
  const [failure, setFailure] = useState<LibraryFailure | null>(null);
  useEffect(() => {
    setFailure(null);
    if (!libraryFailed || !host.libraryFailure) return;
    let live = true;
    host.libraryFailure().then(
      (found) => {
        if (live) setFailure(found ?? null);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [libraryFailed, host]);
  // Show in Finder: whenever something is at the library's place (not after a failed create).
  const showLibrary = useMemo(() => {
    const show = host.revealLibrary;
    if (!show || !failure || failure.reason === "not-created") return undefined;
    return () => void show().catch(() => {});
  }, [failure, host]);
  useEffect(() => {
    setCopyDate(null);
    if (!libraryFailed || !host.libraryCopies) return;
    let live = true;
    host.libraryCopies().then(
      (copies) => {
        if (live) setCopyDate(copies[0]?.date ?? null);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [libraryFailed, host]);
  const offeredCopy = useMemo(() => {
    const open = host.openLibraryCopy;
    if (!copyDate || !open) return undefined;
    return { when: addedWords(copyDate), onOpen: () => open(copyDate) };
  }, [copyDate, host]);

  const onView = useCallback((v: ViewId) => {
    setView(v);
    setMode("library");
  }, []);
  onViewRef.current = onView;
  const openCollection = useCallback((c: Collection) => onView(collectionView(c.id)), [onView]);
  const [headRoom, setHeadRoom] = useState(HEAD_ROOM);
  const openTag = useCallback((t: Tag) => onView(tagView(t.id)), [onView]);
  // Round 11, board 3, w9: the palette carries the toolbar's search over and runs its own.
  const paletteSearch = useMemo(
    () => ({
      view,
      words: search,
      conditions: [
        ...conditions.chips,
        ...(kinds.length > 0 ? [{ type: "kinds" as const, kinds: [...kinds] }] : []),
      ],
    }),
    [view, search, conditions.chips, kinds],
  );
  const { onRemember } = conditions.props;
  const runSearch = useCallback(
    (s: { view: ViewId; words: string; conditions: readonly Condition[] }) => {
      onView(s.view);
      setSearch(s.words);
      const k = s.conditions.find((c) => c.type === "kinds");
      clearChips(s.conditions.filter((c) => c.type !== "kinds"));
      setKinds(k?.type === "kinds" ? k.kinds : []);
      onRemember({ words: s.words, conditions: [...s.conditions] });
    },
    [onView, clearChips, onRemember],
  );
  // The palette closed and what had focus before it is gone (a menu item, a removed card).
  const paletteFocusLost = useCallback(() => grid.current?.focus(), []);
  // The token's remove button: the library without the tag, keeping any text being searched.
  const clearTag = useCallback(() => {
    setView("all");
    requestAnimationFrame(() => searchRef.current?.focus());
  }, []);
  // The kind chip's remove button: every kind again, focus back in the field it sat in.
  const clearKinds = useCallback(() => {
    setKinds([]);
    requestAnimationFrame(() => searchRef.current?.focus());
  }, []);
  // The empty result's buttons: the change, then focus on the grid that replaces them.
  const thenGrid = useCallback((change: () => void) => {
    change();
    requestAnimationFrame(() => grid.current?.focus());
  }, []);

  const onRename = useCallback(
    async (title: string) => {
      if (!focusId) return;
      try {
        const r = await client.call("items.update", {
          id: focusId,
          title: title === "" ? null : title,
        });
        takeFocusItem(r.item.id, r.item);
        toast("Renamed", r.activityId ? [r.activityId] : []);
      } catch (e) {
        toast(`Could not rename: ${message(e)}`);
        throw e;
      }
    },
    [client, focusId, toast, takeFocusItem],
  );
  // The note is saved the way the title is: shown once the core has it, undoable from its toast.
  const onNote = useCallback(
    async (note: string | null) => {
      if (!focusId) return;
      try {
        const r = await client.call("items.update", { id: focusId, note });
        takeFocusItem(r.item.id, r.item);
        toast(
          note === null ? "Removed the note" : "Saved the note",
          r.activityId ? [r.activityId] : [],
        );
      } catch (e) {
        toast(`Could not save the note: ${message(e)}`);
        throw e;
      }
    },
    [client, focusId, toast, takeFocusItem],
  );

  // The Inspector's tag and collection edits: the same commands, toasts and Undo as the selection
  // bar's, for the one item in view. The Inspector shows a change once the record is read again.
  const inspectorEdits = useMemo(() => {
    const run = async (action: BarAction, after?: () => Promise<unknown>) => {
      const id = focusId;
      if (!id) return;
      let ok: boolean;
      if (after) {
        try {
          await after();
          ok = true;
        } catch {
          ok = false;
        }
      } else ok = await act(action, [id]);
      const r = await client.call("items.get", { ids: [id] }).catch(() => null);
      if (r) takeFocusItem(id, r.items[0] ?? null);
      if (!ok) throw new Error("refused");
    };
    return {
      addTag: (name: string) => run({ kind: "tag", name }),
      removeTag: (tag: Item["tags"][number]) =>
        run({ kind: "tag", name: tag.name }, async () => {
          if (!focusId) return;
          try {
            const r = await removeTag(client, tag.id, [focusId]);
            toast(`Removed the tag “${cleanTagName(tag)}”`, r.activityIds);
          } catch (e) {
            toast(`Could not remove the tag “${cleanTagName(tag)}”: ${message(e)}`);
            throw e;
          }
        }),
      addToCollection: (c: Collection) =>
        run({ kind: "collection", id: c.id, name: displayName(c) }),
      removeFromCollection: (c: Collection) =>
        run({ kind: "uncollect", id: c.id, name: displayName(c) }),
      newCollection: () => {
        if (focusId) setNewFor([focusId]);
      },
      manageTags,
    };
  }, [act, client, focusId, takeFocusItem, toast, manageTags]);

  // The card size goes with the address: a host may serve Large a larger file (the samples).
  const imageOf = useCallback((r: Item) => mediaOf(r, "card", size), [mediaOf, size]);
  // A save without a picture shows its own words, laid out for the card size (lane KC1).
  const wordsOf = useCallback(
    (r: Item) => cardWordsOf(r, size, missingIds.has(r.id)),
    [size, missingIds],
  );
  // The item's size as stated (0 by 0 when unknown; the zoom model sizes that itself, where the
  // grid's natural size would make it a 1 px file).
  const statedSize = useCallback((id: ItemID): Size => {
    const rows = grid.current?.controller.rows;
    const row = rows?.rows[rows.indexOf(id)];
    return row ? { w: row[1], h: row[2] } : { w: 0, h: 0 };
  }, []);
  const morphOptions = useMemo(
    () => ({
      targetRect: (_n: { w: number; h: number }, vp: { w: number; h: number }, id: unknown) =>
        openingRect(statedSize(id as ItemID), {
          ...vp,
          // The view opens with the Inspector beside from 832, else aside (round 15, B).
          inspector: pictureRoom(inspectorPlace(focusViewWidth(shellRoot.current), false)),
        }),
      onSettled: (open: boolean) => {
        if (open || !refocusGrid.current) return;
        refocusGrid.current = false;
        const a = document.activeElement;
        // WebKit can leave focus on the hidden layer (or a field in it) rather than the body.
        if (!a || a === document.body || a.closest(".sq-morph")) grid.current?.focus();
      },
    }),
    [statedSize],
  );
  // The selection bar closed with focus on one of its buttons: focus goes back to the grid.
  const onBarFocusLeaving = useCallback(() => grid.current?.focus(), []);

  // ------------------------------------------------------------------ render

  const libraryError = snap?.status === "error" ? snap.error : null;
  const error = libraryError ?? gridError;
  const collection = collectionOf(view);
  const openC =
    mode === "library" && collection
      ? snap?.collections.find((c) => c.id === collection)
      : undefined;
  dropOpen.current = openC ? { id: openC.id, name: displayName(openC) } : null;
  const inCollection = (collection && snap?.collections.find((c) => c.id === collection)) || null;
  const tagId = tagOf(view);
  const emptyKind: FixedView | "collection" | "tag" = collection
    ? "collection"
    : tagId
      ? "tag"
      : (view as FixedView);
  // A tag view is the library narrowed to one tag: the rail shows All and the search field shows
  // the tag as a removable token, so the narrowing is always on screen with a way out.
  const tagName = useMemo(() => {
    if (!tagId) return null;
    const tag = snap?.tags.find((t) => t.id === tagId);
    return tag ? cleanTagName(tag) : "Tag";
  }, [tagId, snap?.tags]);
  // Settled: first loads done (tests and screenshots wait for it; nothing visible reads it).
  const counting = (library?.countInbox ?? true) && snap?.inboxCount === null;
  const settled =
    partsHere &&
    (!!error ||
      mode !== "library" ||
      (status.state !== "loading" && snap?.status === "ready" && !counting && place !== undefined));

  // The empty library's ways in (R14-2 w1): Settings on Browser or Agents, and the samples.
  const ways: StartWays = {
    onBrowser: () => settings.current?.open("browser"),
    onAgents: () => settings.current?.open("agents"),
    onSamples: samples.offered && !samples.session ? samples.open : undefined,
  };
  let overlay: ReactElement | null = null;
  if (mode === "collections") {
    overlay = libraryError ? (
      <ErrorState
        message={message(libraryError)}
        onRetry={retry}
        retrying={relaunching}
        onReveal={showLibrary}
        copy={offeredCopy}
      />
    ) : (
      <CollectionsView
        client={client}
        collections={snap?.collections ?? []}
        status={snap?.status ?? "loading"}
        ctl={collections}
        imageOf={imageOf}
        onOpen={(id) => onView(collectionView(id))}
      />
    );
  } else if (error)
    overlay = (
      <ErrorState
        message={message(error)}
        onRetry={retry}
        {...(libraryError
          ? { retrying: relaunching, onReveal: showLibrary, copy: offeredCopy }
          : {})}
      />
    );
  else if (waitingForRows(status)) overlay = <LoadingState />;
  // The first page is drawn and later pages are on their way: the grid is the screen.
  else if (status.state === "loading") overlay = null;
  else if (status.total === 0) {
    const showAll = kinds.length > 0 ? () => thenGrid(() => setKinds([])) : undefined;
    // Words and chips; the kinds keep their own way out, as lane VB built it.
    const clearAll = () => {
      setSearch("");
      clearChips([]);
    };
    if (likeQ && likeAnswer?.state === "pending") {
      // The picture is still being read: no rows yet is not "No results". The pending end line
      // stands alone, and the rows are asked again on analysis.ready (lane FX1, point E).
      overlay = null;
    } else if (text || conditions.chips.length > 0) {
      overlay = (
        <NoResults
          text={text}
          unreadColor={unreadColor(text, conditions.props.catalog)}
          onClear={clearAll}
          onShowAllKinds={showAll}
        />
      );
    } else if (showAll) {
      const place = placeName(view, fullName(inCollection ?? { name: "" }));
      overlay = (
        <NoKindResults
          title={noKindsTitle(kinds, place)}
          onShowAll={showAll}
          onSearchLibrary={
            view === "all" || tagId ? undefined : () => thenGrid(() => onView("all"))
          }
        />
      );
    } else overlay = <EmptyState view={emptyKind} ways={emptyKind === "all" ? ways : undefined} />;
  }
  // The start shows (All empty, nothing searched): a drop over it draws the edge (R14-2 w4).
  const starting =
    mode === "library" &&
    !error &&
    status.state !== "loading" &&
    status.total === 0 &&
    emptyKind === "all" &&
    whichEmpty({
      searching: !!text || conditions.chips.length > 0,
      kinds: kinds.length > 0,
    }) === "empty";
  // The Mac app's window appears once this first screen has been drawn (lane FR1).
  useFirstFrame(
    firstScreen({
      error: !!error,
      mode,
      libraryReady: snap?.status === "ready",
      grid: status,
      starting,
    }),
    host.firstFrame,
  );
  const inTrash = mode === "library" && view === "trash";
  const line = mode === "library" ? (inTrash ? TRASH_LINE : viewLine(view)) : null;
  // Board R11-1: the Trash's line shows once its items have loaded, never in the empty Trash
  // (w7); its Empty Trash… is there whenever the Trash holds anything (also while searching or
  // showing some kinds, when the grid's total is not the Trash's).
  const narrowed = !!text || kinds.length > 0 || conditions.chips.length > 0;
  const trashCount = narrowed ? (snap?.info?.trashCount ?? 0) : status.total;
  const lineShown =
    !inTrash || (status.state === "ready" && !error && (status.total > 0 || narrowed));

  // The end of a "More Like This" grid (decisions 6 and 8); the reading note's count, if any.
  const reading = snap?.reading ? snap.reading.total - snap.reading.done : null;
  const likeLine =
    mode === "library" && likeQ && likeAnswer && status.state === "ready" && !error
      ? likeEnd(likeAnswer.asked, likeAnswer.got, likeAnswer.state, reading)
      : null;

  return (
    <ToastProvider toastManager={toasts} aboveSelectionBar={selected > 0}>
      <div
        ref={shellRoot}
        className="sq-shell"
        data-settling={settled ? undefined : ""}
        data-window-controls={host.windowControls ? "" : undefined}
        data-rail-hidden={railHidden ? "" : undefined}
      >
        <main ref={area} className="sq-shell-grid-area">
          {/* Before the grid, so a screen reader meets the line before the cards it describes. */}
          {openC ? (
            <CollectionHead
              key={openC.id}
              c={openC}
              collections={snap?.collections ?? NO_COLLECTIONS}
              total={status.state === "ready" && !error ? status.total : null}
              narrowed={narrowed}
              markOf={conditions.props.markOf}
              onOpen={(c) => thenGrid(() => openCollection(c))}
              area={area}
              onRoom={setHeadRoom}
            >
              {changed.line ? (
                <CollectionLineContent
                  line={changed.line}
                  only={
                    changed.line.batch !== undefined &&
                    batchOf(conditions.chips) === changed.line.batch.batchId
                  }
                  onShowOnly={(batch) => {
                    // The button goes with the chip: focus goes to the grid, as after Undo.
                    if (document.activeElement?.closest(".sq-shell-view-line")) focusGrid();
                    clearChips(addCondition(chipsNow.current, batch));
                  }}
                />
              ) : null}
            </CollectionHead>
          ) : line && lineShown ? (
            <ViewLine
              key={view}
              text={line}
              area={area}
              action={
                inTrash && trashCount > 0 ? (
                  <Button
                    variant="neutral"
                    size="sm"
                    onKeyDown={onlyFirstReturn}
                    onClick={(e) => {
                      asker.current = e.currentTarget;
                      setAsk({ kind: "empty", count: trashCount });
                    }}
                  >
                    Empty Trash…
                  </Button>
                ) : undefined
              }
            />
          ) : null}
          {mode === "library" ? (
            <MasonryGrid<ItemID, Item>
              // The line's room is the grid's top inset, which is set when the grid is made; a
              // new grid for each swap of the samples starts at the top.
              key={`${openC ? "headed" : line ? "lined" : "plain"}:${generation}`}
              ref={grid}
              className="sq-shell-grid"
              source={gridSource}
              columns={columns}
              options={gridOptions(!!line, openC ? headRoom : null, pageRetryMs)}
              imageOf={imageOf}
              labelOf={cardLabel}
              wordsOf={wordsOf}
              onImageFailed={onCardFailed}
              missingOf={missingIds.size > 0 ? isMissing : undefined}
              missingIcon={MISSING_MARK}
              // A text search may show a picture-text chip at rest on a missing picture's plain card.
              plainHeight={plainHeight(size, inTrash || (viewQuery?.filter.text ?? "") !== "")}
              {...(inTrash
                ? {
                    captionOf: trashCaption,
                    captionIcon: CLOCK,
                    captionLeadOf: trashedByOf,
                    captionLeadIcon: AGENT,
                  }
                : {})}
              noteOf={pictureNotes.noteOf}
              onVisibleIds={pictureNotes.onVisibleIds}
              aria-label={collection ? "Collection" : "Library"}
              onProgress={onProgress}
              onLoaded={onLoaded}
              onError={onGridError}
              onSelectionChange={onSelectionChange}
              onOpen={onOpen}
              // Dragging is offered in every view but the Trash (an item is restored first).
              {...(inTrash ? {} : { onItemDragStart })}
            />
          ) : null}
          {likeLine ? (
            <LikeEndLine
              end={likeLine}
              area={area}
              onMore={(limit) => likeQ && setLikeAsk({ ...likeQ, limit })}
            />
          ) : null}
          {overlay}
        </main>
        {railHidden ? (
          <div className="sq-shell-rail-hidden">
            {/* The rail's drag strip went with it: the window drags by its top left. */}
            <span className="sq-shell-drag" data-drag-region="" aria-hidden="true" />
            <RailToggle hidden onToggle={toggleRailByButton} />
          </div>
        ) : (
          <Rail
            onHide={toggleRailByButton}
            view={mode !== "library" ? ("none" as ViewId) : tagId ? "all" : view}
            onView={onView}
            collections={snap?.collections ?? []}
            mosaics={snap?.mosaics ?? new Map()}
            inboxCount={snap?.inboxCount ?? null}
            sample={host.sample === true}
            reading={snap?.reading ?? null}
            temporaryPlace={!!place}
            onShowApp={onShowApp}
            update={note}
            marks={changed.marks}
            onLeaveSamples={samples.session ? samples.leave : undefined}
          />
        )}
        <div className="sq-shell-toolbar-wrap">
          <ShellToolbar
            mode={mode}
            onMode={setMode}
            search={search}
            onSearch={setSearch}
            searchRef={searchRef}
            size={size}
            onSize={setSize}
            order={viewOrder}
            onOrder={onOrder}
            alike={likeQ !== null}
            closest={chipOrder !== null}
            kinds={kinds}
            onKinds={setKinds}
            onClearKinds={clearKinds}
            onAdd={inTrash ? undefined : onAdd}
            libraryControls={mode === "library"}
            onNewCollection={mode === "collections" ? startCreate : undefined}
            tag={tagName}
            onClearTag={clearTag}
            agents={agents}
            onOpenAgentsPage={openAgentsPage}
            conditions={searchConditions}
            closed={!!libraryError}
          />
        </div>
        {mode === "library" ? (
          <SelectionBar
            count={selected}
            place={placeOf(view)}
            collections={snap?.collections ?? []}
            inCollection={inCollection}
            tags={snap?.tags ?? []}
            onAction={runAction}
            onNewCollection={onNewCollectionFor}
            onClear={clearSelection}
            onDeleteForever={askDelete}
            onFocusLeaving={onBarFocusLeaving}
            blocked={focusId !== null}
          />
        ) : null}
        {inTrash ? (
          <TrashMenu
            grid={grid}
            selected={selected}
            onRestore={() => void runAction({ kind: "restore" })}
            onDeleteForever={() => askDelete()}
            onOpen={onOpen}
          />
        ) : null}
        {mode === "library" && !inTrash ? (
          <ItemMenu
            grid={grid}
            collections={snap?.collections ?? []}
            inCollection={inCollection}
            selected={selected}
            hidden={view === "hidden"}
            onAction={runAction}
            onNewCollection={onNewCollectionFor}
            actions={menuActions}
          />
        ) : null}
        <TrashQuestion
          ask={ask}
          onConfirm={(a) => {
            emptied.current = a.kind === "empty" || a.ids.length >= trashCount;
            void answer(a);
          }}
          onClose={() => setAsk(null)}
          focusAfter={(answered) => {
            const from = asker.current;
            if (!answered && from?.isConnected) return from;
            // The Trash emptied: the empty grid has nothing to show focus on. Focus goes to the
            // Trash's row in the rail, where the person is, or to the search field when the rail
            // is hidden (lane FC1).
            const rail = railHidden
              ? null
              : shellRoot.current?.querySelector<HTMLElement>(".sq-shell-rail a[href='#trash']");
            const place = rail ?? searchRef.current;
            if (answered && emptied.current && place) return place;
            grid.current?.focus();
            return false;
          }}
        />
        <NewCollectionDialog
          count={newFor.length}
          onCreate={(name) => void collections.createWith(name, newFor)}
          onClose={() => setNewFor([])}
        />
        <DragStack ref={stack} />
        <FocusMorphLayer<ItemID>
          ref={morph}
          host={() => grid.current?.morphHost() ?? null}
          options={morphOptions}
          label={focusItem ? itemLabel(focusItem) : "Item"}
          open={focusId !== null}
          onDismiss={closeFocus}
        >
          {focusId && FocusStage ? (
            <FocusStage
              ref={stage}
              itemKey={focusId}
              natural={statedSize(focusId)}
              overviewSrc={focusItem ? mediaOf(focusItem, "card") : undefined}
              index={grid.current?.controller.rows.indexOf(focusId) ?? 0}
              count={grid.current?.controller.rows.count ?? 1}
              inspector={pictureRoom(inspector.place)}
              inspectorAside={
                inspector.place === "beside"
                  ? undefined
                  : {
                      over: inspector.place === "over",
                      controls: inspector.id,
                      onToggle: toggleInspector,
                    }
              }
              picture={() => morph.current}
              onStep={step}
              onDismiss={closeFocus}
              player={
                focusItem && !focusMissing
                  ? playerOf(focusItem, mediaOf(focusItem, "play"), menuActions)
                  : undefined
              }
              missing={
                focusMissing ? { title: FILE_MISSING_PANEL, onTrash: trashFocused } : undefined
              }
              page={
                stagePage && focusItem?.kind === "note"
                  ? {
                      ...stagePage,
                      note: { text: focusItem.note ?? "", key: focusItem.id, onSave: onNote },
                    }
                  : stagePage
              }
              announce={announce}
            />
          ) : null}
          {focusId && Inspector ? (
            <Inspector
              item={focusItem}
              collections={snap?.collections ?? []}
              onRename={onRename}
              onNote={onNote}
              tags={snap?.tags ?? []}
              edits={inspectorEdits}
              onReveal={onReveal}
              fileMissing={focusMissing}
              imageTexts={store?.imageTexts}
              similar={similarSection}
              onShowColor={showColor}
              onClose={closeFocus}
              id={inspector.id}
              place={inspector.place}
            />
          ) : null}
        </FocusMorphLayer>
        {dropping && starting && !dropping.over ? (
          <div className="sq-shell-drop-edge" aria-hidden="true" />
        ) : dropping ? (
          <div className="sq-shell-drop" aria-hidden="true">
            {dropping.over ? null : (
              <div className="sq-glass sq-shell-drop-label" data-shape="capsule">
                Drop to add to {dropping.into?.name ?? "your library"}
              </div>
            )}
          </div>
        ) : null}
        {dropping?.label || (dropping && starting) ? (
          <div
            ref={(el) => {
              dropLabelEl.current = el;
              placeDropLabel(el, dropPoint.current.x, dropPoint.current.y);
            }}
            className="sq-drag sq-shell-drop-pointer"
            aria-hidden="true"
          >
            <span className="sq-drag-label">{dropping.label ?? START_DROP}</span>
          </div>
        ) : null}
        <input
          ref={fileInput}
          type="file"
          multiple
          accept="image/*,video/*"
          className="sq-visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const files = [...(e.currentTarget.files ?? [])];
            e.currentTarget.value = "";
            void ingest(files);
          }}
        />
        <ShellPalette
          client={client}
          snap={snap}
          mediaOf={mediaOf}
          openItem={openItem}
          openCollection={openCollection}
          openTag={openTag}
          onFocusLost={paletteFocusLost}
          search={paletteSearch}
          chipContext={searchConditions}
          onRunSearch={runSearch}
          actions={{
            mode: () => state.current.mode,
            setMode,
            showView: onView,
            setSize,
            add: onAdd,
            undo: undoLatest,
            canUndo: () => undoLog.current.some((e) => !e.undone),
            focusSearch: () => {
              setMode("library");
              requestAnimationFrame(() => searchRef.current?.focus());
            },
            selectAll: () => grid.current?.controller.selectAll(),
            hasFocused: () => !focusShown.current && (grid.current?.controller.focusIdx ?? -1) >= 0,
            openFocused: () => {
              const ctl = grid.current?.controller;
              if (ctl && ctl.focusIdx >= 0) showFocus(ctl.rows.idAt(ctl.focusIdx), "open");
            },
            samples: () => (samples.session ? "open" : samples.offered ? "closed" : null),
            toggleSamples: () => (samples.session ? samples.leave() : samples.open()),
          }}
        />
        {PairingPrompt ? <PairingPrompt store={pairing} onError={toast} /> : null}
        <SettingsPart
          client={real}
          host={settingsHost}
          pairing={pairing}
          onChanged={settingsChanged}
          library={samples.session ? null : store}
          itemCount={realCounts ? realCounts.itemCount : (snap?.info?.itemCount ?? null)}
          inboxCount={realCounts ? realCounts.inboxCount : (snap?.inboxCount ?? null)}
          {...(initial?.settings ? { initialPage: initial.settings } : {})}
        />
        {announcer}
      </div>
    </ToastProvider>
  );
}
