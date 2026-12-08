// Settings over the window, opened and closed with Cmd+, or by the host (its menu). Holds the
// Agents page, wired to the clients store. Nothing here opens while a consent prompt (the pairing
// panel, an alert dialog) is on screen; the panel itself still appears above Settings.
//
// Settings never answers a pairing request: "Review request" asks the shell's pairing store to
// show that request in the panel, the one consent surface. And it never shows an access change
// as done before the core confirms it; a refusal leaves an error on the page until dismissed.
import type { ActivityID, ClientRecord, PairingRequestID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type ActivitySnapshot,
  ActivityStore,
  type ClientsSnapshot,
  ClientsStore,
  isAgentClient,
  levelOf,
  type PairingStore,
  setupText,
  undoRefusal,
} from "@squurl/data";
import {
  ActivityPage,
  type ActivityUndo,
  type AgentAppView,
  type AgentRequestView,
  type AgentsNotice,
  AgentsPage,
  type AgentsPageProps,
  cleanUntrustedText,
  modalOpen,
  RecentActivity,
  type SettingsPage,
  SettingsSurface,
  useToast,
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
import type { HostServices, SettingsControls } from "../host.ts";
import { copyText as copyToClipboard } from "./clipboard.ts";
import { ACTIVITY_KEPT } from "./messages.ts";
import { usePairingSnapshot } from "./Pairing.tsx";

/** The Connect panel says a refused copy in its own line: no toast as well. */
const copySayingItself = (text: string) => copyToClipboard(text, { saysItself: true });

const noop = () => () => {};

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

/** The clients store for a client while `active`, created in an effect so StrictMode gets a live one. */
export function useClients(
  client: CoreClient,
  active: boolean,
  workingMs?: number,
): { store: ClientsStore | null; snap: ClientsSnapshot | null } {
  const [store, setStore] = useState<ClientsStore | null>(null);
  useEffect(() => {
    if (!active) return;
    const s = new ClientsStore(client, workingMs === undefined ? {} : { workingMs });
    setStore(s);
    void s.start();
    return () => {
      s.dispose();
      setStore(null);
    };
  }, [client, active, workingMs]);
  // Read again when the window becomes active: another app may have paired meanwhile.
  useEffect(() => {
    if (!store) return;
    const again = () => {
      if (document.visibilityState === "visible") void store.refresh();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [store]);
  const snap = useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
  return { store, snap };
}

/** The activity store for a client while `active` (what agents did, R8-6). */
export function useActivity(
  client: CoreClient,
  active: boolean,
): { store: ActivityStore | null; snap: ActivitySnapshot | null } {
  const [store, setStore] = useState<ActivityStore | null>(null);
  useEffect(() => {
    if (!active) return;
    const s = new ActivityStore(client);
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

function view(c: ClientRecord, snap: ClientsSnapshot | null): AgentAppView {
  const working = snap?.working ?? new Set<string>();
  return {
    change: snap?.changing.clients.get(c.id),
    id: c.id,
    name: c.name,
    kind: c.kind,
    level: levelOf(c.scopes),
    state: c.state,
    paused: c.paused === true,
    presence: working.has(c.id) ? "working" : c.sessions > 0 ? "connected" : "idle",
    lastUsedAt: c.lastSeenAt,
  };
}

export interface SettingsProps {
  client: CoreClient;
  host: HostServices;
  /**
   * The shell's pairing store. "Review request" asks it to show a waiting request in the pairing
   * panel; its pending list is the one shown here. Without it (a story of the page on its own)
   * the page lists what clients.list says and "Review request" does nothing.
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
  /** The page shown first (stories open Activity). */
  initialPage?: SettingsPage;
  /**
   * An undo made in the activity feed went through: the activities that record it. The shell puts
   * them on its undo log, so Cmd+Z takes the feed's undo back like any change the person made.
   */
  onUndone?: (activityIds: readonly ActivityID[]) => void;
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
  initialPage = "agents",
  onUndone,
}: SettingsProps): ReactElement | null {
  const [open, setOpen] = useState(initialOpen);
  // Mounted through the exit motion, so the page does not vanish while it fades.
  const [mounted, setMounted] = useState(initialOpen);
  const [page, setPage] = useState<SettingsPage>(initialPage);
  const heading = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const [notices, setNotices] = useState<AgentsNotice[]>([]);
  const noticeId = useRef(0);
  // Feed undos sent and not answered: a second press sends nothing and records nothing.
  const sending = useRef(new Set<string>());
  // The shell's toasts (Settings sits inside its ToastProvider): "Removed <app>" (R8-2 A).
  const toasts = useToast();

  const show = useCallback(() => {
    if (openRef.current || modalOpen("consent")) return;
    const a = document.activeElement;
    returnTo.current = a instanceof HTMLElement && a !== document.body ? a : null;
    setMounted(true);
    setPage("agents");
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
  const activity = useActivity(client, mounted);
  // A page chosen in the rail: focus starts at its heading, as when Settings opens.
  const turned = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the page changes.
  useEffect(() => {
    if (turned.current) heading.current?.focus();
  }, [page]);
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
    const a = document.activeElement;
    if ((a === null || a === document.body) && !modalOpen("consent")) heading.current?.focus();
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
    activity.store
      .undo(target as Parameters<ActivityStore["undo"]>[0])
      .finally(() => sending.current.delete(key))
      .then(
        (ids) => {
          if (ids.length > 0) onUndone?.(ids);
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
    ...(now === undefined ? {} : { now }),
    timeZone,
    // The number is the contract's (ACTIVITY_KEEP_DAYS), the same sentence as the toolbar popover's.
    kept: `${ACTIVITY_KEPT}.`,
  };
  const turn = (next: SettingsPage) => {
    turned.current = true;
    setPage(next);
  };
  const dismiss = (id: string) => setNotices((list) => list.filter((n) => n.id !== id));
  const requests: AgentRequestView[] = (pairingSnap?.pending ?? snap?.pending ?? []).map((r) => ({
    id: r.requestId,
    name: r.name,
    kind: r.kind,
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
        !snap || snap.status === "loading" || !activity.snap || activity.snap.status === "loading"
      }
      page={page}
      onPage={turn}
    >
      {page === "activity" ? (
        <ActivityPage
          {...feed}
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
          apps={agents.filter((c) => c.state === "active").map((c) => view(c, snap))}
          revoked={agents.filter((c) => c.state === "revoked").map((c) => view(c, snap))}
          requests={requests}
          changing={snap?.changing ?? {}}
          notices={notices}
          onDismissNotice={dismiss}
          recentActivity={<RecentActivity {...feed} onShowAll={() => turn("activity")} />}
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
          onResetRegistry={() => {
            store?.resetRegistry().catch(fail("reset paired apps"));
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
    </SettingsSurface>
  );
}
