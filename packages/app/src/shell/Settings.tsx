// Settings over the window, opened and closed with Cmd+, or by the host (its menu). Holds the
// Agents page, wired to the clients store. Nothing here opens while a consent prompt (the pairing
// panel, an alert dialog) is on screen; the panel itself still appears above Settings.
//
// Settings never answers a pairing request: "Review Request" asks the shell's pairing store to
// show that request in the panel, the one consent surface. And it never shows an access change
// as done before the core confirms it; a refusal leaves an error on the page until dismissed.
import { MOVE_WHOLE_MAX } from "@squurl/api/limits";
import type {
  AppInfoResult,
  ClientRecord,
  EarlierLibrary,
  LibraryInfoResult,
  LibraryStorageResult,
  PairingRequestID,
  UndoTarget,
  WatchedFolderID,
} from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import {
  type ActionResult,
  type ActivityStore,
  type BrowsersSnapshot,
  BrowsersStore,
  boardsOf,
  type ChangeCondition,
  type ClientsSnapshot,
  type FoldersSnapshot,
  FoldersStore,
  isAgentClient,
  type LibraryStore,
  levelOf,
  type PairingStore,
  PartialChangeError,
  removeDescriptions as removeAllDescriptions,
  setupText,
  undoRefusal,
} from "@squurl/data";
import {
  AboutPage,
  ActivityPage,
  type ActivityUndo,
  type AgentAppView,
  type AgentRequestView,
  type AgentsNotice,
  AgentsPage,
  type AgentsPageProps,
  BrowserPage,
  CapturePage,
  type CapturePhoneView,
  cleanUntrustedText,
  type EarlierLibraryView,
  EXTENSION_URL,
  GeneralPage,
  LicensesPage,
  type LicenseView,
  modalOpen,
  RecentActivity,
  type SettingsPage,
  SettingsSurface,
  SITE_URL,
  type TagsOrder,
  TagsPage,
  type UpdatesGroupView,
  useToast,
  WhatsNewPage,
} from "@squurl/ui";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { HostServices, SettingsControls, TextSize } from "../host.ts";
import { usePart } from "../lazy.ts";
import { useBrought } from "../moves/names.ts";
import { paletteCommands } from "../palette/registry.ts";
import { copyOfChosen } from "../place/copyOfChosen.ts";
import type { WhereItIs } from "../place/usePlace.ts";
import { earlierWords } from "../place/words.ts";
import { PREFERENCES } from "../preferences.ts";
import { openAddress } from "./address.ts";
import { ACTIVITY_KEPT } from "./agentDid.ts";
import { useActivity, useClients } from "./agentStores.ts";
import { useAppearance } from "./appearance.ts";
import { backupLine } from "./backupWords.ts";
import { folderLine, LIMIT_TIP, MAX_FOLDERS, phoneLines } from "./capture.ts";
import { changeOfLine } from "./changeOfLine.ts";
import { copyText as copyToClipboard } from "./clipboard.ts";
import { useHostChoice } from "./hostChoice.ts";
import { tagName } from "./labels.ts";
import { sizeWords, storageAgainMs } from "./librarySize.ts";
import { errorText } from "./messages.ts";
import { usePairingSnapshot } from "./pairingStore.ts";
import { smallPart } from "./parts.ts";
import { PLACE_TEXT, PLACE_TITLE } from "./partWords.ts";
import { allVersionsUrl, RELEASE_NOTES } from "./releaseNotes.ts";
import { stopWatchingAll } from "./resetFollowUp.ts";
import type { OfferedCopy } from "./States.tsx";
import {
  ACTIVITY_KEPT_LINE,
  aboutVersion,
  detailsText,
  LICENSES_REFUSED,
  libraryContents,
  licenseName,
  licensesCount,
  licenseText,
  TRASH_KEPT_LINE,
  tagDeleted,
  tagDeleteTip,
  tagNameEmpty,
  tagNameTaken,
  tagRefused,
  tagSaves,
  tagsCount,
  tagsNoMatch,
} from "./settingsWords.ts";
import { checkRename, findTags, orderTags, tagShownName, useTagList } from "./tagsPage.ts";
import { textSizesFor } from "./textSizes.ts";
import { useUpdateState } from "./updates.ts";
import { noUpdates, type UpdateAction, updatesWords } from "./updateWords.ts";
import { useAnyApp } from "./useAnyApp.ts";
import { useDescribed } from "./useDescribed.ts";
import type { Undoable } from "./useUndoLog.ts";

export { StayingNote } from "./StayingNote.tsx";

import { focusIsFree } from "./focus.ts";

/** The Connect panel says a refused copy in its own line: no toast as well. */
const copySayingItself = (text: string) => copyToClipboard(text, { saysItself: true });

const noop = () => () => {};

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

/**
 * The browsers store while the Browser page is open: it reads the list when the page opens, after
 * each change and when the extension connects or goes away (R11-4).
 */
function useBrowsers(
  client: CoreClient,
  active: boolean,
): { store: BrowsersStore | null; snap: BrowsersSnapshot | null } {
  const [store, setStore] = useState<BrowsersStore | null>(null);
  useEffect(() => {
    if (!active) return;
    const s = new BrowsersStore(client);
    setStore(s);
    void s.start();
    return () => {
      s.dispose();
      setStore(null);
    };
  }, [client, active]);
  const snap = useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
  return { store, snap };
}

/**
 * The watched folders while the Capture page is open: read when it opens, after each of its own
 * commands and on `inbox.arrived`, never on a timer (R16-1).
 */
function useFolders(
  client: CoreClient,
  active: boolean,
): { store: FoldersStore | null; snap: FoldersSnapshot | null } {
  const [store, setStore] = useState<FoldersStore | null>(null);
  useEffect(() => {
    if (!active) return;
    const s = new FoldersStore(client);
    setStore(s);
    void s.start();
    return () => {
      s.dispose();
      setStore(null);
    };
  }, [client, active]);
  const snap = useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
  return { store, snap };
}

/** What a fact is: undefined while it is asked for, null when the app could not say. */
type Fact<T> = T | null | undefined;

/**
 * What General and About show from the app (`app.info`, `library.storage`): asked when Settings
 * opens; the storage again each time General opens, until its size is the newest (`storageAgainMs`).
 */
function useSettingsFacts(
  client: CoreClient,
  active: boolean,
  general: boolean,
  about: boolean,
): {
  info: Fact<AppInfoResult>;
  storage: Fact<LibraryStorageResult>;
  library: Fact<LibraryInfoResult>;
} {
  const [info, setInfo] = useState<Fact<AppInfoResult>>(undefined);
  const [library, setLibrary] = useState<Fact<LibraryInfoResult>>(undefined);
  const [storage, setStorage] = useState<Fact<LibraryStorageResult>>(undefined);
  useEffect(() => {
    if (!active) return;
    let live = true;
    client.call("app.info").then(
      (r) => live && setInfo(r),
      () => live && setInfo((was) => was ?? null),
    );
    return () => {
      live = false;
    };
  }, [client, active]);
  // How the backups are doing, for General; and About's Copy details reads the library's counts. Once
  // when either opens (never on a timer).
  useEffect(() => {
    if (!active || !(general || about)) return;
    let live = true;
    client.call("library.info").then(
      (r) => live && setLibrary(r),
      () => live && setLibrary((was) => was ?? null),
    );
    return () => {
      live = false;
    };
  }, [client, active, general, about]);
  useEffect(() => {
    if (!active || !(general || about)) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let asked = 0;
    // Only General asks again; About asks once.
    const again = (known: boolean) => {
      const ms = general ? storageAgainMs(asked, known) : null;
      if (ms !== null) timer = setTimeout(ask, ms);
    };
    const ask = () => {
      asked += 1;
      return client.call("library.storage").then(
        (r) => {
          if (!live) return;
          setStorage(r);
          again(r.bytes !== undefined);
        },
        () => {
          if (!live) return;
          setStorage((was) => was ?? null);
          again(false);
        },
      );
    };
    void ask();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, active, general, about]);
  return { info, storage, library };
}

function view(
  c: ClientRecord,
  snap: ClientsSnapshot | null,
  icon: HostServices["appIcon"],
): AgentAppView {
  const working = snap?.working ?? new Set<string>();
  return {
    change: snap?.changing.clients.get(c.id),
    id: c.id,
    name: c.name,
    kind: c.kind,
    icon: c.app && icon?.(c.app),
    level: levelOf(c.scopes),
    boards: boardsOf(c),
    state: c.state,
    paused: c.paused === true,
    pairedAt: c.createdAt,
    nameShared: c.nameShared === true,
    presence: working.has(c.id) ? "working" : c.sessions > 0 ? "connected" : "idle",
    lastUsedAt: c.lastSeenAt,
  };
}

/** A library that was left for another, and the way back to it. */
function earlierRow(
  earlier: EarlierLibrary,
  client: CoreClient,
  refused: (why: string, opening: boolean) => void,
): EarlierLibraryView {
  const run = (command: "place.openEarlier" | "place.forgetEarlier") => () => {
    client
      .call(command, { id: earlier.id })
      .catch((error: unknown) => refused(errorText(error), command === "place.openEarlier"));
  };
  const words = earlierWords(earlier);
  return {
    ...words,
    id: earlier.id,
    onOpen: earlier.there ? run("place.openEarlier") : undefined,
    forget: { ...words.forget, onForget: run("place.forgetEarlier") },
  };
}

export interface SettingsProps {
  client: CoreClient;
  host: HostServices;
  /**
   * The shell's pairing store. "Review Request" asks it to show a waiting request in the pairing
   * panel; its pending list is the one shown here. Without it (a story of the page on its own)
   * the page lists what clients.list says and "Review Request" does nothing.
   */
  pairing?: PairingStore | null;
  /** Open from the start (stories and tests). */
  initialOpen?: boolean;
  /** Clock and time zone for "last used" (stories pin both). */
  now?: number;
  timeZone?: string;
  /** How long an app shows as working after its last action (stories hold it). */
  workingMs?: number;
  /** Puts text on the clipboard (Connect an app's Copy); stories pass one that records or refuses. */
  copyText?: (text: string) => Promise<boolean>;
  /** A page overlay open from the start (stories hold it). */
  initialPanel?: AgentsPageProps["initialOpen"];
  /** The page Settings opens on the first time (default General); later it opens on the last. */
  initialPage?: SettingsPage;
  /** About's list of what changed open from the start (stories). */
  initialWhatsNew?: boolean;
  /** About's open-source licenses, open from the start (stories and tests). */
  initialLicenses?: boolean;
  /** Copy details puts text on the clipboard (stories pass one that records or refuses). */
  copyDetails?: (text: string) => Promise<boolean>;
  /** Copy details reads "Copied" from the start and keeps it (stories). */
  initialDetailsCopied?: boolean;
  /** Where the library is, and the one that was missing when it was opened; null until known. */
  where?: WhereItIs | null;
  /** Items in the library (`library.info`) and in the Inbox, as the rail counts them. */
  itemCount?: number | null;
  inboxCount?: number | null;
  /**
   * The person changed something here (an undo made in the activity feed, a tag renamed or
   * deleted), by what takes it back. The shell puts it on its undo log, so Cmd+Z takes
   * it back like any other change; with `said` it also shows a toast, whose Undo is that same
   * entry. `onUndone` runs once the change has been undone, whichever of the two did it.
   */
  onChanged?: (undoable: Undoable, said?: { title: string; onUndone: () => void }) => void;
  /** The person's own library, while it shows: the names of the folders that came into it. */
  ownId?: string | undefined;
  /** Folders that were brought in were taken back here: the shell's undo log may have them too. */
  onTookBack?: (move: UndoTarget) => void;
  /** Shows the items a line of Activity speaks of; Settings has closed. */
  onOpenChange?: (change: ChangeCondition) => void;
  /**
   * The shell's library store: the Tags page lists its tags, read again on the core's change
   * events. Without it (Settings shown on its own) the page keeps a store of its own.
   */
  library?: LibraryStore | null;
}

export function Settings({
  client,
  host,
  pairing = null,
  initialOpen = false,
  now,
  timeZone,
  workingMs,
  copyText = copySayingItself,
  initialPanel,
  initialPage = "general",
  initialWhatsNew = false,
  initialLicenses = false,
  copyDetails = copyToClipboard,
  initialDetailsCopied = false,
  where = null,
  itemCount = null,
  inboxCount = null,
  onChanged,
  onTookBack,
  onOpenChange,
  ownId,
  library = null,
}: SettingsProps): ReactElement | null {
  const [open, setOpen] = useState(initialOpen);
  // Mounted through the exit motion, so the page does not vanish while it fades.
  const [mounted, setMounted] = useState(initialOpen);
  const [page, setPage] = useState<SettingsPage>(initialPage);
  // The line of Activity to start at, back from its items.
  const [line, setLine] = useState<string | null>(null);
  // About's list of what changed, open in place (round 13, R13-3 A).
  const [whatsNew, setWhatsNew] = useState(initialWhatsNew);
  const whatsNewRow = useRef<HTMLButtonElement>(null);
  // About's open-source licenses, open in place (R13-3 A); read through the host when opened.
  const [licensesOpen, setLicensesOpen] = useState(initialLicenses);
  const licensesRow = useRef<HTMLButtonElement>(null);
  const [licenses, setLicenses] = useState<readonly LicenseView[] | "refused" | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const [notices, setNotices] = useState<AgentsNotice[]>([]);
  const noticeId = useRef(0);
  // Feed undos sent and not answered: a second press sends nothing and records nothing.
  const sending = useRef(new Set<string>());
  // A page chosen in the rail: focus starts at its heading, as when Settings opens.
  const turned = useRef(false);
  // The shell's toasts (Settings sits inside its ToastProvider): "Removed <app>" (R8-2 A).
  const toasts = useToast();
  // A library of theirs that was to be opened again and is damaged, with a copy of it that is whole.
  const [damaged, setDamaged] = useState<{ why: string; copy: OfferedCopy } | null>(null);
  const [asksForCopy, setAsksForCopy] = useState(false);
  const Small = usePart(smallPart, damaged !== null);
  const earlierRefused = async (why: string, opening: boolean) => {
    const copy = opening ? await copyOfChosen(host) : null;
    if (copy) {
      setDamaged({ why, copy });
      setAsksForCopy(true);
    } else toasts.add({ title: why });
  };

  // Opens on the page asked for, else on the one open last (R11-4).
  const show = useCallback((asked?: SettingsPage, at?: string) => {
    if (modalOpen("consent")) return;
    setLine(at ?? null);
    if (openRef.current) {
      // Already open: a page asked for (About Squurl) turns to it, focus at its heading.
      if (!asked) return;
      turned.current = true;
      setPage(asked);
      setWhatsNew(false);
      setLicensesOpen(false);
      return;
    }
    const a = document.activeElement;
    returnTo.current = a instanceof HTMLElement && a !== document.body ? a : null;
    setMounted(true);
    if (asked) setPage(asked);
    setWhatsNew(false);
    setLicensesOpen(false);
    setOpen(true);
    setNotices([]);
  }, []);
  const hide = useCallback(() => {
    if (!openRef.current || modalOpen("consent")) return;
    setOpen(false);
  }, []);
  const controls = useMemo<SettingsControls>(
    () => ({
      open: show,
      openWhatsNew: () => {
        if (modalOpen("consent")) return;
        if (openRef.current) turned.current = true;
        else show("about");
        setPage("about");
        setLicensesOpen(false);
        setWhatsNew(true);
      },
      close: hide,
      toggle: () => (openRef.current ? hide() : show()),
      isOpen: () => openRef.current,
    }),
    [show, hide],
  );

  // Cmd+, anywhere in the page, text fields included, as in every Mac app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "," || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (e.repeat) return;
      controls.toggle();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [controls]);

  // The host's menu item calls the same controls.
  useEffect(() => host.connectSettings?.(controls), [host, controls]);

  const { store, snap } = useClients(client, mounted, workingMs);
  const { brought } = useBrought(ownId);
  const activity = useActivity(client, mounted);
  const anyApp = useAnyApp(host.anyApp, open);
  const described = useDescribed(client, mounted && page === "agents");
  // Then there is nothing of it to show in Finder.
  const isMissing = where?.place.state === "disk_away" || where?.place.state === "not_there";
  const facts = useSettingsFacts(client, mounted, page === "general", page === "about");
  const update = useUpdateState(host);
  const [appearance, chooseAppearance] = useAppearance(host.setAppearance);
  const [textSize, chooseTextSize] = useHostChoice(PREFERENCES.textSize, host.setTextSize);
  const browsers = useBrowsers(client, mounted && page === "browser");
  const folders = useFolders(client, mounted && page === "capture");
  const tagList = useTagList(client, library, mounted && page === "tags");
  const [tagQuery, setTagQuery] = useState("");
  const [tagOrder, setTagOrder] = useState<TagsOrder>("used");
  // Deleted tags leave the list at once, before the store reads the list again; a refusal or an
  // undo (from the toast, or by Cmd+Z once this page has closed) brings them back.
  const [tagsGone, setTagsGone] = useState<ReadonlySet<string>>(new Set());
  // The iPhone's code shown again (Show Code); it folds by itself at each arrival (R16-1, 6).
  const [phoneCode, setPhoneCode] = useState(false);
  const phoneArrived = folders.snap?.phone?.lastArrivedAt;
  // biome-ignore lint/correctness/useExhaustiveDependencies: folds when a save arrives.
  useEffect(() => setPhoneCode(false), [phoneArrived]);
  // The folder panel is open: a second press opens no second one.
  const choosing = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the page changes.
  useEffect(() => {
    if (turned.current) heading.current?.focus();
  }, [page]);
  // Into the list, focus starts at its heading; back in About, at the row that opened it.
  const sub = whatsNew ? "news" : licensesOpen ? "licenses" : null;
  const listed = useRef<typeof sub>(sub);
  useEffect(() => {
    const was = listed.current;
    if (was === sub) return;
    listed.current = sub;
    if (!openRef.current) return;
    if (sub) heading.current?.focus();
    else (was === "licenses" ? licensesRow : whatsNewRow).current?.focus();
  }, [sub]);
  // The licenses are read through the host each time the page opens; nothing shows until it
  // answers.
  const readLicenses = host.licenses;
  useEffect(() => {
    if (!licensesOpen || !readLicenses) return;
    let live = true;
    setLicenses(null);
    readLicenses().then(
      (list) =>
        live &&
        setLicenses(
          list.map((p) => ({
            name: cleanUntrustedText(p.name, 200),
            version: cleanUntrustedText(p.version, 32),
            license: licenseName(p.license),
            text: licenseText(p.text),
          })),
        ),
      () => live && setLicenses("refused"),
    );
    return () => {
      live = false;
    };
  }, [licensesOpen, readLicenses]);
  // Connect an app (R8-3 B): the core's text, shown and copied as it is.
  const connect = useMemo(
    () => ({
      load: (app: Parameters<typeof setupText>[1]) => setupText(client, app),
      copy: copyText,
    }),
    [client, copyText],
  );

  // Subscribed only while Settings is mounted, so a closed Settings never re-renders on a read.
  const pairingSnap = usePairingSnapshot(mounted ? pairing : null);

  // A control that disappears (Turn on agents, once agents are on; a row once revoked) drops
  // focus to the page body. Bring it back to the heading, never to a control that grants access.
  useEffect(() => {
    if (!open) return;
    if (focusIsFree() && !modalOpen("consent")) heading.current?.focus();
  });

  if (!mounted) return null;

  // A refusal stays on the page until dismissed: a toast that fades could be missed, and the
  // state it leaves (agents still on, an app still paired) matters.
  const fail = (what: string) => (e: unknown) => {
    const text = `Could not ${what}. ${cleanUntrustedText(message(e), 200)}`.trim();
    setNotices((list) => [...list, { id: String(noticeId.current++), text }]);
  };
  const nameOf = (id: string) => {
    const c = snap?.clients.find((x) => x.id === id);
    return c ? cleanUntrustedText(c.name) || c.label : "the app";
  };
  const agents = (snap?.clients ?? []).filter(isAgentClient);
  // An undo from the feed is the person's own action: the same history.undo the app's Undo sends.
  // Nothing shows as undone until the core confirms; a refusal leaves a notice. One undo per
  // target at a time: a second press while the first is on its way sends nothing.
  const undo = (target: ActivityUndo) => {
    const key = `${target.kind}:${target.id}`;
    if (!activity.store || sending.current.has(key)) return;
    sending.current.add(key);
    const move = activity.snap?.sessions
      .find((s) => s.batchId === target.id)
      ?.changes.find((c) => c.whole && !c.undid)?.whole;
    activity.store
      .undo(target as Parameters<ActivityStore["undo"]>[0])
      .finally(() => sending.current.delete(key))
      .then(
        (back) => {
          if (move) onTookBack?.({ kind: "batch", id: move.batchId });
          // A large move cannot be done again, only brought in again.
          if (back && !(move && move.items > MOVE_WHOLE_MAX)) onChanged?.(back);
        },
        (e: unknown) => {
          const why = undoRefusal(e) ?? cleanUntrustedText(message(e), 200);
          setNotices((list) => [
            ...list,
            { id: String(noticeId.current++), text: `Could not undo. ${why}`.trim() },
          ]);
        },
      );
  };
  const feed = {
    status: activity.snap?.status ?? "loading",
    sessions: activity.snap?.sessions ?? [],
    undoing: activity.snap?.undoing ?? new Set<string>(),
    onUndo: undo,
    ...(onOpenChange
      ? {
          onOpen: (c: { id: string }, of: { batchId: string }, words: string) => {
            const s = activity.snap?.sessions.find((x) => x.batchId === of.batchId);
            const change = s?.changes.find((x) => x.id === c.id);
            const what = s && change && changeOfLine(change, s, words);
            if (!what) return;
            // The focus goes on to the items, not back to what opened Settings.
            returnTo.current = null;
            hide();
            onOpenChange(what);
          },
        }
      : {}),
    brought,
    // Board R13-2: Try again on the panel that says the history cannot be read.
    onRetry: () => activity.store?.refresh(),
    ...(now === undefined ? {} : { now }),
    timeZone,
    // The number is the contract's (ACTIVITY_KEEP_DAYS), the same sentence as the toolbar popover's.
    kept: `${ACTIVITY_KEPT}.`,
  };
  // A refused reveal says nothing: no board gives words for it.
  const revealLibrary = host.revealLibrary;
  // The note's "Show in Finder", as the rail card's; a refused reveal says nothing there either.
  const revealApp = host.revealApp;
  const turn = (next: SettingsPage) => {
    turned.current = true;
    setPage(next);
    setWhatsNew(false);
    setLicensesOpen(false);
  };
  // Updates (round 16, A): the host's state; with no host for updates, this build does not check.
  const updatesGroup = ((): UpdatesGroupView | undefined => {
    const state = host.updates ? update : noUpdates(facts.info?.version ?? "");
    if (!state) return undefined;
    const u = host.updates;
    const words = updatesWords(state, now ?? Date.now(), timeZone);
    const send = (go: () => Promise<void>) => void go().catch(() => {});
    const press: Record<UpdateAction["does"], () => void> = {
      check: () => u && send(() => u.check()),
      restart: () => u && send(() => u.restart()),
      whatsNew: () => {
        turn("about");
        setWhatsNew(true);
      },
    };
    return {
      status: {
        ...words.status,
        actions: words.status.actions.map(({ does, ...a }) => ({ ...a, onPress: press[does] })),
      },
      statusFirst: words.first,
      automatic:
        words.automatic === null || !u
          ? undefined
          : { on: words.automatic, onChange: (on) => send(() => u.setAutomatic(on)) },
    };
  })();
  const dismiss = (id: string) => setNotices((list) => list.filter((n) => n.id !== id));
  // Capture: a refusal shows the contract's sentence as it is, in the page's notice.
  const refused = (e: unknown) => {
    const text = cleanUntrustedText(message(e), 200);
    setNotices((list) => [...list, { id: String(noticeId.current++), text }]);
  };
  const chooseFolder = host.chooseFolder;
  const revealFolder = host.revealFolder;
  const choose = async (
    choose: () => Promise<string | null>,
    then: (path: string) => Promise<void>,
  ) => {
    if (choosing.current) return;
    choosing.current = true;
    try {
      const path = await choose().catch(() => null);
      if (path) await then(path).catch(refused);
    } finally {
      choosing.current = false;
    }
  };
  const addFolder = (pick: () => Promise<string | null>) =>
    choose(pick, (path) => folders.store?.add(path) ?? Promise.resolve());
  const locateFolder = (pick: () => Promise<string | null>, id: string) =>
    choose(pick, (path) => folders.store?.locate(id as WatchedFolderID, path) ?? Promise.resolve());
  // Tags (round 16, R16-2 A): the library store's tags, found and ordered on the page.
  const allTags = tagList.tags.filter((t) => !tagsGone.has(t.id));
  const shownTags = orderTags(findTags(allTags, tagQuery), tagOrder);
  // The sentence is already cleaned and its names isolated.
  const say = (text: string) =>
    setNotices((list) => [...list, { id: String(noticeId.current++), text }]);
  const showGone = (id: string, gone: boolean) =>
    setTagsGone((was) => {
      const next = new Set(was);
      if (gone) next.add(id);
      else next.delete(id);
      return next;
    });
  // Answers the sentence under the field, or null when the field closes. Nothing is sent for an
  // unchanged name, an empty one, or one another tag has (or looks like).
  const renameTag = async (id: string, text: string): Promise<string | null> => {
    const tag = allTags.find((t) => t.id === id);
    if (!tag) return null;
    const check = checkRename(allTags, tag, text);
    if (check.kind === "unchanged") return null;
    if (check.kind === "empty") return tagNameEmpty(tagShownName(tag));
    if (check.kind === "taken") return tagNameTaken(tagShownName(check.tag), tagShownName(tag));
    try {
      const { activityId } = await client.call("tags.rename", { id: tag.id, name: check.name });
      // No toast: the row itself shows the new name.
      if (activityId) onChanged?.([activityId]);
      return null;
    } catch (e) {
      if (e instanceof CoreError && e.error.details?.reason === "name_taken") {
        const other = allTags.find((t) => t.id === e.error.details?.existingId);
        return tagNameTaken(other ? tagShownName(other) : check.name, tagShownName(tag));
      }
      say(tagRefused("rename", tagShownName(tag), message(e)));
      return null;
    }
  };
  const deleteTag = (id: string) => {
    const tag = allTags.find((t) => t.id === id);
    if (!tag) return;
    showGone(tag.id, true);
    client.call("tags.delete", { id: tag.id }).then(
      ({ untagged, activityId }) =>
        onChanged?.([activityId], {
          title: tagDeleted(tag.name, untagged),
          onUndone: () => showGone(tag.id, false),
        }),
      (e: unknown) => {
        showGone(tag.id, false);
        say(tagRefused("delete", tagShownName(tag), message(e)));
      },
    );
  };
  const removeDescriptions = () => {
    const told = ({ changed, activityIds }: ActionResult) => {
      const n = changed.toLocaleString("en-US");
      const title = `Removed ${n} ${changed === 1 ? "description" : "descriptions"}`;
      if (activityIds.length > 0) onChanged?.(activityIds, { title, onUndone: () => {} });
      else say("What is there you wrote yourself.");
    };
    removeAllDescriptions(client).then(told, (e: unknown) => {
      if (e instanceof PartialChangeError) told(e.done);
      fail("remove the descriptions")(e);
    });
  };
  const requests: AgentRequestView[] = (pairingSnap?.pending ?? snap?.pending ?? []).map((r) => ({
    id: r.requestId,
    name: r.name,
    kind: r.kind,
    icon: r.app && host.appIcon?.(r.app),
    requestedAt: r.requestedAt,
  }));

  return (
    <SettingsSurface
      open={open}
      onClose={hide}
      onClosed={() => setMounted(false)}
      initialFocus={heading}
      finalFocus={() => (returnTo.current?.isConnected ? returnTo.current : null)}
      settling={
        !snap ||
        snap.status === "loading" ||
        !activity.snap ||
        activity.snap.status === "loading" ||
        (page === "general" && (facts.storage === undefined || facts.library === undefined)) ||
        (page === "general" && !!host.updates && update === undefined) ||
        (page === "about" && facts.info === undefined) ||
        (page === "browser" && (!browsers.snap || browsers.snap.status === "loading")) ||
        (page === "capture" && (!folders.snap || folders.snap.status === "loading")) ||
        (page === "tags" && tagList.status === "loading")
      }
      page={page}
      onPage={turn}
    >
      {page === "general" ? (
        <GeneralPage
          headingRef={heading}
          location={facts.storage?.displayPath ?? where?.place.displayPath ?? null}
          onShowLocation={
            revealLibrary && !isMissing ? () => void revealLibrary().catch(() => {}) : undefined
          }
          onOpenAnother={
            host.chooseLibrary ? () => paletteCommands.run("library.openAnother") : undefined
          }
          earlier={where?.earlier.map((one) =>
            earlierRow(one, client, (why, opening) => void earlierRefused(why, opening)),
          )}
          contents={itemCount === null ? null : libraryContents(itemCount, inboxCount)}
          size={sizeWords(facts.storage)}
          appearance={{ value: appearance, onChange: chooseAppearance }}
          textSize={
            host.setTextSize && {
              sizes: textSizesFor(window.screen, textSize),
              value: textSize,
              onChange: (percent) => chooseTextSize(percent as TextSize),
            }
          }
          trashLine={TRASH_KEPT_LINE}
          activityLine={ACTIVITY_KEPT_LINE}
          backupLine={backupLine(facts.library?.backup, now ?? Date.now(), timeZone)}
          anyApp={anyApp}
          updates={updatesGroup}
        />
      ) : page === "capture" ? (
        <CapturePage
          headingRef={heading}
          status={folders.snap?.status ?? "loading"}
          folders={(folders.snap?.folders ?? []).map((f) => ({
            id: f.id,
            // A folder's own name, up to the Mac's 255: a long one ends in “…” by its width.
            name: cleanUntrustedText(f.name, 255),
            path: f.displayPath,
            line: folderLine(f, now ?? Date.now(), timeZone),
            state: f.state,
            after: f.after,
          }))}
          limit={(folders.snap?.folders.length ?? 0) >= MAX_FOLDERS ? LIMIT_TIP : undefined}
          phone={phoneView(folders.snap, phoneCode, now ?? Date.now(), timeZone)}
          onAdd={chooseFolder ? () => void addFolder(chooseFolder) : undefined}
          onLocate={chooseFolder ? (id) => void locateFolder(chooseFolder, id) : undefined}
          onShowFolder={revealFolder ? (id) => void revealFolder(id).catch(() => {}) : undefined}
          onAfter={(id, after) => {
            folders.store?.setAfter(id as WatchedFolderID, after).catch(refused);
          }}
          onStop={(id) => {
            const f = folders.snap?.folders.find((x) => x.id === id);
            if (!f || !folders.store) return;
            const store = folders.store;
            // Undo acts once: a double click or a held Return sends one restore.
            let undone = false;
            store.remove(f.id).then(() => {
              // The name shortened as the built dialogs shorten one, and isolated (FSI ... PDI)
              // so its letters cannot reorder the sentence (as `deleteForeverTitle`).
              toasts.add({
                title: `Stopped watching “\u2068${cleanUntrustedText(f.name)}\u2069”. What it added stays in your library.`,
                actionProps: {
                  children: "Undo",
                  onClick: () => {
                    if (undone) return;
                    undone = true;
                    store.restore(f.id).catch(refused);
                  },
                },
              });
            }, refused);
          }}
          onPhoneAdded={() => {
            if (folders.snap?.phone) return setPhoneCode(false);
            folders.store?.addPhone().catch(refused);
          }}
          onShowCode={() => setPhoneCode(true)}
          notices={notices}
          onDismissNotice={dismiss}
        />
      ) : page === "tags" ? (
        <TagsPage
          headingRef={heading}
          status={tagList.status}
          none={allTags.length === 0}
          rows={shownTags.map((t) => ({
            id: t.id,
            name: tagName(t),
            fullName: tagShownName(t),
            count: tagSaves(t.itemCount),
            deleteTip: tagDeleteTip(t.name, t.itemCount),
          }))}
          count={
            tagQuery.trim()
              ? tagsCount(allTags.length, shownTags.length)
              : tagsCount(allTags.length)
          }
          query={tagQuery}
          onQuery={setTagQuery}
          order={tagOrder}
          onOrder={setTagOrder}
          noMatch={
            tagQuery.trim() && shownTags.length === 0 ? tagsNoMatch(tagQuery.trim()) : undefined
          }
          onRename={renameTag}
          onDelete={deleteTag}
          notices={notices}
          onDismissNotice={dismiss}
        />
      ) : page === "browser" ? (
        <BrowserPage
          headingRef={heading}
          status={browsers.snap?.status ?? "loading"}
          browsers={(browsers.snap?.browsers ?? []).map((b) => ({
            ...b,
            icon: host.appIcon?.(b.id),
          }))}
          changing={browsers.snap?.changing}
          blocked={browsers.snap?.blocked ? { title: PLACE_TITLE, text: PLACE_TEXT } : undefined}
          onShowApp={revealApp ? () => void revealApp().catch(() => {}) : undefined}
          onLookAgain={() => browsers.store?.refresh()}
          onGetExtension={() => openAddress(EXTENSION_URL)}
          onChange={(id, on) => {
            const b = browsers.snap?.browsers.find((x) => x.id === id);
            if (!b || !browsers.store) return;
            browsers.store
              .setBrowser(b.id, on)
              .catch(fail(`${on ? "turn on" : "turn off"} ${cleanUntrustedText(b.name)}`));
          }}
          notices={notices}
          onDismissNotice={dismiss}
          {...(now === undefined ? {} : { now })}
          timeZone={timeZone}
        />
      ) : page === "about" && whatsNew ? (
        <WhatsNewPage
          headingRef={heading}
          notes={RELEASE_NOTES}
          onBack={() => setWhatsNew(false)}
          allVersionsUrl={allVersionsUrl(facts.info?.version)}
          onOpenAllVersions={() => openAddress(allVersionsUrl(facts.info?.version))}
        />
      ) : page === "about" && licensesOpen ? (
        <LicensesPage
          headingRef={heading}
          libraries={licenses === "refused" ? null : licenses}
          refused={licenses === "refused" ? LICENSES_REFUSED : undefined}
          countLine={licensesCount(licenses === "refused" || !licenses ? 0 : licenses.length)}
          onBack={() => setLicensesOpen(false)}
        />
      ) : page === "about" ? (
        <AboutPage
          headingRef={heading}
          version={facts.info ? aboutVersion(facts.info.version, facts.info.build) : null}
          onOpenSite={() => openAddress(SITE_URL)}
          onWhatsNew={() => setWhatsNew(true)}
          whatsNewRef={whatsNewRow}
          onLicenses={host.licenses ? () => setLicensesOpen(true) : undefined}
          licensesRef={licensesRow}
          onCopyDetails={() =>
            copyDetails(
              detailsText({
                app: facts.info,
                macOS: host.macOS,
                library: facts.library,
                storage: facts.storage,
              }),
            )
          }
          initialCopied={initialDetailsCopied}
        />
      ) : page === "activity" ? (
        <ActivityPage
          {...feed}
          start={line}
          headingRef={heading}
          apps={activity.snap?.apps ?? []}
          filter={activity.snap?.filter ?? null}
          onFilter={(id) => activity.store?.setFilter(id as ClientRecord["id"] | null)}
          hasMore={activity.snap?.hasMore ?? false}
          onLoadMore={activity.store ? () => void activity.store?.loadMore() : undefined}
          notices={notices}
          onDismissNotice={dismiss}
        />
      ) : (
        <AgentsPage
          headingRef={heading}
          connect={connect}
          initialOpen={initialPanel}
          status={snap?.status ?? "loading"}
          errorMessage={snap?.error ? message(snap.error) : undefined}
          agentAccess={snap?.agentAccess ?? false}
          agentsPaused={snap?.agentsPaused ?? false}
          registryUnavailable={snap?.registryUnavailable ?? false}
          apps={agents.filter((c) => c.state === "active").map((c) => view(c, snap, host.appIcon))}
          revoked={agents
            .filter((c) => c.state === "revoked")
            .map((c) => view(c, snap, host.appIcon))}
          requests={requests}
          changing={snap?.changing ?? {}}
          notices={notices}
          onDismissNotice={dismiss}
          recentActivity={<RecentActivity {...feed} onShowAll={() => turn("activity")} />}
          descriptions={described ? { ...described, onRemoveAll: removeDescriptions } : undefined}
          {...(now === undefined ? {} : { now })}
          timeZone={timeZone}
          onRetry={() => void store?.refresh()}
          onAccessChange={(on) => {
            store?.setAgentAccess(on).catch(fail(on ? "turn on agents" : "turn off agents"));
          }}
          onResumeAll={() => {
            store?.setAgentsPaused(false).catch(fail("resume agents"));
          }}
          onLevelChange={(id, level) => {
            store
              ?.setLevel(id as ClientRecord["id"], level)
              .catch(fail(`change what ${nameOf(id)} can do`));
          }}
          onRevoke={(id) => {
            const name = nameOf(id);
            store?.revoke(id as ClientRecord["id"]).catch(fail(`revoke ${name}`));
          }}
          onRename={(id, name) => {
            const was = nameOf(id);
            store?.rename(id as ClientRecord["id"], name).then(
              // A session's header drops the pairing date once the names differ.
              () => void activity.store?.refresh(),
              fail(`rename ${was}`),
            );
          }}
          onResetRegistry={() => {
            store?.resetRegistry().then(
              // The folders' and the iPhone's clients went with the list: stop watching them,
              // each on its own (a refusal leaves that row and the page's notice).
              () =>
                stopWatchingAll(client).then((refusals) => {
                  for (const e of refusals) refused(e);
                }),
              fail("reset paired apps"),
            );
          }}
          onRemove={(id) => {
            const name = nameOf(id);
            // The toast names the app as the dialog did (the page's "Unnamed app", not its label).
            const c = snap?.clients.find((x) => x.id === id);
            const shown = (c ? cleanUntrustedText(c.name) : "") || "Unnamed app";
            store?.remove(id as ClientRecord["id"]).then(
              () => {
                toasts.add({ title: `Removed ${shown}` });
                // Its activity leaves the feed: a removed app cannot be told from the app itself.
                void activity.store?.refresh();
              },
              fail(`remove ${name}`),
            );
          }}
          onPause={(id, paused) => {
            const name = nameOf(id);
            store
              ?.setPaused(id as ClientRecord["id"], paused)
              .catch(fail(`${paused ? "pause" : "resume"} ${name}`));
          }}
          onReview={(id) => {
            void pairing?.review(id as PairingRequestID);
          }}
        />
      )}
      {damaged && Small ? (
        <Small.OpenCopyQuestion
          {...damaged}
          open={asksForCopy}
          onClose={() => setAsksForCopy(false)}
        />
      ) : null}
    </SettingsSurface>
  );
}

/** The iPhone's section from the list: iCloud Drive off, not set up, waiting, or arrived. */
function phoneView(
  snap: FoldersSnapshot | null,
  code: boolean,
  now: number,
  timeZone: string | undefined,
): CapturePhoneView {
  const phone = snap?.phone;
  if (snap?.iCloudDrive === "off") return { state: "off" };
  if (!phone) return { state: "new" };
  if (!phone.lastArrivedAt) return { state: "wait", code };
  return { state: "got", id: phone.id, code, ...phoneLines(phone, now, timeZone) };
}
