// The app shell: the rail, the floating toolbar, the grid, the selection bar, the focused view
// and every state around them, wired to the Core API through @squurl/data.
import type { ActivityID, Collection, Item, ItemID, ItemKind, RGB24, Tag } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type AddReport,
  addFiles,
  addLinks,
  addPaths,
  addTag,
  addToCollection,
  batchOf,
  type Condition,
  changeState,
  deleteForever,
  emptyTrash,
  type IngestFile,
  type IngestLink,
  type LibraryStoreOptions,
  likeEnd,
  PartialChangeError,
  removeFromCollection,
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
  useEffectEvent,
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
  followDrop,
  type GridHandle,
  type ItemDragSession,
  type ItemDragStart,
  MasonryGrid,
  type Selection,
} from "../grid/index.ts";
import { TrashMenu } from "../grid/TrashMenu.tsx";
import {
  browserHost,
  connectHost,
  type HostFiles,
  type HostServices,
  type LibraryFailure,
  type SettingsControls,
} from "../host.ts";
import { usePart, usePreload } from "../lazy.ts";
import { type MenuItemTurn, openInTitle, useMenuBar, viewChecks } from "../menuBar.ts";
import { appearanceCommands, windowCommands } from "../palette/builtins.ts";
import { ShellPalette } from "../palette/index.tsx";
import { paletteCommands, usePaletteCommands } from "../palette/registry.ts";
import { PREFERENCES, usePreference } from "../preferences.ts";
import { type AgentsAtWorkOptions, useAgentsAtWork } from "./AgentsPopover.tsx";
import { useAnnouncer } from "./Announcer.tsx";
import { useAppearance } from "./appearance.ts";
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
import { FocusInspector } from "./FocusInspector.tsx";
import { firstScreen, useFirstFrame, waitingForRows } from "./firstFrame.ts";
import { START_DROP, whichEmpty } from "./firstLaunch.ts";
import { useLibrary } from "./hooks.ts";
import { pictureRoom } from "./inspectorPlace.ts";
import { isTextField } from "./keys.ts";
import { LikeEndLine } from "./LikeEnd.tsx";
import { tagName as cleanTagName, itemLabel, itemName } from "./labels.ts";
import { useMedia } from "./media.ts";
import {
  AT_ONCE,
  daysLeft,
  deletedForever,
  errorText,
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
import { pairingPromptPart, SHELL_PARTS } from "./parts.ts";
import { dropLabel, Rail, railDrop } from "./Rail.tsx";
import { RailToggle } from "./RailToggle.tsx";
import { useReadingNote } from "./ReadingNote.tsx";
import { type BarAction, SelectionBar } from "./SelectionBar.tsx";
import type { SettingsProps } from "./Settings.tsx";
import { SettingsPart } from "./SettingsPart.tsx";
import { ShellToolbar } from "./ShellToolbar.tsx";
import { StageLayer } from "./StageLayer.tsx";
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
import { stageKey } from "./stageKeys.ts";
import { onlyFirstReturn, type TrashAsk, TrashQuestion } from "./Trash.tsx";
import { type UpdateNoteView, updatedToast, updateNote, useUpdateState } from "./updates.ts";
import { useArrivalNotices } from "./useArrivalNotices.ts";
import { useInputKind } from "./useInputKind.ts";
import { useInspectorPlace } from "./useInspectorPlace.ts";
import { useLibraryRows } from "./useLibraryRows.ts";
import { useLibraryView } from "./useLibraryView.ts";
import { useLikeChip } from "./useLikeChip.ts";
import { useFileCheck } from "./useMissingFiles.ts";
import { usePictureCaptions } from "./usePictureCaptions.tsx";
import { useReveal } from "./useReveal.ts";
import { samplesHost, useRealCounts, useSampleLibrary } from "./useSampleLibrary.ts";
import { useSaveEdits } from "./useSaveEdits.ts";
import { NO_SEARCH, type SearchClockOptions, viewSearch } from "./useSearchConditions.tsx";
import { throughGrid, useStage } from "./useStage.ts";
import { useUndoLog } from "./useUndoLog.ts";
import { useWholeWindow } from "./useWholeWindow.ts";
import {
  collectionOf,
  collectionView,
  columnsFor,
  type FixedView,
  MODES,
  type Mode,
  noKindsTitle,
  placeName,
  tagOf,
  tagView,
  type ViewId,
  viewLine,
} from "./views.ts";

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
  const toasts = useMemo(() => createToastManager(), []);
  const notice = useCallback((title: string) => void toasts.add({ title }), [toasts]);
  // The sample library at run time: while it shows, `client` and `host` are its own; the person's
  // library stays open underneath on `real`, which Settings, the pairing prompt, the agents
  // capsule and every add keep using.
  const samples = useSampleLibrary(realHost, notice);
  const client = samples.session?.client ?? real;
  const host = useMemo(
    () => (samples.session ? samplesHost(realHost, samples.session) : realHost),
    [realHost, samples.session],
  );
  const samplesOpen = useRef(false);
  samplesOpen.current = samples.session !== null;
  // Which saves' files are missing: asked only in the person's own library in the Mac app; the
  // sample library and a browser have no files to miss.
  const fileCheck = useFileCheck(real, realHost.reveal !== undefined, samples.session !== null);
  const { missing: missingIds, isMissing: missingNow, refused, files } = fileCheck;
  const isMissing = useCallback((id: ItemID) => missingIds.has(id), [missingIds]);
  const cardLabel = useCallback(
    (r: Item, id: ItemID) => (missingIds.has(id) ? missingLabel(itemLabel(r)) : itemLabel(r)),
    [missingIds],
  );
  const { store, snap } = useLibrary(client, library);
  // One pairing store for the panel and for Settings, whose "Review Request" brings the panel up.
  const pairing = usePairingStore(real);
  const PairingPrompt = usePart(pairingPromptPart);
  // The parts the first frame does not draw, fetched just after it; counted in the first loads.
  const partsHere = usePreload(SHELL_PARTS);
  const [size, setSize] = usePreference(PREFERENCES.cardSize);
  const searchRef = useRef<HTMLInputElement>(null);
  const focusSearch = useCallback(() => {
    requestAnimationFrame(() => searchRef.current?.focus());
  }, []);
  const located = useLibraryView({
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
    focusSearch,
    clock: searchClock,
  });
  const { mode, view, go, search, showLike, showColor: showColorChip } = located;
  const { words, kinds, chips, text, setKinds } = search;
  const grid = useRef<GridHandle<ItemID, Item>>(null);
  const rows = useLibraryRows({
    client,
    store,
    grid,
    query: located.query,
    like: located.like,
    files,
  });
  const { items: query, status, error: gridError, likeAnswer } = rows;
  const mediaOf = useMedia(host, store);
  const likeChip = useLikeChip({
    client,
    store,
    id: located.like?.id ?? null,
    mediaOf,
    remove: search.remove,
  });
  const pictureNotes = usePictureCaptions(client, located.query?.filter.text ?? "");

  const shellRoot = useRef<HTMLDivElement>(null);
  const focusByKey = useInputKind(shellRoot);
  const fileInput = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLElement>(null);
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
  // The focused view: one save on the stage, stepping through the grid behind it.
  const behind = useMemo(() => throughGrid(grid), []);
  const stage = useStage({ client, store, grid, way: behind, mediaOf, size, files, announce });
  const { id: focusId, shown: focusShown, open: onOpen, close: closeFocus } = stage;
  // Under 832 the Inspector is aside and the picture takes the focused view.
  const inspector = useInspectorPlace(shellRoot, focusId !== null);
  useWholeWindow({ shell: shellRoot, open: focusId !== null, railHidden, setWindowButtons });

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

  // Test hook.
  useEffect(() => {
    window.__squurlShell = {
      get grid() {
        return grid.current;
      },
    };
  }, []);

  // ------------------------------------------------------------------ toasts

  const undo = useUndoLog({ toasts, real, shown: client, announce });
  const { toast } = undo;
  // Settings, the agents capsule and the collection marks act on the person's own library. What
  // is undone there is a change too, so Cmd+Z takes it back; they show the result themselves.
  const recordUndo = undo.record;
  const settingsChanged = useCallback<NonNullable<SettingsProps["onChanged"]>>(
    (activityIds, said) => {
      if (said) toast(said.title, activityIds, { on: real, onUndone: said.onUndone });
      else recordUndo(activityIds);
    },
    [toast, recordUndo, real],
  );

  // The toolbar's agents button (round 12, board 1): an undo from its popover goes on the same log.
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
      onManageTags: manageTags,
      like: likeChip,
      loadColors: () =>
        client.call("library.colors").then((answer) => answer.colors.map((c) => c.color)),
      sampleColor: host.sampleColor,
      liveBatch,
    }),
    [search.props, manageTags, likeChip, client, host.sampleColor, liveBatch],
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
          toast(`${done(e.doneIds.length)}. ${rest} could not be changed: ${errorText(e)}`, [
            ...e.done.activityIds,
          ]);
        } else toast(`Could not change ${plural(ids.length, "item")}: ${errorText(e)}`);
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
          toast(`${deletedForever(e.done.changed)}. ${rest} could not be changed: ${errorText(e)}`);
        } else toast(`Could not change ${plural(n, "item")}: ${errorText(e)}`);
      }
    },
    [client, query, leave, toast],
  );

  // Collections: the mode's controller, a new collection for the selection, dragging onto one.
  const showCollections = useCallback(() => go({ mode: "collections" }), [go]);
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
                if (why && !saidUnread) toast(`Could not drag: ${errorText(why.error)}`);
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
      dropped: readonly IngestFile[],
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
      const check = fileCheck.own;
      const before = check?.mark() ?? 0;
      try {
        const named = native ? await native() : null;
        if (named && named.paths.length > 0) {
          try {
            fromFiles = await addPaths(client, named.paths, { collectionId, source: named.source });
          } finally {
            named.done?.();
          }
        } else if (dropped.length > 0) {
          fromFiles = await addFiles(client, dropped, { collectionId });
        }
        const links = named ? (named.links ?? []) : fromFiles ? [] : pageLinks;
        if (links.length > 0 && !fromFiles)
          fromLinks = await addLinks(client, links, { collectionId });
        fromFiles = withMissing(fromFiles, named?.missing);
      } catch (e) {
        toast(`Could not add: ${errorText(e)}`);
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
      else if (t) toast(t.title, t.activityIds, { on: real, description: t.description });
    },
    [real, fileCheck.own, toast, showToast],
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

  // A card's picture failed: its file may have gone since it was asked about. The card shows its
  // mark as soon as the core says so, with no check of every file at launch.
  const onCardFailed = useCallback(
    (id: ItemID) => {
      const rec = grid.current?.controller.records?.get(id);
      if (rec) files()?.failed([rec]);
    },
    [files],
  );

  // No library is open: the rail's views take no click and no focus (drawn disabled in CSS).
  const noLibrary = snap?.status === "error";
  useLayoutEffect(() => {
    const nav = shellRoot.current?.querySelector<HTMLElement>(
      ":scope > .sq-shell-rail > .sq-rail-nav",
    );
    if (nav) nav.inert = noLibrary;
  }, [noLibrary]);
  // Files found again (the same files were added): said once, with no Undo.
  useEffect(
    () => fileCheck.own?.onFound((ids) => toast(foundWords(ids.length))),
    [fileCheck.own, toast],
  );
  const trashFocused = () => {
    const id = focusShown();
    if (!id) return;
    closeFocus();
    void act({ kind: "trash" }, [id]);
  };

  // From the card's menu or the Inspector: the grid shows what is like this picture, or of this
  // color, as a search with one chip for it.
  const moreLike = useCallback(
    (id: ItemID) => {
      if (focusShown()) closeFocus();
      showLike(id);
    },
    [focusShown, closeFocus, showLike],
  );
  const showColor = useCallback(
    (color: RGB24) => {
      if (focusShown()) closeFocus();
      showColorChip(color);
    },
    [focusShown, closeFocus, showColorChip],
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
      rename: (id) => onOpen(id, "rename"),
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

  const { openSave, showOwn, onLoaded } = useReveal({
    view: located,
    grid,
    samples,
    open: stage.show,
  });

  useArrivalNotices({
    real,
    ownId: samples.session ? undefined : snap?.info?.id,
    toasts,
    undo,
    onShow: (ids) => showOwn("inbox", { select: ids }),
  });

  // ----------------------------------------------------------------- keyboard

  const state = useRef({ mode, view, selected, focusId });
  state.current = { mode, view, selected, focusId };

  showAdded.current = (ids) => showOwn("all", { show: ids[0], select: ids });
  // Show in Squurl, from the browser extension (the window has already come forward).
  useEffect(
    () =>
      realHost.onShowItem?.((id) => {
        void real.call("items.get", { ids: [id] }).then(
          (r) => {
            const at = showItemView(r.items[0]);
            if (at !== null) showOwn(at, { show: id });
          },
          () => {},
        );
      }),
    [realHost, real, showOwn],
  );
  // The samples opened or left: All at its top, nothing focused, open or selected.
  const [generation, setGeneration] = useState(0);
  const startAgain = useEffectEvent(() => {
    // Quick Look is the Mac's own panel, opened on the real host; the samples' host cannot close it.
    if (quickLook.current) {
      quickLook.current = false;
      realHost.closeQuickLook?.();
    }
    closeFocus();
    setGeneration((g) => g + 1);
    setSelected(0);
    go({ view: "all", search: NO_SEARCH });
  });
  const { onSwap } = samples;
  useEffect(() => onSwap(() => startAgain()), [onSwap]);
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
  const stageOpen = focusId !== null;
  const onStageKey = useEffectEvent((e: KeyboardEvent) =>
    stageKey(e, { stage, inspector, focusByKey }),
  );
  useEffect(() => {
    // Capture: the stage and Quick Look take keys before the grid sees them.
    const onCapture = (e: KeyboardEvent) => {
      if (modalOpen()) return;
      if (stageOpen) {
        onStageKey(e);
        return;
      }
      const t = e.target as HTMLElement;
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
        const next = MODES[Number(e.key) - 1];
        if (!state.current.focusId && next) go({ mode: next.id });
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
        go({ mode: "library" });
        focusSearch();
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
        undo.undoLatest();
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
    stageOpen,
    host,
    runAction,
    undo,
    startCreate,
    openQuickLook,
    copySelection,
    go,
    focusSearch,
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
  const { reveal: revealSaves, openFile: openInApp } = menuActions;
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
      openFile: openInApp && {
        can: () => soleFile !== null,
        run: () => soleFile && openInApp(soleFile),
        app: soleApp,
      },
      inspector: inspectorButton,
      toggleInspector: inspector.toggle,
      order: () => located.order,
      alike: () => located.alike,
      closest: () => located.closest,
      setOrder: located.setOrder,
      kinds: () => kinds,
      setKinds,
    }),
  );
  useMenuBar(setMenuItems, () => {
    const turns: Record<string, MenuItemTurn> = {
      ...viewChecks(located.order, kinds, size, mode, view),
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
  const onGridLoaded = () => {
    onLoaded();
    const ctl = grid.current?.controller;
    const n = initialSelect.current;
    if (n > 0 && ctl && ctl.rows.count > 0) {
      initialSelect.current = 0;
      const ids: ItemID[] = [];
      for (let i = 0; i < Math.min(n, ctl.rows.count); i++) ids.push(ctl.rows.idAt(i));
      ctl.setSelection(ctl.selection.union(ids));
    }
  };

  const onSelectionChange = useCallback(
    (s: Selection<ItemID>) => {
      const ctl = grid.current?.controller;
      const n = s.size(ctl?.total ?? 0);
      setSelected(n);
      setSole(n === 1 ? (idsIn(s)[0] ?? null) : null);
    },
    [idsIn],
  );

  // A library that did not open: "Try Again" starts the app again where the host can (the
  // library is opened once per launch); it stays busy until the window closes.
  const [relaunching, setRelaunching] = useState(false);
  const retry = () => {
    if (snap?.status === "error") {
      const relaunch = host.relaunch;
      if (!relaunch) void store?.retry();
      else if (!relaunching) {
        setRelaunching(true);
        relaunch().catch(() => setRelaunching(false));
      }
    }
    rows.retry();
  };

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

  const showMode = useCallback((m: Mode) => go({ mode: m }), [go]);
  const onView = useCallback((v: ViewId) => go({ view: v }), [go]);
  const openCollection = useCallback((c: Collection) => onView(collectionView(c.id)), [onView]);
  const [headRoom, setHeadRoom] = useState(HEAD_ROOM);
  const openTag = useCallback((t: Tag) => onView(tagView(t.id)), [onView]);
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
  // The palette closed and what had focus before it is gone (a menu item, a removed card).
  const paletteFocusLost = useCallback(() => grid.current?.focus(), []);
  // The token's remove button: the library without the tag, keeping any text being searched.
  const clearTag = useCallback(() => {
    go({ view: "all" });
    focusSearch();
  }, [go, focusSearch]);
  // The kind chip's remove button: every kind again, focus back in the field it sat in.
  const clearKinds = useCallback(() => {
    setKinds([]);
    focusSearch();
  }, [setKinds, focusSearch]);
  // The empty result's buttons: the change, then focus on the grid that replaces them.
  const thenGrid = useCallback((change: () => void) => {
    change();
    requestAnimationFrame(() => grid.current?.focus());
  }, []);

  const saveEdits = useSaveEdits({
    client,
    stage,
    toast,
    act,
    newCollectionFor: setNewFor,
    manageTags,
  });

  // The card size goes with the address: a host may serve Large a larger file (the samples).
  const imageOf = useCallback((r: Item) => mediaOf(r, "card", size), [mediaOf, size]);
  // A save without a picture shows its own words, laid out for the card size (lane KC1).
  const wordsOf = useCallback(
    (r: Item) => cardWordsOf(r, size, missingIds.has(r.id)),
    [size, missingIds],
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
        message={errorText(libraryError)}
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
        message={errorText(error)}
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
    // Words and chips; the kinds keep their own way out.
    const clearAll = () => go({ search: { ...NO_SEARCH, kinds } });
    if (located.like && likeAnswer?.state === "pending") {
      // The picture is still being read: no rows yet is not "No results". The pending end line
      // stands alone, and the rows are asked again on analysis.ready.
      overlay = null;
    } else if (text || chips.length > 0) {
      overlay = (
        <NoResults
          text={text}
          unreadColor={unreadColor(text, search.props.catalog)}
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
      searching: !!text || chips.length > 0,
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
  const narrowed = !!text || kinds.length > 0 || chips.length > 0;
  const trashCount = narrowed ? (snap?.info?.trashCount ?? 0) : status.total;
  const lineShown =
    !inTrash || (status.state === "ready" && !error && (status.total > 0 || narrowed));

  // The end of a "More Like This" grid (decisions 6 and 8); the reading note's count, if any.
  const reading = snap?.reading ? snap.reading.total - snap.reading.done : null;
  const likeLine =
    mode === "library" && located.like && likeAnswer && status.state === "ready" && !error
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
              markOf={search.props.markOf}
              onOpen={(c) => thenGrid(() => openCollection(c))}
              area={area}
              onRoom={setHeadRoom}
            >
              {changed.line ? (
                <CollectionLineContent
                  line={changed.line}
                  only={
                    changed.line.batch !== undefined &&
                    batchOf(chips) === changed.line.batch.batchId
                  }
                  onShowOnly={(batch) => {
                    // The button goes with the chip: focus goes to the grid, as after Undo.
                    if (document.activeElement?.closest(".sq-shell-view-line")) focusGrid();
                    search.add(batch);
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
              source={rows.source}
              columns={columns}
              options={gridOptions(!!line, openC ? headRoom : null, pageRetryMs)}
              imageOf={imageOf}
              labelOf={cardLabel}
              wordsOf={wordsOf}
              onImageFailed={onCardFailed}
              missingOf={missingIds.size > 0 ? isMissing : undefined}
              missingIcon={MISSING_MARK}
              // A text search may show a picture-text chip at rest on a missing picture's plain card.
              plainHeight={plainHeight(size, inTrash || (located.query?.filter.text ?? "") !== "")}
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
              onProgress={rows.onProgress}
              onLoaded={onGridLoaded}
              onError={rows.onError}
              onSelectionChange={onSelectionChange}
              onOpen={onOpen}
              // Dragging is offered in every view but the Trash (an item is restored first).
              {...(inTrash ? {} : { onItemDragStart })}
            />
          ) : null}
          {likeLine ? (
            <LikeEndLine end={likeLine} area={area} onMore={located.setLikeLimit} />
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
            onMode={showMode}
            search={words}
            onSearch={search.setWords}
            searchRef={searchRef}
            size={size}
            onSize={setSize}
            order={located.order}
            onOrder={located.setOrder}
            alike={located.alike}
            closest={located.closest}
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
        <StageLayer
          stage={stage}
          way={behind}
          grid={grid}
          mediaOf={mediaOf}
          size={size}
          files={fileCheck}
          room={pictureRoom(inspector.place)}
          openingRoom={inspector.room}
          aside={
            inspector.place === "beside"
              ? undefined
              : {
                  over: inspector.place === "over",
                  controls: inspector.id,
                  onToggle: inspector.toggle,
                }
          }
          openFile={menuActions.openFile}
          defaultApp={menuActions.defaultApp}
          onReveal={onReveal}
          onNote={saveEdits.onNote}
          onTrash={trashFocused}
          announce={announce}
        >
          <FocusInspector
            {...saveEdits}
            client={client}
            stage={stage}
            inspector={inspector}
            collections={snap?.collections ?? []}
            tags={snap?.tags ?? []}
            imageTexts={store?.imageTexts}
            mediaOf={mediaOf}
            fileMissing={focusId !== null && missingIds.has(focusId)}
            onReveal={onReveal}
            onMoreLike={moreLike}
            onShowColor={showColor}
          />
        </StageLayer>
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
          openItem={openSave}
          openCollection={openCollection}
          openTag={openTag}
          onFocusLost={paletteFocusLost}
          search={paletteSearch}
          chipContext={searchConditions}
          onRunSearch={runSearch}
          actions={{
            mode: () => state.current.mode,
            setMode: showMode,
            showView: onView,
            setSize,
            add: onAdd,
            undo: undo.undoLatest,
            canUndo: undo.canUndo,
            focusSearch: () => {
              go({ mode: "library" });
              focusSearch();
            },
            selectAll: () => grid.current?.controller.selectAll(),
            hasFocused: () => !focusShown() && (grid.current?.controller.focusIdx ?? -1) >= 0,
            openFocused: () => {
              const ctl = grid.current?.controller;
              if (ctl && ctl.focusIdx >= 0) onOpen(ctl.rows.idAt(ctl.focusIdx));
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
