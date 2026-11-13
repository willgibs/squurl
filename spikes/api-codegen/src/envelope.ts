// The wire envelope shared by every transport (bridge, socket, stdio, native messaging).
import { z } from "zod";
import { named } from "./registry.ts";
import { ClientId, JsonValue, RequestId, Timestamp } from "./primitives.ts";
import { Event } from "./events.ts";

/** Generic slots. Generators turn these into type parameters (`RequestEnvelope<Params>`). */
export const ParamsSlot = named("Params", z.unknown(), { "x-generic": "Params" });
export const ResultSlot = named("Result", z.unknown(), { "x-generic": "Result" });

export const ErrorCode = named(
  "ErrorCode",
  z.enum([
    "invalid_params",
    "unknown_command",
    "not_found",
    "forbidden_scope",
    "conflict",
    "stale_revision",
    "unavailable",
    "internal",
  ]),
);

export const ApiError = named(
  "ApiError",
  z.object({
    code: ErrorCode,
    message: z.string().max(2000),
    retryable: z.boolean(),
    details: z.record(z.string(), JsonValue).optional(),
  }),
);

export const RequestEnvelope = named(
  "RequestEnvelope",
  z.object({
    v: z.literal(1),
    id: RequestId,
    command: z.string().regex(/^[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*$/),
    params: ParamsSlot,
    client: ClientId.optional(),
  }),
);

export const ResponseEnvelope = named(
  "ResponseEnvelope",
  z.discriminatedUnion("status", [
    named("ResponseOk", z.object({ status: z.literal("ok"), id: RequestId, result: ResultSlot })),
    named("ResponseError", z.object({ status: z.literal("error"), id: RequestId, error: ApiError })),
  ]),
);

export const EventEnvelope = named(
  "EventEnvelope",
  z.object({
    seq: z.int().nonnegative(),
    at: Timestamp,
    event: Event,
  }),
);

/** Concrete envelopes for one command, used for runtime validation of whole messages. */
export function requestFor<P extends z.ZodType>(params: P) {
  return RequestEnvelope.extend({ params });
}
export function responseFor<R extends z.ZodType>(result: R) {
  return z.discriminatedUnion("status", [
    z.object({ status: z.literal("ok"), id: RequestId, result }),
    z.object({ status: z.literal("error"), id: RequestId, error: ApiError }),
  ]);
}
