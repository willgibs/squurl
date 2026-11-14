// The paired apps and the agent access switches (Settings → Agents), from `clients.list`.
//
// No polling: the list is read when the store starts, after each change made here, on every
// `client.presence` event (events are hints: the read that follows is the truth) and when the app
// asks again (the window became active). Presence also patches the client's session count at
// once, and `agent.activity` marks a client as working for a short while.
//
// Changes are optimistic: the snapshot shows them at once as an overlay on the last read, and a
// failure takes the overlay away again (the rollback) and rethrows. A read that lands while a
// change is on its way never undoes what the person sees: the overlay stays on top until its own
// answer comes back.
import type { ClientID, ClientRecord, PairingRequest, PairingRequestID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type PairingLevel, scopesFor } from "./pairing.ts";

/** How long a client shows as working after its last action. */
export const WORKING_MS = 5000;

export interface ClientsSnapshot {
  /** error: the last read failed and nothing was read before it. */
  status: "loading" | "ready" | "error";
  error: unknown;
  /** Agents may connect at all. Off until the person turns it on. */
  agentAccess: boolean;
  /** Every agent and command-line session is paused. */
  agentsPaused: boolean;
  /** Every client the service knows, revoked ones included, oldest first. */
  clients: readonly ClientRecord[];
  /** Pairing requests waiting for an answer, oldest first. */
  pending: readonly PairingRequest[];
  /** Clients that ran a command in the last few seconds. */
  working: ReadonlySet<ClientID>;
}

/** The access level a client's scopes amount to. Each level includes the ones before it. */
export function levelOf(scopes: readonly string[]): PairingLevel {
  if (scopes.includes("organize")) return "organize";
  if (scopes.includes("add")) return "add";
  return "read";
}

/** Agents and command-line tools: the clients Settings → Agents is about. */
export function isAgentClient(client: Pick<ClientRecord, "kind">): boolean {
  return client.kind === "agent" || client.kind === "cli";
}

interface Server {
  agentAccess: boolean;
  agentsPaused: boolean;
  clients: ClientRecord[];
  pending: PairingRequest[];
}

/** An optimistic change shown on top of the last read until its answer comes back. */
type Overlay =
  | { kind: "access"; agentAccess?: boolean; agentsPaused?: boolean }
  | { kind: "client"; id: ClientID; patch: Partial<ClientRecord> }
  | { kind: "answer"; requestId: PairingRequestID };

const EMPTY: Server = { agentAccess: false, agentsPaused: false, clients: [], pending: [] };

export interface ClientsStoreOptions {
  /** How long a client shows as working after its last action. */
  workingMs?: number;
}

export class ClientsStore {
  private server: Server = EMPTY;
  private status: ClientsSnapshot["status"] = "loading";
  private error: unknown = null;
  private readonly overlays = new Map<number, Overlay>();
  private nextOverlay = 0;
  private readonly working = new Map<ClientID, ReturnType<typeof setTimeout>>();
  private snap: ClientsSnapshot;
  private readonly listeners = new Set<() => void>();
  private unsubscribe: (() => void) | null = null;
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
    let { agentAccess, agentsPaused } = this.server;
    const patches = new Map<ClientID, Partial<ClientRecord>>();
    const answered = new Set<PairingRequestID>();
    // In the order the changes were made, so the latest one shows.
    for (const o of this.overlays.values()) {
      if (o.kind === "access") {
        agentAccess = o.agentAccess ?? agentAccess;
        agentsPaused = o.agentsPaused ?? agentsPaused;
      } else if (o.kind === "client") {
        patches.set(o.id, { ...patches.get(o.id), ...o.patch });
      } else answered.add(o.requestId);
    }
    const clients = this.server.clients.map((c) => {
      const p = patches.get(c.id);
      return p ? { ...c, ...p } : c;
    });
    return {
      status: this.status,
      error: this.error,
      agentAccess,
      agentsPaused,
      clients,
      pending: this.server.pending.filter((r) => !answered.has(r.requestId)),
      working: new Set(this.working.keys()),
    };
  }

  private emit(): void {
    if (this.disposed) return;
    this.snap = this.compute();
    for (const l of this.listeners) l();
  }

  /** Subscribes to events (before the first read, so nothing is missed) and reads the list. */
  async start(): Promise<void> {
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
      }
    });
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
        clients: res.clients,
        pending: oldestFirst(res.pending),
      };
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
    return this.change({ kind: "access", agentAccess: on }, async () => {
      const r = await this.client.call("clients.setAccess", { agentAccess: on });
      this.server = { ...this.server, ...r };
    });
  }

  /** Pauses or resumes every agent and command-line session. */
  setAgentsPaused(paused: boolean): Promise<void> {
    return this.change({ kind: "access", agentsPaused: paused }, async () => {
      const r = await this.client.call("clients.setAccess", { agentsPaused: paused });
      this.server = { ...this.server, ...r };
    });
  }

  /** Gives a paired app a new access level; it applies to the app's next request. */
  setLevel(id: ClientID, level: PairingLevel): Promise<void> {
    const scopes = scopesFor(level);
    return this.change({ kind: "client", id, patch: { scopes } }, async () => {
      const r = await this.client.call("clients.update", { id, scopes });
      this.replaceClient(r.client);
    });
  }

  /** Revokes a paired app: its credential goes and its sessions close. */
  revoke(id: ClientID): Promise<void> {
    return this.change(
      { kind: "client", id, patch: { state: "revoked", sessions: 0 } },
      async () => {
        const r = await this.client.call("clients.revoke", { id });
        this.replaceClient(r.client);
        this.stopWorking(id);
      },
    );
  }

  /** Answers a waiting pairing request: allowed at a level, or declined. */
  answer(
    requestId: PairingRequestID,
    answer: { allow: true; level: PairingLevel } | { allow: false },
  ): Promise<void> {
    return this.change({ kind: "answer", requestId }, async () => {
      const r = await this.client.call(
        "clients.answerPairing",
        answer.allow
          ? { requestId, allow: true, scopes: scopesFor(answer.level) }
          : { requestId, allow: false },
      );
      this.server = {
        ...this.server,
        pending: this.server.pending.filter((p) => p.requestId !== requestId),
        clients: r.client ? [...this.server.clients, r.client] : this.server.clients,
      };
    });
  }

  /**
   * Shows `overlay` at once, runs `send`, then takes the overlay away: the answer is in the
   * server state on success, and on failure the view rolls back to it. Either way the list is
   * read again, since the service may have moved on.
   */
  private async change(overlay: Overlay, send: () => Promise<void>): Promise<void> {
    const key = this.nextOverlay++;
    this.overlays.set(key, overlay);
    // A read already on its way began before this change: it must not be the last word.
    this.loads++;
    this.emit();
    try {
      await send();
    } finally {
      this.overlays.delete(key);
      this.emit();
      void this.refresh();
    }
  }

  private replaceClient(record: ClientRecord): void {
    const has = this.server.clients.some((c) => c.id === record.id);
    this.server = {
      ...this.server,
      clients: has
        ? this.server.clients.map((c) => (c.id === record.id ? record : c))
        : [...this.server.clients, record],
    };
  }

  private markWorking(id: ClientID): void {
    const old = this.working.get(id);
    if (old !== undefined) clearTimeout(old);
    this.working.set(
      id,
      setTimeout(() => this.stopWorking(id), this.workingMs),
    );
    if (old === undefined) this.emit();
  }

  private stopWorking(id: ClientID): void {
    const t = this.working.get(id);
    if (t === undefined) return;
    clearTimeout(t);
    this.working.delete(id);
    this.emit();
  }

  dispose(): void {
    this.loads++;
    this.disposed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const t of this.working.values()) clearTimeout(t);
    this.working.clear();
    this.listeners.clear();
  }
}

function oldestFirst(list: readonly PairingRequest[]): PairingRequest[] {
  const at = (r: PairingRequest) => Date.parse(r.requestedAt) || 0;
  return [...list].sort((a, b) => at(a) - at(b));
}
