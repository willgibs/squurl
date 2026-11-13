import { z } from "zod";
import { named } from "./registry.ts";

/** Crockford base32 ULID body: 26 characters, first one 0-7 so the value fits in 128 bits. */
const ULID_BODY = "[0-7][0-9A-HJKMNP-TV-Z]{25}";

/**
 * A prefixed ULID id such as `itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E`.
 * Each id is its own branded type in TypeScript and its own wrapper struct in Swift,
 * so an ItemId can never be passed where a CollectionId is expected.
 */
// `.brand<Name>()` on a still-generic Name is an unresolved conditional type, and passing it through
// named() widened it to `unknown` (zod-parity.gen.ts caught that). The cast states the resolved type.
function prefixedId<const Name extends string>(name: Name, prefix: string): z.ZodType<string & z.$brand<Name>, string> {
  const schema = z
    .string()
    .regex(new RegExp(`^${prefix}_${ULID_BODY}$`))
    .brand<Name>() as unknown as z.ZodType<string & z.$brand<Name>, string>;
  return named(name, schema, {
    "x-id-prefix": prefix,
    description: `Prefixed ULID, "${prefix}_" + 26 Crockford base32 characters.`,
  });
}

export const ItemId = prefixedId("ItemId", "itm");
export const CollectionId = prefixedId("CollectionId", "col");
export const TagId = prefixedId("TagId", "tag");
export const CanvasId = prefixedId("CanvasId", "cnv");
export const CanvasNodeId = prefixedId("CanvasNodeId", "nod");
export const QueryId = prefixedId("QueryId", "qry");
export const ClientId = prefixedId("ClientId", "cli");
export const RequestId = prefixedId("RequestId", "req");

/** UTC timestamp with exactly millisecond precision, e.g. 2026-11-13T09:30:00.000Z. One canonical spelling keeps round trips exact. */
export const Timestamp = named("Timestamp", z.iso.datetime({ precision: 3 }), {
  description: "UTC ISO 8601 timestamp with millisecond precision.",
});

/** Opaque pagination or change-feed cursor. Clients never parse it. */
export const Cursor = named("Cursor", z.string().min(1).max(512));

export const HexColor = named("HexColor", z.string().regex(/^#[0-9a-f]{6}$/), {
  description: "Lowercase #rrggbb.",
});

/** Lowercase slug naming an external system, e.g. "raindrop" or "chrome-bookmarks". */
export const SystemSlug = named("SystemSlug", z.string().regex(/^[a-z][a-z0-9-]{0,31}$/));

export const ExternalRef = named(
  "ExternalRef",
  z.object({
    system: SystemSlug,
    externalId: z.string().min(1).max(256),
  }),
  { description: "Identifies the same thing in another system so imports are idempotent." },
);

export const Scope = named("Scope", z.enum(["read", "add", "organize", "canvas", "settings", "destroy"]));

/** Arbitrary JSON, for open-ended details. Use sparingly: it has no shape on either side. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export const JsonValue: z.ZodType<JsonValue> = named(
  "JsonValue",
  z.lazy(() =>
    z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(JsonValue), z.record(z.string(), JsonValue)]),
  ),
);

export const Rect = named(
  "Rect",
  z.object({ x: z.number(), y: z.number(), w: z.number().nonnegative(), h: z.number().nonnegative() }),
);
