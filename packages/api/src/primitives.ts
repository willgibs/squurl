import { z } from "zod";
import { named } from "./registry.ts";

/** Crockford base32 ULID body: 26 characters, the first 0-7 so the value fits in 128 bits. */
const ULID_BODY = "[0-7][0-9A-HJKMNP-TV-Z]{25}";

/**
 * A prefixed ULID id such as `itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E`. Each id is its own branded type in
 * TypeScript and reuses the hand-written id struct of the same name in Swift (SquurlModels).
 */
// `.brand<Name>()` on a still-generic Name widens to `unknown` through a helper; the cast states
// the resolved type (zod-parity.gen.ts catches a regression).
function prefixedId<const Name extends string>(
  name: Name,
  prefix: string,
  what: string,
): z.ZodType<string & z.$brand<Name>, string> {
  const schema = z
    .string()
    .regex(new RegExp(`^${prefix}_${ULID_BODY}$`))
    .brand<Name>() as unknown as z.ZodType<string & z.$brand<Name>, string>;
  return named(name, schema, {
    "x-id-prefix": prefix,
    description: `${what}: "${prefix}_" and a 26-character ULID.`,
  });
}

export const ItemID = prefixedId("ItemID", "itm", "A saved item");
export const CollectionID = prefixedId("CollectionID", "col", "A collection");
export const TagID = prefixedId("TagID", "tag", "A tag");
export const ClientID = prefixedId("ClientID", "cli", "A client of the core");
export const ActivityID = prefixedId("ActivityID", "act", "One entry in the activity log");
export const BatchID = prefixedId("BatchID", "bat", "A group of activities that undo together");
export const LibraryID = prefixedId("LibraryID", "lib", "A library");

/** UTC timestamp with exactly millisecond precision, such as 2026-11-13T09:30:00.000Z. */
export const Timestamp = named("Timestamp", z.iso.datetime({ precision: 3 }), {
  description: "UTC timestamp, exactly yyyy-MM-ddTHH:mm:ss.SSSZ.",
});

/** Opaque page cursor. Clients never parse it. */
export const Cursor = named("Cursor", z.string().min(1).max(1024), {
  description: "Opaque page cursor. Pass it back unchanged; never parse it.",
});

export const HexColor = named("HexColor", z.string().regex(/^#[0-9a-f]{6}$/), {
  description: "Lowercase #rrggbb.",
});

/** Lowercase slug naming an external system, such as "raindrop" or "chrome-bookmarks". */
export const SystemSlug = named("SystemSlug", z.string().regex(/^[a-z][a-z0-9-]{0,31}$/), {
  description: "Lowercase name of an external system, such as raindrop or chrome-bookmarks.",
});

export const Scope = named(
  "Scope",
  z.enum(["read", "add", "organize", "canvas", "settings", "destroy"]),
  {
    description:
      "What a client may do. Agents never get settings or destroy (docs/adr/0005-agent-consent-model.md).",
  },
);

export const ClientKind = named(
  "ClientKind",
  z.enum(["app", "agent", "extension", "cli", "phone"]),
);

/** Arbitrary JSON, for open-ended details. It has no shape on either side, so use it sparingly. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };
export const JsonValue: z.ZodType<JsonValue> = named(
  "JsonValue",
  z.lazy(() =>
    z.union([
      z.string(),
      z.number(),
      z.boolean(),
      z.null(),
      z.array(JsonValue),
      z.record(z.string(), JsonValue),
    ]),
  ),
);

/** Ids in one request: at most this many, so a single call stays well under a frame of work. */
export const MAX_IDS = 5000;
