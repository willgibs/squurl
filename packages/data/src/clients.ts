// The paired apps and the agent access switches (Settings → Agents), from `clients.list`.
//
// No polling: the list is read when the store starts, after each change made here, on every
// `client.presence`, `client.pairingRequested` and `client.pairingResolved` event (events are
// hints: the read that follows is the truth), when the transport reconnects (events sent meanwhile
// are lost) and when the app asks again (the window became active). Presence also patches the client's session count at
// once, and `agent.activity` marks a client as working for a short while.
//
// Changes are never shown before the service confirms them: this is a consent surface, and a
// switch that reads "off" while agents can still connect is a lie. While a change is on its way
// the snapshot names it in `changing` (the page shows it as pending) and the state shown stays
// the last one the service gave; the answer then becomes the state, and a refusal leaves the old
// state in place and rethrows. Pairing requests are answered only in the pairing panel
// (PairingStore), never here.
import type {
  AgentAppSetup,
  ClientID,
  ClientRecord,
  ClientsSetupTextResult,
  PairingRequest,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type PairingLevel,
  type PairingRequestView,
  requestView,
  scopesFor,
} from "./pairingRequest.ts";
import { markWorking, systemClock, WORKING_MS } from "./working.ts";

/** A paired app as the store shows it: `paused` is always there (absent on the wire is false). */
export type ClientView = ClientRecord & { paused: boolean };

export function clientView(c: ClientRecord): ClientView {
  return { ...c, paused: c.paused ?? false };
}

export interface ClientsSnapshot {
  /** error: the last read failed and nothing was read before it. */
  status: "loading" | "ready" | "error";
  error: unknown;
  /** Agents may connect at all. Off until the person turns it on. */
  agentAccess: boolean;
  /** Every agent and command-line session is paused. */
  agentsPaused: boolean;
  /** The service cannot read its client registry: the lists are empty and agents are off. */
  registryUnavailable: boolean;
  /** Every client the service knows, revoked ones included, oldest first. */
  clients: readonly ClientView[];
  /** Pairing requests waiting for an answer, oldest first. */
  pending: readonly PairingRequestView[];
  /** Clients that ran a command in the last few seconds. */
  working: ReadonlySet<ClientID>;
  /** Changes sent and not answered yet. What they will do is not shown as done until then. */
  changing: ClientsChanging;
}

/** A change to one paired app that is on its way. */
export type ClientChange =
  | { kind: "level"; level: PairingLevel }
  | { kind: "revoke" }
  | { kind: "pause"; paused: boolean }
  | { kind: "remove" }
  | { kind: "rename"; name: string };

export interface ClientsChanging {
  /** Agent access is being turned to this. */
  agentAccess?: boolean;
  /** Agents are being paused (true) or resumed (false). */
  agentsPaused?: boolean;
  /** The registry is being reset. */
  resetRegistry?: boolean;
  /** Per app, the change on its way. */
  clients: ReadonlyMap<ClientID, ClientChange>;
}

/** The access level a client's scopes amount to. Each level includes the ones before it. */
export function levelOf(scopes: readonly string[]): PairingLevel {
  if (scopes.includes("organize")) return "organize";
  if (scopes.includes("add")) return "add";
  return "read";
}

/**
 * What a client may do with boards. Nothing until the person has agreed to words that name
 * boards: consent is not widened behind anyone's back.
 */
export function boardsOf(
  client: Pick<ClientRecord, "boards" | "scopes">,
): "none" | "read" | "change" {
  if (!client.boards) return "none";
  return client.scopes.includes("canvas") ? "change" : "read";
}

/** Agents and command-line tools: the clients Settings → Agents is about. */
export function isAgentClient(client: Pick<ClientRecord, "kind">): boolean {
  return client.kind === "agent" || client.kind === "cli";
}

interface Server {
  agentAccess: boolean;
  agentsPaused: boolean;
  registryUnavailable: boolean;
  clients: ClientView[];
  pending: PairingRequestView[];
}

type ChangeKey = "access" | "paused" | "registry" | `client:${string}`;

interface ChangeWhat {
  agentAccess?: boolean;
  agentsPaused?: boolean;
  resetRegistry?: boolean;
  id?: ClientID;
  change?: ClientChange;
}

const EMPTY: Server = {
  agentAccess: false,
  agentsPaused: false,
  registryUnavailable: false,
  clients: [],
  pending: [],
};

export interface ClientsStoreOptions {
  /** How long a client shows as working after its last action. */
  workingMs?: number;
}

/** The stores that read from one core. It says nothing when access changes: they tell each other. */
const readers = new WeakMap<CoreClient, Set<ClientsStore>>();

export class ClientsStore {
  private server: Server = EMPTY;
  private status: ClientsSnapshot["status"] = "loading";
  private error: unknown = null;
  /** Changes on their way, by what they change: one at a time for each. */
  private readonly inFlight = new Map<ChangeKey, Promise<void>>();
  private changing: ClientsChanging = { clients: new Map() };
  private readonly working = new Map<ClientID, unknown>();
  private snap: ClientsSnapshot;
  private readonly listeners = new Set<() => void>();
  private unsubscribe: (() => void) | null = null;
  private offReconnect: (() => void) | null = null;
  private loads = 0;
  private disposed = false;
  private readonly workingMs: number;

  constructor(
    readonly client: CoreClient,
    options: ClientsStoreOptions = {},
  ) {
    this.workingMs = options.workingMs ?? WORKING_MS;
    this.snap = this.compute();
  }

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): ClientsSnapshot => this.snap;

  private compute(): ClientsSnapshot {
    return {
      status: this.status,
      error: this.error,
      agentAccess: this.server.agentAccess,
      agentsPaused: this.server.agentsPaused,
      registryUnavailable: this.server.registryUnavailable,
      clients: this.server.clients,
      pending: this.server.pending,
      working: new Set(this.working.keys()),
      changing: this.changing,
    };
  }

  private emit(): void {
    if (this.disposed) return;
    this.snap = this.compute();
    for (const l of this.listeners) l();
  }

  /** Subscribes to events (before the first read, so nothing is missed) and reads the list. */
  async start(): Promise<void> {
    const all = readers.get(this.client) ?? new Set();
    readers.set(this.client, all.add(this));
    this.unsubscribe = this.client.subscribe((event) => {
      if (event.event === "client.presence") {
        const known = this.server.clients.some((c) => c.id === event.clientId);
        if (known) {
          this.server = {
            ...this.server,
            clients: this.server.clients.map((c) =>
              c.id === event.clientId ? { ...c, sessions: event.sessions } : c,
            ),
          };
        }
        if (!event.connected) this.stopWorking(event.clientId);
        this.emit();
        void this.refresh();
      } else if (event.event === "agent.activity") {
        this.markWorking(event.clientId);
      } else if (
        event.event === "client.pairingRequested" ||
        event.event === "client.pairingResolved"
      ) {
        // A request came or went (an approval adds an app): the list says how.
        void this.refresh();
      }
    });
    this.offReconnect = this.client.onReconnect?.(() => void this.refresh()) ?? null;
    await this.refresh();
  }

  /** Reads the list again. Only the latest read started may write. */
  async refresh(): Promise<void> {
    const n = ++this.loads;
    try {
      const res = await this.client.call("clients.list", {});
      if (n !== this.loads || this.disposed) return;
      this.server = {
        agentAccess: res.agentAccess,
        agentsPaused: res.agentsPaused,
        registryUnavailable: res.registryUnavailable ?? false,
        clients: res.clients.map(clientView),
        pending: oldestFirst(res.pending).map(requestView),
      };
      if (res.agentsPaused) this.stopAllWorking();
      this.status = "ready";
      this.error = null;
    } catch (error) {
      if (n !== this.loads || this.disposed) return;
      // Keep what was shown; a later read may succeed.
      this.status = this.status === "ready" ? "ready" : "error";
      this.error = error;
    }
    this.emit();
  }

  /** Turns agent access on or off. Off closes every agent session. */
  setAgentAccess(on: boolean): Promise<void> {
    return this.change("access", { agentAccess: on }, async () => {
      const r = await this.client.call("clients.setAccess", { agentAccess: on });
      this.server = { ...this.server, ...r };
    });
  }

  /** Pauses or resumes every agent and command-line session. */
  setAgentsPaused(paused: boolean): Promise<void> {
    return this.change("paused", { agentsPaused: paused }, async () => {
      const r = await this.client.call("clients.setAccess", { agentsPaused: paused });
      this.server = { ...this.server, ...r };
      if (this.server.agentsPaused) this.stopAllWorking();
    });
  }

  /** Gives a paired app a new access level; it applies to the app's next request. */
  setLevel(id: ClientID, level: PairingLevel): Promise<void> {
    const scopes = scopesFor(level);
    return this.change(`client:${id}`, { id, change: { kind: "level", level } }, async () => {
      const r = await this.client.call("clients.update", { id, scopes });
      this.replaceClient(r.client);
    });
  }

  /**
   * Gives a paired app a name of the person's own (board R13-2 A); the list shows it once the core
   * confirms. The app is not told.
   */
  rename(id: ClientID, name: string): Promise<void> {
    return this.change(`client:${id}`, { id, change: { kind: "rename", name } }, async () => {
      const r = await this.client.call("clients.update", { id, name });
      this.replaceClient(r.client);
    });
  }

  /** Revokes a paired app: its credential goes and its sessions close. */
  revoke(id: ClientID): Promise<void> {
    return this.change(`client:${id}`, { id, change: { kind: "revoke" } }, async () => {
      const r = await this.client.call("clients.revoke", { id });
      this.replaceClient(r.client);
      this.stopWorking(id);
    });
  }

  /** Pauses or resumes one app on its own, without closing its sessions. */
  setPaused(id: ClientID, paused: boolean): Promise<void> {
    return this.change(`client:${id}`, { id, change: { kind: "pause", paused } }, async () => {
      const r = await this.client.call("clients.setPaused", { id, paused });
      this.replaceClient(r.client);
    });
  }

  /** Deletes a revoked app's record; it goes from the list once the service agrees. */
  remove(id: ClientID): Promise<void> {
    return this.change(`client:${id}`, { id, change: { kind: "remove" } }, async () => {
      await this.client.call("clients.remove", { id });
      this.server = { ...this.server, clients: this.server.clients.filter((c) => c.id !== id) };
      this.stopWorking(id);
    });
  }

  /**
   * Starts a new, empty registry (the way out of an unreadable one): every app and waiting
   * request goes, and agent access is off and unpaused once the service agrees.
   */
  resetRegistry(): Promise<void> {
    return this.change("registry", { resetRegistry: true }, async () => {
      await this.client.call("clients.resetRegistry", {});
      this.server = { ...EMPTY };
      this.stopAllWorking();
    });
  }

  /**
   * Marks a change as on its way, runs `send` (which writes the service's answer into the state)
   * and clears the mark. Nothing is shown as done before the answer, so a refusal needs no
   * rollback: the state was never changed. A second change to the same thing while one is on its
   * way sends nothing and waits for the first. Either way the list is read again afterwards,
   * since the service may have moved on.
   */
  private change(key: ChangeKey, what: ChangeWhat, send: () => Promise<void>): Promise<void> {
    const running = this.inFlight.get(key);
    if (running) return running;
    this.mark(what, true);
    // A read already on its way began before this change: it must not be the last word.
    this.loads++;
    this.emit();
    const done = (async () => {
      try {
        await send();
      } finally {
        this.inFlight.delete(key);
        this.mark(what, false);
        this.emit();
        for (const store of new Set(readers.get(this.client)).add(this)) void store.refresh();
      }
    })();
    this.inFlight.set(key, done);
    return done;
  }

  private mark(what: ChangeWhat, on: boolean): void {
    const next: ClientsChanging = { ...this.changing, clients: new Map(this.changing.clients) };
    if (what.agentAccess !== undefined) {
      if (on) next.agentAccess = what.agentAccess;
      else delete next.agentAccess;
    }
    if (what.agentsPaused !== undefined) {
      if (on) next.agentsPaused = what.agentsPaused;
      else delete next.agentsPaused;
    }
    if (what.resetRegistry) {
      if (on) next.resetRegistry = true;
      else delete next.resetRegistry;
    }
    if (what.id !== undefined && what.change) {
      if (on) (next.clients as Map<ClientID, ClientChange>).set(what.id, what.change);
      else (next.clients as Map<ClientID, ClientChange>).delete(what.id);
    }
    this.changing = next;
  }

  private replaceClient(wire: ClientRecord): void {
    const record = clientView(wire);
    const has = this.server.clients.some((c) => c.id === record.id);
    this.server = {
      ...this.server,
      clients: has
        ? this.server.clients.map((c) => (c.id === record.id ? record : c))
        : [...this.server.clients, record],
    };
  }

  private markWorking(id: ClientID): void {
    const first = markWorking(this.working, systemClock, id, this.workingMs, () =>
      this.stopWorking(id),
    );
    if (first) this.emit();
  }

  /** None is working, at once: agents paused, or a new registry. */
  private stopAllWorking(): void {
    for (const id of [...this.working.keys()]) this.stopWorking(id);
  }

  private stopWorking(id: ClientID): void {
    const t = this.working.get(id);
    if (t === undefined) return;
    systemClock.clearTimeout(t);
    this.working.delete(id);
    this.emit();
  }

  dispose(): void {
    this.loads++;
    this.disposed = true;
    readers.get(this.client)?.delete(this);
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.offReconnect?.();
    this.offReconnect = null;
    for (const t of this.working.values()) systemClock.clearTimeout(t);
    this.working.clear();
    this.listeners.clear();
  }
}

function oldestFirst(list: readonly PairingRequest[]): PairingRequest[] {
  const at = (r: PairingRequest) => Date.parse(r.requestedAt) || 0;
  return [...list].sort((a, b) => at(a) - at(b));
}

/**
 * What "Connect an App" shows and copies for one agent app: the core's text and helper path,
 * exactly as `clients.setupText` gives them. An answer for another app than the one asked is
 * refused rather than shown.
 */
export async function setupText(
  client: CoreClient,
  setup: AgentAppSetup,
): Promise<Pick<ClientsSetupTextResult, "text" | "helperPath">> {
  const r = await client.call("clients.setupText", { setup });
  if (r.setup !== setup) throw new Error("The answer was for another app.");
  return { text: r.text, helperPath: r.helperPath };
}
