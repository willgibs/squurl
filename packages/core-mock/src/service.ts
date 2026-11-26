// The app-level service, in memory: the client registry with its pairing states, the agent access
// switches and an Inbox of failed entries (docs/protocols/socket.md, inbox-spool.md). The real
// service lives in the app; `squurl rpc --stdio` has no service layer.
import { GRANTABLE_SCOPES } from "@squurl/api";
import type { ParamsOf, ResultOf } from "@squurl/api/commands";
import type {
  ClientID,
  ClientKind,
  ClientRecord,
  ClientRecordState,
  ClientSetup,
  InboxFailedEntry,
  PairingOutcome,
  PairingRequest,
  Scope,
} from "@squurl/api/types";
import type { Context, MockClient, MockLibrary } from "./library.ts";
import { MockError } from "./store.ts";

interface RecordRow {
  id: ClientID;
  label: string;
  name: string;
  kind: ClientKind;
  scopes: Scope[];
  state: ClientRecordState;
  setup: ClientSetup;
  createdAt: number;
  lastSeenAt?: number;
}

/** Drops scopes the kind can never hold, keeping the order of `GRANTABLE_SCOPES`. */
export function grantable(kind: ClientKind, scopes: readonly Scope[]): Scope[] {
  const allowed: readonly Scope[] = GRANTABLE_SCOPES[kind];
  return allowed.filter((s) => scopes.includes(s));
}

/** A label from a free-form name: lowercase letters, digits and hyphens, starting with a letter. */
export function labelFrom(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, 32);
  return slug || "client";
}

export class MockService {
  readonly records = new Map<ClientID, RecordRow>();
  readonly pending: PairingRequest[] = [];
  readonly declined = new Set<string>();
  readonly inbox = new Map<string, InboxFailedEntry>();
  /** Sessions connected to the library, for presence and for pairing answers. */
  readonly sessions = new Set<MockClient>();
  agentAccess: boolean;
  agentsPaused = false;
  private requests = 0;

  constructor(
    private readonly lib: MockLibrary,
    options: { agentAccess: boolean },
  ) {
    this.agentAccess = options.agentAccess;
  }

  /** The active record with this label, if any. */
  active(label: string): RecordRow | undefined {
    for (const r of this.records.values()) if (r.label === label && r.state === "active") return r;
    return undefined;
  }

  create(
    spec: { kind: ClientKind; label: string; name: string; scopes: readonly Scope[] },
    setup: ClientSetup,
  ): RecordRow {
    if (this.active(spec.label)) {
      throw new MockError("CONFLICT", `a client labelled ${spec.label} is already set up`, {
        reason: "label_taken",
        label: spec.label,
      });
    }
    const row: RecordRow = {
      id: this.lib.makeId<ClientID>("cli"),
      label: spec.label,
      name: spec.name,
      kind: spec.kind,
      scopes: grantable(spec.kind, spec.scopes),
      state: "active",
      setup,
      createdAt: this.lib.now(),
    };
    this.records.set(row.id, row);
    // Agent access is never turned on as a side effect (not by a connection, a pairing or a
    // set-up): only the app's clients.setAccess turns it on.
    return row;
  }

  /** Adds a pairing request for an unpaired session, as its `pair` control line would. */
  request(client: MockClient): void {
    if (client.kind !== "agent" && client.kind !== "cli") return;
    if (client.kind === "agent" && !this.agentAccess) return;
    if (this.declined.has(client.label)) return;
    const requestId = `pair_${++this.requests}`;
    const name = client.name.trim().toLowerCase();
    const nameInUse = [...this.records.values()].some(
      (r) => r.state === "active" && r.name.trim().toLowerCase() === name,
    );
    const request: PairingRequest = {
      requestId,
      kind: client.kind,
      label: client.label,
      name: client.name,
      scopes: grantable(client.kind, client.scopes),
      executablePath: client.executablePath ?? `/usr/local/bin/${client.label}`,
      ...(nameInUse ? { nameInUse } : {}),
      requestedAt: this.lib.iso(this.lib.now()),
    };
    this.pending.push(request);
    client.pairingRequest = requestId;
    client.state = "pending";
    this.lib.emit({
      event: "client.pairingRequested",
      at: request.requestedAt,
      request: { ...request, scopes: [...request.scopes] },
    });
  }

  /** The asking session went away before an answer: its request is cancelled. */
  cancel(client: MockClient): void {
    const requestId = client.pairingRequest;
    const at = this.pending.findIndex((r) => r.requestId === requestId);
    if (requestId === undefined || at < 0) return;
    if ([...this.sessions].some((s) => s.pairingRequest === requestId)) return;
    this.pending.splice(at, 1);
    this.resolved(requestId, "cancelled");
  }

  private resolved(requestId: string, outcome: PairingOutcome, clientId?: ClientID): void {
    this.lib.emit({
      event: "client.pairingResolved",
      at: this.lib.iso(this.lib.now()),
      requestId,
      outcome,
      ...(clientId ? { clientId } : {}),
    });
  }

  view(row: RecordRow): ClientRecord {
    const { createdAt, lastSeenAt, ...rest } = row;
    return {
      ...rest,
      scopes: [...row.scopes],
      createdAt: this.lib.iso(createdAt),
      ...(lastSeenAt !== undefined ? { lastSeenAt: this.lib.iso(lastSeenAt) } : {}),
      sessions: this.sessionCount(row.id),
    };
  }

  sessionCount(id: ClientID): number {
    if (this.records.get(id)?.state !== "active") return 0;
    let n = 0;
    for (const s of this.sessions) if (s.state === "paired" && s.id === id) n++;
    return n;
  }

  presence(id: ClientID): void {
    const row = this.records.get(id);
    if (!row) return;
    const sessions = this.sessionCount(id);
    this.lib.emit({
      event: "client.presence",
      at: this.lib.iso(this.lib.now()),
      clientId: id,
      name: row.name,
      kind: row.kind,
      connected: sessions > 0,
      sessions,
    });
  }

  /**
   * The service's check before any command: null when the session may proceed, otherwise the
   * ACCESS_DENIED reason. Refreshes the session's name and scopes from its record, so changes
   * apply to the next request.
   */
  access(client: MockClient): { reason: string; message: string; retryable?: boolean } | null {
    if (client.kind === "app") return null;
    if (client.state === "declined") {
      return { reason: "denied", message: `Squurl didn't allow ${client.name}.` };
    }
    const row = client.state === "paired" ? this.records.get(client.id) : undefined;
    if (!row) {
      return { reason: "not_paired", message: `${client.name} is not set up in Squurl.` };
    }
    if (row.state === "revoked") {
      return { reason: "revoked", message: `Squurl access for ${row.name} was turned off.` };
    }
    if (row.kind === "agent" && !this.agentAccess) {
      return { reason: "agents_off", message: "Agent access is turned off in Squurl." };
    }
    if ((row.kind === "agent" || row.kind === "cli") && this.agentsPaused) {
      return {
        reason: "paused",
        message: "The user has paused agent access in Squurl.",
        retryable: true,
      };
    }
    client.name = row.name;
    client.scopes = [...row.scopes];
    row.lastSeenAt = this.lib.now();
    return null;
  }

  /** Test and development hook: puts an entry in the Inbox's failed list. */
  fail(entry: InboxFailedEntry): void {
    this.inbox.set(entry.id, entry);
  }

  private mustGet(id: ClientID): RecordRow {
    const row = this.records.get(id);
    if (!row) throw new MockError("NOT_FOUND", `client ${id} does not exist`, { id });
    return row;
  }

  // Handlers ----------------------------------------------------------------------

  readonly handlers = {
    "clients.list": (): ResultOf<"clients.list"> => ({
      clients: [...this.records.values()]
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((r) => this.view(r)),
      pending: this.pending.map((p) => ({ ...p, scopes: [...p.scopes] })),
      declined: [...this.declined].sort(),
      agentAccess: this.agentAccess,
      agentsPaused: this.agentsPaused,
    }),

    "clients.create": (_: Context, p: ParamsOf<"clients.create">): ResultOf<"clients.create"> => {
      // The app is never a registered client: nothing may mint an app-level identity.
      if (p.kind === "app") {
        throw new MockError(
          "INVALID",
          "clients.create cannot create the app",
          { reason: "kind_not_allowed" },
          [{ path: "$.params.kind", message: "the app is never a registered client" }],
        );
      }
      return { client: this.view(this.create(p, p.setup)) };
    },

    "clients.update": (_: Context, p: ParamsOf<"clients.update">): ResultOf<"clients.update"> => {
      const row = this.mustGet(p.id);
      if (row.state === "revoked") {
        throw new MockError("CONFLICT", `${row.name} is revoked`, { reason: "revoked" });
      }
      if (p.name !== undefined) row.name = p.name;
      if (p.scopes !== undefined) row.scopes = grantable(row.kind, p.scopes);
      return { client: this.view(row) };
    },

    "clients.revoke": (_: Context, p: ParamsOf<"clients.revoke">): ResultOf<"clients.revoke"> => {
      const row = this.mustGet(p.id);
      if (row.state !== "revoked") {
        row.state = "revoked";
        this.presence(row.id); // its sessions are closed
      }
      return { client: this.view(row) };
    },

    "clients.answerPairing": (
      _: Context,
      p: ParamsOf<"clients.answerPairing">,
    ): ResultOf<"clients.answerPairing"> => {
      const at = this.pending.findIndex((r) => r.requestId === p.requestId);
      const request = this.pending[at];
      if (!request) {
        throw new MockError("NOT_FOUND", `no pairing request ${p.requestId} is pending`, {
          id: p.requestId,
        });
      }
      const waiting = [...this.sessions].filter((s) => s.pairingRequest === p.requestId);
      if (!p.allow) {
        this.pending.splice(at, 1);
        this.declined.add(request.label);
        for (const s of waiting) s.state = "declined";
        this.resolved(request.requestId, "denied");
        return {};
      }
      const row = this.create(
        {
          kind: request.kind,
          label: request.label,
          name: p.name ?? request.name,
          scopes: p.scopes ?? request.scopes,
        },
        "prompt",
      );
      this.pending.splice(at, 1);
      // `paired`, then `welcome` on the same connection.
      for (const s of waiting) {
        s.id = row.id;
        s.state = "paired";
        delete s.pairingRequest;
      }
      if (waiting.length) this.presence(row.id);
      this.resolved(request.requestId, "approved", row.id);
      return { client: this.view(row) };
    },

    "clients.setAccess": (
      _: Context,
      p: ParamsOf<"clients.setAccess">,
    ): ResultOf<"clients.setAccess"> => {
      if (p.agentAccess !== undefined) this.agentAccess = p.agentAccess;
      if (p.agentsPaused !== undefined) this.agentsPaused = p.agentsPaused;
      for (const label of p.clearDeclined ?? []) this.declined.delete(label);
      return { agentAccess: this.agentAccess, agentsPaused: this.agentsPaused };
    },

    "inbox.failed": (): ResultOf<"inbox.failed"> => ({
      entries: [...this.inbox.values()]
        .sort((a, b) => b.failedAt.localeCompare(a.failedAt))
        .slice(0, 1000),
    }),

    "inbox.retry": (_: Context, p: ParamsOf<"inbox.retry">): ResultOf<"inbox.retry"> => {
      if (!this.inbox.delete(p.id)) {
        throw new MockError("NOT_FOUND", `no failed Inbox entry ${p.id}`, { id: p.id });
      }
      return { status: "queued" };
    },

    "inbox.discard": (_: Context, p: ParamsOf<"inbox.discard">): ResultOf<"inbox.discard"> => {
      if (!this.inbox.delete(p.id)) {
        throw new MockError("NOT_FOUND", `no failed Inbox entry ${p.id}`, { id: p.id });
      }
      return {};
    },
  };
}
