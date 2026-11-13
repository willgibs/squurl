# Spike: Core API code generation

Date: 2026-11-13. Code: `spikes/api-codegen/` (standalone, throwaway). Branch `lane/spike/api-codegen`.

**Question.** Can Zod schemas be the single source of truth for the Core API, generating TypeScript types,
JSON Schema (for MCP tool inputs and validation) and Swift `Codable` types, with exact round trips?

**Answer.** Yes. Use **Zod 4 (4.6.7)** for the schemas and **write our own small generator** that reads
Zod's JSON Schema output. It is about 750 lines of TypeScript plus a 280-line Swift runtime file. The two
existing generators we tried both failed on things this API needs (unions, nullable fields, tuples, distinct
id types, generics). A property test pushed thousands of random valid payloads through Swift and back with
zero differences, and 36 invalid or edge-case payloads get the same verdict from Zod, the JSON Schema and
Swift, apart from one documented leniency (Swift accepts an explicit `null` on an optional field).

## 1. What was built

```
spikes/api-codegen/
  src/                  Zod schemas (the source of truth)
    registry.ts         named(): registers a schema under its type name; nameOf()
    primitives.ts       prefixed ULID ids, Timestamp, Cursor, HexColor, ExternalRef, Scope, JsonValue, Rect
    envelope.ts         RequestEnvelope<Params>, ResponseEnvelope<Result>, ApiError, EventEnvelope
    items.ts            items.query, items.get, items.add (+ Item)
    collections.ts      collections.addItems (+ Collection, Tag)
    sync.ts             sync.changes (union of 7 change records)
    canvas.ts           canvas.applyOps (union of 6 ops; node union of 3 kinds)
    events.ts           Event union (7 kinds)
    commands.ts         the command table: name, params, result, scope, mutates, mcp
  gen/                  the generator
    bundle.ts           Zod -> JSON Schema (one bundle of all named types; one schema per command)
    ir.ts               JSON Schema -> small IR (id, timestamp, alias, enum, object, union, tuple, json, generic)
    swift.ts            IR -> Swift
    typescript.ts       IR -> TypeScript declarations and command table
    templates/APIRuntime.swift   fixed Swift support code, copied into the generated target
    main.ts             writes everything; --check is the drift check
    scale.ts            ~80-command compile-time experiment
  generated/            committed output
    json-schema/api.schema.json, json-schema/commands/<command>.{params,result}.json
    ts/types.gen.ts, ts/commands.gen.ts, ts/zod-parity.gen.ts
  swift/                SwiftPM package (Swift 6 language mode)
    Sources/SquurlAPI/  generated: APIRuntime.gen.swift, Models.gen.swift, Commands.gen.swift
    Sources/RoundTrip/  test harness (main.swift hand-written, Generated/Registry.gen.swift generated)
  test/                 all.ts (the one command), roundtrip.ts, invalid.ts, bench.ts, harness.ts
  eval/                 quicktype and swift-openapi-generator evaluation scripts
```

Commands (from `spikes/api-codegen/`, after `pnpm install`):

| Command | What it does |
|---|---|
| `pnpm gen` | Regenerate everything (about 15 to 30 ms) |
| `pnpm check:drift` | Fail if committed output differs from what the schemas generate. Pure Node: runs on Linux without Swift |
| `pnpm spike [n]` | Drift check, `tsc` (incl. Zod parity), Swift build with warnings as errors, round trip with n samples per type (default 100), invalid payloads |
| `tsx test/bench.ts` | Large realistic payloads timed in Zod and Swift |
| `tsx gen/scale.ts` | Generate and compile a ~80-command API |

## 2. Recommendation and evidence

**Recommendation: our own generator, reading Zod 4's JSON Schema output.**

- Zod 4 has JSON Schema built in (`z.toJSONSchema`), including a whole registry at once with cross-refs,
  so there is no `zod-to-json-schema` dependency. `zod-to-json-schema` is for Zod 3.
- The generator reads the **JSON Schema**, not Zod internals. JSON Schema is Zod's documented, stable output
  and is the same artifact MCP clients see, so Swift and MCP derive from one thing. A Zod upgrade that keeps
  its JSON Schema stable cannot break Swift generation.
- TypeScript types are generated as plain declarations, and `zod-parity.gen.ts` proves at compile time that
  each one is mutually assignable with `z.infer` of its schema. It caught a real bug (see section 6).

### Generators compared on the same JSON Schema bundle

| | Ours | quicktype 26.0.0 | swift-openapi-generator 1.14.4 |
|---|---|---|---|
| Discriminated unions | `enum` with associated values, switch on the discriminator, clear error naming the expected values | **Flattened** into one struct of optionals (`OutcomeElement` with `id?`, `reason?`, `error?`): any combination decodes | Correct `enum` with associated values (needs a `discriminator` we added) |
| Required nullable (`nextCursor: Cursor \| null`) | `Cursor?`, always encoded, must be present | `String?` | **Property dropped** ("Schema null is not supported") |
| Distinct id types | `struct ItemId: APIIdentifier`, prefix checked on decode | `String` | `typealias ItemId = String` |
| Tuples (`[id, w, h]`) | struct with unkeyed coding | `[[ItemsQueryResul]]` (array of Int-or-String enum) | **Rejects the document** (`items: false`) |
| Generic envelope | `RequestEnvelope<Params>` | n/a | Unsupported; slot skipped |
| Type names | the registered names | invented (`ItemsQueryResul`, `APIErro`, `KindElement`, `Filter`) | `Components.Schemas.X` |
| Validation (lengths, ranges, patterns) | generated `validate()` | none | none |
| Timestamps | `Date` via exact ms coder | `Date` via its own helper | `Date` via OpenAPIRuntime |
| Runtime dependency | none (Foundation) | none | `OpenAPIRuntime`; build plugin pulls Yams, swift-collections and more; first build about 80 s |
| TypeScript output | yes | **crashed** (stack overflow on recursive `JsonValue`) | n/a |
| Output size for the slice | ~1,750 lines | ~2,000 lines | ~4,300 lines |

quicktype is a JSON-sample tool and treats unions as "merge the shapes". swift-openapi-generator is good
at unions but is built for HTTP OpenAPI documents: no tuples, no nullable, no generics, a runtime
dependency, and the plan allows Swift dependencies on GRDB, Sparkle, argument-parser and collections only.
Neither gives distinct id types or validation. The own generator handles every construct in the slice in
about the same code size as the glue we would need around either tool.

## 3. Results

Full run of `pnpm spike 100` after the developer-loop change (7 commands, 90 named types): **all checks passed.**

| Check | Result |
|---|---|
| Drift check | No drift. Also run with an empty `PATH` (no Swift at all): passes |
| `tsc` (TypeScript 7.0.2) on schemas, generated types and the 45 Zod-parity assertions | Clean, about 1 s |
| Swift build, Swift 6 language mode, `-warnings-as-errors` | Clean: no Sendable or other diagnostics |
| Round trip | 4,500 random payloads (100 for each of 45 types: every standalone object, union and tuple, plus the request and response envelope of every command), 102 MB of JSON. Every one: Zod-valid in, Swift decode, Swift `validate()`, Swift encode, Zod-valid out, **deep-equal to the input**, and valid against the generated JSON Schema (ajv, draft 2020-12) |
| Invalid payloads | 36 cases, all as expected in Zod, the generated JSON Schema and Swift (table below) |

**The round trip is a real test.** Two deliberate bugs, each injected into the generated Swift, were caught
at once: rounding timestamps down instead of to nearest (dozens of 1 ms differences reported, with paths) and
a misspelled enum raw value (Swift rejected valid payloads). Random payloads come from `zod-schema-faker`
3.0.1, a separate implementation, so the test is not checking the generator against itself. It covers
optionals present and absent (about 50/50), `null` cursors, years 0000 to 9999 including many leap days,
doubles across the full range, the recursive `ItemFilter.anyOf`, `JsonValue`, tuples, every union variant
and dictionaries.

**Invalid payloads fail cleanly.** No crashes; Swift reports a path and a reason. Examples from the run:

| Case | Zod | Swift |
|---|---|---|
| Unknown union discriminator | `kind: Invalid discriminator value. Expected 'url' \| 'file' \| ...` | `decode: $.kind unknown kind "fax"; expected one of url, file, data, text` |
| Collection id where an item id belongs | `ids.0: Invalid string: must match pattern ...` | `decode: $.ids[0] expected itm_<ULID>, got "col_..."` |
| Variant missing a field | `dy: Invalid input: expected number, received undefined` | `decode: missing $.dy` |
| Timestamp without milliseconds, with an offset, or Feb 30 | `Invalid ISO datetime` | `decode: $.updatedAt expected yyyy-MM-ddTHH:mm:ss.SSSZ, got ...` |
| `pageSize: 5001` | `Too big: expected number to be <=5000` | `validate: $.pageSize: greater than 5000.0` |
| Integer beyond 2^53 | `Too big: expected int to be <=9007199254740991` | `validate: $.total: greater than 9007199254740991.0` |
| Bad rule inside a union inside an array | `ops.0.frame.w: Too small` | `validate: $.ops[0].frame.w: less than 0.0` |
| Tuple with 4 elements | `Too big: expected array to have <=3 items` | `decode: $ LayoutRow has more than 3 elements` |
| Required nullable field missing | rejected | `decode: missing $.nextCursor` |
| Envelope `v: 2` | `v: Invalid input: expected 1` | `validate: $.v: must be 1` |

Also covered: malformed JSON, wrong discriminator type, string where an int belongs, fractional int,
unknown enum and event values, uppercase hex, bad URL, bad base64, length limits with emoji and combining
marks, leap day 2000, a year-870 date (accepted by all three), unknown extra keys (accepted by all three) and
an explicit `null` on an optional field (rejected by Zod and JSON Schema, accepted by Swift: see section 6).

## 4. How to add a command

1. Define the types in the right `src/<area>.ts`. Every object, enum, union and tuple is wrapped in
   `named("TypeName", schema)`. The generator stops with a message naming the field if you inline one.
2. Name params and result `<Area><Verb>Params` and `<Area><Verb>Result`. Both must be objects (MCP needs
   `type: "object"` at the root).
3. Add one entry to `commands` in `src/commands.ts`: `name` (`area.verb`), `summary`, `params`, `result`,
   `scope`, `mutates`, `mcp`.
4. Run `pnpm gen`, then `pnpm spike`. Commit the schema change and the generated files together.
5. In Swift, implement the handler against `Commands.<AreaVerb>.Params` / `.Result`. The command table
   (`Commands.all`) carries name, scope, mutates and mcp for routing and scope checks.

The worked example is the second commit on this branch (`items.trash` plus `Item.trashedAt`). 22 hand-written
schema lines changed. Before regenerating, `pnpm check:drift` failed and named the 11 stale files. `pnpm gen`
took under a second and rewrote those 11 files (177 added lines, two thirds of them JSON Schema). `tsc` passed,
Swift rebuilt incrementally in about 4 s with no warnings, a hand-written handler sketch
(`swift/Sources/RoundTrip/HandlerSketch.swift`) compiled against `Commands.ItemsTrash`, and the full
`pnpm spike` passed. Adding an optional field keeps Swift callers compiling (the memberwise `init` gives it a
`nil` default); adding a required field breaks callers on purpose.

## 5. Conventions across the two languages

| Thing | Wire (JSON) | TypeScript | Swift |
|---|---|---|---|
| Command name | `noun.verb`, lowerCamel each side (`collections.addItems`) | key in `commands` | `Commands.CollectionsAddItems` |
| Type names | n/a | PascalCase, same as Swift | PascalCase, same as TS |
| Property names | lowerCamel | same | same (no `CodingKeys` needed); Swift keywords get backticks |
| Enum values | snake_case (`added_desc`) | string literal union + `XValues` array | `enum X: String`, case lowerCamel (`addedDesc`) |
| Union discriminator | a string literal field: `kind`, `type`, `op` or `status`; values snake_case, or dotted `noun.verb` for events and changes | union of interfaces, each with the literal | `enum` with one case per variant (`itemUpserted(ItemUpsertedChange)`); the variant struct omits the discriminator and the enum writes it |
| Variant type names | `<Thing><Kind>` (`AddUrlInput`, `CanvasMoveNodesOp`, `ItemsAddedEvent`) | interface | struct |
| Ids | `itm_` + 26-char Crockford ULID, first char 0-7 | `string & z.$brand<"ItemId">` | `struct ItemId: APIIdentifier`, prefix and alphabet checked on decode |
| Id prefixes | `itm col tag cnv nod qry cli req` (three letters) | | |
| Timestamps | `yyyy-MM-ddTHH:mm:ss.SSSZ` exactly (UTC, 3 digits) | `string` | `Date`; coded only by `APICoders` |
| Absent value | key omitted (`.optional()`) | `prop?: T` | `T?`, omitted when nil |
| Explicit null | only for a required, always-sent field (`.nullable()`), e.g. `nextCursor` | `T \| null` | `T?`, always written, key must be present |
| Integers | JSON number, within ±2^53-1 | `number` | `Int`, range checked by `validate()` |
| Compact rows | tuple `[id, width, height]` | labeled tuple | struct with named fields, array coding |
| Unknown keys | ignored by everyone (Zod strips, Swift skips, JSON Schema allows) | | |
| String length | counted in Unicode code points (Zod 4 and JSON Schema) | | `unicodeScalars.count`, not `count` or `utf16.count` |

The canvas feature is called `canvas` everywhere (`canvas.applyOps`, `CanvasNode`, `CanvasId`, prefix
`cnv_`). When the name is chosen, renaming is one file (`src/canvas.ts`), the command name and the id prefix;
the generators follow. Decide the id prefix before any library exists on disk, because prefixes are stored.

## 6. Limits hit and decisions they forced

1. **String length means code points.** Zod 4 counts Unicode code points (`"😀".repeat(500)` passes
   `max(500)`), as JSON Schema does. Swift `String.count` (graphemes) and `utf16.count` (JavaScript
   `.length`) both disagree. The Swift runtime uses `unicodeScalars.count`; an emoji test pins it.
2. **Timestamps need our own coder.** `ISO8601DateFormatter` switches to the Julian calendar before 1582
   (JavaScript's 0870-05-26 prints as 0870-05-22), and other spellings (no milliseconds, offsets) would not
   round-trip byte for byte. The wire format is exactly `yyyy-MM-ddTHH:mm:ss.SSSZ` (Zod
   `z.iso.datetime({ precision: 3 })`), and the runtime parses and prints it with integer arithmetic.
   Models use `Date`, so every transport must use `APICoders.decoder()` and `.encoder()`; a plain
   `JSONDecoder` would fail on the first timestamp. A wrapper type would remove that trap at some cost in
   ergonomics; I kept `Date`.
3. **Swift decoding is not validation.** Decoding enforces shape, required keys, enum values, union
   discriminators, id prefixes and timestamps. Lengths, ranges, counts, patterns and formats are checked by the
   generated `validate()`, which the core must call once, centrally, for every incoming request.
4. **Explicit `null` on an optional field.** Synthesized `Codable` treats it as absent; Zod and JSON Schema
   reject it. I left this lenient (it means the same thing). Making Swift strict would need hand-written
   decoding for every struct, which costs code size and compile time.
5. **Required nullable fields need explicit coding.** Synthesized `Codable` would omit `nil` and accept a
   missing key, so structs with a `.nullable()` field get generated `init(from:)` and `encode(to:)`.
   **Optional and nullable together** (absent, null and value all meaning different things, as a PATCH
   needs) is rejected by the generator. `items.update` will need a convention, for example a `clear: [field]`
   list, decided when that command is designed.
6. **Unknown keys.** Zod's default JSON Schema output says `additionalProperties: false` while `z.object`
   actually strips unknown keys, so the schema and Zod disagreed. The generator now emits JSON Schema in
   `io: "input"` mode, and the rule everywhere is: unknown keys are ignored. That also keeps an older core
   working with a newer client.
7. **Unknown enum and union values fail.** Right for requests into the core. A separately shipped client
   (the extension) reading a newer core's responses would fail on a new enum value; give such clients
   lenient decoding or an API version check before that matters.
8. **JSON Schema union errors are noisy.** Zod emits `oneOf` without an OpenAPI `discriminator`, so ajv
   reports every branch ("must have required property 'path', ... 'mime', ..."). Zod and Swift name the
   discriminator. Fine for validation, poor as an error message for agents: the MCP shim should return the
   core's error message, not a schema validator's.
9. **Regex dialects.** Patterns run as JavaScript regex in Zod and ICU regex in Swift
   (`NSRegularExpression`). They agree for the ASCII classes used here; `\d` and `\w` do not (ICU matches
   Unicode digits). The generator should reject `\d`/`\w` in patterns. URL checks are approximate on both
   sides (WHATWG `new URL` against `URLComponents`); keep URL edge cases out of tests that demand parity.
10. **Naming is mandatory.** Every object, enum, union and tuple must be registered with `named()`; inline
    ones stop the generator with the field's path. Union variants must belong to one union only (their Swift
    structs leave out the discriminator, which the enum writes).
11. **Recursion** works through arrays and dictionaries (`ItemFilter.anyOf`, `JsonValue`). A direct optional
    self-reference would need `indirect` or a box in Swift; it is not supported and would fail to compile.
12. **One TypeScript inference trap.** `.brand<Name>()` on a still-generic `Name` passed through a helper
    widened to `unknown`, so id types silently became `unknown`. The Zod-parity file caught it on the first
    `tsc`; the fix is one cast in `prefixedId`. Keep the parity check in the real package.
13. **Enum value `none`** (`ConnectorEnd.none`) compiles but is easy to confuse with `Optional.none` in Swift
    (`end == .none`). Avoid `none` as an enum value, or have the generator rename the case.
14. **Some Swift error texts are generic**: a fractional number for an `Int` reports "The given data was not
    valid JSON" at `$`. Acceptable; noted for whoever writes the error mapping.
15. **Not covered**: lone UTF-16 surrogates in strings (valid in JavaScript, not representable in Swift),
    numbers written as `1e2` for integers (Swift accepts them, Zod accepts them), and response streaming.

## 7. Costs

**Caveat on every timing below:** the machine was shared with other agent lanes and ran at load averages
of 40 to 245 on 14 cores throughout. Repeat runs of the same build differed by up to 2.5x. Treat the
numbers as upper bounds and re-measure on a quiet machine in the foundations lane.

**Generation.** 13 to 30 ms for the slice (Zod to JSON Schema to IR to all outputs); about 0.5 s wall
clock including `tsx` start-up. For a synthesized 80-command API, emitting Swift took 27 to 200 ms. The drift
check costs the same as generation. Not a concern.

**Swift compile time.**

| Size | Generated Swift | Clean debug | Clean release |
|---|---|---|---|
| This slice: 7 commands, 90 types | ~1,800 lines | 9 s | ~22 s |
| Realistic full API: 80 commands, 250 types (own params and result per command, inner types shared) | ~5,600 lines | 37 to 63 s | 55 to 71 s |
| Pessimistic: 98 commands, ~830 types (every type cloned 13 times) | ~20,000 lines | 65 to 102 s | 171 to 423 s |

Incremental debug rebuilds after a schema change were about 4 s for the slice. `SquurlAPI` is its own
target, so it only rebuilds when the schemas change. Two cheap improvements for the real generator: emit one
Swift file per area instead of one `Models.gen.swift`, so the compiler can work on files in parallel, and
measure with `-Xfrontend -debug-time-function-bodies` before optimizing anything else.

**Runtime (release build, payloads from `test/bench.ts`, best of two runs).**

| Payload | Size | Zod `JSON.parse` + parse | Swift decode | Swift validate | Swift encode |
|---|---|---|---|---|---|
| `items.query` response, 50,000 layout rows | 2.2 MB | 60 ms | 54 ms | 9 ms | 170 ms |
| `items.get` response, 500 full items | 367 KB | 12 ms | 19 ms | 4 ms | 24 ms |
| `canvas.applyOps` request, 1,000 ops | 142 KB | 6 ms | 11 ms | 0.4 ms | 10 ms |
| `sync.changes` response, 1,000 item changes | 809 KB | 17 ms | 99 ms | 9 ms | 44 ms |

Validation is cheap. Foundation's `JSONEncoder` and `JSONDecoder` are the cost, at roughly 10 to 40 MB/s.
The 50,000-row query page is the one that matters for the 1-second cold-launch budget: 170 ms to encode is
too much. Options, in order: page the layout (the plan already says "pages"; 5,000 rows would be about 17 ms by linear scaling, not measured);
drop `.sortedKeys` from the wire encoder (kept here for byte-stable output; measurements were too noisy to
size its share); or give `ItemsQueryResult` a hand-written fast encoder, which the generator can emit for
tuple arrays. Decide in the Store and Core lane with a quiet-machine benchmark.

**Swift 6 concurrency.** No issues. The package uses Swift 6 language mode with complete checking and builds
with `-warnings-as-errors`. Every generated type is a value type that conforms to `Sendable` (through
`APIPayload`). The command table is `static let` values of a `Sendable` struct. The only escape hatch is
`APIPattern: @unchecked Sendable`, wrapping `NSRegularExpression`, which Apple documents as immutable and
thread-safe. The timestamp coder is a pure function, so there is no shared formatter to protect.

**Dependencies added (spike only, all dev dependencies, all permissive):** zod 4.6.7 (MIT), typescript 7.0.2
(Apache-2.0), tsx 4.23.15 (MIT), zod-schema-faker 3.0.1 (MIT), @faker-js/faker 10.6.0 (MIT), randexp 0.5.3
(MIT), ajv 8.20.0 (MIT), ajv-formats 3.0.1 (MIT), quicktype-core 26.0.0 (Apache-2.0, evaluation only).
The Swift side has no dependencies. In the real package only `zod` is a runtime dependency.

## 8. Proposed layout for the real thing

```
packages/api/                    @squurl/api (workspace package)
  package.json                   deps: zod; devDeps: tsx, ajv, ajv-formats, zod-schema-faker, @faker-js/faker, randexp
  src/
    registry.ts  primitives.ts  envelope.ts  events.ts
    items.ts  collections.ts  tags.ts  canvas.ts  sync.ts  history.ts  settings.ts ...   one file per noun
    commands.ts                  the command table
    index.ts                     exports schemas and generated types
  codegen/                       the generator (this spike's gen/, tidied)
    bundle.ts  ir.ts  swift.ts  typescript.ts  main.ts  templates/APIRuntime.swift
  generated/                     committed, never hand-edited
    types.gen.ts  commands.gen.ts  zod-parity.gen.ts
    json-schema/api.schema.json
    json-schema/commands/<command>.params.json, <command>.result.json
  conformance/                   scenarios (plan 5.1), plus the round-trip fixtures
  test/                          roundtrip.ts, invalid.ts (driving a Swift harness, below)

native/
  Package.swift                  adds target SquurlAPI (no dependencies) and test target SquurlAPITests
  Sources/SquurlAPI/             generated only: APIRuntime.gen.swift, Models.gen.swift, Commands.gen.swift
  Sources/SquurlAPIRoundTrip/    small executable for the round-trip test (main.swift + Registry.gen.swift)
  Sources/SquurlCore/ ...        depends on SquurlAPI; handlers implement Commands.*.Params -> Result
```

- `just gen` runs `packages/api` codegen, which writes into both `packages/api/generated/` and
  `native/Sources/SquurlAPI/`. The drift check (`just verify`, Linux CI) regenerates in memory and compares
  both directories, so it needs Node only.
- `SquurlAPI` is its own target with no dependencies so the MCP shim, the native-messaging host and an
  eventual iPhone app can link it without the Store.
- The round-trip test needs Swift, so it runs in the macOS job and in `just verify` on the Mac.
- One thing to decide in the foundations lane: whether `native/` is a workspace sibling that
  `packages/api` writes into (proposed), or the Swift target is generated by a SwiftPM build plugin. A plugin
  would need Node at Swift build time; writing committed files does not.

## 9. Decisions this leaves open

- **Canvas name and id prefix** (Will, Checkpoint 1): "boards" or "spaces". Code says `canvas` and `cnv_` until then.
- **Patch convention** for `items.update` and similar (section 6, item 5).
- **Layout page size** for `items.query`, given the encode cost of 50,000 rows (section 7).
- **Client leniency**: whether separately shipped clients (the extension) decode unknown enum values leniently or check an API version.
- **Strict unknown keys**: kept lenient everywhere here; switch to `z.strictObject` only if a client bug ever hides behind silently dropped keys.
