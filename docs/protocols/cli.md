# The `squurl` command line, version 0

Status: accepted (2026-11-13). Contract: the Core API (`packages/api`; its version is `API_VERSION` there). Depends on `socket.md`.

`squurl` is the helper at `Squurl.app/Contents/Helpers/squurl`, built with swift-argument-parser. Every subcommand except `mcp` and the test-only `rpc --library` is a thin client of the running app's socket, as kind `cli`. It never opens the database and never launches the app. Settings can offer to link it as `~/.local/bin/squurl` (owner's call whether and where; the CLI works from its bundle path either way).

## Identity

The CLI is one client, label `cli`, kind `cli`. It pairs only with `squurl pair`, which sends a Flow B request (`socket.md`); the user allows it in the app. The token lands in `credentials/cli.token`. Until then, every subcommand except `status`, `pair`, `help` and `--version` fails with exit code 4 and "Squurl hasn't allowed the command line yet. Run `squurl pair`." No other subcommand ever sends `pair`, so an agent running `squurl` in a shell cannot raise a prompt by accident; it has to run `squurl pair`. The prompt shows the declared name ("Command line"), the label and the executable path of `squurl` itself; it cannot show which app ran it, and says names are self-declared.

The agent-access switch does not apply to the CLI (it is set up by its own pairing); the pause switch does, so pausing stops agents that drive the CLI from a shell too. Each invocation is one connection and so one batch: `squurl undo --last` undoes the previous invocation's changes.

The `cli` kind may add files by path (the contract allows `app` and `cli`). Scopes as in `socket.md`: read, add and organize by default, canvas when granted, never settings or destroy. Like the app, and unlike agents, the CLI may undo any client's activities and may pass `force` (`squurl undo --force`, `squurl rpc`), as the contract allows for `app` and `cli`.

## Subcommands

All of these are built, and `rpc --stdio --library` for tests (below). Deleting for ever and emptying Trash are not among them: they need the scope `destroy`, which a command line never holds, so they are done in the app's window only; `squurl rpc items.emptyTrash`, and `squurl rpc items.deleteForever` with its `ids`, print the core's refusal and exit 5. Trash empties itself after `TRASH_DAYS_BEFORE_DELETION` days (`packages/api/src/limits.ts`; `squurl trash --help` says the number).

| Subcommand | Core commands | Prints (human) |
|---|---|---|
| `squurl status` | none, or `library.info` when connected | App open or closed, library name, paired or not, granted scopes. Exits 0 in every state it can describe; when no socket path can be used it prints only that line (exit code 3 below). |
| `squurl colors` | `library.colors` | The library's main colors, at most 12, ordered by how much of its pictures each fills: one line per color, the color in lower-case hex with `#` and the number of pictures with a main color of that kind, two tab-separated fields (`#1f6feb` and `128`). A library with no colors yet prints nothing and exits 0. |
| `squurl pair` | (socket `pair`) | "Waiting for you to allow the command line in Squurl…", then the result. |
| `squurl add <path-or-url>... [--text TEXT] [--title T] [--collection NAME] [--tag NAME]...` | `collections.list` (to resolve a name), `tags.list` (only when a tag is given by id), `items.add` | One line per input: `added itm_…`, `duplicate itm_… (in trash)`, or `failed <input>: <message>`. |
| `squurl bring-in <folder-or-file>... [--collection NAME] [--as-new] [--yes] [--stars-as-tags]` | `collections.list` (to resolve a name), `moves.look`, `moves.list`, then `moves.start` with `--yes`, else `moves.stop` | What the folders hold and what stays out: "2418 pictures, 3 videos in 14 folders, 6.2 GB.", then "Left out: 31 other files." With `--yes` it brings them in, follows them, and ends with `added 2387, already there 31, failed 0` (exit 11 when some failed, 7 when it could not start). Without it nothing is copied. It goes on in the app when the command ends first; the window can stop it. One Eagle library, given alone, comes in with its folders, tags and notes (API README, "An Eagle library"): then it also says how many have tags or a note, and what Squurl has no place for; `--stars-as-tags` keeps its stars as tags. So does one collection saved as a file (`.squurl`; API README, "A collection as one file"): it says what the library has of it, and of a collection with its name that `--collection` joins it and `--as-new` makes another; with `--yes` and neither, exit 7. |
| `squurl save-collection <name> <file> [--notes] [--details] [--descriptions] [--places] [--replace]` | `collections.list` (to resolve the name), `collections.saveFile` | `saved 41 items, 212 MB`, then what stayed out: "Left out: 2 hidden, 1 that says where it was taken.", and how many videos could not be checked for that place. Notes, details, descriptions and the places where pictures were taken go along only when they are asked for. A file that is there is refused (exit 7) without `--replace`. |
| `squurl search [TEXT] [--collection NAME]... [--tag NAME]... [--kind K]... [--in library\|unsorted\|hidden\|trash\|all] [--color HEX] [--closest] [--limit N]` | `items.query` (rows of id, size and color), `items.get` for those ids in chunks of 500, and one `collections.list` and one `tags.list` when `--collection` or `--tag` is used | One line per item, four tab-separated fields on every line: id, kind, title, and a link's own address (empty for the other kinds). Default limit 50. `--color HEX` sends `filter.color`, the six hex digits (with or without `#`, either case) as the integer 0xRRGGBB: only items whose picture has that color, the closest first; anything else is a usage error (exit 64). `--collection` and `--tag` may be given up to 20 times each, and every one must hold: an item must be in every collection and carry every tag given (`filter.collectionIds` and `filter.tagIds`). TEXT is `filter.text`: every word must start a word, or be the plural or singular of one, in an item's title, note, author, file name, source, address, tag names, the text read in its picture or what its picture shows, or of the words of its details or its description, in any order (API README, "Text search"). With `--closest`, when no item has every word, color words are read as colors, or the items that come closest are listed (API README, "What comes closest"), and one line on stderr says which. |
| `squurl similar <id> [--collection NAME]... [--tag NAME]... [--kind K]... [--in library\|unsorted\|hidden\|trash\|all] [--color HEX] [--limit N]` | `items.similar`, then `items.get` for those ids in chunks of 500, and one `collections.list` and one `tags.list` when `--collection` or `--tag` is used | The items whose pictures look most like that item's, nearest first: one line per item, `search`'s four fields and then the distance (0 for the same look up to 2 for the opposite, four decimal places), five tab-separated fields on every line. Default limit 50, at most 200. `--color HEX` sends `filter.color` as `search` does. `--collection` and `--tag` may be given up to 20 times each, and every one must hold: an item must be in every collection and carry every tag given (`filter.collectionIds` and `filter.tagIds`). Only pictures Squurl has read on this Mac are compared; an item without a picture prints nothing. The core's `state` (API README, "Similar pictures") is printed only with `--json`. |
| `squurl selected [--limit N]` | `view.get`, then `items.get` for those ids in chunks of 500 | What is selected in the window, in the order it is seen: `search`'s line per item; with nothing selected, the item that is open large. On stderr, when there is more to say: that nothing is selected, that there is no window, how many things are selected on a board, or how many items there are beyond the limit (1 to 500, default 100). With `--json`, the core's result. |
| `squurl show <id>...` | `items.get`, then `items.media` (`original`) | Each record as `key: value` lines, one per field the item has, in the order of the contract's `Item` (tags by name, other lists comma-separated, any other value as compact JSON; each of its details as a line of its own, `detail: ` and its id, place, who made it and words), and for an item with a file one more last line, `file: ` and the absolute path of the original inside the library. Records are separated by one blank line. An id with no item prints `No item <id>.` on stderr. |
| `squurl tag <name> <id>... [--remove]` | `tags.add` or `tags.list` + `tags.remove` | `tagged 3, already 1, missing 0`; with `--remove`, `removed 2, not tagged 1` (the name, or the id, of an existing tag; an unknown one is NOT_FOUND, exit 6). |
| `squurl trash <id>...`, `squurl restore <id>...` | `items.trash`, `items.restore` | `trashed 3, unchanged 0, missing 0`, or `restored …` with the same counts. |
| `squurl history [--limit N] [--mine]` | `history.list` (and `library.info` for `--mine`) | One line per activity, newest first: time, client (its name, else its id), command, summary (empty when none) and id, five tab-separated fields on every line. Folders that were brought in are one line, whoever brought them, with the number of all their items and the id of their batch (`bat_…`), and so is an undo of them; `--json` has the parts the core records. Default limit 50, at most 500. `--mine` lists only this command line's activities. |
| `squurl undo [<act_…> \| <bat_…> \| --batch <bat_…> \| --last] [--force]` | `history.undo` (`--last` first `library.info` and `history.list`) | `undone 4 activities` (`undone 1 activity`). Exactly one of an id, `--batch` and `--last` is required (else exit 64); an id is taken as `history` prints it. `--last` is the batch of the command line's newest change (`history.list` with `changes: true`, so its reads are passed over), that is the previous invocation that changed something; with no change it exits 6, "The command line has nothing to undo." Taking back thousands of pictures can outlast the wait for an answer: the command then follows `moves.list` until they are gone. |
| `squurl rpc <command> [<params-json> \| -]` | any one command | The result as one JSON document. `-` reads params from stdin. Params must be a JSON object (else exit 64). It adds no check of its own: what the command line's scopes do not allow, the core refuses. A contact sheet is made this way: `squurl rpc items.sheet '{"filter":{"text":"ring"}}'` prints what its numbers are and, as `picture.path`, where the JPEG lies for the next ten minutes, or until eight newer ones are made. |
| `squurl rpc --stdio` | any | One request envelope per line on stdin, one response envelope per line on stdout, in order, on one connection (one batch), as in `packages/api/README.md`. Ends when stdin does (exit 0), or with 3 when Squurl closes. Blank lines are skipped. |
| `squurl mcp [--client <label>]` | see `mcp.md` | MCP on stdio. |

- **Inputs to `add`.** An argument starting with `http://` or `https://` is a URL input; anything else is a path and sent as a `file` input (the core resolves links and accepts only regular files). A relative path is joined to the working folder and never tidied as text, so `link/..` means what the file system says. `-` and a `~` that the shell did not expand are taken as literal paths: there is no stdin input and no home expansion. `--text` adds a note item and may be repeated. `--title` applies only when there is exactly one input. At most 200 inputs per call; more are sent in calls of 200 in one batch. With `--json`, a multi-call `add` adds `activityIds` (every call's activity) and `batchId` (the one batch; undoing it undoes all of it). If a later call fails after earlier ones added items, the exit code is 11 and `--json` prints the partial result plus `error`.
- **Where `add` puts things.** Without `--collection` they go where new saves go: the Inbox, or the collection that has Save New Items Here. Whoever runs `squurl add` with the person's own credential counts as the person, agents with a shell included: what is in the library already goes there too, if the command line may organize. What an agent saves through `squurl mcp` goes to the Inbox.
- **Names, not ids, where people type.** `--collection`, `--tag` and the `<name>` of `squurl tag` take names (case-insensitive) or ids. An unknown collection name is an error (exit 6); an unknown tag name on `add` or `tag` creates the tag, as the core does; an unknown `--tag` on `search` is an error (exit 6). When every input of an `add` fails, the exit code is the first failure's. Each `failed <input>: …` line goes to stderr.
- **Ids that are missing.** `show`, `tag`, `trash` and `restore` list each missing id on stderr (not with `--json`). When every id is missing the exit code is 6; when only some are, 11, as for `add`. Two exceptions come from the core: when none of `tag`'s ids exists, the core's NOT_FOUND message is printed instead (exit 6), and `tag --remove` counts a missing id as not tagged.
- **No interactive prompts.** Nothing asks a question on the terminal, so scripts and agents never hang.

## Global options

| Option | Effect |
|---|---|
| `--json` | Print the core result object exactly as the API returns it, one JSON document on stdout. On error, print `{"error": ApiError}` on stdout and the human sentence on stderr. For `status` and `pair` it is `library.info`. For `search`, the result is `{ total, items, cursor }` with full `Item` records, and `closest` as the core says it when `--closest` listed items that do not have every word. For `similar`, it is the `items.similar` result as it is: `{ rows, distances, state }`. For `colors`, it is the `library.colors` result as it is: `{ colors: [{ color, items }] }`. For `show` it is `{ items, missing }` (without the `file` line: ask `rpc items.media` for paths); for `tag`, `trash`, `restore`, `history` and `undo` the command's result as it is. `rpc` always prints the result as JSON; `--json` only adds the `{"error": ApiError}` form on failure. |
| `--quiet` | Print nothing on success; errors still go to stderr. `rpc --stdio` ignores it: every response envelope is printed. |
| `--client <label>` | Use another `cli` credential label (for tests and scripts with their own pairing; `squurl pair --client <label>` creates it). Default `cli`. A label paired as another kind is refused (`client_mismatch`, exit 4). |
| `--version` | `squurl <app version> (api <API version>)`, for example `squurl 0.0.0 (api 1.0.0)`. The app version is `AppVersion.current` (`native/Sources/SquurlModels/AppVersion.swift`), which `MARKETING_VERSION` in `native/App/project.yml` must match. |

Human output goes to stdout; diagnostics and errors to stderr. Color and `→` arrows appear only when stdout is a terminal and `NO_COLOR` is unset.

A write that gets no answer in time is worded "may or may not have run", like a dropped connection; the CLI never re-sends it.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Success. |
| 1 | INTERNAL, or anything unexpected. |
| 3 | APP_NOT_RUNNING: "Squurl isn't open. Open Squurl to continue." Also a refusal `library_closed`, with the app's own `message` ("Squurl's library is on a disk that is not connected. Nothing can be read or saved until it is."), and `details.reason` the refusal's `why`, or `library_closed` without one; `status` says "Squurl: open" and "Library: not open." with that message, and exits 0. When none of the socket paths the command line would try fits in the 103 bytes macOS allows, also 3 (`details.reason` `path_too_long`), with "The command line can't reach Squurl: the path to its socket is longer than macOS allows (103 bytes)." A person's own Squurl falls back to the per-user temporary folder when its support folder's path is too long, so this is rare, and the line asks for nothing they could not do. A debug build, which has no fallback, adds "Set SQUURL_SOCKET to a shorter path, for the app and the command line alike." |
| 4 | ACCESS_DENIED or a socket refusal: not paired, declined, revoked, paused, `registry_unavailable`, `client_mismatch`, `pairing_busy`, `pairing_timeout`, `label_taken`; the app's `message` goes to stderr. |
| 5 | SCOPE_DENIED. |
| 6 | NOT_FOUND, including an unknown collection name. |
| 7 | CONFLICT; the message carries `details.reason`. |
| 8 | INVALID; each issue on its own stderr line. |
| 9 | LIBRARY_LOCKED (without a reason that says the library is missing: that is exit 3, at once), after two retries (0.5 s, 2 s), or at once when Squurl is open and does not answer the connection within 10 s ("Squurl is busy; try again shortly."), or RATE_LIMITED after 30 seconds of waiting. |
| 10 | UNKNOWN_COMMAND or CURSOR_EXPIRED: this Squurl does not support the call, or the query moved on. |
| 11 | Partial: some inputs of `add` or a multi-call action failed, or some ids of `show`, `tag`, `trash` or `restore` were missing, the rest succeeded. |
| 64 | Usage error (bad arguments), swift-argument-parser's validation failure, `EX_USAGE` (verified: swift-argument-parser `Platform.exitCodeValidationFailure`). |

## Worked examples

```
$ squurl add ~/Desktop/poster.png https://example.com/work --tag swiss
added itm_01JD3V8M2K4N6P8Q0R2S4T6V8W
duplicate itm_01JD2A1B2C3D4E5F6G7H8J9K0M
$ echo $?
0
```

```
$ squurl search "swiss poster" --limit 2 --json
{"total":14,"items":[{"id":"itm_01JD...","kind":"image","title":"Kunsthalle","...":"..."}],"cursor":"q1..."}
```

```
$ squurl pair
Waiting for you to allow the command line in Squurl…
Allowed: read, add, organize.
$ echo $?
0
```

`squurl pair` waits up to 120 seconds; a decline exits 4 with the app's message, a timeout exits 4 with "No answer in Squurl; the request stays in Settings → Agents. Run `squurl pair` again after allowing it." `squurl pair` for a revoked label exits 4 with the app's message, and asks nothing until the revoked record is removed.

```
$ squurl trash itm_01JD3V8M2K4N6P8Q0R2S4T6V8W
Squurl isn't open. Open Squurl to continue.
$ echo $?
3
```

```
$ squurl rpc library.info
{"id":"lib_01JD3R...","name":"Main","apiVersion":"1.0.0","itemCount":3120,"...":"...","caller":{"id":"cli_01JD3S...","name":"Command line","kind":"cli","scopes":["read","add","organize"]}}
```

## `rpc --stdio --library` (tests only)

The conformance suite starts `squurl rpc --stdio --library <dir>` (`packages/api/README.md`): a headless core over a library in a temporary folder. The client identity of each session (name, kind, scopes) is sent on an `open` line, not taken from flags. That mode opens the database itself and lets the caller claim any kind and scope, so it is compiled only into debug builds (the conformance suite runs against a debug build); a release `squurl` refuses it with exit 2 and a line on stderr. `rpc --stdio` without `--library` is not that mode: it talks to the running app over the socket, as the paired command line.

## Not in version 0

Collections editing, details editing (`squurl rpc details.add` does it), boards, sync, watch-folder and agent management. Settings stay in the app.

## Rejected alternatives

- **The CLI opening the library directly when the app is closed**: two writers, no visible activity, and a private path around pairing.
- **Auto-pairing on first use**: an agent with a shell would raise prompts as a side effect; an explicit `squurl pair` is intentional.
- **A token per terminal session**: the same-user boundary makes it theater; one `cli` client with visible activity is honest.
- **sysexits codes throughout**: they do not map onto API errors; small codes per API error are easier to script, with 64 kept for usage as the parser already does.
- **JSON Lines for `--json` output**: a single document per call is simpler to pipe into `jq`; `rpc --stdio` covers streaming.
