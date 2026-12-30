// Settings over the window, opened and closed with Cmd+, or by the host (its menu): the frame around
// its pages, which are in ./settings, one file each. The frame has what they share and what outlasts
// one: which page shows, where focus goes, what was refused, and the stores more than one page reads.
//
// Nothing here opens while a consent prompt (the pairing panel, an alert dialog) is on screen; the
// panel itself still appears above Settings.
import type { UndoTarget } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { ChangeCondition, LibraryStore, PairingStore } from "@squurl/data";
import { type AgentsPageProps, modalOpen, type SettingsPage, SettingsSurface } from "@squurl/ui";
import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HostServices, SettingsControls } from "../host.ts";
import type { WhereItIs } from "../place/usePlace.ts";
import { useActivity, useClients } from "./agentStores.ts";
import { copyText as copyToClipboard } from "./clipboard.ts";
import { type AboutList, AboutPane } from "./settings/AboutPane.tsx";
import { ActivityPane, useFeed } from "./settings/ActivityPane.tsx";
import { AgentsPane } from "./settings/AgentsPane.tsx";
import { BrowserPane } from "./settings/BrowserPane.tsx";
import { CapturePane } from "./settings/CapturePane.tsx";
import { useEarlier } from "./settings/earlier.tsx";
import { useSettingsFacts } from "./settings/facts.ts";
import { GeneralPane } from "./settings/GeneralPane.tsx";
import { type OnChanged, type PaneProps, useTold } from "./settings/pane.tsx";
import { TagsPane, type TagsSought } from "./settings/TagsPane.tsx";
import { useAnyApp } from "./useAnyApp.ts";

export { StayingNote } from "./StayingNote.tsx";

/** The Connect panel says a refused copy in its own line: no toast as well. */
const copySayingItself = (text: string) => copyToClipboard(text, { saysItself: true });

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
  onChanged?: OnChanged;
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
  const [list, setList] = useState<AboutList | null>(
    initialWhatsNew ? "news" : initialLicenses ? "licenses" : null,
  );
  const [sought, setSought] = useState<TagsSought>({ query: "", order: "used" });
  const heading = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  // A page chosen in the rail: focus starts at its heading, as when Settings opens.
  const turned = useRef(false);
  const told = useTold();
  const { clear } = told;

  const turn = useCallback((next: SettingsPage, about: AboutList | null = null) => {
    turned.current = true;
    setPage(next);
    setList(about);
  }, []);
  // Opens on the page asked for, else on the one open last.
  const show = useCallback(
    (asked?: SettingsPage, at?: string) => {
      if (modalOpen("consent")) return;
      setLine(at ?? null);
      if (openRef.current) {
        // Already open: a page asked for (About Squurl) turns to it, focus at its heading.
        if (asked) turn(asked);
        return;
      }
      const a = document.activeElement;
      returnTo.current = a instanceof HTMLElement && a !== document.body ? a : null;
      setMounted(true);
      if (asked) setPage(asked);
      setList(null);
      setOpen(true);
      clear();
    },
    [turn, clear],
  );
  const hide = useCallback(() => {
    if (!openRef.current || modalOpen("consent")) return;
    setOpen(false);
  }, []);
  const controls = useMemo<SettingsControls>(
    () => ({
      open: show,
      openWhatsNew: () => {
        if (modalOpen("consent")) return;
        if (openRef.current) return turn("about", "news");
        show("about");
        setList("news");
      },
      close: hide,
      toggle: () => (openRef.current ? hide() : show()),
      isOpen: () => openRef.current,
    }),
    [show, hide, turn],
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

  // Read from the moment Settings opens, so that the pages that show them have them at once.
  const clients = useClients(client, mounted, workingMs);
  const activity = useActivity(client, mounted);
  const facts = useSettingsFacts(client, mounted, page === "general", page === "about");
  // Its shortcut may be waiting for a press as Settings closes, and is given back then.
  const anyApp = useAnyApp(host.anyApp, open);
  const { earlier, question } = useEarlier(client, host, where?.earlier);
  const feed = useFeed({
    activity,
    ownId,
    told,
    now,
    timeZone,
    onChanged,
    onTookBack,
    onOpenChange:
      onOpenChange &&
      ((change) => {
        // The focus goes on to the items, not back to what opened Settings.
        returnTo.current = null;
        hide();
        onOpenChange(change);
      }),
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the page changes.
  useEffect(() => {
    if (turned.current) heading.current?.focus();
  }, [page]);

  if (!mounted) return null;

  const pane: PaneProps = { client, host, open, heading, told, now, timeZone };
  const pages: Record<SettingsPage, () => ReactElement> = {
    general: () => (
      <GeneralPane
        {...pane}
        facts={facts}
        where={where}
        earlier={earlier}
        itemCount={itemCount}
        inboxCount={inboxCount}
        anyApp={anyApp}
        onWhatsNew={() => turn("about", "news")}
      />
    ),
    capture: () => <CapturePane {...pane} />,
    browser: () => <BrowserPane {...pane} />,
    tags: () => (
      <TagsPane
        {...pane}
        library={library}
        sought={sought}
        onSought={setSought}
        onChanged={onChanged}
      />
    ),
    agents: () => (
      <AgentsPane
        {...pane}
        clients={clients}
        pairing={pairing}
        feed={feed}
        onActivityStale={() => void activity.store?.refresh()}
        onAllActivity={() => turn("activity")}
        onChanged={onChanged}
        copyText={copyText}
        initialPanel={initialPanel}
      />
    ),
    activity: () => <ActivityPane {...pane} activity={activity} feed={feed} line={line} />,
    about: () => (
      <AboutPane
        {...pane}
        facts={facts}
        list={list}
        onList={setList}
        copyDetails={copyDetails}
        initialDetailsCopied={initialDetailsCopied}
      />
    ),
  };
  const waits = (snap: { status: string } | null) => !snap || snap.status === "loading";

  return (
    <SettingsSurface
      open={open}
      onClose={hide}
      onClosed={() => setMounted(false)}
      initialFocus={heading}
      finalFocus={() => (returnTo.current?.isConnected ? returnTo.current : null)}
      settling={waits(clients.snap) || waits(activity.snap)}
      page={page}
      onPage={turn}
    >
      {pages[page]()}
      {question}
    </SettingsSurface>
  );
}
