// What the toolbar's agents button knows about agent apps (round 12, board 1, option A): the apps
// connected now, who works, and whether agents are paused. What the popover a click on it opens
// says besides, what they did and its Undo, is the popover's own (AgentsPanel.tsx), with its part.
//
// Who is connected and pausing come from the clients store; who works from the events this window
// receives (AgentWatch). A change of state (an app starts working, agents are paused) is announced
// once.
import type { Event, UndoTarget } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type AgentAtWork,
  type AgentClock,
  type AgentWatch,
  type AgentWatchSnapshot,
  type ClientsSnapshot,
  ClientsStore,
  type CollectionMarks,
  isAgentClient,
} from "@squurl/data";
import { cleanUntrustedText } from "@squurl/ui";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { HostServices } from "../host.ts";
import { usePart } from "../lazy.ts";
import type { AgentsPanelProps } from "./AgentsPanel.tsx";
import { AGENTS_PAUSED, agentsWorking } from "./messages.ts";
import { type After, smallPart } from "./parts.ts";

export interface AgentsAtWorkOptions {
  /** Time for "how long ago" and the five seconds after a command (stories pass their own). */
  clock?: AgentClock | undefined;
}

export interface AgentsAtWork {
  state: "idle" | "connected" | "working" | "paused";
  /** Agents are on or an app is paired, as far as is known: until then the toolbar says nothing. */
  inUse: boolean;
  /** For the idle state, what stands behind it. */
  idle: {
    /** Agents may connect at all; taken as so until it is known. */
    access: boolean;
    /** The paired apps' names; null until they are known. */
    paired: readonly string[] | null;
  };
  /** Paired apps with a live connection, in the order they were paired. */
  connected: readonly {
    id: string;
    name: string;
    /** Address of its own icon, as on the Agents page. */
    icon: string | undefined;
    working: boolean;
  }[];
  working: readonly AgentAtWork[];
  /** A pause or a resume on its way. */
  pausing: boolean;
  resuming: boolean;
  open: boolean;
  setOpen(open: boolean): void;
  pause(): void;
  resume(): void;
  /** Who works, from the events this window receives. */
  watch: AgentWatch | null;
  /** What they did to collections, from the same events (CollectionMark.tsx). */
  marks: CollectionMarks | null;
  /** For the popover: the person's own library, and where an undo made there goes. */
  client: CoreClient;
  /** What takes an undo back: the shell's undo log. */
  onUndone(back: UndoTarget): void;
  /** A refusal, said once. */
  notice(text: string): void;
}

const noop = () => () => {};
const NOTHING: AgentWatchSnapshot = { working: [], rows: [] };
const NOT_YET: Pick<AgentsAtWork, "watch" | "marks"> = { watch: null, marks: null };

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

/** Follows the agents' events from the first on: they are kept until what reads them is here. */
function useHeard(
  client: CoreClient,
  after: After | null,
  clock: AgentClock | undefined,
): Pick<AgentsAtWork, "watch" | "marks"> {
  const [heard, setHeard] = useState(NOT_YET);
  const before = useRef<Event[]>([]);
  useEffect(() => {
    if (after) return;
    const kept: Event[] = [];
    before.current = kept;
    return client.subscribe((e) => {
      if (e.event === "agent.activity" || e.event === "client.presence") kept.push(e);
    });
  }, [client, after]);
  useEffect(() => {
    if (!after) return;
    const watch = new after.AgentWatch(client, clock ? { clock } : {});
    const marks = new after.CollectionMarks(client, watch);
    const kept = before.current.splice(0);
    watch.start(kept);
    marks.start(kept);
    setHeard({ watch, marks });
    return () => {
      marks.dispose();
      watch.dispose();
      setHeard(NOT_YET);
    };
  }, [client, after, clock]);
  return heard;
}

export function useAgentsAtWork(
  client: CoreClient,
  after: After | null,
  options: AgentsAtWorkOptions & {
    announce: (text: string) => void;
    onUndone: AgentsAtWork["onUndone"];
    notice: AgentsAtWork["notice"];
    icon: HostServices["appIcon"];
  },
): AgentsAtWork {
  const { clock, announce, onUndone, notice, icon } = options;
  const clients = useAgentClients(client);
  const { watch, marks } = useHeard(client, after, clock);
  const snap = useSyncExternalStore(
    watch ? watch.subscribe : noop,
    () => watch?.getSnapshot() ?? NOTHING,
    () => watch?.getSnapshot() ?? NOTHING,
  );
  const [open, setOpen] = useState(false);

  const ready = clients.snap?.status === "ready";
  const paused = clients.snap?.agentsPaused ?? false;
  // Paused: nothing an agent sends is answered, so none is working.
  useEffect(() => {
    if (paused) watch?.stopAll();
  }, [paused, watch]);
  const working = paused ? [] : snap.working;
  const busy = new Set(working.map((w) => w.clientId));
  const paired = (clients.snap?.clients ?? []).filter(
    (c) => isAgentClient(c) && c.state === "active",
  );
  const connected = paired
    .filter((c) => c.sessions > 0 || busy.has(c.id))
    .map((c) => ({
      id: c.id,
      name: c.name,
      icon: c.app && icon?.(c.app),
      working: busy.has(c.id),
    }));
  const state = paused
    ? "paused"
    : working.length > 0
      ? "working"
      : connected.length > 0
        ? "connected"
        : "idle";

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
  return {
    state,
    inUse: state !== "idle" || (ready && (clients.snap?.agentAccess === true || paired.length > 0)),
    idle: {
      access: !ready || clients.snap?.agentAccess === true,
      paired: ready ? paired.map((c) => c.name) : null,
    },
    connected,
    working,
    pausing: changing === true,
    resuming: changing === false,
    open,
    setOpen,
    pause: () => setPaused(true),
    resume: () => setPaused(false),
    watch,
    marks,
    client,
    onUndone,
    notice,
  };
}

/** The popover's content: a part of its own (parts.ts), here before anyone opens it. */
export function AgentsPopoverContent(props: AgentsPanelProps): ReactElement | null {
  const AgentsPanel = usePart(smallPart, props.agents.open)?.AgentsPanel;
  return AgentsPanel ? <AgentsPanel {...props} /> : null;
}
