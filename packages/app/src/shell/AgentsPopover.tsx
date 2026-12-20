// What the toolbar's agents button knows about agent apps (round 12, board 1, option A) and the popover a
// click on it opens (w6): the apps connected now, what agent apps did since this window opened
// with Undo on a change, Pause all (Resume all while paused), and the way to the Agents page.
//
// Who is connected and pausing come from the clients store; who works and the rows from the
// events this window receives (AgentWatch); a row's words, a change's undone state and its undo
// from the activity store, as the Agents page's feed has them, read while the popover is open. An
// undo made here is the person's own change: it goes on the shell's undo log (no toast), as the
// feed's does. A change of state (an app starts working, agents are paused) is announced once.
import type { ActivityID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type ActivityChange,
  type ActivityStore,
  type AgentAtWork,
  type AgentClock,
  AgentWatch,
  type AgentWatchSnapshot,
  type ClientsSnapshot,
  ClientsStore,
  isAgentClient,
  undoRefusal,
} from "@squurl/data";
import {
  AgentMark,
  Button,
  cleanUntrustedText,
  Icon,
  PopoverContent,
  tileLetter,
} from "@squurl/ui";
import { ChevronRight } from "lucide-react";
import {
  type ComponentProps,
  type ReactElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useActivity } from "./agentStores.ts";
import {
  ACTIVITY_KEPT,
  AGENTS_PAUSED,
  agentAgo,
  agentName,
  agentRowWords,
  agentsWorking,
} from "./messages.ts";

export interface AgentsAtWorkOptions {
  /** Time for "how long ago" and the five seconds after a command (stories pass their own). */
  clock?: AgentClock | undefined;
}

/** One thing agent apps did, ready to show. */
export interface AgentDone {
  key: string;
  words: string;
  /** "<App> · 2 min ago". */
  who: string;
  /** A change and its undo; null for a batch of reads only. */
  change: { id: ActivityID; undone?: "you" | "app" | undefined; pending: boolean } | null;
}

export interface AgentsAtWork {
  state: "idle" | "connected" | "working" | "paused";
  /** Paired apps with a live connection, in the order they were paired. */
  connected: readonly { id: string; name: string; working: boolean }[];
  working: readonly AgentAtWork[];
  rows: readonly AgentDone[];
  /** A pause or a resume on its way. */
  pausing: boolean;
  resuming: boolean;
  open: boolean;
  setOpen(open: boolean): void;
  pause(): void;
  resume(): void;
  undo(id: ActivityID): void;
  /** Who works, from the events this window receives: the collections' marks follow it. */
  watch: AgentWatch | null;
}

const noop = () => () => {};
const NOTHING: AgentWatchSnapshot = { working: [], rows: [] };

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

/**
 * The clients store behind the agents button. Presence and pairing events keep it current, so it does not
 * read again each time the window becomes active, as Settings' does (the pairing panel's store
 * already reads then).
 */
function useAgentClients(client: CoreClient): {
  store: ClientsStore | null;
  snap: ClientsSnapshot | null;
} {
  const [store, setStore] = useState<ClientsStore | null>(null);
  useEffect(() => {
    const s = new ClientsStore(client);
    setStore(s);
    void s.start();
    return () => {
      s.dispose();
      setStore(null);
    };
  }, [client]);
  const snap = useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
  return { store, snap };
}

export function useAgentsAtWork(
  client: CoreClient,
  options: AgentsAtWorkOptions & {
    announce: (text: string) => void;
    /** The activities that record an undo made here: the shell's undo log. */
    onUndone: (activityIds: readonly ActivityID[]) => void;
    /** A refusal, said once. */
    notice: (text: string) => void;
  },
): AgentsAtWork {
  const { clock, announce, onUndone, notice } = options;
  const clients = useAgentClients(client);
  const [watch, setWatch] = useState<AgentWatch | null>(null);
  useEffect(() => {
    const w = new AgentWatch(client, clock ? { clock } : {});
    setWatch(w);
    w.start();
    return () => {
      w.dispose();
      setWatch(null);
    };
  }, [client, clock]);
  const snap = useSyncExternalStore(
    watch ? watch.subscribe : noop,
    () => watch?.getSnapshot() ?? NOTHING,
    () => watch?.getSnapshot() ?? NOTHING,
  );
  const [open, setOpen] = useState(false);
  const activity = useActivity(client, open);
  // "How long ago" moves on while the popover is open.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [open]);

  const ready = clients.snap?.status === "ready";
  const paused = clients.snap?.agentsPaused ?? false;
  // Paused: nothing an agent sends is answered, so none is working.
  useEffect(() => {
    if (paused) watch?.stopAll();
  }, [paused, watch]);
  const working = paused ? [] : snap.working;
  const busy = new Set(working.map((w) => w.clientId));
  const connected = (clients.snap?.clients ?? [])
    .filter((c) => isAgentClient(c) && c.state === "active" && (c.sessions > 0 || busy.has(c.id)))
    .map((c) => ({ id: c.id, name: c.name, working: busy.has(c.id) }));
  const state = paused
    ? "paused"
    : working.length > 0
      ? "working"
      : connected.length > 0
        ? "connected"
        : "idle";

  // Nothing connected: the agents button is the plain one and opens nothing (decision 1).
  useEffect(() => {
    if (state === "idle") setOpen(false);
  }, [state]);

  // Said once per change of state, never per command, and not for the state found at launch.
  const said = useRef<{ ids: Set<string>; paused: boolean } | null>(null);
  useEffect(() => {
    if (!ready) return;
    const ids = new Set(working.map((w) => w.clientId));
    const was = said.current;
    said.current = { ids, paused };
    if (!was) return;
    if (paused && !was.paused) announce(AGENTS_PAUSED);
    else if ([...ids].some((id) => !was.ids.has(id))) announce(agentsWorking(working));
  });

  const changes = new Map<string, ActivityChange>();
  for (const s of activity.snap?.sessions ?? []) for (const c of s.changes) changes.set(c.id, c);
  const now = watch?.now() ?? Date.now();
  const rows: AgentDone[] = [];
  for (const r of snap.rows) {
    const c = r.activityId ? changes.get(r.activityId) : undefined;
    // A read has no words of its own: it waits for the history's, as the feed shows it.
    if (r.read && !c && !r.summary) continue;
    rows.push({
      key: r.key,
      words: agentRowWords(r, c),
      who: `${agentName(r.clientName)} · ${agentAgo(now - r.at)}`,
      change:
        r.activityId && !r.read
          ? {
              id: r.activityId,
              undone: c?.undone,
              pending: activity.snap?.undoing.has(`activity:${r.activityId}`) ?? false,
            }
          : null,
    });
  }
  // A read changes nothing, so no `changes` event reads the history again: each read that arrives
  // while the popover is open does, for its words (and its count, as reads of a kind merge).
  const history = activity.store;
  const readsSeen = snap.rows.flatMap((r) => (r.read ? [`${r.key}@${r.at}`] : [])).join(" ");
  const asked = useRef<{ store: ActivityStore | null; seen: string }>({ store: null, seen: "" });
  useEffect(() => {
    const was = asked.current;
    asked.current = { store: history, seen: readsSeen };
    // A new store reads the history as it starts.
    if (history && was.store === history && was.seen !== readsSeen) void history.refresh();
  }, [history, readsSeen]);

  const store = clients.store;
  const changing = clients.snap?.changing.agentsPaused;
  const setPaused = useCallback(
    (to: boolean) => {
      if (!store || store.getSnapshot().changing.agentsPaused !== undefined) return;
      store.setAgentsPaused(to).catch((e: unknown) => {
        // A refused resume is said as the Agents page says it; the app words no refused pause.
        if (!to) notice(`Could not resume agents. ${cleanUntrustedText(message(e), 200)}`.trim());
      });
    },
    [store, notice],
  );
  // The feed's undo: one per change at a time; a refusal leaves the row as it was.
  const sending = useRef(new Set<string>());
  const undo = useCallback(
    (id: ActivityID) => {
      const key = `activity:${id}`;
      if (!history || sending.current.has(key)) return;
      sending.current.add(key);
      history
        .undo({ kind: "activity", id })
        .finally(() => sending.current.delete(key))
        .then(
          (ids) => {
            if (ids.length > 0) onUndone(ids);
          },
          (e: unknown) => {
            const why = undoRefusal(e) ?? cleanUntrustedText(message(e), 200);
            notice(`Could not undo. ${why}`.trim());
          },
        );
    },
    [history, onUndone, notice],
  );

  return {
    state,
    connected,
    working,
    rows,
    pausing: changing === true,
    resuming: changing === false,
    open,
    setOpen,
    pause: () => setPaused(true),
    resume: () => setPaused(false),
    undo,
    watch,
  };
}

/** The popover (w6), inside the toolbar's popover root. */
export function AgentsPopoverContent({
  agents,
  onOpenAgentsPage,
  anchor,
  finalFocus,
}: {
  agents: AgentsAtWork;
  onOpenAgentsPage: () => void;
  anchor: ComponentProps<typeof PopoverContent>["anchor"];
  finalFocus: ComponentProps<typeof PopoverContent>["finalFocus"];
}): ReactElement {
  const a = agents;
  const label = useId();
  const paused = a.state === "paused";
  const waiting = a.pausing || a.resuming;
  return (
    <PopoverContent
      title="Agents"
      align="end"
      className="sq-shell-agents-pop"
      anchor={anchor}
      finalFocus={finalFocus}
    >
      <span className="sq-shell-agents-mark" aria-hidden="true">
        <AgentMark working={a.state === "working"} />
      </span>
      <Button
        size="sm"
        className="sq-shell-agents-all"
        aria-disabled={waiting || undefined}
        aria-busy={waiting || undefined}
        onClick={(e) => {
          if (waiting || e.detail > 1) return;
          if (paused) a.resume();
          else a.pause();
        }}
        onKeyDown={(e) => {
          if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
        }}
      >
        {paused ? (a.resuming ? "Resuming…" : "Resume All") : a.pausing ? "Pausing…" : "Pause All"}
      </Button>
      {/* Round 15: between the head and the foot, the apps and "Just now" scroll as one. */}
      <div className="sq-shell-agents-middle">
        {a.connected.length > 0 ? (
          <ul className="sq-shell-agents-apps">
            {a.connected.map((app) => (
              <li key={app.id} className="sq-shell-agents-app">
                <span className="sq-activity-tile" aria-hidden="true">
                  {tileLetter(app.name)}
                </span>
                <bdi className="sq-shell-agents-name">
                  {cleanUntrustedText(app.name) || "Unnamed app"}
                </bdi>
                <span className="sq-shell-agents-state">
                  <span
                    className={app.working ? "sq-agents-dot" : "sq-shell-agents-dot"}
                    aria-hidden="true"
                  />
                  {app.working ? "Working now" : "Connected"}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {a.rows.length > 0 ? (
          <>
            {a.connected.length > 0 ? <hr className="sq-menu-separator" /> : null}
            <h3 id={label} className="sq-menu-group-label sq-shell-agents-label">
              Just now
            </h3>
            <ul className="sq-shell-agents-done" aria-labelledby={label}>
              {a.rows.map((r) => (
                <Done key={r.key} row={r} onUndo={a.undo} />
              ))}
            </ul>
          </>
        ) : null}
      </div>
      <div className="sq-shell-agents-foot">
        <span>{ACTIVITY_KEPT}</span>
        <button
          type="button"
          className="sq-unbutton sq-shell-agents-link"
          onClick={onOpenAgentsPage}
        >
          Open Agents Page
          <Icon icon={ChevronRight} size={12} />
        </button>
      </div>
    </PopoverContent>
  );
}

function Done({ row, onUndo }: { row: AgentDone; onUndo: (id: ActivityID) => void }): ReactElement {
  const c = row.change;
  return (
    <li className="sq-shell-agents-row" data-pending={c?.pending ? "" : undefined}>
      <span className="sq-shell-agents-text">
        <span className="sq-shell-agents-words">{row.words}</span>
        <span className="sq-shell-agents-who">{row.who}</span>
      </span>
      {c === null ? null : c.undone ? (
        <span className="sq-activity-tag">{c.undone === "you" ? "Undone by you" : "Undone"}</span>
      ) : (
        <Button
          size="sm"
          className="sq-shell-agents-undo"
          aria-label={c.pending ? undefined : `Undo: ${row.words}`}
          aria-disabled={c.pending || undefined}
          aria-busy={c.pending || undefined}
          onClick={() => {
            if (!c.pending) onUndo(c.id);
          }}
          onKeyDown={(e) => {
            if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
          }}
        >
          {c.pending ? "Undoing…" : "Undo"}
        </Button>
      )}
    </li>
  );
}
