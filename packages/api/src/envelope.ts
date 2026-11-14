// The wire envelope shared by every transport (bridge, socket, stdio, native messaging).
import { z } from "zod";
import { BatchID, JsonValue } from "./primitives.ts";
import { named } from "./registry.ts";

/**
 * The largest encoded request envelope (UTF-8 JSON) any transport carries: 32 MiB. A larger
 * request fails with INVALID and one issue at `$`. Send bulk byte adds in several calls.
 */
export const MAX_REQUEST_BYTES = 32 * 1024 * 1024;

/** UTF-8 length of a string, without encoding it. */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      n += 4; // a surrogate pair is one 4-byte code point
      i++;
    } else n += 3;
  }
  return n;
}

/** The INVALID error for a request envelope (already encoded as JSON) over the limit, or null. */
export function requestTooLarge(json: string): z.infer<typeof ApiError> | null {
  // Each UTF-16 unit is at most 3 bytes, so short strings need no counting.
  if (json.length * 3 <= MAX_REQUEST_BYTES) return null;
  const bytes = utf8Length(json);
  if (bytes <= MAX_REQUEST_BYTES) return null;
  const message = `the request is ${bytes} bytes; the limit is ${MAX_REQUEST_BYTES} (send bulk adds in several calls)`;
  return { code: "INVALID", message, issues: [{ path: "$", message }] };
}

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
  ]),
  {
    description:
      "INVALID: params failed validation (see issues). UNKNOWN_COMMAND: no such command. NOT_FOUND: a record named by id does not exist. CONFLICT: the change cannot apply to the current state (see details.reason). SCOPE_DENIED: the client may not do this: it lacks a scope the call needs, or details.reason says why (not_own_activity, force_not_allowed, command_not_allowed). ACCESS_DENIED: the app-level service refuses the client itself; details.reason is not_paired, paused (retryable), revoked, denied or agents_off. CURSOR_EXPIRED: the cursor cannot be honoured; start again without one. LIBRARY_LOCKED: the library is busy (migrating, restoring) or open elsewhere; retry. APP_NOT_RUNNING: Squurl is not open; raised by transports. INTERNAL: a bug.",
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
    /** True when the same request may succeed later unchanged (LIBRARY_LOCKED, APP_NOT_RUNNING). */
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
