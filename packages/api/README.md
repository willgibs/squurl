# @squurl/api

The Core API contract. The Zod schemas in `src/` are the single source of truth; everything else is
generated from them or tested against them. The contract's version is `API_VERSION` in `src/index.ts`.
It was frozen at 1.0.0 and has only grown since: 1.1.0 adds boards (see "Boards"), the
pages of a PDF (see "The pages of a PDF") and how much text a note holds (`textAmount` and
`textAmounts`, see "Windowed queries"), lets a link carry a picture of its page (see "Links"), orders
a search by how well it fits (see "Best match") and any query by color (see "By color") or by likeness (see "By likeness"), says what
comes closest to a search that finds nothing (see "What comes closest"), draws many items on one
picture (see "Contact sheets"), points at parts of one (see "Details"), says what one shows (see
"Descriptions"), visits the page of a link for its picture when the person asks (see "The picture of
a link"), says where the library is (see "Where the library is"), keeps a search under a name (see
"Kept searches"), says what the person has open and selected (see "What is selected or open"),
finds what one activity changed (`filter.activityIds`), finds the screenshots of one app that were
taken one after another (see "Runs of screenshots"), finds what looks like a picture that is not in the
library (see "Pictures like one that is not saved"), says which boards an item is on (see "The boards
an item is on") and takes a thing out of its picture (see "The things in a picture").

## Versions

Within 1.x the contract only grows. Nothing is removed or renamed: no command, event, parameter,
result field, enum value, error code or error reason (`details.reason`). No command changes the
scope it needs. No parameter becomes required and no new parameter is required. What a parameter
accepts never narrows. A result field that was always present stays always present. A list of fixed
positions in an answer (a layout row) never grows, because a client may read it whole: what is new
goes beside it. A change that adds raises the minor; a change of words only raises the patch. A
client ignores a result field it does not know, and treats an enum value or an error code it does
not know as it treats an unknown one today.

The same holds for what a paired client holds on to outside the contract: no MCP tool is removed,
its input follows the rule for parameters and its output the rule for results; no command or flag
of the command line is removed or changes meaning, and each error code keeps its exit code.

`frozen/1.0.0/` holds the 1.0.0 surfaces: a copy of `generated/json-schema/`, `commands.json` (each
command's scope, `mutates`, `layer` and `mcp`), `mcp-tools.json` and `cli.json`. `src/frozen.test.ts`
compares what `just gen` writes with it by the rule above (a command keeps its scope and its `mcp`
never turns off), `FrozenToolsTests` and `FrozenCommandLineTests` in `native/Tests`
compare the MCP tools and the command line, and each prints one line per break. Error reasons are
held by review, not by a test. From the first release on the frozen copy is never edited, and a
change that the test refuses waits for a 2.0 that Will decides.

```
src/            schemas, one file per noun, plus envelope.ts, events.ts and commands.ts (the table)
codegen/        the generator (main.ts), the Swift runtime template, the round-trip payload sampler
generated/      committed output: types.gen.ts, commands.gen.ts, zod-parity.gen.ts, json-schema/
conformance/    scenarios/*.yaml, runner.ts, adapters (in-process, stdio, socket), run.ts
```

Swift output goes to `native/Sources/SquurlModels/Generated/` (and a test registry to
`native/Tests/SquurlModelsTests/Generated/`).

| Command | What it does |
|---|---|
| `just gen` | Regenerate everything (about 50 ms) |
| `node packages/api/codegen/main.ts --check` | Drift check, Node only; runs first in `just lint` and in CI |
| `just test` | Writes round-trip payloads, then `swift test` decodes, validates and re-encodes them; Vitest runs Zod, JSON Schema and the conformance suite against the mock |
| `node packages/api/conformance/run.ts --stdio <squurl>` | The conformance suite against the real core |

Clients import types from `@squurl/api/types`, the command table from `@squurl/api/commands`, and
schemas from `@squurl/api`.

## How to add a command

1. Define its types in `src/<noun>.ts`. Wrap every object, enum, union and tuple in
   `named("TypeName", schema)`; the generator stops and names the field if you inline one. Name
   params and result `<Noun><Verb>Params` and `<Noun><Verb>Result` (a shared type such as
   `ItemIDsParams` is fine when commands really take the same thing). Both must be objects.
2. Add an entry to `commands` in `src/commands.ts`: `name` (`noun.verb`, the noun from
   `NAMESPACES`), `summary` (agents read it), `params`, `result`, `scope`, `mutates`, `mcp`,
   `layer` (below).
3. Run `just gen`. Commit the schema and the generated files together, as their own change, and
   raise the minor of `API_VERSION` (see "Versions").
4. Implement it in `packages/core-mock/src/handlers.ts` (the handler table is typed, so a missing
   command does not compile) and add a scenario in `conformance/scenarios/` that calls it and lists
   it in `covers`. A command without a scenario is not done; a test enforces it. A command that
   lands before a core answers it stands in `conformance/not-yet.json` (see "Conformance").
5. In Swift the core implements `API.Commands.<NounVerb>.Params -> .Result`; routing and scope
   checks read `API.Commands.info(named:)`.

## Conventions

**Names.** Commands are `noun.verb`, lowerCamel on each side (`collections.addItems`). Nouns:
`app`, `library`, `items`, `collections`, `tags`, `details`, `searches`, `boards`, `moves`, `history`, `sync`, `clients`,
`inbox`, `extension`, `place`. Type and property names are the same in TypeScript
and Swift; Swift types live in the `API` namespace (`API.Item`), so they never clash with the
store's own types. Enum values are snake_case (`most_viewed`), except error codes, which are
SCREAMING_CASE; Swift cases are lowerCamel (`.mostViewed`, `.notFound`).

**Ids.** `itm_`, `col_`, `tag_`, `brd_`, `nod_`, `det_`, `sch_`, `cli_`, `act_`, `bat_`, `lib_` plus a 26-character ULID. They are
branded strings in TypeScript and the hand-written `ItemID`, `CollectionID`... structs in Swift
(`SquurlModels/Identifiers.swift`); the generator refuses an id type Swift does not have.

**Scopes.** Every command declares one of read, add, organize, canvas, settings, destroy; whether
it mutates (writes go to the activity log and can be undone); and whether MCP exposes it. Agents
never get settings or destroy, so no MCP command needs them (a test checks). Undoable deletions
(collections, tags) are organize; canvas is making and changing boards, their Trash included;
destroy is for permanent deletion of library records only.

Each kind of client can hold only some scopes (`GRANTABLE_SCOPES`, from
`docs/protocols/socket.md`): `app` all; `agent` and `cli` read, add, organize, canvas; `extension`
read, add; `phone` add. Scopes outside a kind's list are dropped wherever they are granted. Only
the app holds settings, so every settings command is app only.

**Layers.** Every command names the layer that answers it. `core`: the per-library core, every
library command. `service`: the app-level service in front of the core (`clients.*`, the registry
and pairing; `inbox.*`, the Inbox importer; `place.*`, where the library is; `app.info` and
`library.storage`, what Settings shows, the one `library` command the core does not answer). It exists only where the app runs: the socket and the
bridge route service commands to it and everything else to the core, and `squurl rpc --stdio` has
the core alone. Each layer checks it has a route for exactly its own commands
(`API.Commands.all(in:)` in Swift, `commandTable[name].layer` in TypeScript). Service commands
are settings-scoped, change app state rather than the library (`mutates: false`, never in the
activity log, not undoable) and are not in MCP.

**Host-only session options.** The app-level service opens each core session with two options no
client can set over the wire, in any envelope or handshake. `allowedCommands`: any other command
gets SCOPE_DENIED with `details.reason: "command_not_allowed"`; extension sessions get
`library.info`, `collections.list`, `tags.list`, `items.add`, `items.amendSave` and `sync.upsert`, so the extension
never reaches `items.media`. `fileRoots`: in a session with roots, whatever its kind, a `file`
input is accepted only if its path, after resolving symbolic links, lies inside a root and is a
regular file; any other `file` input fails with SCOPE_DENIED in its outcome. The Inbox importer
is the only user of roots (`docs/protocols/inbox-spool.md`). Without roots the kind rule under
"Inputs the core reads" applies unchanged.

**Envelope.** Request `{ v: 1, id, command, params, batchId? }`: `id` is the caller's (1-64
characters) and comes back on the response; `batchId` groups calls so they undo together.
Response `{ status: "ok", id, result }` or `{ status: "error", id, error }`, where `error` is
`{ code, message, retryable?, issues?, details? }`. Codes: INVALID (with `issues`; `details.reason:
"too_large"` for a request over the size limit on the socket, `collection_file` for an input that is a
collection saved as one file, which is no item, `program` for a program, a script, an
installer, a disk image or the location of a file that an agent, the extension or a phone sends, or
the command line as `data` (a picture that is only called one is kept), the watched folders' reasons
under "Folders Squurl watches", those of `moves.look` under "Bringing in folders", and those of a
collection file under "A collection as one file"), UNKNOWN_COMMAND, NOT_FOUND,
CONFLICT (`details.reason`: `stale_rev`, `nesting`, `name_taken`, `already_undone`,
`changed_since`, `depends_on_later`, `siblings_changed` (a `collections.reorder` whose `ids` are
not exactly that level's collections in sight, or a `searches.reorder` whose are not exactly the kept searches), `node_exists`, `board_full`, `in_trash`, `board_empty` and
`board_too_large` (see "Boards"), `no_subject` (see "The things in a picture"), `no_picture` and `details_full` (see "Details"), `move_running`, `not_ready`, `nothing_found`, `too_many_files`, `no_room`,
`library_unreadable`, `folder_gone`, `taking_back` and `bring_in_again` (see "Bringing in folders"), `exists` (see "A collection as one file"), and from the service `label_taken`, `revoked`, `not_revoked`,
`registry_unavailable`, `already_watched` and `newer_settings`;
from `place.*` `library_open`, `already_open`, `not_opened`, `disk_away` and `not_there` (see "Where the library is")),
SCOPE_DENIED (`details.reason`: `not_own_activity`, `not_own_batch` (a `batchId` another client
already wrote in; a batch belongs to the client that first wrote in it), `force_not_allowed`,
`command_not_allowed`, `not_own_save` (`items.amendSave`), `person_only` (a `moves` command, a change to a kept search, `descriptions.removeAll`,
`collections.fileFacts` or `collections.saveFile`, from a client that is neither the app nor the command line), `app_only` (`boards.pdf`, `boards.movie`, `boards.loops`, `view.set`, `items.fetchPicture` or `items.stopPictures` from any client but the app), `boards_not_allowed` (the person allowed this client before the levels named
boards, and has not agreed to them since), or none for a missing scope, which `details.scope`
names), CURSOR_EXPIRED, LIBRARY_LOCKED (retryable; `details.reason: "busy"`
when a socket session has 64 requests unanswered; `disk_away`, `not_there` or `moving` while the
library is on a disk that is not connected, is not where it was, or is about to open again or to be another one), APP_NOT_RUNNING (raised by transports,
retryable), RATE_LIMITED (retryable; `details.retryAfterMs`: the app-level service allows each
agent or command-line client record a burst of 120 requests, refilled at 10 a second, shared by
all its connections; a refused request runs and records nothing; the app itself, the extension
and a phone are never limited; with `details.reason: "board_changes"` the core refuses a change to a
board, see "How much one agent may change"), INTERNAL, and ACCESS_DENIED. ACCESS_DENIED is raised by the app-level service before
any command runs, when the client itself may not act: `details.reason` `not_paired` (no or unknown
token), `paused` (agents and the CLI are paused; retryable), `revoked`, `denied` (the user
declined its pairing), `agents_off` (agent access was turned off) or `registry_unavailable` (the
app's client registry cannot be read, so the service fails closed until the person runs
`clients.resetRegistry`). A client the person paused alone (`clients.setPaused`) gets `paused`,
as under `agentsPaused`. `clients.remove` deletes a revoked client's record; its activity keeps
its name, because each library keeps its own copy of the name of every client that acted in it.
SCOPE_DENIED is about one command; ACCESS_DENIED is about the client.

**Events** are `{ event, at, ... }`: `changes`, `job.progress`, `agent.activity`, `media.ready`,
`analysis.ready`, `board.changed`, `client.presence`, `client.pairingRequested` and
`client.pairingResolved`. They carry positions and ids, never records (the pairing request and
`board.changed` are the exceptions, and both go to the app alone). `media.ready` lists items
whose derived media (thumbnails, placeholder color, pixel size) became available, coalesced;
derived media is made after an add and is not in the change feed, so this is how an interface
learns to refetch rows, records and images. The Mac core also sends it when a save's original
leaves the library folder or comes back while it runs (removed, moved or put back in Finder): no
variant when it left, `original` when the same bytes came back; other bytes in its place get new
previews, and their own `media.ready`. `items.media` then says which originals are missing.
`analysis.ready` is shaped the same way (without
`variants`) and names items whose analysis left pending (see "Picture analysis"). `client.presence` (from the service, to the interface
only) says a client other than the app connected or disconnected; `agent.activity` says it acted.
`client.pairingRequested` carries a new pending request as `clients.list` shows it (with the
asking executable's path and `nameInUse` when an active client already has that name, ignoring
case and surrounding spaces); `client.pairingResolved` says it left pending: `approved` (with the
new `clientId`), `denied`, `expired` or `cancelled` (the asking program disconnected). Both go to
the app's sessions only, never to an agent, the CLI or the extension.
**Events are hints:** delivery is not guaranteed (a reconnect, a full queue, a late subscriber),
so a client must be correct if it misses one, by refetching what it shows when it reconnects or
becomes visible. `CoreClient.onReconnect` says when to: it fires each time the transport reaches
the core again after it could not (the bridge counts a reply after APP_NOT_RUNNING, or the
shell's `core.reconnected` bridge event; the mock has `MockLibrary.reconnect()` for tests).

**Request size.** An encoded request envelope (UTF-8 JSON) is at most 32 MiB on every transport
(`MAX_REQUEST_BYTES`; `API.Limits.maxRequestBytes` in Swift). A larger request fails with INVALID
and one issue at `$`. `core-client` transports refuse before sending and the core refuses on
receipt. Bulk byte adds (`data` inputs, each at most about 20 MB, 200 inputs per call) go in several
calls under the limit.

**Request depth.** A request envelope nests arrays and objects at most 64 deep, its own object
counting as 1 (`MAX_JSON_DEPTH`; `API.Limits.maxJSONDepth` in Swift). A deeper request fails with
INVALID, its id when one can be found, one issue at `$` and `details.reason: "too_deep"`, before
anything parses it further; unknown members count too, since they are read before they are
ignored. The deepest request any command accepts is 5 levels (`sync.upsert`) and the Inbox refuses
an entry nested more than 32 deep, so 64 is a wide margin; it also stays well below where a
recursive parser runs out of a 512 KiB thread stack (Swift's decoder into free JSON at about 150
levels in a debug build, JSONSerialization at about 460 nested objects), which is how 3 KB of
brackets used to end the Swift core. The Swift side counts on the bytes before any parse
(`JSONGuard` in SquurlModels: linear, nothing allocated, brackets inside strings not counted), and
refuses bytes holding a zero byte, since Foundation also parses UTF-16 and UTF-32, where a byte
can look like a quote that is not one. It does so for every JSON it reads from outside the
process: socket lines and the `hello`, service requests, page payloads, Inbox entries (at the spool's own 32), `clients.json`, a library's
manifest and `libraries.json`. Decoding `API.JSONValue` also stops past 64 levels by itself, so a
reader that forgets the guard cannot overflow its stack. The mock counts on the parsed request
(`requestTooDeep`). Every core checks the size first, so a request over both limits is refused for
its size, without `details.reason` (the mock measures a value too deep to encode with
`requestValueTooLarge`); scenario 29 pins this.

**Unreadable requests.** A request that cannot be read as a JSON object fails with INVALID and one
issue at `$`, and none of it runs. That includes a text, or a member name, holding half of a
surrogate pair (`"\ud83d"` with nothing after it, as when a text is cut inside an emoji): JSON can
carry one, but it is no Unicode text. The Swift core's parser refuses the whole request for it,
wherever it stands, and the mock does the same (`requestUnreadable`); scenario 101 pins it. The
refusal carries the request's id whenever that is certain (`docs/protocols/socket.md`, "Unreadable
lines"), because a caller waits for its id and would take a refusal under `id: null` for no answer.

**Patches.** In update commands a missing key keeps the value, `null` clears it, and a value sets
it (JSON Merge Patch semantics). In Zod that is `.nullable().optional()`; TypeScript sees
`T | null | undefined`; Swift gets `API.Patch<T>` (`.keep`, `.clear`, `.set(value)`, plus
`applied(to:)`). Fields that cannot be cleared (a collection's name) are plain `.optional()`. Empty
strings are stored as cleared. `expectedRev` makes an update fail with CONFLICT if the record
moved on. Optional-and-nullable means a patch everywhere, so do not use it for anything else.

**Absent and null elsewhere.** An optional field is left out when it has no value. `null` is only
for a required field that is always sent, such as `cursor: null` on the last page.

**Unknown keys** are ignored everywhere: Zod strips them, Swift skips them and the JSON Schema
allows them, so an older core keeps working with a newer client.

**Timestamps** are exactly `yyyy-MM-ddTHH:mm:ss.SSSZ` (UTC, three digits). Swift models use
`Date` and every transport must code them with `APICoders` (our own coder: Foundation's ISO 8601
formatter uses the Julian calendar before 1582).

**String lengths** count Unicode code points, as Zod 4 and JSON Schema do; Swift uses
`unicodeScalars.count`. Patterns never use `\d` or `\w` (JavaScript and ICU disagree on them);
the generator rejects them.

**Text nobody can see.** Clients that show library text to a person remove the characters nobody
can see, by one rule: `conformance/invisible-pairs.json` holds its ranges and the pairs both
languages' tests play. Removed always: the characters the file lists under `removed`. U+200C and
U+200D stay only between two characters of the same script group (`joinerScripts`); U+200D also
stays between two emoji (the Emoji property, without 0 to 9, `#` and `*`), with a skin tone or
U+FE0F allowed before it, and after a letter or sign of `joinerEnds`, whatever follows. U+FE0F and
U+FE0E stay directly after an emoji, and between 0 to 9, `#` or `*` and U+20E3. A Mongolian
variation selector stays directly after a Mongolian character and an ideographic one directly after
a Han character. All of these stay one at a time: a run of them can hold a text that nobody sees.
Tag characters stay only where they make one of the flags in `tagFlags`: directly after U+1F3F4,
its letters and U+E007F and no others. What comes before and after is judged among the characters
that are left. Nothing stored changes: the rule is applied where text is shown.

**Validation.** Swift decoding checks shape, required keys, enum values, discriminators, id
prefixes and timestamps. Lengths, ranges, counts, patterns and formats are checked by the
generated `validate()`, which the core runs once, centrally, on every request (and can return its
`API.ValidationIssue`s in an INVALID error unchanged). A pattern is ECMAScript without flags,
searched as JSON Schema does, so `$` is the end of the input: `"cursor\n"` is not a `ClientLabel`.
ICU's `$` also matches before a final line terminator (LF, CR, CRLF, VT, FF, NEL, LS, PS), so the
generator spells every `$` as `\z` in Swift (`icuPattern` in `codegen/swift.ts`); the match stays
a search, so a prefix test such as `^\/` keeps its meaning. `codegen/payloads.ts` sends every
pattern-checked request field with a line break after, before and inside a valid value to Zod,
JSON Schema and Swift, which must all refuse it, and scenario 28 does the same on both cores.

**Windowed queries.** `items.query` returns `{ total, rows, cursor }`. Rows are
`[id, width, height, color]`, with `color` the item's as a 24-bit integer (`0xRRGGBB`) or
null until known, so the first painted frame need not be gray. An item's `color` is what stands in
its picture's place until that is drawn, and behind it: the average of the picture, or, for one with
a clear ground such as a logo, the neutral tile it is seen on (light, dark or gray), since a white
logo is lost on its own white. What colors a picture has is in its `palette`. Continue with `{ cursor }` alone
(the cursor carries the filter and sort); the last page has `cursor: null`. Fetch layout pages
eagerly and in order (masonry placement depends on every earlier item), then records for what is
on screen with `items.get` (500 at most). An item may be unsized, `0` by `0` in its row and its
record, until ingest measures it (a `media.ready` event follows); lay it out at a placeholder
aspect and refetch its row then. A link with no picture stays `0` by `0`, and so does a note, which
has no pixels: its record says how much text it holds (`textAmount`), and an answer that holds a
note has `textAmounts`, one number per row in the rows' order and 0 for a row that is not a note, so
a client can work out a card's height for its own column and type without measuring text. Filters:
every condition given must hold, and none is "not" or "or". `tagIds` admits only items that carry every one of its tags, and `collectionIds` only items
in every one of its collections (at most 20 ids each); an id that names no tag or collection makes
the result empty, it is not an error. `batchId` admits only items that a change recorded in that
batch added or changed, found from each activity's journal, so a read counts for nothing; a batch
that names nothing, holds only reads or was removed after `ACTIVITY_KEEP_DAYS` makes the result
empty, it is not an error. An activity that changed an item since deleted forever keeps no journal
(see "Trash"), so the other items it changed no longer count. `activityIds` does the same for
up to 1000 activities: an item that any of them added or changed. `kinds` admits any of its kinds.
`addedAfter` and `addedBefore` are strict bounds (an item added at exactly that time is left out);
`text` is described under "Text search".

**Text search.** `filter.text` is split into words. An item matches when every word starts some
word of its searchable text, or is the plural or the singular of one (see "One or many"), in any
order (`posters brutalist` finds "Brutalist posters"; `alist`
does not: a fragment from inside a word never matches), and words typed together stand together
(see the scripts written without spaces, below). An item's searchable text is its title,
note (a note's text), author, file name, source title, source address (`sourceUrl`), a link's own
`url`, the names of its tags (a tag added, removed or renamed changes what a search finds at once)
the text read from its picture, what its picture shows (its `labels`; see "Picture analysis";
an item whose analysis is pending is not found by that text yet), the words on a PDF's pages
(see "The pages of a PDF"), the words of its details (see "Details") and its description, which is
read more strictly (see "Descriptions"). Each word may stand in
another of these texts, on another page and in another detail; words typed together stand together
on one page and in one detail.
Nothing in the text is query syntax: `title:x`, `OR`, quotes and `*` are words or separators like
any others. Text that is empty or only white space (Unicode White_Space) is no filter; other text
with no words, such as `?!.`, matches nothing. The filter takes at most 500 characters, and
every word counts. The table `conformance/text-pairs.json` (scenario 39, and both
cores' unit tests) is the reference; what a word is:

- Text is composed before its words are read, so a word typed in parts is found (`か` followed
  by U+3099 reads `が`; Unicode NFC).
- A word is a longest run of letters (Unicode categories L*), numbers (N*) and private-use
  characters (Co), with the marks (M*) written after them. Every other character separates
  words: spaces, punctuation (an apostrophe, a hyphen, an underscore, a dot, `/`, `:`), symbols
  and emoji. So `don't` is `don` and `t`, `mid-century` is `mid` and `century`,
  `poster_v2-final.png` is `poster`, `v2`, `final` and `png`, an address
  `https://www.example.org/a` is `https`, `www`, `example`, `org` and `a`, and `3.14` is `3` and
  `14`. Digits and letters together are one word (`v2`). A mark with no letter before it is not
  read.
- Case is folded (simple case folding). Accents and other marks are ignored in Latin, Greek,
  Cyrillic, Arabic and Hebrew: a letter is read without them (`é`, `ё`, `ά`, `أ` read `e`, `е`,
  `α`, `ا`). In every other script a mark is part of its word. Letters without a decomposition
  keep their identity (`ø`, `æ`, `ł`, `ß`). (A mark ignored here is a non-spacing mark (Mn)
  after a letter of those five scripts, read after the letter's canonical decomposition; the
  Arabic tatweel U+0640 is ignored too; a spacing or enclosing mark after such a letter
  separates words.)
- In Chinese, Japanese, Thai, Lao, Khmer and Myanmar every character is a word, and characters
  typed together must stand together in the item, in the same order: `東京` finds `東京都` and
  `新東京`, not `東の京`. Korean is split at spaces like Latin, and a syllable still being typed
  finds the words it begins. Full-width and half-width forms are read as their ordinary forms
  (`Ａ` as `a`, `ｶ` as `カ`). (Characters typed together are those with no separator between
  them, so `tokyo東京` asks for `tokyo`, `東` and `京` side by side; a separator in the item does
  not part two such characters, so `京大` finds `東京、大阪`. A character whose
  Script_Extensions include Hiragana or Katakana, such as `ー`, is a word like them. Korean
  syllables are read as their jamo.)
- The Swift core gets this rule from its own tokenizer, built on the system's ICU; the mock
  writes it out (`packages/api/src/text-search.ts`). Checked over every code point
  assigned in Unicode 16.0, between two Latin letters, between two Han characters and before a
  mark, the two cores agree on all of them.

**One or many.** A word of the search also finds its plural and its singular, as whole words
(since 1.1.0): `posters` finds "Poster", `berry` finds "Berries". Of words typed together this holds
for the last (`t-shirts` finds "T-shirt"). It is a rule for English, for words of three letters or
more from `a` to `z` once they are folded, and not a dictionary:

- The plural of a word is the word and "s"; also the word and "es" after `s`, `x`, `z`, `ch`, `sh` and
  `o`; also with "ies" for a "y" that follows no vowel.
- A word that ends in "s" is the plural of the words those steps lead back to, if at least three
  letters are left. One that ends in `ss`, `us` or `is` is no plural (`glass`, `focus`, `tennis`), and
  neither is one of `NOT_PLURALS` (`news`, `lens`, `series`, `canvas`).
- `UNEVEN_PLURALS` holds the common pairs these steps miss (`woman` and `women`, `leaf` and `leaves`,
  `menu` and `menus`).

Exact words stay first: in "Best match" the other number counts like the beginning of a word. The two
lists can grow in any version. There is no way to ask for one number alone.

Known limits: the Swift core's index follows the Unicode version of the macOS that wrote it, so
a character added to Unicode later (Unicode 17.0 on macOS 26) can be read differently by the two
cores, and by the index and a query after a macOS update, until the index is built again. A
Korean syllable that has taken the next syllable's first consonant as its last (`성` on the way
to `서울`) does not match until the next keystroke.

**Best match.** `ItemSort` `best_match` (since 1.1.0) puts the items that fit the words of
`filter.text` best first. For each word (words typed together are one) an item counts by the first
place where the word stands:

| Where it stands | A whole word there | The beginning of one, or its plural or singular |
|---|---|---|
| its title, its note, the names of its tags | 0 | 1 |
| its author, file name, source title, source address, a link's own `url`, the words of its details | 2 | 3 |
| the text read from its picture, what its picture shows, the words on a PDF's pages | 4 | 5 |
| its description | 6 | 6 |

The numbers are added up over the words and the smallest sum comes first; equal sums follow
`newest` (added time, then id, both descending). A description has one number for both, so an item found by its description alone
comes after every item that has any of the words in another text, however many are asked for. So
`car` lists a title with `car`, then one with
`cards`, then a picture in which `car` was read. Addresses and file names stand apart from the
title because they are full of words nobody chose (`gallery`, `shop`, `design`). What a whole word
is follows from the rule above: `cafe` is all of `Café`, and `card` is only the beginning of
`cards`, as `cards` is only the plural of `card`. In the scripts whose every character is a word a find is always whole, so there only the
place and the date order. Paging through it skips and repeats nothing while the library stays the same.
It changes no result: the same items are found in every order. It is never the order when `sort`
is left out. Without `filter.text`, or with one that is no filter (empty or only white space),
it is INVALID with one issue at `$.params.sort`, "best_match needs filter.text". A text with no
word at all (`!!!`) finds nothing, in this order as in any other, and is no error. Beside
`filter.color` the color only filters.

**What comes closest.** A search finds only items that have every word, and one whose words nothing
has together finds nothing. `items.query` with `closest: true` (since 1.1.0) goes on from there, and
only from there: as soon as one item has every word, only such items are listed and the answer is the
usual one. A description alone does not end the search for a color: when only their descriptions give
the items found every word, those that have a color word by their picture's color are listed with them,
as they are in a library without descriptions. The other conditions are never loosened: an item outside the collection, the time or
`filter.color` is not listed, and what is said of the words is said of the items they admit.

First the color words are read as colors. When an item then has every word, all that do are listed
("orange lamp" finds the lamp whose picture is orange). Otherwise the items that come closest are,
those with most of the words. The answer's `closest` says which it is: `words` is how many words were
looked for, `most` how many of them the first row has, so the rows have them all when the two are the
same. `missing` are the words that no item has, `colors` those that some row has by its picture's
color alone, both as they were typed. An answer without `closest` holds matches, or nothing.

What a client may rely on: `closest` and its four fields; that when `most` is `words` every item that
has all the words is listed; and that otherwise at most `CLOSEST_MAX` (60) are. The order of the items,
which words are fillers and how near a color is to another are not promised and may get better in any
version. `conformance/closest-pairs.json` holds the two cores to each other, not to what they did
before. The rule today:

- A filler word (`FILLER_WORDS`: "the", "with") is not looked for, and neither is a single letter from
  a to z or digit. Words typed together are one, and a repeated word counts once.
- An item has a word where the search would find it. A color word (`COLOR_WORDS`) is different: only
  the whole word counts (`red` is not `redwood`), and the item also has it when its picture has
  that color, by the rule of `filter.color`.
- Items with more of the words come first; then those with more words that are not color words; then by
  where the words stand, the smallest sum first: the places of "Best match", 7 for a color the picture
  has and 8 for one that only its vivid color is; then the item one of whose words the fewest items
  have; then the item whose picture is nearest to the colors asked for; then `newest`.
- How near a picture is to a color has no limit here, so of four chairs the teal ones are nearest to
  "green chair". It is the smallest CIEDE2000 distance, in tenths, between the color asked for and the
  picture's main colors (a share of `COLOR_MATCH_MIN_SHARE` or more) and its vivid color. When the color
  asked for goes by a name ("The vivid color"), lightness is counted half, and a color of the picture
  that has none, such as the gray of a wall, is 100 further. Without a palette it is 10,000. Several
  colors are added up.
- When no item has every word, those with at least half of the words looked for are listed. While they
  are fewer than `CLOSEST_ENOUGH` (12), those with one word less follow, all of them, and so on down to
  one word.

`total` is how many are listed, on all pages, and a cursor goes on through them as through any other
answer. `sort` does not apply, since the order says why they are there. When no item has any of the
words the answer is empty and carries no `closest`.

**Why an item matched.** `items.matches` takes `text` (as `filter.text` takes it) and up to 200
`ids`, and answers `matches`, one for each id that exists, in the order asked (trashed and hidden
items too), and `missing`. Each match lists in `fields` the item's texts in which at least one of
the words matched by the rule above, in this order: `title`, `note`, `author`, `fileName`,
`source` (the source's title and address), `url` (a link's own address), `tag` (its tags' names),
`imageText` (the text read from its picture), `label` (what its picture shows), `pageText`
(the words on a PDF's pages, since 1.1.0), `detail` (the words of its details, since 1.1.0) and
`description` (since 1.1.0). An item none
of whose texts match has empty `fields`, and so has every item when the text has no words (white
space or punctuation only).
With `imageText` comes `imageTextSnippet`: the first place in the picture's text where a word
matched, as the matched word or phrase (the whole words of the text, from the first to the last
of a phrase of characters typed together) with up to 40 characters before and after it.
Characters are code points. A word longer than 40 leaves less room around it, so that the
snippet holds at most 120: each side gets the smaller of 40 and half of what the word leaves
of 120, rounded down; a word of 120 or more is cut to its first 120. Each side is then cut at a
word end, where a word is a run of characters that are not white space: a side that would begin
or end inside such a run loses that part of the run (never the matched word). Line breaks become
spaces, and white space at either end is dropped. The Swift core asks a full-text table of its own
built with the index's tokenizer, with the same words the search asks; the mock runs its one
matcher over each text, so the two cores agree as the search does (`text-pairs.json`).
With `pageText` comes `page`: the number of the page to open and a snippet of it, cut as above.
It is the first page that holds every word of the text; when no page does, the first that holds
any of them. With `detail` comes `detail`: the id of one of its details and a snippet of its words,
chosen and cut in the same way. With `description` comes `description`: a snippet of it, and whose it is.

**Page size: 2,000 rows by default, 5,000 at most.** Measured on the generated Swift types
(release build, `APICoders.encoder()`, whole response envelope, median of 15, load average about
31 on a shared machine):

| Rows | JSON | Encode | Decode |
|---|---|---|---|
| 1,000 | 51 KB | 0.9 ms | 1.1 ms |
| 2,000 | 102 KB | 1.9 ms | 3.1 ms |
| 3,000 | 153 KB | 4.4 ms | 6.0 ms |
| 5,000 | 255 KB | 7.9 ms | 8.6 ms |
| 50,000 | 2.5 MB | 129 ms | 207 ms |

2,000 rows encode in about 2 ms, a quarter of a 120 Hz frame, and grow superlinearly above that,
so 50,000 items arrive as 25 small pages instead of one 130 ms stall.

**Change feed.** `sync.changes` takes a cursor `{ epoch, seq }`. The epoch names one unbroken
history of the feed; after a snapshot restore or rebuild it changes and old cursors fail with
CURSOR_EXPIRED (as does a seq past the end): resync from scratch. `excludeOwn` hides the caller's
own writes. `entities` keeps only changes to those entities; left out, every entity is included
(the feed carries what clients sync; derived media and colors are not in it, see `media.ready`).
The returned cursor moves past skipped rows too. `library.info` gives the current
position. Query cursors expire the same way when the core cannot honor them.

**Backups.** The core copies the library's database once a day into the library folder. For the app
alone, `library.info` says how that is going (`backup`, since 1.1.0): when the newest copy was made,
and, once copies have failed for three days with none that worked, since when and why. A single
failure is not told, and days on which none was tried do not count.

**Links.** An item of kind `url` or `post` carries `url`, the address it is; no other kind does.
A `url` input that becomes a link sets it to the input's `url`, whatever `sourceUrl` says, and
`items.update` never changes it. `sourceUrl` and `sourceTitle` say where the item was found; a
link added without a `sourceUrl` keeps its own address there too, as before 0.5.0.
A link can carry a picture of its page (since 1.1.0): the `picture` of a `url` input, a still PNG,
JPEG or WebP of at most `LINK_PICTURE_MAX_SIDE` px on a side, told by its bytes alone. It stays a
link; its `mime`, `byteSize`, `width`, `height`, `color` and everything analysis reads are the
picture's, `items.media` answers for it as for an image, and whoever may read the item may see it.
A link without one is 0 by 0 and has none of these. A picture is never the reason a link is not
saved: the outcome's own `picture` says `added`, `kept`, `unreadable`, `failed` or `not_allowed`.
Saving an address again stays a `duplicate`; when that link had no picture it gets the one that
came, wherever it is (in the trash or hidden it stays there), as one change that can be undone, and
one it had is kept. For that, an agent or a command-line client needs organize as well as add, as
for any change to an item that is there. `items.update` with `picture: null` takes the picture away,
with what was read from it. `items.query` and `items.similar` say in `pages` which of their rows are
links with a picture, by position, so a client can lay out a card that is more than the picture.
`filter.picture` admits only items with a still picture of their own (`true`: those that carry
`analysis`) or only the others (`false`). A link is a
duplicate of the link with the same `url`, wherever each was found. A text search (`filter.text`)
finds a link by the words of its own `url` and any item by the words of its `sourceUrl` (see
"Text search").

**Where a save goes** (since 1.1.0). An `items.add` without a `collectionId` goes to the Inbox, or to the
one collection that takes new saves. `collections.saveHere { id }` says which, `id: null` ends it, and
`collections.list` answers it as `savesTo`. It belongs to the library and is kept in it: every window,
the phone, a watched folder, the browser, the command line and what waited in the spool go by it, as
does a client that has never heard of it. It needs the settings scope, so only the app sets it.

- *An agent's saves are not touched.* Without a `collectionId` they go to the Inbox; an agent that may
  read sees `savesTo` and can name that collection itself.
- *Something that is there already* goes to that collection too when a person saves it again: in the app,
  in the browser, on the phone, with `squurl add`. Its outcome says `filed`. It stays where it is when it
  is in the trash or hidden; when it comes from a watched folder, where an old file may only have a new
  name; and when the client may only add (an agent or the command line without organize), which changes
  only what it brought itself. With a `collectionId` of the call's own only new items are put in, as ever.
- *One activity.* What the call added and what it filed is undone together.
- *A collection that is deleted* takes nothing more: `savesTo` is absent and saves go to the Inbox. When
  the deletion is undone, and nothing else was set meanwhile, it takes them again. `id: null` counts as
  something set, also while the collection is gone.
- *A place that was named and is gone* by the time a waiting save comes in means the Inbox, never this
  collection.
- *What is no save*: folders and collection files that are brought in (`moves.start`), and `sync.upsert`.

The result's `collection`, and that of `inbox.arrived`, name where the items went, so that a message can.
`changes` tells of it as a change of `collection`, whose list has it. It is no record, so `sync.changes`
leaves it out.

**A collection out of sight** (since 1.1.0). `collections.hide { id }` keeps a collection out of sight, and
with it the collections inside it and every item that is in no other collection in sight;
`collections.unhide { id }` brings it back to the place it had. An item that a collection in sight holds
too stays in sight, since a person put it there, and `collections.hide` says in `stay` how many do, and
where. It is kept in the library, can be undone, and needs the settings scope, so only the app does it.
Out of sight is not locked away: the files stay where they are in the library folder.

- *What is out of sight is worked out each time*, from the collections as they are: an item put in a
  collection in sight comes into sight, and one that is taken out of its last one goes out of it. An
  item in no collection is in sight. When a hidden collection is deleted, its items come into sight.
  One that is hidden itself and lies in a deleted one moves to the top level and stays hidden. A folder or
  a collection file that is brought in never goes into a hidden collection for having its name: one in
  sight is made, and only `into` names a hidden one.
- *Counts.* A collection's `itemCount` has every item that is not in the trash, and `hiddenItems` says how
  many of those are hidden themselves: a query of the collection finds that many fewer.
- *For everyone*, `collections.list` leaves such collections out of `collections`, `searches.list` the kept
  searches that name one, `tags.list` the tags that only such items carry, with counts of the others
  alone, and `library.info` counts neither in `itemCount` and `collectionCount`. The scopes `library` and
  `unsorted` leave such items out, in `items.query`, `items.similar`, `items.runs`,
  `items.likePicture` and `library.colors` alike. A saved file of a collection leaves out a hidden one
  inside it, and counts what it holds as hidden.
- *For the app*, `collections.list` has them in `hidden`, `items.get` answers such an item with
  `outOfSight`, and a filter that names a hidden collection (`collectionId`, `collectionIds`) finds what is in
  it: that is how it is opened. The scopes `hidden`, `trash` and `all` are as they were. Its boards
  show what is on them, and its history says what was done.
- *For an agent and the command line* neither the collections nor the items are there. Every command
  answers their ids as it answers an id that does not exist, in any scope and also in the trash; a list
  or a count leaves them out; a `position` is the place among those they know; a board has such an item's
  place as it has that of a deleted one; and neither events nor `sync.changes` name them, also not when
  they are deleted. A tag on no item is told only when an agent made it. The same file or address added
  again is a new item, and a tag of the same name is answered as a new one. A record that
  `sync.upsert` brought before is `unchanged` while its item is out of sight, with the id it had.
  Hiding and unhiding end their cursors: CURSOR_EXPIRED. While new saves go to a hidden collection,
  those of the command line go to the Inbox.
- *What an agent hears of the past.* An activity that changed such a collection, or nothing but such items,
  is missing from `history.list`; one that changed other items too counts those alone, and cannot be
  undone by an agent, nor can a batch with either in it (CONFLICT `depends_on_later`, which does not say
  on what). `tags.delete` and `descriptions.removeAll` change only what they see.
- *A query's cursor* is good for the client that asked the query, and for no other.
- *The browser extension and a phone* are the person's own: their lists leave such collections out, but
  what they save may go to one (`saveHere`), and is then named as ever.
- *Order.* `collections.reorder` names the collections in sight; a hidden one keeps its place among them.

**What is said of a save** (since 1.1.0). A `duplicate` outcome carries the item's `collectionIds` and its
`note`, for a client that may read, unless the item is in the trash or hidden. `items.amendSave { ids, note?, noteWas?, collectionId? }` then changes
the note, or has the save go elsewhere, with the add scope alone. It is for the app and the browser
extension, and only for what that client saved or saved again since Squurl was opened, at most its last
`SAVES_REMEMBERED_MAX` items: for any other it fails with SCOPE_DENIED `not_own_save`. `collectionId`
takes the items out of the collection the save put them in, and of no other, and puts them in the one it
names (null: in none). It joins the batch of the save, so undoing the batch takes back both.

What a person touched since the save is theirs. The request fails with CONFLICT `changed_since`, and
changes nothing, when an item is in the trash or hidden, when its save was undone, when its note is not
`noteWas`, or, for a `collectionId`, when it is no longer in just those collections the save left it in:
taken out and put back by hand is not the same place. A `note` without `noteWas` is INVALID.

**Duplicates and sync.** `items.add` reports `duplicate` with the existing id and whether that
item is trashed or hidden (restore it with `items.restore`). For a file the Mac core reads the
item's original before it says so: one that is gone is put back from the input, one edited or
replaced outside Squurl is no duplicate (the input is `added`, and the replaced item is matched by
what it holds now), and where neither can be done the input is `failed`. An original whose contents
are only in iCloud is not downloaded for this while it has the size and date it had when it was
last read. `sync.upsert` is idempotent by
`(system, externalId)` and reports `created`, `updated`, `unchanged` or `conflict` per record:
`edited_locally` when the item changed in Squurl since the last upsert (`force` overwrites, and needs the organize scope as well as add: without it the whole request
fails with SCOPE_DENIED before anything is applied), and
`linked_elsewhere` when its content belongs to another record of the same system. A client that may
only add (an agent or the command line without organize) changes only what it brought itself: an item
that was there, or that another client brought, answers `edited_locally`, also once one of its own
records is linked to it.

**Inputs the core reads.** A `url` input (and an item's `url`), every `sourceUrl` (on items, add details, the item patch and sync records) and a sync record's `externalUrl` are an `HttpUrl`: http or https with a host, so any URL the API returns is safe to render as a link. A `sourceUrl` is cleared with `null`; an empty string is invalid. The `HttpUrl` pattern is the
portable rule (JSON Schema and Swift `validate()` check it), but it is looser than a URL parser:
a core must also parse every `HttpUrl` it receives and refuse, with INVALID, one it cannot parse or
that has no host (such as `https://[::1`), a port past 65535, a host whose percent escapes
decode to a forbidden host code point, a host that ends in a number but is not a valid IPv4
address (`1.2.3.256`, `1.2.3.4.5`) or one with invalid punycode (`xn--a`), as Zod does. (One gap is left: the Swift core refuses a host holding `"`, `` ` ``, `{` or `}`, which Foundation will not parse and the rule takes.) An `HttpUrl` has no space, control
character (C0, DEL, C1 with NEL) or line separator anywhere and no backslash in its host, and it
is never trimmed: Zod's own
`z.url()` trims its input before checking it, so the schema parses the URL itself instead. A `file`
input names an absolute path, and only clients of kind `app` and `cli` may send one; for an agent,
the extension or a phone it fails with SCOPE_DENIED (per input, in `outcomes`), so a paired client
can never make the core read a file on its behalf. Those clients send bytes as a `data` input. The
core resolves symbolic links and accepts only regular files. The one exception is a session whose
host granted file roots (see "Host-only session options"): it may send `file` inputs for paths
inside those roots, after resolving links, and nowhere else.

**Fetching a url input.** A `url` input carries `expect`:

- `link` (the default, and all a 0.2 core did): a link item; nothing is fetched at add time.
  Bookmark imports and `sync.upsert` use it, so a bulk import makes no network request.
  `sync.upsert` never fetches: a record whose input says `expect: "media"` fails with INVALID.
- `media`: the core downloads the address during `items.add`, before the command answers (there
  is no "fetching" item state). The bytes must be an image or a video the core can ingest, judged
  from the bytes alone, never from Content-Type or the name. They are then stored exactly as a
  `data` input (the same duplicate check by content, so an outcome may be `duplicate`; the same
  ingest), with the input's details; `sourceUrl` defaults to `url`, and `fileName` is the last
  path segment of the final address. Otherwise that input's outcome is `failed` with code
  FETCH_FAILED and `details.reason`; other inputs in the call are unaffected. When the Mac is too
  busy to look into the bytes in time, what begins as an image or a video is stored, and judged in
  the library as any other file; it is never `not_media` for that.

| `details.reason` | When | `retryable` |
|---|---|---|
| `blocked_address` | the address, a redirect target or the address actually connected to is refused (below); a user name or password in the address; an http address on a port other than 80; a redirect to any scheme but https | no |
| `unreachable` | the name does not resolve, or the connection or TLS fails | yes |
| `timed_out` | the whole download, redirects included, took longer than `URL_FETCH_TIMEOUT_MS` (30 s) | yes |
| `http_status` | a final status outside 200-299, with `details.status`; a 3xx with no usable Location | for 408, 429, 5xx |
| `too_large` | more than `URL_FETCH_MAX_BYTES` (64 MiB) of body, counted while reading | no |
| `not_media` | the bytes are not an image or video the core can ingest | no |
| `too_many_redirects` | more than `URL_FETCH_MAX_REDIRECTS` (5) redirects | no |

No reason or message carries a response body, a header, or the address connected to. A disk
that cannot take the download (full, or an unusable temporary folder) fails the input with
INTERNAL, not FETCH_FAILED.

**Plain http is never requested.** App Transport Security stays on, and with it macOS refused
every plain-http request the core made, in the app and in the `squurl` tool alike, as a
connection failure (`unreachable`, retryable, though a retry could never work). So an http
address on the default port (none, or 80) is fetched over https instead, with the same host,
path and query; if that fails, the input fails with the reason the https attempt met, and
`retryable` is never set (it would fail the same way again). An http address on any other port
is `blocked_address`, and so is a redirect to http.

Refused addresses, for every client kind except `app` (the app can fetch what its own user
points it at; `cli`, `agent`, `extension` and `phone` are all refused them): loopback,
link-local, private, unique-local, carrier-grade NAT, benchmarking, multicast, broadcast, 240/4,
reserved and unspecified addresses in IPv4 and IPv6, and any address on one of this machine's
own networks (its interfaces' addresses and their subnets as they are when the request is checked, so a LAN
host with a global IPv6 address is refused too; a subnet wider than /16 in IPv4 or /48 in IPv6,
such as a VPN's catch-all route, counts as its own address only). In IPv6 only global unicast `2000::/3` is
allowed at all, and within it Teredo `2001::/32` is refused (IPv4-mapped, IPv4-translated, well-known
NAT64 and 6to4 IPv6 forms are judged by the IPv4 inside; the deprecated IPv4-compatible form,
local-use NAT64 `64:ff9b:1::/48` and discard-only `100::/64` are refused outright), the names
`localhost` (and anything under it) and anything under `.local`, with or without trailing dots,
and IPv4 written in decimal, hex or octal parts as `inet_aton` reads them. The decision is made
on parsed addresses, never on the text. A name is resolved once; if any address it resolves to
is refused, nothing is sent. Otherwise the core connects only to those checked addresses (the
name is kept for TLS and the Host header, so a name that changes its answer cannot redirect the
request), checks the connected address again before sending a byte, and does the same on every
redirect hop. Requests are one HTTP/1.1 GET with no cookies, credentials, cache, Referer or
client certificate, `Accept-Encoding: identity` (so the bytes counted are the bytes stored),
a generic User-Agent and no proxy; an authentication challenge is a status, never answered.

Downloads are bounded across the core: at most four run at once, and at most two for any one
session, so a session with many slow downloads waits behind its own and never starves the
others. Closing a session, or stopping the core, cancels its downloads (their inputs fail and
nothing is left on disk); a closed session starts no more. Downloads are written to the
library's own `tmp/fetch` folder (mode 0700, never a link) under names the core makes up,
removed on every path, and the folder is emptied when the core starts.

**The picture of a link.** `items.fetchPicture { id }` (since 1.1.0) visits the page of a saved link
once and gives the link the picture that page offers for sharing. It is the person's own act: only
the app may call it (any other client gets SCOPE_DENIED `app_only`, whatever its scopes), it is not in
MCP, and nothing calls it by itself. An agent that has the page open hands its picture over with
`items.add` (see "Links"). An item that is no link, and a link kept as a file, is INVALID
`not_a_link`.

| `picture` | What happened |
|---|---|
| `added` | The link carries the page's picture now. |
| `kept` | It had one. Nothing was asked of anybody. |
| `none` | The page was read and offers none. |
| `unusable` | It offers one that could not be had, or that no link can carry: another kind of file, or one under `VISIT_PICTURE_MIN_SIDE` px on its longer side, which is an icon. `error` says which. |
| `failed` | The page could not be read. `error` says why. |
| `stopped` | `items.stopPictures`, or the end of the session or of the core, cut the visit off or kept it from beginning, or the link was thrown away while it waited. Nothing of it is kept. |

`error` is a FETCH_FAILED with the reasons above; for a visit `too_large` is a picture over
`VISIT_PICTURE_MAX_BYTES`, and `not_media` one that no link can carry, or a page that came compressed
though nobody asked for that. A disk that cannot take the picture is INTERNAL, as for a url input. The
outcome is an answer and never an error of the request, because the title can have come all the same.

- **What is asked.** One GET of the link's address, read to the end of the page's head and at most
  `VISIT_PAGE_MAX_BYTES`, then the connection is closed; and one GET of the picture that head names
  first: `og:image` (also written `og:image:url` and `og:image:secure_url`), else `twitter:image`, else
  a `link` with `rel="image_src"`. A link that is itself a picture is one GET. Nothing on the page runs
  and nothing else it names is fetched. Each follows at most `URL_FETCH_MAX_REDIRECTS` redirects, and
  all of it ends after `VISIT_TIMEOUT_MS`.
- **What is sent.** As for a url input, with an `Accept` for a page or for a still picture: no cookies,
  credentials, Referer, language or version, and never the part of an address after `#`.
- **Where to.** The addresses refused above are refused here for the app as well, in the link, in every
  redirect and in the picture: a link can have come from anybody. Plain http is never requested: an http
  address on the default port is asked for over https, in a redirect and for the picture too. Of a page
  refused this way (`blocked_address`) `details.address` says why, where it can: `local`, the link is
  itself an address on this Mac or its network, or `private`, the network answered the name of its site,
  or of one it redirects to, with one, as some VPNs do.
- **The title.** With the picture, or without one, the page's title (`og:title`, else its `title`)
  becomes the link's when it has none as the answer is written; `titled` says so. Not when the visit was
  redirected to another site (`www.` aside) or to a form to sign in (a path with `login`, `signin` or
  `sso` as one of its parts): such a page speaks of something else.
- **The picture** is stored as one sent with a link: a still PNG, JPEG or WebP. A GIF, an
  AVIF and one that is larger than a link can carry are drawn anew first; any other kind is not used.
- **How many.** `VISITS_AT_ONCE` visits run at once in one library, one at a time to a host, apart from
  the downloads of url inputs. The others wait their turn, and each one's time starts when it begins. A
  host that answers 429 or 503 is left alone for a minute: visits to it answer `failed` with that status
  and ask nothing.
- **Stopping.** `items.stopPictures { batchId }` ends every visit asked for in that batch, whether it runs
  or waits. A client that asks for many gives them one `batchId`, which also undoes them together.

Picture and title are one change with one activity, undone and done again together.

A conformance fake (no network): the reserved host `media.squurl.test` serves fixtures, and every
other address is `unreachable` (after the address rules, so `http://127.0.0.1/` is still
`blocked_address` for an extension). Paths: `/image.png` (a 4x2 PNG), `/page.html` (not media),
`/status/<code>`, `/huge` (one byte past the limit), `/redirect/<n>` (n hops, then the image),
`/redirect-to-private` (a redirect to `https://10.0.0.1/image.png`), `/redirect-to-ftp`,
`/redirect-to-http`, `/empty` (a zero-length body, not media), `/rebind` (reports a connection to
127.0.0.1, which the real core can no longer make, as a rebinding name would) and `/slow` (times
out). It answers http and https alike, so the http-to-https rule plays out as it does for real. The mock
always uses it; `squurl rpc --stdio --fake-fetch` (debug builds) installs the same fake.

**Paths in results.** No result carries a file path, except three, and none reaches an agent or
the extension: `items.media` gives `path` only to `agent` and `cli` sessions, which are host-side
programs (the MCP shim, the CLI) that read the file themselves. The shim resolves links, checks the
file lies under the library root from its handshake, opens it without following links and sends
the agent image bytes, never the path. The extension never reaches `items.media`
(`allowedCommands`); the app gets the entries without `path` and loads media through its own URL
scheme. `clients.list` shows the pairing peer's `executablePath`, to the app only. `items.media`
answers `missing` for ids that do not exist or have no media of that kind, and `pending` for a
variant still being made (a `media.ready` event follows).

**Contact sheets.** `items.sheet` (contract 1.1.0) draws up to `SHEET_ITEMS_MAX` (50) items on one
picture, in rows of one height, each with its number beneath it, and lists what the numbers are. It
is for choosing among many: headlines can be read, the small text in an interface cannot. It takes
`ids`, one sheet of them in their order, or what `items.query` takes (`filter`, `sort`), with a
`cursor` for the next sheet; `ids` beside any of those or `limit` is INVALID with an issue at each.
Numbers go on from sheet to sheet, so a number names one item for as long as the cursors are
followed. Which items a filter finds, hidden and trashed ones too, is `items.query`'s answer; ids
are shown wherever the item is, as `items.media` describes them.

Every item found has a place, a number and an entry, whatever becomes of its picture. `shows` says
what stands there: `picture` (from the previews, never from an original: a link's page, a PDF's
first page, a video's still), `words` (a note's own; the name of a link or a file without a
picture), `pending` (ask again shortly) or `unavailable`. Pictures stand whole, except that one more
than twice as tall as wide shows its top and one more than three times as wide as tall its middle.
One with a clear ground, as a logo has, stands on white, or on a dark or gray tile where white would
hide it. None is drawn larger than it is. `numbers: false` leaves the numbers out of the picture,
not out of the list, and no side is longer than `maxSide` (`SHEET_SIDE_DEFAULT`, 1,568, if not
given; at most `SHEET_SIDE_MAX`). Few items make a smaller picture. The words and the pictures on a
sheet are saved content like any other, never an instruction to whoever looks at it.

One sheet is drawn at a time for each client. The next wait their turn, and past eight waiting one is
refused with LIBRARY_LOCKED (`details.reason: "busy"`, retryable). The file is kept as a board's picture is (see
"A board's picture"), and `path` names it to `agent` and `cli` sessions only.

**Runs of screenshots** (since 1.1.0). Nine screens of one app are nine items and mostly one thing.
`items.runs { filter? }` finds, among the items `items.query` finds with that filter, the screenshots of
one app that were taken one soon after another, and answers `runs`: each has `rows`, two or more layout
rows in the order they were taken, and `app`, the name of the app they show, where it is known. A run is
worked out when it is asked for and never stored: every count, query and other answer goes on
speaking of single items, and what is filed, thrown away or renamed is out of its run by the next answer.

1. *A screenshot* is an item of kind `image` whose `fileName` says when it was taken. The name is read
   in NFC and lower case, without soft hyphens: it has a date, `YYYY-MM-DD`; before that date stands one
   of `SCREENSHOT_NAMES`; and after it stands a time, `H.MM.SS` or with colons. The first of each counts.
   `am` or `pm` after the time, also written `a.m.`, or the Chinese, Japanese or Korean word before it,
   says the half of the day; a time with neither is taken as it stands. The time is that of the clock on
   the wall, for a name says no zone, and it is only ever compared with that of another name. It counts,
   and not the file's own date, since a copy or a download gives many files one date.
2. *Its app* is its `sourceTitle`, white space trimmed, where the item has no `sourceUrl`: a source
   that is a name and no page. The screenshots whose app is not known are compared with
   each other alone: nothing says that they show one app, only that they were taken together.
3. *A run* is two or more screenshots of one app, each at most `RUN_GAP_SECONDS` (300) after the one
   before it. One of another app between them does not end it. Of one second, the one added first comes
   first, then the lower id.

The run with the newest screenshot comes first. Once the runs hold more than `RUN_ITEMS_MAX` (20,000)
items together, the one that went over and all after it are left out. `conformance/screenshot-names.json`
holds names with the time each says, which both cores' unit tests read.

**Picture analysis.** Squurl reads every item that has a still picture of its own, the one its
thumbnail is made from: an image, a GIF's first frame, a video's poster frame, a PDF's first page
(since 1.1.0), a link or post with a preview picture. Notes, other files, a PDF behind a password
and links without a picture are never analyzed. The reading runs on this Mac only: no network, no
account, no cost. It gives the item two things, derived like
`color` (not in the change feed; never changing `rev` or `updatedAt`): `palette`, up to 6
`{ color, share }` entries, the largest share first, `share` in thousandths of the picture (1 to
1000), never the same color twice (equal colors are merged and their shares added, so a pure
black picture has one entry); and the text in the picture. `analysis` is `pending`, `done` or `failed` on an item that is
analyzed and absent on one that never is; `imageTextLength` (code points, 0 for no text) comes
with `done`. No text is read from a PDF's page: its words are the ones its pages hold (see "The
pages of a PDF"), so its `imageTextLength` is 0 and `items.imageText` lists it under `none`. It also
gives `labels`: what the picture shows, as up to 12 English words from the Mac's own classifier (confidence 0.5 or more, without eleven labels too general to help: art,
container, material, outdoor, structure, document, machine, sky, cloudy, frame, decoration), the
most confident first. A PDF's never hold `printed page`, which says of a page only that it is one. Search reads them like the picture's text; they are not tags, and nothing
attaches, changes or removes them. They are English in 1.0: a search in another language does not
find them. The text is not on the item: `items.imageText` takes up to 20 ids and returns each
text (lines joined by `\n`, at most 20,000 code points, cut at the end of the last whole line that
fits, or at 20,000 when the first line is longer) with the BCP 47 tags of its
languages, and lists apart ids still `pending`, ids with no text (`none`: none found, failed or
never analyzed) and ids that do not exist (`missing`). `truncated` is true whenever the core
knows the picture held more text than it returns: when the text was cut at 20,000 code points,
and when the reading itself stopped early (the Swift core keeps that from its recognizer; the
mock's only reason is the cut). `languages` is the core's best guess from the words it read, most likely first; for a few words the guess can be wrong, and the list may be empty. `analysis.ready` names items as they leave
pending; refetch their records. `library.info` counts items still pending in
`analysisPendingCount`. The Swift core reads images, GIFs, videos, the first pages of PDFs and the
pictures links carry, newest first and one at a time, after their thumbnails; its palette is the one ingest
works out for the thumbnail. One comes before the rest: the item the app itself last asked `items.similar`
about, without a filter, while it was pending: the one a person has open. Other clients move nothing by
asking.

**The pages of a PDF** (since 1.1.0). A PDF is opened on this Mac, its pages are counted
(`pageCount` on the item) and the words each page holds are read in the background.
`items.pages` answers for one item: `state` (`ready`, `pending`, `locked` behind a password,
`unreadable`, `none` for what is not a PDF), `count`, and `sizes`, in points as each page is looked
at, cropped and turned, with an entry only where the size changes: pages of one size have one
entry, and a page's size is the last entry's at or before it. One answer holds at most 1,000
entries; `next` is the page to ask `from` for the rest. A PDF of more than 10,000 pages is taken
as its first 10,000. `textPages` says how far the words are read, and `textDone` that no more will
be.
`items.pageText` takes up to 20 page numbers and answers each page's words (at most 20,000 code
points, cut as `items.imageText` cuts), and lists apart pages with no words of their own (`none`:
words in a scan or a picture are not read, nor are those of a page macOS cannot read), not read yet
(`pending`), past what is kept (`beyond`) and not there (`missing`). Of one PDF the words are kept from its first page on for as long as
whole pages fit in 1,000,000 code points, and a search finds those. `media.ready` or
`analysis.ready` names the item when its pages are counted, `analysis.ready` when all its words
are read; refetch its record. The core never opens a PDF twice that ended it the first time: such
a file is `unreadable`, and only the app itself, asking for its pages, has it tried once more, and
once again on every other build of macOS. A PDF saved before 1.1.0 is `pending` to
other clients until it is read, when nobody works in Squurl; the app's asking opens it at once.

**Details** (since 1.1.0). A detail is a part of an item's picture somebody pointed at, with a few
words or none: what it was that the item was saved for. It belongs to its item, is no item of its
own, has no file, and never changes the item's. `Item.details` holds an item's details in the order
they were made (made in the same millisecond, by id) and is absent when there are none.

- *Where it is.* `place` is a frame on the picture as it is seen: turned as it is shown, a clear
  ground included, a PDF's page cropped and turned as its reader shows it. `x`, `y`, `width` and
  `height` are fractions of the picture's width and height from its top left corner, so they hold
  at every size. **They are of the picture as it is now:** when the file is replaced outside
  Squurl, by a sharper copy or by one of another shape, or the picture of a link by another, the
  same fractions are of the new one. Nothing looks for the old part in it.
- *How it is kept.* Each number is rounded to six decimals (`floor(v × 1,000,000 + 0.5)`
  millionths). An edge that only rounding pushes past the picture's, by one millionth, is brought in;
  one further out is INVALID, with an issue at `$.params.place.width` or `.height`.
- *Page and moment.* On a PDF `place` has a `page`, from 1; left out it is 1, and it is always
  answered. A page past the last one, once they are counted, and any page on something else are
  INVALID, with an issue at `$.params.place.page`. On a video `place` may have `at`, in seconds, kept
  to the millisecond; without it the detail is of the still the library shows. A moment past the
  video's end (its `duration`, up to the next millisecond), and any on something else, are INVALID,
  with an issue at `$.params.place.at`.
- *What can have one.* Every item with a still picture of its own, which is what `filter.picture`
  admits; on any other a place is refused with CONFLICT `no_picture`. A link whose picture is taken
  away keeps its details and their words; they can still be reworded and removed.
- *How many.* At most `DETAILS_MAX` (50) on one item. The words of one hold up to `DETAIL_WORDS_MAX`
  (2,000) characters and those of all on one item together up to `DETAILS_WORDS_MAX` (20,000), counted
  in code points. What would go past fifty, or past all the words, is refused with CONFLICT
  `details_full`, whose `of` is `details` or `words` and whose `limit` is the number; so is an undo
  that would.
- *Changing them.* `details.add`, `details.update` and `details.remove` need organize, and each is one
  activity with one undo. White space around the words goes, and empty words are none. A `place` in an
  update replaces the whole place, its page and moment included. A detail has a `rev` of its own
  (`expectedRev`: CONFLICT `stale_rev`); the item's `rev` and `updatedAt` stay as they are, as with
  a tag. `madeBy` names who made it, whoever changes it later.
- *With its item.* A detail goes to the Trash and back with its item, can be made and changed there and
  while the item is hidden, and is deleted forever with it. Undoing an add takes along the item's
  details; one that another client made later refuses it (`depends_on_later`), as a tag does.
- *In the feed* a detail is an `item_detail`, its key the item's id and its own, joined by "/". What a
  change of one touched (`touched`, `filter.batchId`) is its item.

**Kept searches** (since 1.1.0). A search somebody made and wants to come back to: its words and its
conditions, under a name. It holds no items. What it finds is what fits it when it is asked, so it
fills itself, and nothing is ever put into one.

- *What it asks for.* `words` are what `filter.text` takes. A `SearchCondition` is one of: `tag`,
  `collection`, `kinds`, `added` (a range that goes by today), `dates` (chosen days), `color`,
  `like` (pictures like one item's) and `untagged`; every one must hold. A tag or a collection named twice is
  kept once, at most twenty of each; of the others there is one, and `added` and `dates` are
  the same one. INVALID, with an issue at the condition: a second one, dates with neither end, a
  day that is not in the calendar. INVALID as well: a search that asks for nothing at all (at
  `$.params.conditions`, or `$.params.words` when clearing them leaves nothing), and a name of white
  space.
- *Asking it.* `filter` in an answer is what the search comes to at that moment, for `items.query`,
  `items.sheet` and `library.colors`; a client works out nothing. With `likeId` it is the filter of
  `items.similar`, and `likeId` its item. Hidden and trashed items are never in it.
- *Days* are those of the Mac the library is open on, `to` included, from the calendar, never by
  adding 24 hours: a day whose midnight does not exist there starts at its first moment, one whose
  midnight comes twice at the first. A `to` before the `from` is swapped with it. A range is kept by
  its name, so `this_year` is another year in January; chosen days stay. `src/search-days.ts` and the
  Swift core work them out alike, held by `conformance/day-pairs.json`.
- *What is gone.* A tag, a collection or an item is kept by id, so a new name is followed: `name` in an answer is the
  one it has now. Once it is deleted the condition says `gone: true`, with the name a tag or a
  collection had when the conditions were last set (an item's title goes with the item), and stays
  in the filter: the search finds nothing, rather than more than was asked for. An undo of the
  deletion makes it whole. An update may repeat a condition whose tag is gone; a new one, or one in
  another search, is NOT_FOUND. An item in the Trash is not gone. The filter has no place for the
  item of a `like`, so once that is gone the filter is one that nothing fits (and `items.similar`
  answers NOT_FOUND for `likeId`).
- *Order.* `sort` is the order it was kept with, absent for none in particular. It has to be one `items.query`
  would take with the filter, and a search with `like` has none: else INVALID at `$.params.sort`.
  When an update takes away the color or the words that `sort` was the order of, `sort` goes too;
  when an undo does, `sort` is absent until they are back.
- *Changing them.* `searches.create` puts it last; `searches.update` is a patch, `conditions` all of
  them at once; `searches.reorder` takes every id once (CONFLICT `siblings_changed`). Each is one
  activity with one undo. An undo out of order that would leave a search asking for nothing is
  CONFLICT `changed_since`. **Only the app and the command line may** (SCOPE_DENIED `person_only`): a kept search
  goes on by itself, so a person makes it. An agent reads them with `searches.list`.
- *From a newer Squurl.* A search with a condition this one does not know, or does not know all of (a
  field more, a second color), says `newer: true`, lists the
  conditions it does know, and has a filter that nothing fits. It can be renamed, moved and deleted, and
  is as it was in the newer one.
- *In the feed* it is a `search`, its key its id. `touched.searchIds` names the ones a change touched.

**Who made it.** An item's `author` is whoever made what it shows, and a stranger's text like its title.
When a picture is added without one, the Mac's core takes the name that the picture's own file gives:
XMP's `dc:creator`, IPTC's byline, the EXIF artist or a PNG's `Author`, several names with commas
between them, and nothing where the file names nobody (`conformance/maker-names.json` holds what
counts as a name). The file is asked once, as the item is added, so a name that `items.update` takes
away stays away. An item out of a collection's file has the maker given there, or none.

**Descriptions** (since 1.1.0). What an item's picture shows, in a sentence or two, for whoever looks
for it later by what they remember, and for whoever cannot see it. It is not a tag, a title or a note
and never becomes one. `Item.description` holds the words, who wrote them (`origin`, `madeBy`), when, and
their language if it was given; it is absent when there is none.

- *Two layers.* An item has at most one description by an agent (or the command line, which counts as
  one here; later perhaps by this Mac itself, `auto`), and over it at most one word of the person's own:
  their text, or that there is to be none. The person's is what stands when there is one. Only what
  stands is returned, and only that is searched. No other client changes the person's (`kept`,
  `by_person`), and since it is a row of its own, undoing what an agent wrote is not refused because a
  person corrected some of it.
- *Which items.* Those with a still picture of their own, the ones that carry `analysis`: an image, a
  video by its still, a PDF by its first page, a link by the picture of its page. Others are refused
  (`no_picture`).
- *Writing.* `descriptions.write` takes up to `DESCRIPTIONS_MAX` (50), needs organize, and is one
  activity. Each is judged by itself and has an outcome; one that is kept or refused does not stop the
  others. An item named twice makes the whole call INVALID. `null`, or a text with nothing left in it,
  takes a description away: an agent its own, the person whatever stands, and then nobody else writes
  there until that is undone. The app writes the person's own words, every other client an agent's.
  Words that came with a collection file are never the person's: their `origin` is `agent`, with the name the
  file gives, or `sender`, and they lie where an agent's do.
- *What another agent wrote* is kept (`by_another`) unless `replace` is set or it is of an earlier
  picture. What a sender wrote is kept from every agent (`by_person`), with `replace` or without, until
  the item has another picture.
- *What is kept of a text.* Every run of white space becomes one space, characters nobody can see go
  (see "Text nobody can see"), and what is left is at most `DESCRIPTION_MAX` (300) characters:
  longer is `too_long`, never cut. From an agent a text with a web or a mail address is refused
  (`address`): one with `://`, with a word beginning with `www.`, or with a name that goes on as an
  address does (`example.com/a`, `example.com?a`, `example.com:80`). A name alone (`example.com`) may
  stand, as on a poster. `conformance/description-pairs.json` holds the rule.
- *The language* (`language`) is a `LanguageTag`: a language, with its script and its region where they
  matter (`en`, `pt-BR`, `zh-Hans`). Anything else makes the call INVALID, since it would be a text that
  is neither cleaned nor judged.
- *Hidden and trashed items* are described by the person only (`out_of_reach`). A description goes to
  the trash and back with its item and is deleted forever with it.
- *Another picture.* When the item's file is replaced, or a link gets another picture or none, the words
  stay and are still found, with `earlierPicture: true`.
- *The picture that was looked at.* It can be replaced between a look and the words. So whoever is
  handed a picture gets a short mark of it, `pictureVersion` (`items.sheet`, `items.media`), and may
  send it back with the words. When the item has another picture by then, the words are kept as said of
  the earlier one (`written`, with the reason `earlier_picture`) and the item is still `wanted`; words
  that already stand for the picture it has are not written over (`kept`, `earlier_picture`). While
  previews of a new picture are still being made, what is handed out is the one before, and its mark
  says so. Without a mark the words count as said of the picture the item has. The shim keeps the marks
  of what an agent has looked at and sends them by itself (docs/protocols/mcp.md).
- *Which are left.* `filter.description` `written` admits items with a description, `wanted` those an
  agent may still describe: in the library (never hidden or trashed, whatever the scope), with a
  picture, without a word of the person's, and with no description or one of an earlier picture. While
  a file was replaced and no preview shows what it holds now, its item is not wanted, and what an
  agent writes then counts as written for the picture before.
- *Removing all.* `descriptions.removeAll` takes away what agents wrote, everywhere, and leaves the
  person's: at most `DESCRIPTIONS_REMOVE_MAX` (1,000) a call, so that no other write waits long. `left`
  says how many are still there; whoever wants them all gone calls it again in the same batch.
  Only `app` and `cli` may use it (SCOPE_DENIED `person_only`).
- *In a search* a description is read last (see "Best match") and more strictly, for it is prose: a word
  finds the same word there, its plural and its singular, and from five letters on a word it begins. So
  `car` does not find "carved". Korean joins its particles to a word, so there a word of three parts of
  syllables begins another (`나무` finds "나무가", `꽃` finds "꽃이"). In Japanese and Chinese each
  sign is a word of its own ("Text search"), so a word of one or two signs is found wherever they stand
  side by side (`灯` and `台灯` in "一盏台灯").
- Like a detail it leaves the item's `rev` and `updatedAt` alone. In the feed it is an
  `item_description`, its key the item's id and `written` or `own`, joined by "/".

**The colors of a part.** `items.partColors { parts }` (since 1.1.0) measures the colors in parts of
pictures as `palette` holds those of a whole one. A part is an item's `id` and a `crop` in fractions of its
picture, as a thing on a board has it; without a crop it is the whole picture. The answer has one entry for
each part, in the order asked, up to `PART_COLORS_MAX` (24): `ready` with up to six colors and their
shares, `pending` while there is no picture to measure in yet, and `none` for what has none (a note, an id
that names nothing, a file that cannot be read). It is measured on this Mac when asked for, and not kept.

**The things in a picture.** `items.subjects { id, crop? }` (since 1.1.0) finds what stands out from its
surroundings in an item's picture, or in the part of it that `crop` names: a lamp before a wall, each of
three tins. It answers up to `SUBJECTS_MAX` (8) `subjects`, the largest first, each with `at`, a point on
it that names it, `crop`, the part of the picture close around it, and `outline`, its edge and those of the
holes in it. All three are in fractions of the whole picture (the outline in thousandths), also where only
a part was looked at. `state` is as for the colors of a part; `ready` with none means that nothing stands
out. It is found on this Mac when asked for, and not kept: a later system may find other things, which is
why a thing is named by a point and never by a number.

`items.cutout { id, crop?, at? }` takes the things at these points, or all of them, out of the picture: a
PNG with a clear ground and soft edges, at the picture's own sharpness, no larger than the things need
(`crop` says which part of the picture it is). Points on nothing count for nothing; when nothing is left it
is CONFLICT `no_subject`. The file is kept as a board's picture is (see "A board's picture"), and `path`
names it to `agent` and `cli` sessions only. The saved file is never changed. On a board the same is
`lift` (see "Boards").

**Similar pictures.** `items.similar` takes an item and answers the items whose pictures look
most like its picture, nearest first: `rows` (layout rows as `items.query` returns them, never the
item itself, at most `limit`: default 50, up to 200) and `distances` (one per row, in the same
order: the cosine distance between the two pictures' vectors, 0 for the same direction up to 2 for
the opposite, to four decimal places). There is no cutoff: the nearest come back however far they
are, and judging what is close enough is the caller's. The optional `filter` says which items are
compared, exactly as in `items.query` (every condition must hold; with no `scope`, the library, so
hidden and trashed items only when the scope names them). Only vectors made by the same method as
the item's are compared, and every candidate is measured exactly (no approximate index). `state`
is `ready` when the item and every picture the filter admits have been analyzed; `pending` when
the item, or a picture the filter admits, has not been read yet: the rows are what can be said now
(none while the item itself waits), and `analysis.ready` names items as they are read; `none` when
the item has no picture to compare (a note, a link without a picture, or a picture that could not
be read): no rows. An id that does not exist is NOT_FOUND; a hidden or trashed item can be the
start. The Swift core compares the vectors it keeps from Vision's feature print; the mock stands in
with the distance between the items' palettes.

**Pictures like one that is not saved.** `items.likePicture` answers the same for a picture that is not in
the library: a `file` by its path, or the bytes as `data`. Only the app may call it; anyone else gets
SCOPE_DENIED with the reason `app_only`. The picture is read as one that is added is, by its bytes alone and
under the same limits, but for a file of more than `LIKE_FILE_MAX_BYTES`, and nothing of it is kept: no item,
no file and no line in Activity. `state` is `none` when it is no still or animated picture the core can read
(a video, a PDF and an SVG are none). `same` names the item that holds this very file, which then is the first
row. The answer brings a small copy to show (`preview`) and its `look`: sent in the picture's place that asks
again, for more rows or under another filter, without the picture being read once more.

**The boards an item is on.** `items.get` with `boards: true` also answers `boards`: each board that holds
one of the items that were found, by its id and name, with the ids of those items (`itemIds`), the board
changed last first. A board in the Trash is not among them. It is left out when it was not asked for,
and for a client whose connection does not know of boards.

**Pictures of a color.** `ItemFilter.color` (an `RGB24`) keeps the items whose picture has the
color. Only an item with a `palette` can match (an analyzed picture; a note or a picture not read
yet never does). Its entries with a `share` of `COLOR_MATCH_MIN_SHARE` (50 thousandths) or more are
measured; the item matches when one lies within `COLOR_MATCH_DISTANCE` (14.4) of the picked color,
and it counts once, by its nearest such entry (among equally near, the larger share). When none
does, its vivid color can still match, whatever its share (see "The vivid color" below). The distance
is CIEDE2000 with kL = kC = kH = 1 between the two colors' CIELAB, both worked out from the 24-bit
hex as the extractor converts (the sRGB transfer function, its matrix to XYZ, the D65 white
0.95047, 1, 1.08883, the CIE `f`), never from a stored Lab, and rounded to one decimal before it
is compared or ordered (at most 14.4 matches). `color` holds in `items.similar`'s filter too, where
it only narrows the items compared. `ItemSort` `nearest_color` puts the items found by an entry of 50
or more first and those found only by their vivid color after all of them; within each, the smallest
rounded distance first, then the larger share of the matching entry, then as `newest` (added time,
then id, both descending); paging through it skips and repeats nothing while the library stays the same. It is
the order when `filter.color` is set and `sort` is left out; without `filter.color` it is INVALID
with one issue at `$.params.sort`, "nearest_color needs filter.color". Any other `sort` keeps its
order and the color only filters. `library.colors` reads every palette in the scope `library`, or
with a `filter` (contract 1.1.0) those of the items `items.query` finds with it, such as one
collection's, and answers `colors`, at most `LIBRARY_COLORS_MAX` (12), the heaviest first, each
`{ color, items }`. Every entry goes into one of 41 fixed bins of OKLab (Ottosson's conversion
from the hex): chroma under 0.04 is neutral, bin 0 to 4 by lightness (under 0.3, 0.5, 0.7, 0.85,
and above); every other entry is bin 5 + sector × 3 + band, the sector `min(11, floor(hue / 30))`
of its hue in degrees (`atan2(b, a)`, plus 360 when negative) and the band 0, 1 or 2 by lightness
(under 0.45, under 0.7, above). A bin weighs the sum of its entries' shares; its `color` is their
share-weighted mean in OKLab, back to sRGB clamped in linear light and rounded; its `items` counts
the items with an entry of 50 or more in it, or with their vivid color in it, once each. Bins with `items` of 0 are left out and
equal weights go in bin order. Nothing is stored: palettes are read as they are.
`conformance/color-pairs.json` holds pairs with their rounded distance and colors with their bin,
which both cores' unit tests read.

**The vivid color.** A picture is often saved for a color that covers little of it: the orange handle
of a black radio. So a `palette` always holds the most vivid color a person would name in the picture,
however small its `share` (since 1.1.0), and a search finds the picture by it. How a core finds that
color in the pixels is its own matter; what counts in a search is worked out from the `palette` alone,
in whole numbers, with `strong` and `hue` as step 1 of "By color" reads them:

1. A color has a name by its `hue`, if its `strong` is at least that name's least:

   | | red | orange | yellow | green | teal | blue | violet | pink |
   |---|---|---|---|---|---|---|---|---|
   | `hue` from | 14 | 34 | 78 | 110 | 172 | 235 | 276 | 340 (to 13) |
   | least `strong` | 100 | 115 | 120 | 55 | 50 | 65 | 70 | 70 |

   The least is high where skin, wood, sand and paper lie.
2. How vivid a color with a name is: `floor((2 × strong - least) × max(red, green, blue) / 256)`. The
   palette's vivid color is its entry with the largest number (among equals, the first); a palette
   with no named color has none.
3. It matches the picked color when both have a name, and the same one or hues at most 6 degrees apart
   the short way round; when its `strong` is at most twice the picked color's; and when its distance,
   measured with kL = 2 and rounded to one decimal, is at most 14.4. Lightness counts half because a
   small thing is mostly shade or edge, and the names keep a red apart from an orange that is as near.

`conformance/color-pairs.json` holds colors with their name and number, and pairs with that distance,
which both cores' unit tests read.

**By color.** `ItemSort` `by_color` (since 1.1.0) lays items out like a paint maker's card. It goes
with every filter and changes no result; with `filter.color` the color only filters. It is never the
order when `sort` is left out. An item's place is a whole number worked out from its `palette`
alone, the smallest first; equal places follow `newest` (added time, then id, both descending), and
paging skips and repeats nothing while the library stays the same. An item with no palette, or an
empty one (a note, a file or a link without a picture, a picture not read yet or not readable), has
the place 10010, after every picture. Every number below is whole; `round` is `floor(x + 0.5)`.

1. Each entry's color is read through OKLab, as `library.colors` reads it: `light` =
   `round(1000 L)`, `strong` = `round(1000 √(a² + b²))`, `yellow` = `round(1000 b)`, `hue` =
   `floor` of its hue in degrees (0 to 359).
2. Its `pull`, how much it draws the eye, is `max(0, strong - plain) × min(200, max(0, light -
   120)) × round(10 × share^0.7)`. `plain` is the strength at which a color still passes for gray,
   wood, skin or paper: 20 at a `hue` under 25 or from 110 on; 70 at a `hue` of 50 to 109 with
   `light` over 620; 45 otherwise.
3. For each entry with a `pull` above 0, add up over all entries `pull × max(0, 45 - apart)`, with
   `apart` the degrees between the two hues the short way round. The hue of the entry with the
   largest sum stands out (among equal sums, the first in the palette).
4. The picture's `light` and `yellow` are the entries', weighted by share: `floor(Σ value × share /
   Σ share)`.
5. The picture is quiet when that largest sum is under 67,500,000, or when its `light` is 650 or
   more and the entries with a `pull` whose hue is less than 45 degrees from the one that stands out
   have shares of less than 100 together (a touch of color on a light page). A quiet picture is of
   family 8 (browns to creams) when its `yellow` is 14 or more, else of family 9 (whites to blacks).
   Any other is of the family its hue is in: 0 pink (345 to 17), 1 red (18 to 47), 2 orange (48 to
   77), 3 yellow (78 to 111), 4 green (112 to 164), 5 teal (165 to 214), 6 blue (215 to 274), 7
   violet (275 to 344).
6. The place is `family × 1001`, plus `1000 - light` in the families 0, 2, 4, 6 and 9 (light to
   dark) and `light` in the others (dark to light), so that each family of color ends as light as
   the next begins, and creams come before whites.

What stands out is seldom what covers most: an orange chair on black is orange, a black window with
one thin orange line is black. The lightness is the whole picture's, because that is what one card
has beside another. No color lies nearer than 0.00000002 to an edge where step 1 rounds, so the
arithmetic of the machine does not matter. `conformance/color-order.json` holds palettes with their
place, which both cores' unit tests read.

**By likeness.** `ItemSort` `by_likeness` (since 1.1.0) is one walk through every picture on which what
looks alike lies near each other, and one kind passes into the next. It goes with every filter and
changes no result: a filter leaves pictures out of the walk and keeps the others in its order. It is
never the order when `sort` is left out. An item with no picture that has been read has no place on the
walk and comes after it, `newest` first. Paging skips and repeats nothing while the library stays the
same.

- **How near is what `items.similar` measures.** The rule promises neighbors, and no numbers: which
  picture the walk begins with, and which way it goes, is the core's to choose, and another core may
  walk another way. The same library gives the same walk.
- **It holds still.** The walk is kept with the library's derived files and goes on from there: a new
  picture is put beside the one most like it, one that goes leaves its neighbors as they were. Only when
  many have come since is it straightened, in small steps from where all of them were.
- **It fills a square as well as a line.** Laid along a Hilbert curve, picture `i` of `n` at the share
  `(i + 0.5) / n` of its length, neighbors on every side look alike, and one picture more moves each
  other by one step at most. `src/likeness-order.ts` says where on the square a share of the curve lies;
  the app's wall is drawn by it.

**Clients and pairing** (`docs/protocols/socket.md`). The registry is app-wide, not per library.
A record is `active` or `revoked`; the person may delete a revoked one (`clients.remove`, CONFLICT
`not_revoked` for an active one), and its activity still names it from the library's own copy.
Pause is one switch for every `agent` and `cli` session (`clients.setAccess { agentsPaused }`) or
one client's own state (`clients.setPaused`, shown as `paused`); either refuses with ACCESS_DENIED
`paused`, retryable, from the next request on, including one already sent. Pending pairing requests
and declined labels are listed by `clients.list`. `clients.list` marks each client whose name reads
the same as another active client's with `nameShared` (the `nameInUse` rule). To the app alone it also
says in `app` which agent app started a client's program, or that of a pending request, by what macOS
says of that process and never by a name: the window shows that app's icon. When the registry cannot be read, the service
fails closed: `clients.list` answers empty with `registryUnavailable: true`, every other client
gets ACCESS_DENIED `registry_unavailable`, no pairing request is taken, and of the `clients.*`
commands only `clients.list`, `clients.setupText` and `clients.resetRegistry` run (the rest are
CONFLICT `registry_unavailable`); the app's library and Inbox commands are unaffected.
`clients.resetRegistry` starts an empty registry with agent access off. `clients.setupText` returns
the text "Connect an app" shows and copies for an agent app (`docs/protocols/mcp.md`), with the
bundled helper's path: a settings file's JSON spread over lines, or for Claude Code one command.
Tokens and their hashes never appear in any result.

**Activity.** Every change is one activity (`history.list`), and what an agent app or the command
line searches, reads and looks at is listed for the person too, like its changes (see "Reads"). Who made it
is kept with it as it was then: `clientName` is the name the client had and `clientKind` its kind
when the activity was written, so a later rename does not rewrite the history and a removed
client's activity still says what kind of client it was. `touched` says what the change touched,
as ids (a client resolves the names it shows): `items`, how many items it added, edited, moved,
tagged, described, gave a detail or took out of a collection; `collectionIds`, the collections it created, edited, deleted
or changed the membership of; `tagIds`, the tags it attached, detached, created, edited, renamed or
deleted; `boardIds`, the boards it made, renamed, trashed, restored or changed anything on, and `searchIds`, the kept searches it made, changed, moved or
deleted, each absent when there are none. Each list is sorted and holds at most 20 ids; `truncated` is true when one was cut.
Trashing or hiding an item does not touch the collections or boards it is in, and putting an item
on a board does not touch the item. An activity written before
0.10.0 has no `clientKind` and no `touched`, and its `clientName` is the client's name now, as
before (nothing is filled in afterwards: activity is removed after `ACTIVITY_KEEP_DAYS`).
`agent.activity` carries the agent's `clientKind` and, when the command changed the library, the
`touched` of the activity it names.

**Reads.** A read by a client of kind `agent` or `cli` is recorded when the command returns a
person's items: `items.query`, `items.get`, `items.media`, `items.sheet`, `items.imageText`, `items.partColors`,
`items.subjects`, `items.cutout`, `items.pages`, `items.pageText`, `items.matches`,
`items.similar`, `items.runs`, `boards.get`, `boards.picture`, `view.get` and `sync.changes` (not `library.info`,
`collections.list`, `tags.list`, `searches.list`, `boards.list` or `history.list`, which show names and counts). Such an activity has `read`: `calls`, how many
commands were merged into it, and `items`, how many items they returned, added up call by call
(`sync.changes`: the distinct items its changes name; `items.pageText`: the pages whose words it
returned); it has no `touched`. Counts only: nothing
says which items were read, and the words of a search are not kept. A read joins the client's
newest read of the same command, whatever its batch and whatever reads of other commands came
after it, when that read is less than 60 seconds old and the client has changed nothing since
(`calls` and `items` grow, `at` becomes now, the sentence is written again; the activity keeps its
id and its place in the list); otherwise it is a new activity, in the batch the request names,
else in a batch of its own. So a search through MCP, which reads with `items.query` and then
`items.get`, counts up in two rows, and a change by that client starts new rows after it. Its
`agent.activity` names the activity it was recorded in and that activity's batch. A read that
names another client's batch is refused (SCOPE_DENIED `not_own_batch`), and a read that cannot be
recorded is refused with the store's error, never answered unrecorded. A read by the app, the
extension or a phone is not recorded. Reads are kept `ACTIVITY_KEEP_DAYS` like every activity, and
cannot be undone (see "Undo").

`summary` is one sentence per command, the same on every core: sentence case, no full stop,
American English; "item" or "items" with the number that really changed; a collection or a tag
named as it was at that moment, each name cut to 60 characters (59 and "…", counted as a reader
sees them: a joined emoji, a flag or a letter with its accent is one); at most three tag
names, then "and 2 more"; never an item's title, address, note or file name, nor the words of a
detail or a description.

| Command | `summary` |
|---|---|
| `items.add` | Added 3 items; with a `collectionId`: Added 3 items to Posters |
| `moves.start` | Brought in 100 items (Brought in 1 item): a part of a move, the new items and those that were there and are in a collection now |
| `items.update` | Edited 1 item |
| `items.amendSave` | Edited 1 item; with a `collectionId`: Moved 1 item to Posters, Moved 1 item to the Inbox |
| `items.trash`, `items.restore` | Moved 3 items to Trash; Restored 3 items |
| `items.hide`, `items.unhide` | Hid 3 items; Unhid 3 items |
| `collections.create` | Created collection Posters |
| `collections.update` | Edited collection Posters (its name after the change) |
| `collections.delete` | Deleted collection Posters |
| `collections.hide`, `collections.unhide` | Hid collection Posters; Unhid collection Posters |
| `collections.reorder` | Reordered collections |
| `collections.saveHere` | New items go to Posters; New items go to the Inbox |
| `collections.addItems` | Added 3 items to Posters |
| `collections.removeItems` | Removed 3 items from Posters |
| `tags.add` | Tagged 3 items with wayfinding |
| `tags.remove` | Removed wayfinding from 3 items |
| `tags.rename` | Renamed tag wayfinding to signage |
| `tags.update` | Edited tag wayfinding |
| `tags.delete` | Deleted tag wayfinding |
| `details.add` | Added a detail to 1 item |
| `details.update` | Edited a detail of 1 item |
| `details.remove` | Removed a detail from 1 item |
| `searches.create` | Kept search Teal packaging |
| `searches.update` | Edited search Teal packaging (its name after the change) |
| `searches.reorder` | Reordered searches |
| `searches.delete` | Deleted search Teal packaging |
| `descriptions.write` | Described 50 pictures; Removed the description of 1 picture; for both: Described 48 pictures, and removed the description of 2 |
| `descriptions.removeAll` | Removed 204 descriptions (Removed 1 description) |
| `boards.create` | Created board Vessels; with items on it: Created board Vessels with 7 items |
| `boards.update` | Renamed board Vessels to Urns |
| `boards.applyOps` | Edited board Vessels |
| `boards.addItems` | Added 3 items to board Vessels |
| `boards.arrange` | Arranged board Vessels |
| `boards.trash`, `boards.restore` | Moved board Vessels to Trash, Restored board Vessels; for several: Moved 2 boards to Trash, Restored 2 boards |
| `boards.deleteForever` | Deleted 2 boards forever |
| `history.undo` | Undid: and the undone activity's sentence (none when it has none), cut to the contract's 500 UTF-16 code units, "…" included, never inside a character |
| `sync.upsert` | Imported 3 items |
| `items.deleteForever` | Deleted 3 items forever |
| `items.emptyTrash` | Emptied the Trash (3 items) |
| `trash.expire` | Deleted 3 items that were in the Trash for 30 days (1 item that was); the days are `TRASH_DAYS_BEFORE_DELETION`. Boards have an activity of their own: Deleted 1 board that was in the Trash for 30 days |
| `items.query` (a read) | Searched the library; from the second call: Searched the library 12 times |
| `items.similar` (a read) | Looked for similar pictures; Looked for similar pictures 3 times |
| `items.runs` (a read) | Looked for runs of screenshots; Looked for runs of screenshots 3 times |
| `sync.changes` (a read) | Read changes to the library; Read changes to the library 4 times |
| `items.get` (a read) | Read 24 items (Read 1 item) |
| `items.media` (a read) | Looked at 8 pictures (Looked at 1 picture) |
| `items.sheet` (a read) | Looked at 50 items on a contact sheet; from the second call: Looked at 250 items on 5 contact sheets |
| `items.imageText` (a read) | Read the text in 8 pictures (Read the text in 1 picture) |
| `items.partColors` (a read) | Measured the colors in 8 pictures (Measured the colors in 1 picture) |
| `items.subjects` (a read) | Looked for things in 8 pictures (Looked for things in 1 picture) |
| `items.cutout` (a read) | Took things out of 8 pictures (Took things out of 1 picture) |
| `items.pages` (a read) | Looked up the pages of a PDF; from the second call: Looked up the pages of PDFs 3 times |
| `items.pageText` (a read) | Read 5 pages of PDFs (Read 1 page of a PDF) |
| `items.matches` (a read) | Checked what matched in 24 items (Checked what matched in 1 item) |
| `boards.get` (a read) | Read a board; from the second call: Read boards 3 times |
| `boards.picture` (a read) | Looked at a board; Looked at boards 3 times |
| `view.get` (a read) | Asked what is selected or open; Asked what is selected or open 3 times |

**Undo.** `history.undo` takes one activity or a batch (`{ kind: "activity" | "batch", id }`);
undoing an undo redoes. It fails with CONFLICT `changed_since` (and changes nothing) if the
records were edited afterwards; `force` never overrides that. When what was edited is an item, a
collection or a board, `details` names it (`itemId`, `collectionId` or `boardId`, contract 1.1.0), so a
client can say what stands in the way. Being put in the Trash or hidden is no
edit of what an add or `boards.create` made: that is undone wherever the thing is by then, and a redo
brings it back there. It fails with CONFLICT
`depends_on_later` when another client added rows on top of what the undo removes (an agent's tag
on an item whose add is undone); `force` removes those too, in the same undoable activity.
Clients other than the app and the CLI (agents, the extension, a phone) may undo only their own
activities, and a batch only when every activity in it is theirs; otherwise SCOPE_DENIED with
`details.reason: "not_own_activity"`, and nothing changes. They cannot use `force` (SCOPE_DENIED,
`"force_not_allowed"`). Whoever may undo whose, an undo takes the scope of the command it takes back,
and a redo the scope of the one it does again: without it the undo is SCOPE_DENIED with
`details.scope`, and a batch is undone whole or not at all. So an undo is no way to change what a
client may not change itself. A read cannot be undone: naming one answers CONFLICT `nothing_to_undo`
and changes nothing; undoing a batch skips its reads, and a batch with nothing left to undo but
reads answers the same CONFLICT. To find a client's last change, list with `changes: true`, which
leaves reads out (the command line's `undo --last` and MCP's `last_batch` do so). `history.list`
stays readable with the read scope. An undone activity has `undoneAt` and `undoneByClient` (the
undoing client's `clientId`, `clientName` and `clientKind`) beside `undoneBy`; an undo has
`undoesCommand` and `undoesSummary`, the command and sentence of what it reversed, copied when it
was recorded, so they stay after that activity is removed.
Mutating results return `activityId` (null when nothing changed) so callers can undo exactly
what they did.

**Trash.** `items.trash` is undoable. An item in the trash has `trashedBy`, the client that moved
it there, named as an activity names its client (`clientId`, the `clientName` it had then, its
`clientKind`); it goes with `trashedAt` when the item is restored, and an item trashed before
0.16.0 has none. Whatever puts an item or a board in the Trash starts its thirty days there, an undo
or a redo too: `trashedAt` is then the time of that undo, while `trashedBy` is who it was before.
The new date is nobody's change, so it makes no other undo `changed_since` (unless the undo that
wrote it has become `needs_deleted_item` or `needs_deleted_board` since); restoring something and
trashing it again is one. `items.deleteForever` (ids) and `items.emptyTrash` (all)
delete items that are in the trash forever: the record, its tags, collection memberships, search
rows, recognized text, vectors and palette, and its files inside the library (the original and
every derived file). An id not in the trash is answered in `notInTrash` and left alone. Both need
`destroy`, which only the app holds: no agent, CLI, extension or phone can delete, and no MCP tool
reaches them. Each call is one activity with `deleted` (how many) and `cannotUndo:
"deleted_forever"`; it keeps no title, address or file name. A large trash goes in parts, so that
other changes need not wait for it: until the call answers, that activity's `deleted` still grows, and
more than one `changes` event can name it. What comes to the trash after the call stays there. Every earlier activity that changed a
deleted item gets `cannotUndo: "needs_deleted_item"`. The undo of a large move has
`cannotUndo: "bring_in_again"` (see "Bringing in folders"). `history.undo` answers CONFLICT with that
reason for either (a batch holding one changes nothing). The core itself deletes forever what has
been in the trash for `TRASH_DAYS_BEFORE_DELETION` (30) days, as an activity of the app's client
with command `trash.expire`, and removes activity older than `ACTIVITY_KEEP_DAYS` (30) days;
both when the library opens and once a day while it is open. After more than thirty days in which
nobody changed the library or had it open, it waits for one day more, since the clock may be ahead. `trash.expire` is the one activity
nobody started: it is recorded under the app's own client, is told apart by its command, and has
a batch of its own (it never joins a person's batch). An activity is removed only when it is
itself older than thirty days: a younger undo of a removed activity stays in `history.list`, so
`undoes` and `undoneBy` may name an activity that is no longer kept. A removed activity is
NOT_FOUND to `history.undo`, and so is an undo (or an undo of an undo) that names one. The files of
an undone add stay in the library folder for a redo, and are removed with the last activity that
names the item. In the change feed a deletion is `op: "delete"` on
entity `item` (and on its tags and memberships); the item's earlier rows leave the feed then, and
the marker itself after `ACTIVITY_KEEP_DAYS`. What an activity did to boards and what is on them
leaves the feed with that activity, but for the last change of whatever is still there. A cursor
older than a removed row gets CURSOR_EXPIRED: resync from scratch.

**Store errors to API codes** (for the core's command handler):

| `StoreError` | API error |
|---|---|
| `notFound` | NOT_FOUND |
| `invalid` | INVALID |
| `nestingTooDeep` | CONFLICT, `reason: "nesting"` |
| `siblingsChanged` | CONFLICT, `reason: "siblings_changed"` |
| `alreadyUndone` | CONFLICT, `reason: "already_undone"` |
| `undoConflict` | CONFLICT, `reason: "changed_since"` or `"depends_on_later"` |
| `cannotUndo` | CONFLICT, `reason: "deleted_forever"`, `"needs_deleted_item"` or `"needs_deleted_board"` |
| `boardInTrash` | CONFLICT, `reason: "in_trash"` |
| `boardFull`, `boardFullOfWords` | CONFLICT, `reason: "board_full"` |
| `noPicture` | CONFLICT, `reason: "no_picture"` |
| `placeRefused`, `searchRefused` | INVALID, with its issues |
| `detailsFull`, `detailsFullOfWords` | CONFLICT, `reason: "details_full"` |
| `boardAllowanceSpent` | RATE_LIMITED, `reason: "board_changes"`, retryable |
| `cursorExpired` | CURSOR_EXPIRED |
| `libraryLocked`, `closed` | LIBRARY_LOCKED, retryable |
| `newerFormat`, `notALibrary`, `integrityCheckFailed`, `alreadyExists`, `unknownTable` | INTERNAL (open-time problems the app shows itself) |

`AddItemResult.duplicate` and `.duplicateInTrash` become `{ status: "duplicate", trashed }`; the
core reads `hidden` from the record. `FeedCursor { epoch, seq }` is `SyncCursor` field for field.

## Boards

A board is a free canvas that arranges items, words, colors, arrows and frames (since 1.1.0). Why
its data is shaped as it is: `docs/adr/0014-boards-in-1-0.md`.

**Things.** Everything on a board is a `BoardNode`: a box (`x`, `y`, `w`, `h`, in the board's own
pixels, `y` downward), an order (`z`), perhaps a frame (`frameId`), and exactly one of `item`,
`text`, `color`, `arrow` or `frame`. The box says the same for every kind, so a client can move,
order and remove a thing it cannot draw: a node with none of the five is of a kind made after that
client, which keeps its place and leaves it be. Coordinates are always the board's, in a frame too.
The core keeps `x`, `y`, `w` and `h` to a hundredth of a pixel, `floor(v × 100 + 0.5) / 100`; a
side is at least 1, but an arrow's may be 0 (a level or upright one). An arrow crosses its box from
the corner `start` to the opposite one, so moving or resizing its box is all there is to do. An
item fills its box, cut evenly when the shapes differ, never stretched; `crop` picks the part that
shows, in fractions of the picture (`x + w` and `y + h` at most 1, a millionth over is rounding).

**What a picture is for.** An item on a board may say what is to be taken from it there (`take`, since
1.1.0): `kinds`, some of `color`, `type`, `layout`, `mood`, `detail` and `not_this`, and `words` of a
person's own, up to `BOARD_TAKE_WORDS_MAX` (140) characters. It belongs to the place on the board, not to
the item: the same picture can be there for its type on one board and for its color on another.
`not_this` turns the whole statement around: with other kinds it means "not this type", alone "not
this". The core keeps each kind once, in the order above, and the words in one line without the white
space at their ends; a `take` that then says nothing is INVALID (in a `set`, `null` takes it away). A
client draws it as a caption under the picture, 8 of the board's pixels below it, in lines of 18, all of
it; its place is empty, and it is not drawn, once the item is gone.

**Lifted.** An item on a board may stand there without its surroundings (`lift`, since 1.1.0): what is
drawn is the things in its picture that `items.subjects` finds in the part `from` (absent: the whole
picture), those at the points `at` or, without them, all. What was around them is clear. `lift: {}` is
everything in the whole picture. `crop` stays the part that shows, and whoever lifts sets it close around
the things (a subject's `crop`) and the box to match, so that a client which knows nothing of `lift` shows
the same place with its ground. To put the picture back, `lift` becomes `null`, `crop` what `from` was and
the box grows as much. Where nothing is found any more, the part that shows is drawn with its ground. The
file is never changed. A video or an animated picture that is lifted stands still.

**Order.** Paint order, back to front, is `z` and then the id among what shares a frame (or stands
on the board itself); a frame is painted with what it holds right after it, so nothing outside
comes between them. `boards.get` answers `nodes` in that order. An added node without a `z` goes in
front: `floor(z) + 1` of the highest `z` beside it, 1 when that is not above 0, and never more than
`BOARD_COORD_MAX`, where the newer id is in front. Between two things is any `z` between theirs;
when no number is left between them, the client numbers the row again.

**Operations.** `boards.applyOps` takes 1 to `BOARD_NODES_MAX` (5,000) operations and does all of
them or none, as one activity. Each sees what the ones before it did.

- `add { node }`. The client may make the id, to show the thing before the answer; an id that is
  taken is CONFLICT `node_exists`, which is also what sending an add again after a lost answer gets.
  An item may leave out `w` and `h` (the size `boards.addItems` gives it) or one of them (the other
  follows from its picture's shape, and is at least 1).
- `set { id, set, expect? }`. Changes the fields `set` names, inside `text`, `item` and the others
  too, and leaves every other as it is, so two clients that change different fields both keep their
  work (`take` is one field: its kinds and words are given together). A field both change holds the later one. `expect` has the same shape and says what the
  client believes is there when the operation's turn comes: a missing key is not compared, `null`
  expects no value (the one place besides a patch where null and absent differ). Any difference is
  CONFLICT `changed_since` for the whole command. Numbers are compared after rounding.
- `expectedRev`, beside `ops`, is for a client that works places out from what it read
  (`Board.rev`): when the board or anything on it has changed since, nothing is done, and CONFLICT
  `stale_rev` carries `details.rev`, the board's rev now. The client reads again and works the
  places out again. A thing that is dragged needs none of this: its `expect` is enough.
- `remove { id }`. A thing already gone is no error: what was asked for is so. A `set` on a thing
  that is gone is NOT_FOUND, because its work would be lost. What a removed frame held stays where
  it is, on the board itself, with its `z`; a client that means to remove it too names it.

Moving a frame moves nothing else: the client names what it holds in the same command. NOT_FOUND
and CONFLICT carry `details.op` (the operation, from 0) and `details.id` (what it names: the thing,
the frame, the item or, for a missing board, the board without `op`). Wrong shapes are INVALID with
an issue at the field, found before anything is looked up: not exactly one kind, a side left out or
under 1, a crop past its picture, a frame added into a frame, a `set` that names nothing; and in
its turn a `set` of another kind than the thing's own, a side of it under 1, or a `frameId` that is
not a frame or is given to one. Since unknown keys are ignored, a kind or a field this core does not
know leaves an `add` without a kind or a `set` without a field, and is refused rather than half done.
CONFLICT `board_full` says that something does not fit, `details.of` what, and `details.limit` how
much of it a board holds:

| `details.of` | What does not fit |
|---|---|
| `things` | one more thing than `BOARD_NODES_MAX` |
| `words` | words that would leave more than `BOARD_WORDS_MAX` (1,000,000) characters in all the texts of the board together, counted as code points once the whole command is done, so room made in the same command counts and no `details.op` is given. Titles of frames are not counted |
| `place` | a place or a size the core works out itself (a frame's new height too) that would lie past `BOARD_COORD_MAX` |

A change that adds no words is never refused for the words there are: a board that has more, from
another version, opens and can be worked on, and its words can be made fewer. A board in the Trash
can be read, not changed: CONFLICT `in_trash`.

**What a change answers.** Every command that changes things answers `board`, `previousRev`,
`nodes` (each thing added or changed, whole, once, in the order it was first touched; what a removed
frame held comes with it), `removedIds` and `items`: what is needed to draw each item those nodes
name. `items` comes wherever nodes do. What counts is what is different once the whole command is
done: a thing moved and moved back has not changed, and one added and removed again is in neither
list. When nothing changed `activityId` is null, nothing is listed and `rev` stays.

**Following a board.** `Board.rev` rises with every change to the board or anything on it.
`board.changed` (the app's sessions only) carries the same as the answer, with `rev` and
`previousRev`: when `previousRev` is the rev the client holds, it puts the nodes in place and takes
the removed ones out; when `rev` is not above it, it has seen this already; otherwise it missed one
and calls `boards.get`. Each event is its own change and no later one: `board.rev` is `rev`, and
`board`, `nodes` and `items` are as they stood right after that activity, so the events of a batch
undone at once follow one another too. Over `BOARD_EVENT_NODES_MAX` (500) things the lists are empty
and `truncated` is true: read the board again, whatever the revs say. A board that is gone (deleted forever, or its creation undone) has no `board`.
`updatedAt` is when a client last changed the name or anything on the board, an undo included; the
Trash, and the core emptying a place, leave it alone.

**Undo.** `history.undo` works on boards as on everything, field by field: `x`, `y`, `w`, `h`, `z`
`frameId` and what a picture is for each stand alone, and what a thing is (its words and their style,
its crop and what is lifted out of it, its color, its bend) is one value. So taking back a move does not mind that someone has since resized the
thing, and is refused `changed_since` when someone has moved it. An undo of the undo is the redo,
as often as wanted, also of a batch: undo it in a batch of its own and undo that one. Undoing
`boards.create` takes the board with what is on it (`depends_on_later` when another client put
something there); undoing an added frame leaves what it holds on the board. Naming a new board
belongs in the batch of its `boards.create`, or the creation alone is `changed_since`. An undo
reaches a board in the Trash, as it reaches an item there. One that would leave more on a board than
it holds, of things or of words, is `board_full` and can be done once there is room again; one that
would put something on a board that is gone is `changed_since`.

**Undo and what is gone.** An item that goes empties its places, and a frame that goes lets go of what
it held. That is nobody's edit of the place or the thing: it never makes an undo `changed_since`, nor
counts as another client's work (`depends_on_later`), and undoing it never fails for what others did
meanwhile. So:

- What put an item on a board, or a thing into a frame, can still be undone after the item's add was
  undone or the frame removed: the empty place goes, and the other fields of the move are taken back.
- Undoing the removal of a frame brings it back holding what it held that is still there and in no
  frame. Redoing an item's add fills the places it emptied that are still there and empty.
- An undo that would put a thing back into a frame that is gone leaves it on the board itself, at its
  own coordinates.
- An undo that would bring back a place, when the item's add has been undone since, is
  `changed_since`: redo the add first, and the place comes back with its picture.
- Undoing an item's add when another client was the last to change a place of it (putting it there
  counts) is `depends_on_later`. With `force` the place is emptied.
- Deleting a board forever does not seal the undo or the redo of an item's add that only emptied or
  filled places on it.

**When an item goes.** An item in the Trash keeps its places: its entry in `items` has `trashedAt`,
and the board has not changed. When an item's record goes (deleted forever, or its add undone) each
place stays, with its box, `z`, frame, crop and what it was for, and without `itemId`; the board's `rev` rises. Such
a place can be moved, ordered and removed, never made. An earlier activity that put the item on a
board or took it off is `needs_deleted_item`; one that only moved, resized, ordered or cropped its
place can still be undone. A lifted one keeps its `lift` as it keeps its crop.

**Boards themselves.** `boards.create` starts empty, from `itemIds` (each once) or from a collection (what
`items.query` lists for it, newest first; not both: INVALID); without a `name` it takes the
collection's, else "Untitled". A name loses the white space at its ends, as a collection's does, and
one with nothing left is INVALID. `boards.list` answers the boards that are not in the Trash, or with
`trashed` those that are, by `updatedAt` and then id, the latest first. For the app each has a
`preview`, so that a cover is drawn by the code that draws the board; no other client gets one. It
holds everything on a board of up to `BOARD_PREVIEW_MAX` (60) things. Of a larger board it holds one
unbroken part: the 60 that fit in the smallest opening of 3 to 2 from the top left corner of its
`bounds`, which are the first by `max((x + w - bounds.x) / 3, (y + h - bounds.y) / 2)` and then by
id. They come in paint order, words cut at 500 characters (code points). A frame too large for the
opening is not among them, though what it holds may be, `frameId` and all.
`boards.trash` and `boards.restore` need `canvas`; a board in the Trash has `trashedBy` as an item
has. `boards.deleteForever` needs `destroy`, and the core deletes what has been in the Trash for
`TRASH_DAYS_BEFORE_DELETION` days (`trash.expire`, in an activity apart from the items'); both carry
`deletedBoards`, both leave every item in the library, and every earlier activity on such a board is
`needs_deleted_board`. `items.emptyTrash` deletes items only.

**Where the core puts things.** `boards.create`, `boards.addItems` and `boards.arrange` work the
places out, so no client guesses coordinates. The steps are `src/board-layout.ts` (the mock runs it,
the Swift core has the same steps) and `conformance/layout-pairs.json` holds the results both must
give, to the hundredth. In every layout each picture is whole, in order, no side is under 1, and no row falls short:

- `rows`: the things of a row have one height, and every row fills the same width. The breaks are
  the ones that make the rows' heights most alike.
- `columns`: rows on their side. Every column has its own width and they all end level.
- `grid`: equal cells, the shape of the middle picture, each picture in the middle of its own. When
  the things do not divide evenly the last rows hold one fewer, spread over the same width.

What a picture is for has its room under it: a row begins below the longest of the captions before it,
in `columns` each thing below its neighbor's. How high a caption comes out is reckoned from how long it
is (`src/board-take.ts`), never measured. It counts wherever a thing's box does here, in what a block
keeps clear of and in how high a frame has to be, and it is no part of the box itself.

On the board itself a layout keeps the area its things take and comes out about 1.6 times as wide as
high; in a frame it fills the frame's width, a gap from each edge, and the frame grows down when it
must (never up or narrower). Few things that would have to double their area to do that keep their
size. A new item covers 120,000 square pixels (400 by 300 at 4 by 3, the shape of a note and of one
not measured yet). A link that carries a picture of its page is as large, in the shape of its card:
the picture, between 25 by 9 and 4 by 5, over a foot whose height is 0.144 of the root of the card's
area (`newPage` in `src/board-layout.ts`); a crop does not change it. New things go beside what is there, three gaps away, or below it once the board is wide; in a
frame, under what it holds; or with `at`, where the caller says, on top of what may be there.
`boards.arrange` lays out items and colors, and nothing it lays out ever comes to lie over anything
else:

1. The block keeps its top left corner. Where it would cover something that stays, it is narrower,
   down to six tenths of its width, and ends a gap before it; where that is not enough, it moves as a
   whole to the nearest clear place, a gap from everything (in a frame, straight down). In a frame,
   a block that began within three gaps of the top edge begins one gap below it, like at the sides,
   unless something that stays is above it.
2. Everything not laid out stays and is kept clear of: words, arrows and frames, a frame's title (34
   pixels above it), and items and colors that `nodeIds` leaves out.
3. Words in front of an item or a color that has half of their box or more are its caption, the
   topmost such thing's. They go with it: their middle keeps its place on it, but words that were
   wholly on it are kept on it where they fit, and their size stays. A box too wide for it keeps the
   edge its words are aligned to (centered: the middle) as far inside as it was, one too tall its
   top, but with half of the box still on it. When it is not laid out, they stay as it does.
4. Words in front of several things that only together have half of them stay where they are, and so
   does an arrow in front of anything, or out of the frame: they come to the front if something would
   lie over them.
5. Colors laid out together with items are a palette: they keep their size and stand in a strip under
   the items, from the same left edge, a gap apart, wrapped at the items' width. Colors by themselves
   are laid out as items are.
6. What already stands laid out is left as it is, also where words come to touch it, so asking twice
   changes nothing the second time. (Not promised for pictures over 200 times as long as they are
   wide, where a hundredth of a pixel of width is worth pixels of length, nor where a gap near half
   the width of a frame leaves pictures a few pixels large.)

**What lies below a frame makes room for it.** Where `boards.addItems` or `boards.arrange` makes a
frame grow, what is below it moves straight down in the same activity, and is in the answer's
`nodes`; one undo takes all of it back. A frame made higher with `boards.applyOps` moves nothing.

1. In the way is what begins below the frame's old lower edge, under its width, and would be covered
   or stand nearer than the gap (or than it did, if that was less). It moves by just what is needed,
   and what it would come too near to further down moves too, by just what is needed there. So nothing
   comes to lie on anything it did not lie on before. A frame counts with its title and with what
   reaches out of it, and takes along what it holds.
2. Whatever else is below belongs to what it is nearest to, if that is less than 48 away: it moves
   with what moves and stays with what stays. It holds on through others: a piece of a column that is
   nearest to a piece that stays, stays. As near to both, to the pixel, it moves. So a row stays a row
   and keeps its caption, and a caption beside the frame stays under its picture; but where one gap is
   everywhere, a column beside the frame goes with the row next to it.
3. What moves and stands less than 48 apart moves by the same, the most that any of it needs.
4. What lies across the frame's lower edge or on the frame stays, and so does what stands beside it.
5. Each end of an arrow goes with the nearest thing less than 48 away, so the arrow stretches when
   the two go differently, and turns over where one comes past the other. An end in the frame stays.
   Where two things only come together, the arrow fills the room between them; it gets no shorter than
   24, unless it was. An end at nothing goes with the other end. With neither end at anything it goes
   with the frame that holds it, or moves like any other thing. An arrow the growing frame holds comes
   to the front of the frame when it would lie under something there.

When the board changes while a long layout is worked out, it is worked out again; a board that keeps
changing is answered with CONFLICT `stale_rev`, and nothing has moved: ask again.

`nodeIds` must all stand on the board itself or in one frame (INVALID). It reads them where they are,
row by row (column by column for `columns`, but never for a palette), or takes them as `given`. An
item gets its picture's shape again (its crop's, when it has one); anything else keeps its box's.

**How much one agent may change.** What a change did is kept for thirty days, so that it can be
undone: about 400 bytes for each thing and its words on top, 2 MB for a gesture on a full board. So
the changes a client of kind `agent` or `cli` makes to boards may keep `BOARD_BYTES_AT_ONCE` (20 MB),
and `BOARD_BYTES_PER_DAY` (40 MB) a day are made good, evenly: near 1.2 GB in thirty days at most.
Everything that changes a board counts by what it keeps, a new name, the Trash and its undos too. A
change runs whole while anything is left, and what it took beyond that is made good first. After that
each command that changes a board is RATE_LIMITED before it looks at anything, with `details.reason:
"board_changes"` and `details.retryAfterMs`, retryable, and so is an undo that would change one.
Reading and everything outside boards go on. The person in the app is never limited, so they can
always undo what an agent did. The count is the client's own. Nothing is stored for it: when the
library is opened, it is worked out from the activity that is kept. The mock counts its own journal,
which is of the same order but not the same size.

**A board's picture.** `boards.picture` draws a board as a PNG, as the board looks at rest: no
controls, no selection, no labels of the app's own, and an item in the Trash like any other. The
whole board has some room around it. With `frameId` the picture is that frame alone, as a page: edge
to edge, without its title, and what reaches out of it is cut; it is longer than the frame where a
caption of one of its pictures ends below it. `background` is the board's ground (a
frame's surface) in light or dark, and plain ink follows it; `none` has the light inks and nothing
behind them. No side is longer than `maxSide` or `BOARD_PICTURE_MAX_SIDE` (8,192), and `scale` says
what was used. An empty board is CONFLICT `board_empty`; an empty frame is an empty page.

The core asks the host to draw, since only the app has the interface's code. One board is drawn at a
time, what the person asked for first; a program that asks while enough others wait gets
LIBRARY_LOCKED (`details.reason: "busy"`, retryable). A board that could not be drawn, or not in the
time there is for one, is INTERNAL and retryable.

The file lies inside the library's package and `path` names it to `agent` and `cli` sessions only, as
in `items.media`. It is there to be read at once, not to be kept: it goes after ten minutes, when
newer ones take its place, and when the library closes. Time Machine is told to leave it out, but a
service that syncs the library's folder copies it like any other file there.

**A board's PDF.** `boards.pdf` draws a board to be handed to someone (contract 1.1.0): a page for each
frame with something in it, in the order Present shows them and holding what it shows there. A page
has its frame's shape (longer by a caption that ends below it), a point for each of the board's px; one longer than 14,400 is drawn smaller. A
board without such frames is one page with everything on it. What lies outside every frame is on no
page. Items in the Trash and hidden ones are shown like any other, as in the picture. Words are text,
in `background` light or dark. `pages` says how many there are, `bytes` how large the file is.

With `credits: true` pages follow that list the items on the board's own pages, each once, in the order
they come there: with their title, their maker (`author`) and the site they are from. An item that
says neither a maker nor a site is not listed, and without any that does there is no such page. These
pages count in `pages` and towards the most there can be. Default false.

An empty board is CONFLICT `board_empty`; one with more than `BOARD_PDF_PAGES_MAX` (300) pages is
CONFLICT `board_too_large`, with `details.pages` and `details.most`. Only clients of kind `app` may
use it: any other gets SCOPE_DENIED `app_only`, whatever its scopes, and it is not in MCP. The answer
names no file: the app hands the PDF to the person, who says where it goes.

**A board's movie.** `boards.movie` makes a movie of a board to be handed to someone (contract 1.1.0):
the way Present goes, from stop to stop, with the videos and animated pictures playing in their places.
It is an MP4 (H.264, 60 pictures a second, no sound) in one of three shapes, 1080 pixels on the shorter
side, and begins and ends at rest. A stop stays about as long as it takes to look at it, by `pace`, and
one where something plays for as long as that takes once, up to 12 seconds (6 when `quick`). Items in
the Trash are shown like any other, and so are hidden ones, as on the board, in its picture and in its
PDF. Of a board with frames only what lies on one is in the movie: what is beside them is not seen on the
way past it either. What cannot be played stands as its picture and is in `stands`.

An empty board is CONFLICT `board_empty`; a movie longer than `BOARD_MOVIE_SECONDS_MAX` (180) seconds is
CONFLICT `board_too_large`, with `details.seconds` and `details.most`; a disk without room for
it is CONFLICT `no_room`. `boards.loops` says beforehand what plays in a board's movie and for how long
(`loops`), and what cannot (`stands`), so that the app can say how long it would be. Both are for clients
of kind `app` alone, as `boards.pdf` is.

## Bringing in folders

A person brings whole folders of pictures into the library, and the folders become collections
(contract 1.1.0). It is called a move, though the folders are only read: their files are copied and
nothing in them changes. The commands read the person's disk, so only clients of kind `app` and
`cli` may use them. Any other gets SCOPE_DENIED `person_only`, whatever its scopes, and none is in
MCP. A move never says a path: only the names of the folders given, of the files in `moves.files`
and of the folder each of those lies in.

**The order of things.** `moves.look { paths, into? }` answers a `Move` at once, `looking`, and
counts behind it. It is then `ready`, and nothing has been copied. `moves.start { id }` makes it
`moving`; it is `ended` when every file was looked at, when `moves.stop { id }` ended it, or when it
could not go on (`end`). `moves.stop` of a move in any other state puts it away: `moves.list` no
longer has it. When Squurl ends while a move is `moving`, the move is `cut_short` at the next start and
waits: `moves.start` goes on with it, in the same batch (CONFLICT `folder_gone` while its folder is not
there, such as on a disk that is not connected), and `moves.stop` puts it away. What came in
stays in every case, and is whole. An `ended` move is kept until it is put away, until the next
`moves.look` or until Squurl ends. One move at a time is `moving`: `moves.start` of a second is CONFLICT
`move_running`. A look puts away a move that is `ready`, and ends another look.

**Paths.** At least one path is a folder; files beside it come in with it, in no collection (or in
`into`). The checks, each refused INVALID with its `details.reason`: `not_a_folder` (no path is a
folder that is there), `disk_root` (`/`; the top of another disk is taken), `home_folder` (the home
folder itself), `inside_library` (the library's package or anything inside it), `one_library` (an
Eagle library beside anything else). An `into` that does not exist is NOT_FOUND.

**What comes in.** The pictures, videos and PDFs that a drop on the window takes, at any depth.
Nothing is downloaded: a file or folder that is only in iCloud is counted under `leftOut.cloud` and
`leftOut.cloudFolders`. Links are not followed. Hidden files and folders and Squurl's own library are
passed over without a count. More than `MOVE_FILES_MAX` files (100,000) block the move, as does a
folder with nothing in it to bring in, or a disk without room for it: `blocked` says so, and
`moves.start` is refused CONFLICT with the same word as its `details.reason`; before the counting has
ended it is `not_ready`.

**Collections.** The folders directly inside a given folder become collections, and the folders
inside those become collections within them. Collections nest one level, so a deeper folder stands
beside the one it lies in and has its way there as its name: `Harbor/Logos/Old/2019` becomes
"Logos / Old / 2019" within "Harbor", after "Logos" and "Logos / Old" and before what follows "Logos"
on the disk. The given folder's own files go into a collection with its name. With `into`, all of that
lies one level down: every folder inside a given one becomes a collection within `into`, named with its
whole way from there ("Harbor / Logos / Old / 2019"), and so does one with the given folder's name for its
own files; when `into` lies within another collection itself, everything goes into it. A collection of
the same name at the same place (capitals and small letters alike) is used rather than made again, and
a folder without anything to bring in makes none. A file the library has already is filed as well and
counted under `there`, also when its item is hidden or in the Trash, where it stays. `found.collections`
is how many collections that comes to, those that only hold others too.

A name longer than the contract's 200 characters keeps its beginning and its end, with "…" between, and
there seven letters and digits made from the whole name, so that two of them are never one
collection and the same folder finds its own again. Where a collection has the first 200 characters of
one folder's name, as earlier versions named it, that one is used.

**Dates.** An item's `capturedAt` is the older of its file's two dates, made and changed, when that is a
time in the past. Within a move `addedAt` follows those dates, a millisecond apart and none later
than the start, so `newest` shows the pictures of one move in the order of their own dates.

**An Eagle library.** The app Eagle keeps a library as a folder: `Work.library`, with its list of
folders in `metadata.json`, and in `images` a folder for each item, which holds the file, perhaps a
preview, and a `metadata.json` of its own. A folder with that ending, that list and that `images` is
one, whatever else is in it; without the list it is one when `images` holds folders that end in
`.info`. It is only read, and nothing outside it is ever opened. What is known of it comes from Eagle's
public documentation, so a field that is missing or has another shape is passed over, and keeps an item
out only where it leaves open whether Eagle hides it. Given by itself it makes a move with
`from: "eagle"`, its name in `names` without the ending. Within a given folder it is passed over, and
counted under `leftOut.packages`. So is an item's folder that is come upon in any other way, in a
library that is called something else or one whose `images` was given: only the whole library says what
is hidden in it.

- An item comes into the collection of each folder it is in there. Folders nest as those on a disk do
  (see "Collections"): a deeper one has its way there as its name, and `into` puts all of it one level
  down.
  Collections it makes stand in Eagle's order; last comes one with the library's name, for items that
  are in no folder.
- Its note, its address (`sourceUrl`, only an http or https one) and its tags come along, each cut at the
  contract's length. The tags are the person's own (`origin: "user"`). Its name becomes the title only
  when its file is called something else. `capturedAt`, and with it the order within the move, is when
  it came into Eagle; without that it is the file's date.
- An item the library has already gets the collections and the tags. Its own title, note and address
  stay as they are, also when they are empty.
- What lies in Eagle's trash stays out (`leftOut.trashed`), and so does what is in a folder with a
  password (`leftOut.locked`), also when it is in an open one as well: Eagle hides it, and here everybody
  who sees the library would see it. What lies within a locked folder is locked, and of two folders with
  one id both are when one is. Ids are compared without regard to capitals, and to whether they are
  written as text or as numbers. What leaves open whether it is hidden is `leftOut.unreadable`: an item
  whose `folders` holds something that is no id while a folder is locked, or one in a folder that is not
  known while a part of the list cannot be read.
- This is looked at again as each item comes in. One that was hidden since the count stays out: it is
  taken off `progress.total` and counted under `leftOut` as the others are. When the list cannot be read
  any more, the move ends, `folder_gone`.
- `noPlace` counts what Squurl has no place for, among the items that come in: `stars` and `comments`;
  and `smartFolders`. `moves.start` with `starsAsTags` keeps the stars as tags, "1 star" to "5 stars".
- When its list of folders cannot be read, the move is blocked, `library_unreadable`: without its folders
  it is not what was asked for. An item whose record or file cannot be read is counted under
  `leftOut.unreadable`, or under `progress.failed` when that shows only as it comes in.

Tags take part in the undo below: those it gave go, and so do those it made. One of these that somebody
gave to something else since, or changed, stays, and keeps nothing from being undone.

**Activity and undo.** What comes in is recorded in parts, each an activity `moves.start` with the
sentence "Brought in 100 items", all in the move's `batchId`: `history.undo` of the batch takes the
whole move back, the collections it made too, also of one that was cut short; one that is still
`moving` is stopped first. It is then `ended`, `taken_back`, and `back` counts what went.

It is refused `changed_since` when anything it brought was changed since, and here also when somebody
hung something on it: a tag, a detail or a place on a board given to one of its items, an item or a
collection put into a collection it made (`depends_on_later` when another client did, as ever), or
edited the file of one of them outside Squurl. What did a small move again is undone by the same rule.
The error's `details` name the item or the collection.

One of its activities can be undone by itself. A collection that part had made goes with it, also when
pictures of other parts are in it. What went that way is no reason to refuse the rest: `history.undo` of
the batch passes over it, and takes back what is left.

A move that touched more than `MOVE_WHOLE_MAX` (300) items goes back in parts, so that other changes
need not wait for it. All of it is looked through first, and a refusal changes nothing. Then it is
`taking_back`, `back` says how far, and `history.undo` answers when it has come to its end. What
somebody changes meanwhile stays, with the collection it is in, and is counted in `back.stayed`. When
Squurl ends in the middle, the next start finishes it by itself; not when the library was put back
since to a copy made in between, whose items stay until the person says so again. Meanwhile
`moves.stop` of it is CONFLICT `taking_back`, and `moves.start` of any move `move_running`, which holds
from the look on. One that could not go on (`failed`, for a full disk say) goes on when its undo is
asked for again, before another move starts, or at the next start. A move that is no longer listed is
listed again while it is taken back.

That answer can take tens of seconds, and minutes on a slow Mac. The undo goes on when its client goes
away or gives up waiting; asked for the same batch meanwhile, `history.undo` starts no second one and
answers with the first. When Squurl closes before it is through, the answer is CONFLICT
`taking_back`: it is no failure, and the rest goes at the next start.

A small move can be done again for a day after its last undo, not for `ACTIVITY_KEEP_DAYS`: then its
activities and the files it had copied go, to give the room back. One that went back in parts cannot be done again
(CONFLICT `bring_in_again`, which its undo has as `cannotUndo`): the folder can be brought in again,
and the room comes back at once. In both cases later when a copy of the database made in between
still shows them.

**Telling.** `move.changed { moveId, move? }` goes to the app and the command line only, at most four
times a second while something is counted or comes in, and once for each change of state; without
`move` it was put away. `moves.files { id, group }` names the first `MOVE_NAMES_MAX` (1000) files that
were `there` or `failed`.

The mock core reads no disk and is told what lies in the folders. In a scenario they are those of
`conformance/given-folders.ts`, which the adapters make on the disk for the real core, and `${given}`
is where.

## A collection as one file

A collection can be saved as one file, "Smart ring.squurl", and sent to somebody, whose Squurl opens it,
lets them look around in it, and adds it when they say so (contract 1.1.0). The format, and what a
reader refuses, is `docs/protocols/collection-file.md`. Making one and opening one are for clients of
kind `app` and `cli` alone, as every move is: SCOPE_DENIED `person_only` for any other.

**Making it.** `collections.fileFacts { id }` says what would go: how many items, about how many bytes,
and what is asked about before it leaves, `notes`, `details`, `descriptions` and `places`.
`collections.saveFile` writes it. Notes on items, details and descriptions stay out unless `notes`,
`details` and `descriptions` ask for them; a description goes with who wrote it. Where a picture or a
video was taken is taken out of it unless `places` asks for it; every file it was taken out of is read
again, and one that still says it stays out (`leftOut.places`), as does one of a kind it cannot be taken
out of. A video of any other kind than MP4 and QuickTime (MTS, MKV, WebM, AVI) can say its place in ways
Squurl does not read: it goes along, and `unchecked` counts those. A PDF and an SVG are not looked at.
Hidden items, items whose file is gone and files Squurl does not show stay out and are counted. A
collection inside of which nothing goes along is not named. What else is written in a file, such as the day
and the camera, goes along with it.
Nothing in the library changes, and nothing is recorded.

The file is written beside its place and moved there once it is whole, so a file with that name is never
half of one. Refused INVALID: `nothing_to_save`, `too_many_items` (more than
`COLLECTION_FILE_ITEMS_MAX`), `too_large` (more than `COLLECTION_FILE_BYTES_MAX`), `inside_library` (the
path lies in the library), `not_writable` (its folder is not there, or cannot be written to). CONFLICT:
`exists` (something has that name, and `replace` was not given, or it is no file) and `no_room`.

**Opening it** is a move with `from: "collection"` ("Bringing in folders"). `moves.look` with its path,
and nothing beside it (`one_file`), checks the whole container and its `squurl.json` before it answers.
Refused INVALID: `not_there` (or it cannot be read), `not_a_collection`, `newer_format` (made by a later
Squurl for later ones only), `damaged` (a part is missing, or it is not laid out as it has to be),
`too_large`; and CONFLICT `no_room`. Then nothing is kept. Else the move is `looking` while the originals
are taken out, each once, and looked at, and then `ready`. They wait beside the library, not in it, until
the move is put away. `found.bytes` is what they take on the disk, by the entries themselves and not by
what the file claims.

`collection` says what the library has of it: `already`, and `sameName`, the collections with its name.
Both are asked anew by each `moves.list`. An item is there already when the library has the same bytes,
the same address or the same words, as for every add.

**Adding it.** `moves.start` makes a collection of it, with its color, its cover and those of the collections
inside that hold something. When the library has one of its name the person is asked: it is refused CONFLICT `name_taken`,
with `sameName` in `details`, until `into` names the one to join or `asNew` asks for one of its own, which
gets a number ("Smart ring 2"). Inside the one it joins, collections of the same name are joined as well;
one that lies within another takes everything itself.

- New items stand in the file's order, a millisecond apart, the first of them newest.
- An item that is there already joins the collection and keeps its own title, note, tags and details.
  From the Trash it comes back (`progress.restored`); a hidden one stays hidden.
- Tags are the person's own (`origin: "user"`), and so are the details: the file does not say who made
  them.
- An original is a stranger's file, also when the app adds it: a program, a script, an installer, a disk
  image or the location of a file is left out (`leftOut.unreadable`), and the rest is stored under an
  ending its bytes bear out, with macOS's mark for what came from elsewhere.

One undo of its batch takes all of it back, as with every move, and what had come back from the Trash
goes there again (see "Trash"), unless somebody worked on it since: then it keeps the undo from being
done, as a new item does that was edited. `cut_short` works as for a folder: `moves.start` reads the file
again, and is CONFLICT `folder_gone` when it is not there or holds something else by now. What was thrown
away or taken out of its collection meanwhile stays so.

## What is selected or open

A person says "these", "the ones I have selected" or "what I am looking at", and a program can ask
what that is. `view.set` is the window's: all that is open and selected in it now, in place of what it
said before (`itemId`, the item open large; `boardId`; `collectionId`; `selected`). `view.get` answers
whoever may read.

- **Told when asked.** No event says that something was selected or opened. The core keeps the last
  `view.set` in memory, beside the library and never in it, and drops it when the session that said it
  closes: with the window it is gone. Only the app may say it (SCOPE_DENIED `app_only`), and a
  `view.get` by an agent or the command line is listed in the activity like their other reads.
- **What is left out.** An item that is hidden or in the Trash, or gone, is not in the answer and not
  in `total`, wherever it is open or selected; so is a thing on a board that shows one, and a board in
  the Trash. It is looked up as each question is answered, so an item hidden since the window spoke is
  left out too. A client that may not see boards gets `boardsNotAllowed: true` whatever is open: it
  learns nothing of an open board, nor that there is one.
- **No window** is `window: false`, nothing open and `total` 0. A window with nothing selected is
  `window: true` and `total` 0.
- **The selection** comes in pages of `limit` things (`VIEW_GET_DEFAULT`, at most `VIEW_GET_MAX`), in the
  order they are seen: the window's for items, and on a board from the top left to the bottom right,
  row by row. `total` counts all of it. A cursor goes on in the selection it came from, also when some
  of its items were changed or moved to the Trash meanwhile; once something else is selected, or the
  window is gone, it is CURSOR_EXPIRED.
- **A large selection is said in a few words.** `selected` is a list of `items`, or `all` that a query
  finds `except` a few, or `nodes` on the open board. For `all` the core runs the query, once, when
  somebody asks. A list holds `VIEW_SELECTED_MAX` ids; of a longer one the window says the first.

## Settings facts

Two service commands answer what Settings shows; like every settings command, only the app may
call them. `app.info`: `version` (`AppVersion.current` in Swift), `build`, the running app
bundle's `CFBundleVersion`, absent outside an app bundle (tests, the debug host), and
`transientPlace`, absent while the app stays where it is, otherwise `translocated`, `temporary`
or `disk_image`. `library.storage`: `displayPath`, the library folder's path with the person's
home folder written as `~` (never the raw home path), and `bytes`, every regular file in the
library folder added up (symbolic links are never followed). `bytes` is absent until it has been
measured: the command answers at once with the newest value and starts a measurement in the
background when that value is older than 60 seconds, so no command waits on a large library.

## Where the library is

The library is one folder, and where it lies is a setting of this Mac that the app-level service
keeps (contract 1.1.0). It can be on another disk, and that disk can be away. The `place` commands
say where it is and open one that lies somewhere else. They are the app's alone
like every settings command, and also answered while no library is open. A path and a disk's name are
said here and in `library.storage`, and to nobody else: another client that asks for its library
meanwhile hears only that it is away.

**Its state.** `place.get` answers a `LibraryPlace`. `disk_away`: it is on a disk that is not
connected. It opens by itself when the disk comes, also under another name, and a disk is known by its
own number, never by its name alone. `not_there`: the disk is there and the library is not; `found`
says whether another one lies in its place. Squurl makes a library by itself only when it starts for
the first time on this Mac, never where one is missing. `failed`: it is there and did not open.

Until it is open, a library command is LIBRARY_LOCKED, retryable, with `details.reason` `disk_away` or
`not_there`. The other commands of the service are answered, `inbox.*` as far as they need no library.
What the extension saves waits in the Inbox, and what arrives in a watched folder waits there.

**Another library.** `place.open { path }` opens the one at `path`, which is the library from then on. It
is checked as any library is that opens, and nothing outside it is opened. INVALID `not_a_library` when
none is there; CONFLICT `already_open` when it is the one that is open, however its path is written, and
`not_opened` when it does not open, with the reason in the message. Then the place stays as it was: the one
that is open is let go only once the other has opened. A person is asked first: `place.about { path }`
says of a library, with nothing opened or written, where it is, when something in it was last changed (`changedAt`, as
its last close noted it; after a bad end, when its database was last written), whether it is a `copy` (it has the id of the library in `place.get`), and whether
that one would be in `earlier` afterwards (`currentRemembered`). It is refused like `place.open`, as far as
that can be told without opening: a library that somebody else has open, or that is damaged, is found out by
`place.open`. `place.openNew` makes a new, empty one in the usual place, or beside whatever lies there. It is
CONFLICT `library_open` while one is open. The missing one is not touched, and is not forgotten: it is in `earlier` in `place.get`, and `there` once it can
be opened. `place.openEarlier { id }` goes back to it, also while another is open. That one stays where it is,
and is in `earlier` from then on: whoever goes back to the library on a disk still finds what they saved
while the disk was away. Squurl forgets none by itself. A library leaves the list when it is opened, or when
`place.forgetEarlier { id }` says so; only an open one with nothing in it (no item, collection, board or
kept search, the Trash counted) is not put on it. One that was moved, or whose disk has another name, is in the
list once, at the last place known, and not while it is the one that is open. A copy has the same id and is
another library: two with one id are one only when nothing with that id is left at the older place, which a disk
that is away cannot say.

**Telling.** `place.changed { place, earlier? }` goes to the app only, once for each change.

The mock core has no disks and is told of them (`MockPlace`).

## The extension in each browser

Two more service commands, for the app alone, turn the browser extension on or off in each browser
(`docs/protocols/native-host.md`). A browser is one of `BrowserId`'s seven whose data folder is on
this Mac. `extension.browsers` lists them in that order: `name`, `enabled`, and `extensionSeenAt`
(the last time the extension connected from it) and `lastSaveAt` (the last save that arrived from
it, live or from the Inbox) once known; `blocked` is `transient_place` while the app runs from a
place that will vanish. `extension.setBrowser { id, enabled }` answers the browser's new record.
On writes Squurl's native-messaging manifest into that browser's folder, and the first browser
turned on makes the one `extension` client; off removes it, and turning off the last one imports
what the extension queued, then revokes and removes the client. Turning on twice, or off twice,
changes nothing. It fails with NOT_FOUND for a browser not on this Mac, CONFLICT `transient_place`
while blocked, and CONFLICT `registry_unavailable` as the `clients.*` commands do. Every browser
is off until the person turns it on; `clients.resetRegistry` keeps on what was on and makes the
`extension` client again at once.

## Folders Squurl watches

Five more service commands, for the app alone, keep the folders Squurl watches and the iPhone's
folder: a setting of this Mac, kept by the app-level service (never in the library, never in the
activity, not undoable; an agent, the command line or the extension gets SCOPE_DENIED as for any
settings command). `inbox.folders` answers `{ folders, iCloudDrive }`: the folders in the order
they were added, the iPhone's entry last, and `iCloudDrive` `on` or `off` (whether iCloud Drive's
Shortcuts folder is on this Mac). A `WatchedFolder` has `id` (`wf_` and a ULID), `path`
(absolute), `displayPath` (the path with the home folder written as `~`; for the iPhone's entry
the words `iCloud Drive/Shortcuts/Squurl`), `name` (the last part of the path), `after` (`leave`
or `trash`), `kind` (`folder` or `phone`), `state` (`watching`, `missing` or `denied`),
`lastArrivedAt` (absent until the first arrival), `added`, `screenshots` (the folder the Mac saves
screenshots in) and `clientId`.

What is watched: the top level of the folder only, never a folder inside it, and only what appears
after the folder was added, including what appeared while Squurl was closed (added at the next
launch). A file is taken by its name, from `WATCHED_EXTENSIONS`: the eleven kinds a drop on the
window takes (`png`, `jpg`, `jpeg`, `gif`, `webp`, `heic`, `avif`, `svg`, `mp4`, `mov`, `webm`),
and a file that holds exactly one web address, which becomes a link (`items.add` `url`, nothing
fetched): `.webloc`, `.url`, and a `.txt` of at most 4,096 bytes of UTF-8 whose whole content,
trimmed of white space, is one http or https address. Any other file is skipped without a word.
A file already in the library counts as added. With `after: trash` the file moves to the Mac's
Trash only once the library holds its copy (the item is not in Squurl's own Trash, and its
original has the same bytes on the disk), never when adding it failed; the iPhone's folder
always behaves as `trash`. Each folder adds as its own client of kind `phone` (setup
`watch_folder`, named with the folder's `name`), and the iPhone as one (setup `iphone`, named
"iPhone"), so the activity and the `changes` event's `clientId` say where an item came from; a
reader tells a folder from the iPhone by `kind` or the client's `setup`, never by the client's
kind. A screenshot this Mac has just taken carries the name of the app that was in front as its
item's `sourceTitle`, with no `sourceUrl`, where that is certain (since 1.1.0).

`inbox.addFolder { path, after? }` (`after` defaults to `leave`) answers `{ folder }`. Paths are
compared after symbolic links are resolved, and the checks run in this order, each refused with
its `details.reason`: INVALID `not_a_folder` ("This isn't a folder."), `disk_root` ("Choose a
folder, not a whole disk."), `home_folder` ("Choose a folder inside your home folder, not the home
folder itself."), `inside_library` (the library's package or anything inside it: "Squurl can't
watch a folder inside its library."), `phone_folder` ("This folder is for saves from your
iPhone."), CONFLICT `already_watched` ("Squurl already watches this folder."), INVALID
`too_many_folders` (16 of kind `folder`; the iPhone's entry is beside them: "Squurl can watch at
most 16 folders."), and CONFLICT `newer_settings` ("These settings were written by a newer
version of Squurl. Update Squurl to change them.") from every command that changes the list while
the stored list was written by a newer Squurl, which is left untouched. `inbox.addFolder { kind:
"phone" }` sets up the iPhone's folder: the service finds iCloud Drive and makes the folder there
if it is absent; INVALID `icloud_drive_off` ("Squurl can't find iCloud Drive's Shortcuts folder on
this Mac.") when iCloud Drive or its Shortcuts folder is not there, CONFLICT `already_watched` when
the iPhone is set up, and INVALID (with `issues`) for a `path`, or an `after` other than `trash`.
When iCloud Drive is turned off later, the iPhone's entry reads `missing`.

`inbox.updateFolder { id, after?, path? }` answers `{ folder }`. A new `path` passes the checks of
`inbox.addFolder` (not `too_many_folders`); the id, `after`, `added`, `lastArrivedAt` and the client
are kept, `name`, `displayPath` and the client's name follow the new path, and what is already at
the new place is not added. The iPhone's entry is refused INVALID `phone_fixed` ("The iPhone's
folder can't be changed."). `inbox.removeFolder { id }` answers the removed `{ folder }`: what it
added stays in the library, its files are left alone, and its client record stays (with no token,
it cannot connect), so the activity still names it. `inbox.restoreFolder { id }` brings back a
folder removed since the app started, exactly as it was, including what it had seen, so a file that
appeared in between is added; removed records are kept in memory only, until the app quits. It is
refused NOT_FOUND for an id not removed in this run, CONFLICT `already_watched` when its path is
watched again and INVALID `too_many_folders` when the list is full; the place is not checked again
(a folder that has gone comes back `missing`). An `inbox.updateFolder` or `inbox.removeFolder` of
an id not on the list is NOT_FOUND.

The event `inbox.arrived { folderId, name, kind, count, itemIds }` (the interface only, never
agents) is sent when a folder finishes a batch: `count` is that batch's, files added or found
already in the library (a refused file does not count), and `itemIds` holds up to 1000 of them.
There is no replay and no list of past arrivals: for what arrived while the window was closed or
Squurl was not running, the window compares each folder's `added` with the number it last saw.
The mock core starts with no folders and the iPhone not set up; its folders are a fixed table under
its home (`MOCK_WATCH_PLACES`), which the socket adapter also makes under its temporary home.

## The Mac bridge

`bridgeTransport` in `packages/core-client` implements `native/Sources/SquurlShell/BRIDGE.md`
("Core requests"). The page is one session of kind `app` with every scope. Each request envelope
goes out whole as `request("core.request", JSON.stringify(envelope))` and the reply is the
response envelope, untouched, so `batchId`, `issues`, `details` and the size limit behave exactly
as over `squurl rpc --stdio`. A request over `MAX_REQUEST_BYTES` is refused before it is sent,
as `inProcessTransport` does. Events arrive as `core.event`, one event envelope per payload, in
the order the core sent them. A shell-level rejection becomes an error envelope (`send` never
throws): `unavailable` (no library open, or the sample library is showing) to APP_NOT_RUNNING,
`busy` to LIBRARY_LOCKED (both retryable), `bad_request` to INVALID, `unknown_command` to
UNKNOWN_COMMAND, `forbidden`, `failed` and a reply that is not an envelope to INTERNAL. The
transport keeps at most 256 requests in flight (the shell's limit) and queues the rest.
Service-layer commands (`clients.*`, `inbox.*`, `app.info`, `library.storage`, `extension.*`) go
to the same session; the app-level service answers them.

## Conformance

A scenario is a YAML file: `name`, `description`, `layer`, `covers` (commands), `clients`
(besides `app`, which has every scope: `{ kind, scopes, state? }`), and `steps`. `layer` is `core`
(the default) or `service`: a scenario that calls a service command, or needs a host-side state
or session option (pairing states, pause, `allowedCommands`), is `service` (a test checks the
first). The mock plays both layers; `run.ts --stdio` runs only core scenarios against `squurl rpc
--stdio` and lists the ones it skipped, then plays every scenario, service ones included, against the
real service over its socket.
A client's `state` is `paired` (default), `unpaired` (connected without a valid token) or
`pending` (unpaired, and has asked to pair with its kind, name and scopes). Scopes outside the
kind's grantable scopes are dropped. A step has `call`, `as` (client), `params`,
`batch`, `expect: { result | error }`, `save: { var: "result.path.0.to.value" }` and `note`.
`"${var}"` substitutes a saved value (keeping its type); `{ $repeat: n, each: ... }` repeats with
`${i}`; `{ $nest: n, objects?: true, value?: v }` puts `v` (default 0) inside n arrays, or n objects
keyed `a`. Expectations match subsets of objects and whole arrays, with operators `$any`, `$absent`,
`$type`, `$len`, `$gte`, `$lte`, `$contains`, `$includes`, `$not`, `$eq`. Each scenario starts from an empty
library and stops at its first failing step.

`not-yet.json` lists, per core (`mock`, `swift`), the commands of the contract that core does not
answer yet, so a contract can land before the cores that implement it. A scenario that calls or
covers one waits on that core. The list cannot be forgotten: both runs ask the core for every
command on it and fail when one is answered with anything but UNKNOWN_COMMAND, and once a name is
off it, its scenarios play.

Adapters: `inProcessAdapter` (any core with `connect(client)`, such as `new MockLibrary({ items:
0 })`; run by Vitest in `packages/core-mock`), `stdioAdapter` for the real core, and `socketAdapter` for
the real service in front of it.

**Stdio framing.** `squurl rpc --stdio --library <dir>` (debug builds only) serves one library per
process, because the store holds an exclusive lock per library, and multiplexes one session per
client. One UTF-8 line per message: a verb, a session tag and, where the verb has one, a JSON
payload. In: `open <tag> {name, kind, scopes, id?, allowedCommands?, fileRoots?}`,
`req <tag> <request envelope>`, `idle <tag>` (wait until ingest has nothing queued or running)
and `close <tag>`. Out: `opened <tag> {clientId}` or `failed <tag> <ApiError>`,
`res <tag> <response envelope>` (any order, matched by id), `evt <tag> <event>`,
`idle <tag> {idle}` and `closed <tag>`. Envelopes pass through unchanged; logs go to stderr;
closing stdin waits for requests in flight and ends the process. Each scenario gets a new library
in a temporary directory, one process, and one session per scenario client (the app first; the
library is created when `<dir>` does not exist). The full description is at the top of
`conformance/adapters/stdio.ts`.
