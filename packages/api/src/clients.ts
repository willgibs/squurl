// The client registry and pairing (docs/protocols/socket.md). Answered by the app-level service,
// not the library core: pairings belong to the app and work in every library.
import { z } from "zod";
import { ClientID, ClientKind, Scope, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";

/** Names the client's credential file; unique among active clients. */
export const ClientLabel = named("ClientLabel", z.string().regex(/^[a-z][a-z0-9-]{0,31}$/), {
  description: "Lowercase label naming a client and its credential file, such as claude-code.",
});

const ClientName = z.string().min(1).max(120);
const ClientScopes = z.array(Scope).max(6);

export const ClientRecordState = named("ClientRecordState", z.enum(["active", "revoked"]), {
  description:
    "active: paired and usable (unless agents are paused). revoked: kept so old activity keeps its name.",
});

export const ClientSetup = named(
  "ClientSetup",
  z.enum([
    "claude_desktop",
    "claude_code",
    "cursor",
    "vscode",
    "manual",
    "prompt",
    "extension",
    "iphone",
    "watch_folder",
  ]),
  {
    description:
      "How the client was set up: an agent app's config written from Settings, by hand, by an allowed prompt, or a capture source.",
  },
);

export const AgentAppSetup = named(
  "AgentAppSetup",
  z.enum(["claude_desktop", "claude_code", "cursor", "vscode"]),
  { description: "The agent apps Settings can set up (docs/protocols/mcp.md)." },
);

export const ClientRecord = named(
  "ClientRecord",
  z.object({
    id: ClientID,
    label: ClientLabel,
    /** The name the user confirmed. */
    name: ClientName,
    kind: ClientKind,
    scopes: ClientScopes,
    state: ClientRecordState,
    setup: ClientSetup,
    createdAt: Timestamp,
    lastSeenAt: Timestamp.optional(),
    /** Socket sessions open for this client now. */
    sessions: z.int().nonnegative(),
    /**
     * The person paused this client alone (clients.setPaused): it is refused as "pause all"
     * refuses. Absent means not paused.
     */
    paused: z.boolean().optional(),
    /**
     * True when another active client's name reads the same (the nameInUse rule), so the list
     * can tell the two apart. Absent means false.
     */
    nameShared: z.boolean().optional(),
    /**
     * Agents and command-line tools: the person agreed to words that name boards. Absent means not:
     * the client reads and changes no board, whatever its scopes, until its level becomes Organize
     * or is chosen again as it is (clients.update). A lower level gives nothing.
     */
    boards: z.boolean().optional(),
    /**
     * The app that started this client's program when it last connected, where macOS itself says so: a program signed by that app's
     * maker as that app. Never taken from what the program says of itself. It is for the window's
     * own list, which shows the app's icon by it, and no other client is told (contract 1.1.0).
     * Absent when it is none of these, or not certain.
     */
    app: AgentAppSetup.optional(),
  }),
  { description: "A client in the app's registry. Never carries a token or its hash." },
);

/** Opaque id of one pairing prompt. */
export const PairingRequestID = named(
  "PairingRequestID",
  z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  { description: "Opaque id of a pending pairing request." },
);

export const PairingRequest = named(
  "PairingRequest",
  z.object({
    requestId: PairingRequestID,
    /** agent or cli: nothing else can ask to pair. */
    kind: ClientKind,
    label: ClientLabel,
    /** Chosen by the requesting program; shown as a claim, never as fact. */
    name: ClientName,
    /** Requested scopes, already limited to the kind's grantable scopes. */
    scopes: ClientScopes,
    /** The peer's executable, for the prompt only. Absolute; the app is the only reader. */
    executablePath: z.string().min(2).max(4096).regex(/^\//).optional(),
    /**
     * True when an active client already has a name that reads the same, so the prompt can warn
     * of a look-alike. Names are compared as the interface shows them (characters it never
     * draws, default-ignorable code points and long runs of combining marks removed), then after
     * NFKC, trimming and collapsing white space, lower-casing each code point, and NFKC again
     * (socket.md, "Pairing"). Look-alike letters from other scripts are not caught. Absent means
     * false.
     */
    nameInUse: z.boolean().optional(),
    /** The app that started the asking program, as `ClientRecord.app` (contract 1.1.0). */
    app: AgentAppSetup.optional(),
    requestedAt: Timestamp,
  }),
);

export const PairingOutcome = named(
  "PairingOutcome",
  z.enum(["approved", "denied", "expired", "cancelled"]),
  {
    description:
      "How a pairing request left pending. approved and denied: the app answered it. expired: nobody answered in time. cancelled: the asking program disconnected first.",
  },
);

export const ClientsListParams = named("ClientsListParams", z.object({}));

export const ClientsListResult = named(
  "ClientsListResult",
  z.object({
    /** Every client the app knows, revoked ones included, oldest first. */
    clients: z.array(ClientRecord).max(1000),
    /** Pairing requests not answered yet, oldest first. */
    pending: z.array(PairingRequest).max(100),
    /** Labels the user declined; they cannot ask again until cleared. */
    declined: z.array(ClientLabel).max(1000),
    /** Agents may connect at all. Off until the user turns it on. */
    agentAccess: z.boolean(),
    /** Every agent and cli session is paused. */
    agentsPaused: z.boolean(),
    /**
     * True when the registry file cannot be read. The service then fails closed: every client
     * but the app gets ACCESS_DENIED registry_unavailable, the lists are empty, agentAccess is
     * false, no pairing request is taken, and of the clients commands only clients.list,
     * clients.setupText and clients.resetRegistry run (the rest fail with CONFLICT
     * registry_unavailable). Absent means false.
     */
    registryUnavailable: z.boolean().optional(),
  }),
);

export const ClientsCreateParams = named(
  "ClientsCreateParams",
  z.object({
    kind: ClientKind,
    label: ClientLabel,
    name: ClientName,
    /** Scopes outside the kind's grantable scopes are dropped. */
    scopes: ClientScopes,
    setup: ClientSetup,
  }),
  {
    description:
      "Creates an active client and writes its credential file. Fails with CONFLICT (details.reason label_taken) when an active client has the label, and with INVALID (details.reason kind_not_allowed, an issue at $.params.kind) for kind app: the app is never a registered client. It never changes agent access.",
  },
);

export const ClientResult = named("ClientResult", z.object({ client: ClientRecord }));

export const ClientsUpdateParams = named(
  "ClientsUpdateParams",
  z.object({
    id: ClientID,
    name: ClientName.optional(),
    /** Replaces the scopes; ones outside the kind's grantable scopes are dropped. */
    scopes: ClientScopes.optional(),
  }),
  {
    description:
      "Renames a client or changes its scopes; new scopes apply to its next request. Fails with CONFLICT (details.reason revoked) for a revoked client.",
  },
);

export const ClientsRevokeParams = named("ClientsRevokeParams", z.object({ id: ClientID }), {
  description:
    "Revokes a client: deletes its credential file and closes its sessions. It replaces an older revoked record with the same label, so a label has at most one. Revoking a revoked client changes nothing.",
});

export const ClientsAnswerPairingParams = named(
  "ClientsAnswerPairingParams",
  z.object({
    requestId: PairingRequestID,
    allow: z.boolean(),
    /** The scopes to grant instead of the requested ones (allow only). */
    scopes: ClientScopes.optional(),
    /** The name to keep instead of the declared one (allow only). */
    name: ClientName.optional(),
  }),
  {
    description:
      "Allow creates the client and writes its credential file; decline adds the label to declined. Fails with NOT_FOUND for an unknown or answered request.",
  },
);

export const ClientsAnswerPairingResult = named(
  "ClientsAnswerPairingResult",
  z.object({
    /** The new client when allowed; absent when declined. */
    client: ClientRecord.optional(),
  }),
);

export const ClientsSetAccessParams = named(
  "ClientsSetAccessParams",
  z.object({
    /** Turning it off closes every agent session. */
    agentAccess: z.boolean().optional(),
    /** Pauses or resumes every agent and cli session without closing it. */
    agentsPaused: z.boolean().optional(),
    /** Labels to take off the declined list, so they may ask to pair again. */
    clearDeclined: z.array(ClientLabel).max(1000).optional(),
  }),
  {
    description:
      "The only way agent access turns on: connecting, pairing and setting up clients never change it.",
  },
);

export const ClientsSetAccessResult = named(
  "ClientsSetAccessResult",
  z.object({ agentAccess: z.boolean(), agentsPaused: z.boolean() }),
);

export const ClientsSetPausedParams = named(
  "ClientsSetPausedParams",
  z.object({ id: ClientID, paused: z.boolean() }),
  {
    description:
      "Pauses or resumes one client without closing its sessions; a paused client gets ACCESS_DENIED (details.reason paused, retryable), as under agentsPaused. Fails with CONFLICT (details.reason revoked) for a revoked client.",
  },
);

export const ClientsRemoveParams = named("ClientsRemoveParams", z.object({ id: ClientID }), {
  description:
    "Deletes a revoked client's record from the registry; its label may then be used again. Activity keeps naming it, since each library keeps its own copy of the names of clients that acted in it. Fails with CONFLICT (details.reason not_revoked) for an active client: revoke it first.",
});

export const ClientsRemoveResult = named("ClientsRemoveResult", z.object({}));

export const ClientsResetRegistryParams = named("ClientsResetRegistryParams", z.object({}), {
  description:
    "Starts a new, empty registry, for when it cannot be read (or the person wants every client gone): every client and pending request is dropped and must pair again, declined labels are cleared, and agent access turns off and unpaused. The unreadable file is kept aside, not deleted.",
});

export const ClientsResetRegistryResult = named("ClientsResetRegistryResult", z.object({}));

export const ClientsSetupTextParams = named(
  "ClientsSetupTextParams",
  z.object({ setup: AgentAppSetup }),
);

export const ClientsSetupTextResult = named(
  "ClientsSetupTextResult",
  z.object({
    setup: AgentAppSetup,
    /**
     * What Connect an app's Copy button copies: the config entry, or for claude_code the command.
     */
    text: z.string().min(1).max(4096),
    /** The absolute path of the bundled helper that text names. */
    helperPath: z.string().min(2).max(4096).regex(/^\//),
  }),
);
