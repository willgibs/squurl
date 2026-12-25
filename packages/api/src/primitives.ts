import { z } from "zod";
import { named } from "./registry.ts";

/** Crockford base32 ULID body: 26 characters, the first 0-7 so the value fits in 128 bits. */
const ULID_BODY = "[0-7][0-9A-HJKMNP-TV-Z]{25}";

/**
 * A prefixed ULID id such as `itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E`. Each id is its own branded type in
 * TypeScript; in Swift it reuses the hand-written id struct of the same name (SquurlModels), or
 * `just gen` makes one inside `API` for an id not written there (HAND_WRITTEN_IDS).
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
export const BoardID = prefixedId("BoardID", "brd", "A board");
export const NodeID = prefixedId("NodeID", "nod", "A thing on a board");
export const DetailID = prefixedId("DetailID", "det", "A detail of an item's picture");
export const SearchID = prefixedId("SearchID", "sch", "A kept search");
export const ClientID = prefixedId("ClientID", "cli", "A client of the core");
export const ActivityID = prefixedId("ActivityID", "act", "One entry in the activity log");
export const BatchID = prefixedId("BatchID", "bat", "A group of activities that undo together");
export const LibraryID = prefixedId("LibraryID", "lib", "A library");
export const WatchedFolderID = prefixedId("WatchedFolderID", "wf", "A folder Squurl watches");
export const MoveID = prefixedId("MoveID", "mov", "Folders being brought in");
export const EarlierID = prefixedId(
  "EarlierID",
  "ear",
  "A library Squurl remembers beside its own",
);
export const RelocationID = prefixedId("RelocationID", "rel", "The library on its way elsewhere");

/** UTC timestamp with exactly millisecond precision, such as 2026-11-13T09:30:00.000Z. */
export const Timestamp = named("Timestamp", z.iso.datetime({ precision: 3 }), {
  description: "UTC timestamp, exactly yyyy-MM-ddTHH:mm:ss.SSSZ.",
});

/** Opaque page cursor. Clients never parse it. */
export const Cursor = named("Cursor", z.string().min(1).max(1024), {
  description: "Opaque page cursor. Pass it back unchanged; never parse it.",
});

/**
 * An http or https URL with a host, at most 4096 characters. Used for every URL the core fetches
 * (url inputs) and every URL a client renders as a link (sourceUrl), so neither can be file:,
 * javascript:, data: or squurl-media:. The pattern is the portable rule (JSON Schema and Swift
 * check it): no space, control character (C0, DEL, C1 with NEL) or line separator anywhere, and no
 * backslash in the host, which URL parsers read differently (WHATWG as "/"), so
 * "https://a.test/x\n" is refused, not trimmed. The URL must also parse, and a core must parse it
 * too (see README, "Inputs the core reads"). Not `z.url()`: it trims the input before checking,
 * so a leading or trailing line break would pass here and fail in Swift.
 */
export const HttpUrl = named(
  "HttpUrl",
  z
    .string()
    .regex(
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters, space and line breaks end a URL.
      /^https?:\/\/[^/?#\\\x00-\x20\x7f-\x9f\u2028\u2029]+([/?#][^\x00-\x20\x7f-\x9f\u2028\u2029]*)?$/,
    )
    .max(4096)
    .refine(parsesAsHttpUrl, { message: "Invalid URL" }),
  { description: "An http or https URL with a host." },
);

/** Whether the URL parser accepts `s` as an http or https URL, as given (untrimmed). */
function parsesAsHttpUrl(s: string): boolean {
  try {
    const { protocol } = new URL(s);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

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
  {
    description:
      "app: the Squurl window. agent: an agent app over MCP. extension: the browser extension. cli: the command line. phone: a capture source that only adds, the iPhone or a folder Squurl watches; its record's setup (iphone or watch_folder) says which.",
  },
);

/**
 * The scopes each kind of client can hold (docs/protocols/socket.md, "Scopes per client kind").
 * Scopes outside a kind's list are dropped wherever scopes are granted. Only the app can hold
 * settings, so every settings command is app only.
 */
export const GRANTABLE_SCOPES = {
  app: ["read", "add", "organize", "canvas", "settings", "destroy"],
  agent: ["read", "add", "organize", "canvas"],
  cli: ["read", "add", "organize", "canvas"],
  extension: ["read", "add"],
  phone: ["add"],
} as const satisfies Record<z.infer<typeof ClientKind>, readonly z.infer<typeof Scope>[]>;

/**
 * Which layer answers a command. `core`: the per-library core (every library command). `service`:
 * the app-level service in front of it (the client registry and pairing, the Inbox), which exists
 * only where the app runs; `squurl rpc --stdio` has the core layer alone.
 */
export const CommandLayer = named("CommandLayer", z.enum(["core", "service"]), {
  description:
    "core: the per-library core. service: the app-level service (clients, Inbox), app only.",
});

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
