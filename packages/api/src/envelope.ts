// The wire envelope shared by every transport (bridge, socket, stdio, native messaging).
import { z } from "zod";
import { BatchID, JsonValue } from "./primitives.ts";
import { named } from "./registry.ts";

// Zod-free, so clients can check the size and depth limits without loading the schemas.
export {
  ACTIVITY_KEEP_DAYS,
  encodedLength,
  FETCH_FAILURE_REASONS,
  type FetchFailureReason,
  MAX_JSON_DEPTH,
  MAX_REQUEST_BYTES,
  nestedDeeperThan,
  requestTooDeep,
  requestTooLarge,
  requestUnreadable,
  requestValueTooLarge,
  TRASH_DAYS_BEFORE_DELETION,
  URL_FETCH_MAX_BYTES,
  URL_FETCH_MAX_REDIRECTS,
  URL_FETCH_TIMEOUT_MS,
  utf8Length,
} from "./limits.ts";

/** Generic slots. Generators turn these into type parameters (`RequestEnvelope<Params>`). */
export const ParamsSlot = named("Params", z.unknown(), { "x-generic": "Params" });
export const ResultSlot = named("Result", z.unknown(), { "x-generic": "Result" });

/** Chosen by the caller and echoed in the response, so replies can arrive in any order. */
export const RequestID = named("RequestID", z.string().min(1).max(64));

export const ErrorCode = named(
  "ErrorCode",
  z.enum([
    "INVALID",
    "UNKNOWN_COMMAND",
    "NOT_FOUND",
    "CONFLICT",
    "SCOPE_DENIED",
    "CURSOR_EXPIRED",
    "LIBRARY_LOCKED",
    "APP_NOT_RUNNING",
    "INTERNAL",
    "ACCESS_DENIED",
    "FETCH_FAILED",
    "RATE_LIMITED",
  ]),
  {
    description:
      "INVALID: params failed validation (see issues). UNKNOWN_COMMAND: no such command. NOT_FOUND: a record named by id does not exist. CONFLICT: the change cannot apply to the current state (see details.reason). SCOPE_DENIED: the client may not do this: it lacks a scope the call needs, or details.reason says why (not_own_activity, not_own_batch, force_not_allowed, command_not_allowed). ACCESS_DENIED: the app-level service refuses the client itself; details.reason is not_paired, paused (retryable), revoked, denied or agents_off. CURSOR_EXPIRED: the cursor cannot be honored; start again without one. LIBRARY_LOCKED: the library is busy (migrating, restoring) or open elsewhere; retry. APP_NOT_RUNNING: Squurl is not open; raised by transports. FETCH_FAILED: only in an items.add outcome, for a url input with expect media that could not be stored as media; details.reason is blocked_address, unreachable, timed_out, http_status (with details.status), too_large, not_media or too_many_redirects, and retryable is true for unreachable, timed_out and the statuses 408, 429 and 5xx, except for an http address, which is fetched over https and never retryable. RATE_LIMITED: an agent or the command line sent requests faster than the service allows (a burst of 120, then 10 a second per client) or, with details.reason board_changes, has changed as many things on boards as it may for now; retry after details.retryAfterMs. INTERNAL: a bug.",
  },
);

export const ValidationIssue = named(
  "ValidationIssue",
  z.object({
    /** JSONPath-like location, such as `$.params.ids[3]`. */
    path: z.string().max(500),
    message: z.string().max(500),
  }),
);

export const ApiError = named(
  "ApiError",
  z.object({
    code: ErrorCode,
    message: z.string().max(2000),
    /** True when the same request may succeed later unchanged (LIBRARY_LOCKED, APP_NOT_RUNNING, RATE_LIMITED). */
    retryable: z.boolean().optional(),
    /** For INVALID: every problem found. */
    issues: z.array(ValidationIssue).max(100).optional(),
    /** Machine-readable specifics, such as `{ reason: "changed_since" }` or `{ existingId }`. */
    details: z.record(z.string(), JsonValue).optional(),
  }),
);

export const RequestEnvelope = named(
  "RequestEnvelope",
  z.object({
    /** Envelope format version (not the API version). */
    v: z.literal(1),
    id: RequestID,
    command: z.string().regex(/^[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*$/),
    params: ParamsSlot,
    /** Groups this request's changes with others for undo (one agent session, one bulk action). */
    batchId: BatchID.optional(),
  }),
);

export const ResponseEnvelope = named(
  "ResponseEnvelope",
  z.discriminatedUnion("status", [
    named("ResponseOk", z.object({ status: z.literal("ok"), id: RequestID, result: ResultSlot })),
    named(
      "ResponseError",
      z.object({
        status: z.literal("error"),
        /** Null only when the request could not be read far enough to find its id. */
        id: RequestID.nullable(),
        error: ApiError,
      }),
    ),
  ]),
);

/** Concrete envelopes for one command, for validating whole messages at runtime. */
export function requestFor<P extends z.ZodType>(params: P) {
  return RequestEnvelope.extend({ params });
}
export function responseFor<R extends z.ZodType>(result: R) {
  return z.discriminatedUnion("status", [
    z.object({ status: z.literal("ok"), id: RequestID, result }),
    z.object({ status: z.literal("error"), id: RequestID.nullable(), error: ApiError }),
  ]);
}
