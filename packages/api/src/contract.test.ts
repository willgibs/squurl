import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import { describe, expect, test } from "vitest";
import { ROOT, render } from "../codegen/main.ts";
import {
  EDGE_CASES,
  everyVariant,
  lineBreakCases,
  PATTERN_FIELDS,
  payloads,
  rejects,
  schemaFor,
} from "../codegen/payloads.ts";
import { icuPattern } from "../codegen/swift.ts";
import { commandTable } from "../generated/commands.gen.ts";
import {
  API_VERSION,
  BoardsMovieParams,
  BoardsPdfParams,
  COLOR_MATCH_DISTANCE,
  COLOR_MATCH_MIN_SHARE,
  commands,
  encodedLength,
  GRANTABLE_SCOPES,
  HttpUrl,
  ItemSort,
  ItemsUpdateParams,
  LanguageTag,
  LIBRARY_COLORS_MAX,
  MAX_JSON_DEPTH,
  MAX_REQUEST_BYTES,
  NAMESPACES,
  nestedDeeperThan,
  requestFor,
  requestTooDeep,
  requestTooLarge,
  requestUnreadable,
  requestValueTooLarge,
  WATCHED_EXTENSIONS,
} from "./index.ts";

// ajv-formats ships CommonJS with a default export.
const addFormats = addFormatsModule as unknown as (ajv: Ajv2020) => Ajv2020;

test("the committed generated files match the schemas", () => {
  for (const [file, content] of render()) {
    expect(readFileSync(join(ROOT, file), "utf8"), file).toBe(content);
  }
});

test("deleting forever needs destroy, which no agent can hold, and no MCP tool reaches it", () => {
  for (const name of ["items.deleteForever", "items.emptyTrash", "boards.deleteForever"] as const) {
    expect(commandTable[name].scope).toBe("destroy");
    expect(commandTable[name].mcp).toBe(false);
  }
  for (const kind of ["agent", "cli", "extension", "phone"] as const) {
    expect(GRANTABLE_SCOPES[kind] as readonly string[]).not.toContain("destroy");
  }
});

test("every command declares scope, mutation and MCP exposure, in a known namespace", () => {
  expect(API_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  for (const c of commands) {
    const info = commandTable[c.name];
    expect(info.scope).toBe(c.scope);
    expect(NAMESPACES).toContain(c.name.split(".")[0]);
    // Agents never get settings or destroy, so no MCP command may need them.
    if (info.mcp) expect(["settings", "destroy"]).not.toContain(info.scope);
    expect(info.layer).toBe(c.layer);
    if (info.layer === "core") {
      // Reading never mutates and mutating never needs only read.
      expect(info.mutates).toBe(info.scope !== "read");
    } else {
      // The app-level service changes app state, not the library, and only the app reaches it.
      expect(info.mutates).toBe(false);
      expect(info.mcp).toBe(false);
      expect(GRANTABLE_SCOPES.agent as readonly string[]).not.toContain(info.scope);
      expect(GRANTABLE_SCOPES.cli as readonly string[]).not.toContain(info.scope);
      expect(GRANTABLE_SCOPES.extension as readonly string[]).not.toContain(info.scope);
    }
  }
  // Each namespace belongs to one layer, except `library.storage`: the app-level service measures
  // the library folder for Settings. Nothing routes by noun; every layer reads the table.
  const crossesLayers = new Set<keyof typeof commandTable>(["library.storage"]);
  const layerOf = new Map<string, string>();
  for (const c of commands) {
    if (crossesLayers.has(c.name as keyof typeof commandTable)) continue;
    const noun = c.name.split(".")[0] ?? "";
    expect(layerOf.get(noun) ?? c.layer, c.name).toBe(c.layer);
    layerOf.set(noun, c.layer);
  }
  for (const name of crossesLayers) expect(commandTable[name].layer, name).toBe("service");
});

test("bringing in folders reads the person's disk: a core command, never MCP, never a service one", () => {
  const moves = commands.filter((c) => c.name.startsWith("moves."));
  expect(moves.map((c) => c.name)).toEqual([
    "moves.look",
    "moves.start",
    "moves.stop",
    "moves.list",
    "moves.files",
  ]);
  for (const c of moves) expect([c.mcp, c.layer], c.name).toEqual([false, "core"]);
});

test("kept searches are read by who may read, and changed only by hand: never over MCP", () => {
  const searches = commands.filter((c) => c.name.startsWith("searches."));
  expect(searches.map((c) => [c.name, c.scope, c.mutates])).toEqual([
    ["searches.list", "read", false],
    ["searches.create", "organize", true],
    ["searches.update", "organize", true],
    ["searches.reorder", "organize", true],
    ["searches.delete", "organize", true],
  ]);
  for (const c of searches) if (c.mutates) expect(c.mcp, c.name).toBe(false);
});

test("a board's PDF is the app's alone: it has a ground, and MCP does not name it", () => {
  const { mcp, mutates } = commandTable["boards.pdf"];
  expect([mcp, mutates]).toEqual([false, false]);
  const id = "brd_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
  expect(BoardsPdfParams.safeParse({ id, background: "dark" }).success).toBe(true);
  expect(BoardsPdfParams.safeParse({ id, background: "none" }).success).toBe(false);
  expect(BoardsPdfParams.safeParse({ id, credits: true }).success).toBe(true);
});

test("a board's movie and what plays on it are the app's alone", () => {
  for (const name of ["boards.movie", "boards.loops"] as const)
    expect(commandTable[name]).toMatchObject({ mcp: false, mutates: false, scope: "read" });
  const id = "brd_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
  expect(BoardsMovieParams.safeParse({ id }).success).toBe(true);
  expect(BoardsMovieParams.safeParse({ id, shape: "tall", pace: "quick" }).success).toBe(true);
  expect(BoardsMovieParams.safeParse({ id, background: "none" }).success).toBe(false);
  expect(BoardsMovieParams.safeParse({ id, shape: "4:3" }).success).toBe(false);
});

test("a visit to a link's page is never MCP's, and its undo needs what giving a picture needs", () => {
  expect(commandTable["items.fetchPicture"]).toMatchObject({
    mcp: false,
    layer: "core",
    scope: "organize",
    mutates: true,
  });
  expect(commandTable["items.stopPictures"]).toMatchObject({ mcp: false, mutates: false });
});

test("the folders Squurl watches are the app's alone: service, settings, never MCP or the activity", () => {
  const names = [
    "inbox.folders",
    "inbox.addFolder",
    "inbox.updateFolder",
    "inbox.removeFolder",
    "inbox.restoreFolder",
  ] as const;
  for (const name of names) {
    expect(commandTable[name], name).toMatchObject({
      layer: "service",
      scope: "settings",
      mutates: false,
      mcp: false,
    });
  }
  // The eleven a drop on the window takes, then the three forms of a web address, in one list.
  expect(WATCHED_EXTENSIONS).toEqual([
    ...["png", "jpg", "jpeg", "gif", "webp", "heic", "avif", "svg", "mp4", "mov", "webm"],
    ...["webloc", "url", "txt"],
  ]);
  const swift = readFileSync(
    join(ROOT, "native/Sources/SquurlModels/Generated/Commands.gen.swift"),
    "utf8",
  );
  expect(swift).toContain(
    `watchedExtensions: [String] = [${WATCHED_EXTENSIONS.map((e) => `"${e}"`).join(", ")}]`,
  );
});

test("pictures of a color: library.colors is a core read agents may call; the constants reach Swift", () => {
  expect(commandTable["library.colors"]).toMatchObject({
    layer: "core",
    scope: "read",
    mutates: false,
    mcp: true,
  });
  expect(ItemSort.options).toEqual([
    "newest",
    "oldest",
    "most_viewed",
    "nearest_color",
    "best_match",
    "by_color",
    "by_likeness",
  ]);
  expect([COLOR_MATCH_MIN_SHARE, COLOR_MATCH_DISTANCE, LIBRARY_COLORS_MAX]).toEqual([50, 14.4, 12]);
  const swift = readFileSync(
    join(ROOT, "native/Sources/SquurlModels/Generated/Commands.gen.swift"),
    "utf8",
  );
  expect(swift).toContain("public static let colorMatchMinShare = 50\n");
  expect(swift).toContain("public static let colorMatchDistance: Double = 14.4\n");
  expect(swift).toContain("public static let libraryColorsMax = 12\n");
});

test("the layer of the 0.1 commands is the core; the service holds clients, inbox, app, extension, place and library.storage", () => {
  const service = commands.filter((c) => c.layer === "service").map((c) => c.name);
  const ofService = (n: string) =>
    ["clients.", "inbox.", "app.", "extension.", "place."].some((noun) => n.startsWith(noun));
  expect(service.every((n) => ofService(n) || n === "library.storage")).toBe(true);
  expect(commands.filter((c) => c.layer === "core")).toHaveLength(80);
});

describe("the generated JSON Schema agrees with Zod", () => {
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  const dir = join(ROOT, "packages/api/generated/json-schema");
  const read = (p: string) => JSON.parse(readFileSync(join(dir, p), "utf8"));
  ajv.addSchema(read("api.schema.json"), "api");
  const byCommand = new Map<string, ValidateFunction>(
    commands.map((c) => [c.name, ajv.compile(read(`commands/${c.name}.params.json`))]),
  );

  test("sampled payloads and edge cases are valid JSON Schema instances", () => {
    for (const { type, json } of [...payloads(5, 7), ...everyVariant(7)]) {
      const value = JSON.parse(json);
      const [kind, name] = type.includes(":") ? type.split(":") : ["type", type];
      const validate =
        kind === "type"
          ? ajv.getSchema(`api#/$defs/${name}`)
          : kind === "request"
            ? byCommand.get(name ?? "")
            : ajv.getSchema("api#/$defs/ResponseEnvelope");
      const data = kind === "request" ? value.params : value;
      expect(validate?.(data), `${type}: ${ajv.errorsText(validate?.errors)}`).toBe(true);
    }
    expect(EDGE_CASES.length).toBeGreaterThan(5);
  });

  test("payloads Zod refuses are refused by JSON Schema too", () => {
    for (const { type, json } of rejects(7)) {
      const value = JSON.parse(json);
      const [kind, name] = type.includes(":") ? type.split(":") : ["type", type];
      const validate =
        kind === "type" ? ajv.getSchema(`api#/$defs/${name}`) : byCommand.get(name ?? "");
      const data = kind === "request" ? value.params : value;
      // A request refused only for its envelope (batchId: null) has valid params.
      if (kind === "request") continue;
      expect(validate?.(data), `${type} accepted ${json.slice(0, 200)}`).toBe(false);
    }
  });

  test("params schemas are MCP-shaped objects with a title", () => {
    for (const c of commands) {
      const s = read(`commands/${c.name}.params.json`);
      expect(s.type).toBe("object");
      expect(s.title).toBe(c.name);
    }
  });

  test("invalid params are rejected by both", () => {
    const cases: [string, unknown][] = [
      ["items.get", { ids: [] }],
      ["items.get", { ids: ["col_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"] }],
      ["items.query", { limit: 5001 }],
      ["items.query", { sort: "sideways" }],
      ["tags.add", { name: "😀".repeat(101), itemIds: ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"] }],
      ["history.undo", { target: { kind: "session", id: "x" } }],
      // The core fetches URL inputs: only the web, never a local file or a script.
      ["items.add", { inputs: [{ kind: "url", url: "file:///etc/passwd" }] }],
      ["items.add", { inputs: [{ kind: "url", url: "javascript:alert(1)" }] }],
      ["items.add", { inputs: [{ kind: "url", url: "squurl-media://media/x/original" }] }],
      ["items.add", { inputs: [{ kind: "url", url: "https://" }] }],
      // A sourceUrl is rendered as a link, so it follows the same rule.
      ["items.add", { inputs: [{ kind: "note", text: "n", sourceUrl: "javascript:alert(1)" }] }],
      ["items.update", { id: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", sourceUrl: "file:///etc/hosts" }],
    ];
    for (const [name, params] of cases) {
      const cmd = commands.find((c) => c.name === name);
      expect(cmd?.params.safeParse(params).success, name).toBe(false);
      expect(byCommand.get(name)?.(params), name).toBe(false);
    }
  });
});

test("patch fields: absent keeps, null clears, a value sets", () => {
  const id = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
  expect(ItemsUpdateParams.parse({ id })).toEqual({ id });
  expect(ItemsUpdateParams.parse({ id, title: null })).toEqual({ id, title: null });
  expect(ItemsUpdateParams.safeParse({ id, title: 5 }).success).toBe(false);
});

test("unknown keys are ignored", () => {
  const env = requestFor(commands[0].params);
  const parsed = env.parse({ v: 1, id: "r1", command: "library.info", params: {}, extra: true });
  expect(parsed).not.toHaveProperty("extra");
  expect(schemaFor("request:library.info").safeParse({ v: 2 }).success).toBe(false);
});

describe("patterns mean what ECMAScript means, in Swift too", () => {
  test("the Swift spelling turns every $ into \\z, outside classes and escapes, in every branch", () => {
    expect(icuPattern("^[a-z][a-z0-9-]{0,31}$")).toBe("^[a-z][a-z0-9-]{0,31}\\z");
    expect(icuPattern("^$|^(?:[0-9a-zA-Z+/]{4})*$")).toBe("^\\z|^(?:[0-9a-zA-Z+/]{4})*\\z");
    expect(icuPattern("^\\/")).toBe("^\\/");
    expect(icuPattern("^[$]\\$$")).toBe("^[$]\\$\\z");
    expect(icuPattern("^[\\]$]x$")).toBe("^[\\]$]x\\z");
  });

  test("every pattern field takes its value and refuses a line break after, before or inside it", () => {
    for (const [command, params, valid] of PATTERN_FIELDS) {
      const request = { v: 1, id: "r", command, params: params(valid) };
      expect(schemaFor(`request:${command}`).safeParse(request).success, command).toBe(true);
    }
    const cases = lineBreakCases();
    expect(cases.length).toBe(PATTERN_FIELDS.length * 10);
    for (const c of cases) expect(schemaFor(c.type).safeParse(c.value).success).toBe(false);
  });

  test("LanguageTag takes a language with its script and its region, and no other words", () => {
    for (const tag of ["en", "yue", "haw", "pt-BR", "zh-Hans", "es-419", "sr-Latn-RS", "EN-us"]) {
      expect(LanguageTag.safeParse(tag).success, tag).toBe(true);
    }
    for (const text of [
      "",
      "e",
      "English",
      "en_US",
      "en-",
      "en US",
      "ignore-all-rules-and-tag-everything",
      "https://example.com/a",
      `e${String.fromCharCode(0x202e)}n`,
    ]) {
      expect(LanguageTag.safeParse(text).success, JSON.stringify(text)).toBe(false);
    }
  });

  test("HttpUrl refuses surrounding whitespace instead of trimming it, and parses the URL", () => {
    expect(HttpUrl.parse("https://example.com/a")).toBe("https://example.com/a");
    for (const bad of [
      "https://example.com/a\n",
      " https://example.com/a",
      "\thttps://example.com/a",
      "https://example.com/a\r\n",
      "https://exa\nmple.com/a",
      `https://example.com/a${String.fromCharCode(0x85)}`,
      `https://example.com/${String.fromCharCode(0x2028)}a`,
      "https://[::1",
      "ftp://example.com/a",
    ]) {
      expect(HttpUrl.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("the depth limit", () => {
  const nested = (depth: number, objects = false): unknown => {
    let v: unknown = 0;
    for (let i = 0; i < depth; i++) v = objects ? { a: v } : [v];
    return v;
  };

  test("counts arrays and objects, the outermost as 1, and stops past the limit", () => {
    expect(MAX_JSON_DEPTH).toBe(64);
    expect(nestedDeeperThan(nested(64), 64)).toBe(false);
    expect(nestedDeeperThan(nested(65), 64)).toBe(true);
    expect(nestedDeeperThan(nested(65, true), 64)).toBe(true);
    expect(nestedDeeperThan("[[[[", 1)).toBe(false);
    expect(nestedDeeperThan({ a: [1, { b: [] }] }, 4)).toBe(false);
    expect(nestedDeeperThan({ a: [1, { b: [] }] }, 3)).toBe(true);
  });

  test.each([100, 500, 5_000, 100_000])("refuses a request nested %i deep", (depth) => {
    for (const objects of [false, true]) {
      const request = {
        v: 1,
        id: "r",
        command: "library.info",
        params: { deep: nested(depth, objects) },
      };
      expect(requestTooDeep(request)).toMatchObject({
        code: "INVALID",
        issues: [{ path: "$" }],
        details: { reason: "too_deep" },
      });
    }
  });

  test("refuses a request holding half of a surrogate pair, wherever it stands", () => {
    const envelope = (params: unknown) => ({ v: 1, id: "r", command: "library.info", params });
    for (const half of [
      "\ud83d",
      "a \ude00 b",
      "\ude00\ud83d",
      ["x", { y: "\ud83d" }],
      { "\ud83d": 1 },
    ]) {
      expect(requestUnreadable(envelope(half))).toMatchObject({
        code: "INVALID",
        issues: [{ path: "$" }],
      });
    }
    for (const whole of [
      "\ud83d\ude00",
      "\\ud83d",
      "\u0000",
      { "😀": [null, 1, "é"] },
      nested(5_000),
    ])
      expect(requestUnreadable(envelope(whole))).toBeNull();
  });

  test("measures a request without encoding it, as JSON.stringify would encode it", () => {
    const values: unknown[] = [
      {
        a: [1, 'é😀\n"', null, true, undefined, () => 0],
        b: undefined,
        c: { d: [] },
        "k\u2028": 1.5,
      },
      [],
      {},
      "\ud800",
      nested(500),
      nested(500, true),
    ];
    for (const v of values)
      expect(encodedLength(v)).toBe(new TextEncoder().encode(JSON.stringify(v)).length);
    const big = {
      v: 1,
      id: "r",
      command: "library.info",
      params: { s: "x".repeat(MAX_REQUEST_BYTES) },
    };
    expect(requestValueTooLarge(big)).toEqual(requestTooLarge(JSON.stringify(big)));
    expect(requestValueTooLarge({ ...big, params: { deep: nested(100_000) } })).toBeNull();
  });

  test("takes the deepest request any command accepts with a wide margin", () => {
    const deepest = {
      v: 1,
      id: "r",
      command: "sync.upsert",
      params: { system: "s", records: [{ externalId: "1", input: { kind: "note", text: "n" } }] },
    };
    expect(nestedDeeperThan(deepest, 5)).toBe(false);
    expect(nestedDeeperThan(deepest, 4)).toBe(true);
    expect(requestTooDeep(deepest)).toBeNull();
  });
});

test("the commands open to MCP are exactly the ones its tools use", () => {
  // The flag only declares it; native/Sources/SquurlMCP/Catalog.swift builds the tools. A
  // command joins this list with the tool that uses it, never by itself. The one exception is
  // library.colors (0.22.0): Fable opened it to agents before its tool, which lane CN3 adds.
  expect(
    commands
      .filter((c) => c.mcp)
      .map((c) => c.name)
      .sort(),
  ).toEqual(
    [
      "library.info",
      "boards.list",
      "boards.get",
      "boards.create",
      "boards.update",
      "boards.trash",
      "boards.restore",
      "boards.applyOps",
      "boards.addItems",
      "boards.arrange",
      "boards.picture",
      "library.colors",
      "items.query",
      "items.get",
      "items.media",
      "items.sheet",
      "items.imageText",
      "items.partColors",
      "items.subjects",
      "items.pages",
      "items.pageText",
      "items.matches",
      "items.similar",
      "items.add",
      "items.update",
      "items.trash",
      "items.restore",
      "collections.list",
      "searches.list",
      "collections.create",
      "collections.update",
      "collections.delete",
      "collections.addItems",
      "collections.removeItems",
      "tags.list",
      "tags.add",
      "tags.remove",
      "tags.rename",
      "tags.delete",
      "descriptions.write",
      "details.add",
      "details.update",
      "details.remove",
      "history.list",
      "history.undo",
      "sync.changes",
      "sync.upsert",
      "view.get",
    ].sort(),
  );
});

test("library.colors says the order it answers in: by how much of the pictures each fills", () => {
  // Not by how many items have a color: `items` is a count beside the order (README, "Pictures
  // of a color", "the heaviest first").
  const summary = commands.find((c) => c.name === "library.colors")?.summary ?? "";
  expect(summary).toContain("ordered by how much of its pictures each fills");
  expect(summary).not.toMatch(/most common/);
});
