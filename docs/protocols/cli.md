# The `squurl` command line, version 0

Status: accepted (2026-11-13). Contract: Core API 0.9.0. Depends on `socket.md`.

`squurl` is the helper at `Squurl.app/Contents/Helpers/squurl`, built with swift-argument-parser. Every subcommand except `mcp` and the test-only `rpc --library` is a thin client of the running app's socket, as kind `cli`. It never opens the database and never launches the app. Settings can offer to link it as `~/.local/bin/squurl` (owner's call whether and where; the CLI works from its bundle path either way).

## Identity

The CLI is one client, label `cli`, kind `cli`. It pairs only with `squurl pair`, which sends a Flow B request (`socket.md`); the user allows it in the app. The token lands in `credentials/cli.token`. Until then, every subcommand except `status`, `pair`, `help` and `--version` fails with exit code 4 and "Squurl hasn't allowed the command line yet. Run `squurl pair`." No other subcommand ever sends `pair`, so an agent running `squurl` in a shell cannot raise a prompt by accident; it has to run `squurl pair`. The prompt shows the declared name ("Command line"), the label and the executable path of `squurl` itself; it cannot show which app ran it, and says names are self-declared.

The agent-access switch does not apply to the CLI (it is set up by its own pairing); the pause switch does, so pausing stops agents that drive the CLI from a shell too. Each invocation is one connection and so one batch: `squurl undo --last` undoes the previous invocation's changes.

The `cli` kind may add files by path (the contract allows `app` and `cli`). Scopes as in `socket.md`: read, add and organize by default, canvas when granted, never settings or destroy. Like the app, and unlike agents, the CLI may undo any client's activities and may pass `force` (`squurl undo --force`, `squurl rpc`), as the contract allows for `app` and `cli`.

## Subcommands

Built today: `pair`, `status`, `add`, `search`, `similar` and `mcp`, plus `rpc --stdio --library` for tests (below). `show`, `tag`, `trash`, `restore`, `history`, `undo` and `rpc <command>` are planned and not built; until they are, use the app, or an agent's MCP tools, for those.

| Subcommand | Core commands | Prints (human) |
|---|---|---|
| `squurl status` | none, or `library.info` when connected | App open or closed, library name, paired or not, granted scopes. Exits 0 in every state it can describe; when no socket path can be used it prints only that line (exit code 3 below). |
| `squurl pair` | (socket `pair`) | "Waiting for you to allow the command line in Squurl…", then the result. |
| `squurl add <path-or-url>... [--text TEXT] [--title T] [--collection NAME] [--tag NAME]...` | `collections.list` (to resolve a name), `tags.list` (only when a tag is given by id), `items.add` | One line per input: `added itm_…`, `duplicate itm_… (in trash)`, or `failed <input>: <message>`. |
| `squurl search [TEXT] [--collection NAME] [--tag NAME] [--kind K]... [--in library\|unsorted\|hidden\|trash\|all] [--limit N]` | `items.query` (rows of id, size and colour), `items.get` for those ids in chunks of 500, and `tags.list` when `--tag` is used | One line per item, four tab-separated fields on every line: id, kind, title, and a link's own address (empty for the other kinds). Default limit 50. TEXT is `filter.text`: every word must start a word of an item's title, note, author, file name, source, address, tag names or the text read in its picture, in any order (API README, "Text search"). |
| `squurl similar <id> [--collection NAME] [--tag NAME] [--kind K]... [--in library\|unsorted\|hidden\|trash\|all] [--limit N]` | `items.similar`, then `items.get` for those ids in chunks of 500, and `tags.list` when `--tag` is used | The items whose pictures look most like that item's, nearest first: one line per item, `search`'s four fields and then the distance (0 for the same look up to 2 for the opposite, four decimal places), five tab-separated fields on every line. Default limit 50, at most 200. Only pictures Squurl has read on this Mac are compared; an item without a picture prints nothing. The core's `state` (API README, "Similar pictures") is printed only with `--json`. |
| `squurl show <id>...` (planned) | `items.get` | The record as `key: value` lines. |
| `squurl tag <name> <id>... [--remove]` (planned) | `tags.add` or `tags.list` + `tags.remove` | `tagged 3, already 1, missing 0`. |
| `squurl trash <id>...`, `squurl restore <id>...` (planned) | `items.trash`, `items.restore` | `trashed 3, unchanged 0, missing 0`. |
| `squurl history [--limit N] [--mine]` (planned) | `history.list` | One line per activity: time, client, command, summary, id. |
| `squurl undo [<act_…> \| --batch <bat_…> \| --last] [--force]` (planned) | `history.undo` | `undone 4 activities`. `--last` is the CLI's newest batch. |
| `squurl rpc <command> [<params-json> \| -]` (planned) | any one command | The result as JSON. `-` reads params from stdin. |
| `squurl rpc --stdio` (planned) | any | Newline-delimited envelopes, as in `packages/api/README.md`, over the socket. |
| `squurl mcp [--client <label>]` | see `mcp.md` | MCP on stdio. |

- **Inputs to `add`.** An argument starting with `http://` or `https://` is a URL input; anything else is a path and sent as a `file` input (the core resolves links and accepts only regular files). A relative path is joined to the working folder and never tidied as text, so `link/..` means what the file system says. `-` and a `~` that the shell did not expand are taken as literal paths: there is no stdin input and no home expansion. `--text` adds a note item and may be repeated. `--title` applies only when there is exactly one input. At most 200 inputs per call; more are sent in calls of 200 in one batch. With `--json`, a multi-call `add` adds `activityIds` (every call's activity) and `batchId` (the one batch; undoing it undoes all of it). If a later call fails after earlier ones added items, the exit code is 11 and `--json` prints the partial result plus `error`.
- **Names, not ids, where people type.** `--collection` and `--tag` take names (case-insensitive) or ids. An unknown collection name is an error (exit 6); an unknown tag name on `add` or `tag` creates the tag, as the core does; an unknown `--tag` on `search` is an error (exit 6). When every input of an `add` fails, the exit code is the first failure's. Each `failed <input>: …` line goes to stderr.
- **No interactive prompts.** Nothing asks a question on the terminal, so scripts and agents never hang.

## Global options

| Option | Effect |
|---|---|
| `--json` | Print the core result object exactly as the API returns it, one JSON document on stdout. On error, print `{"error": ApiError}` on stdout and the human sentence on stderr. For `status` and `pair` it is `library.info`. For `search`, the result is `{ total, items, cursor }` with full `Item` records. For `similar`, it is the `items.similar` result as it is: `{ rows, distances, state }`. |
| `--quiet` | Print nothing on success; errors still go to stderr. |
| `--client <label>` | Use another `cli` credential label (for tests and scripts with their own pairing; `squurl pair --client <label>` creates it). Default `cli`. A label paired as another kind is refused (`client_mismatch`, exit 4). |
| `--version` | `squurl <app version> (api <API version>)`, for example `squurl 0.0.0 (api 0.9.0)`. The app version is `AppVersion.current` (`native/Sources/SquurlModels/AppVersion.swift`), which `MARKETING_VERSION` in `native/App/project.yml` must match. |

Human output goes to stdout; diagnostics and errors to stderr. Colour and `→` arrows appear only when stdout is a terminal and `NO_COLOR` is unset.

A write that gets no answer in time is worded "may or may not have run", like a dropped connection; the CLI never re-sends it.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Success. |
| 1 | INTERNAL, or anything unexpected. |
| 3 | APP_NOT_RUNNING, or the socket refused with `library_closed`: "Squurl isn't open. Open Squurl to continue." When none of the socket paths the command line would try fits in the 103 bytes macOS allows, also 3 (`details.reason` `path_too_long`), with "The command line can't reach Squurl: the path to its socket is longer than macOS allows (103 bytes)." A person's own Squurl falls back to the per-user temporary folder when its support folder's path is too long, so this is rare, and the line asks for nothing they could not do. A debug build, which has no fallback, adds "Set SQUURL_SOCKET to a shorter path, for the app and the command line alike." |
| 4 | ACCESS_DENIED or a socket refusal: not paired, declined, revoked, paused, `registry_unavailable`, `client_mismatch`, `pairing_busy`, `pairing_timeout`, `label_taken`; the app's `message` goes to stderr. |
| 5 | SCOPE_DENIED. |
| 6 | NOT_FOUND, including an unknown collection name. |
| 7 | CONFLICT; the message carries `details.reason`. |
| 8 | INVALID; each issue on its own stderr line. |
| 9 | LIBRARY_LOCKED, after two retries (0.5 s, 2 s). |
| 10 | UNKNOWN_COMMAND or CURSOR_EXPIRED: this Squurl does not support the call, or the query moved on. |
| 11 | Partial: some inputs of `add` or a multi-call action failed, the rest succeeded. |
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

The next two examples use planned subcommands and show the intended output.

```
$ squurl trash itm_01JD3V8M2K4N6P8Q0R2S4T6V8W
Squurl isn't open. Open Squurl to continue.
$ echo $?
3
```

```
$ squurl rpc library.info
{"id":"lib_01JD3R...","name":"Main","apiVersion":"0.9.0","itemCount":3120,"...":"...","caller":{"id":"cli_01JD3S...","name":"Command line","kind":"cli","scopes":["read","add","organize"]}}
```

## `rpc --stdio --library` (tests only)

The conformance suite starts `squurl rpc --stdio --library <dir>` (`packages/api/README.md`): a headless core over a library in a temporary folder. The client identity of each session (name, kind, scopes) is sent on an `open` line, not taken from flags. That mode opens the database itself and lets the caller claim any kind and scope, so it is compiled only into debug builds (the conformance suite runs against a debug build); a release `squurl` refuses it with exit 2 and a line on stderr. `rpc --stdio` through the socket, without `--library`, is planned and not built.

## Not in version 0

Collections editing, boards, sync, watch-folder and agent management. Settings stay in the app. `squurl rpc <command>`, which would reach every command the CLI's scopes allow, is planned (see Subcommands).

## Rejected alternatives

- **The CLI opening the library directly when the app is closed**: two writers, no visible activity, and a private path around pairing.
- **Auto-pairing on first use**: an agent with a shell would raise prompts as a side effect; an explicit `squurl pair` is intentional.
- **A token per terminal session**: the same-user boundary makes it theatre; one `cli` client with visible activity is honest.
- **sysexits codes throughout**: they do not map onto API errors; small codes per API error are easier to script, with 64 kept for usage as the parser already does.
- **JSON Lines for `--json` output**: a single document per call is simpler to pipe into `jq`; `rpc --stdio` covers streaming.
