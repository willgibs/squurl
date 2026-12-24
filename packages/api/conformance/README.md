# Conformance scenarios

Scenarios are YAML files in `scenarios/` that every core must answer the same way: the mock core (`packages/core-mock`), the real core headless, and the real core behind its socket. The code is `runner.ts` (the steps), `adapters/` (how a core is reached) and `run.ts` (the real core). If this page and the code differ, the code is right.

## A scenario file

```yaml
name: text           # required; run.ts filters on a substring of it
description: text    # optional
layer: core          # core (default) or service
mockOnly: true       # optional: skipped over stdio and the socket (the Swift core or service does not answer it yet)
clients: { ... }     # optional: clients besides "app"
covers: [items.add]  # optional: commands covered; the mock's coverage test needs each command
                     # to be both listed here and called in some step
steps: [ ... ]       # required, played in order
textPairs: true      # optional: the steps text-pairs.ts makes from text-pairs.json follow
```

Every scenario opens one fresh, empty library. The client `app` always exists (kind `app`, every scope) and is the default sender.

## Layers

- `core`: runs against any core, including `squurl rpc --stdio`, which has only the per-library core.
- `service`: needs the app-level service: a service command, a `queue` step, a client that is not `paired`, or a `later` client. A scenario that needs it but says `core` is wrong; `requiredLayer` in `runner.ts` computes it. `run.ts` skips service scenarios over stdio and plays them over the socket.

## Clients

`clients` maps a key (used by `as`, `disconnect`, `connect`) to:

| Field | Meaning |
|---|---|
| `name`, `kind`, `scopes` | the client's identity and what it may do |
| `label` | its label; default is the key (socket) or derived from the name (mock). Text only. |
| `state` | `paired` (default: set up, active), `unpaired` (connected without a valid token), `pending` (unpaired, and has asked to pair with its kind, name and scopes). Anything but `paired` needs the service layer. |
| `later` | `true`: not connected when the scenario opens; a `connect` step connects it. Needs `state` unpaired or pending, and exactly one `connect` step for it. |

## Steps

A step has exactly one of `call`, `await`, `disconnect`, `connect`, `queue`, `advanceDays` (the loader refuses a step with none or two).

| Field | Meaning |
|---|---|
| `call` | a command name; sends it |
| `params` | the command's params (variables are replaced; see below) |
| `as` | which client sends it (default `app`) |
| `batch` | the request's `batchId`, for undo; usually `"${var}"` |
| `await` | an event name: wait until the client `as` has received one, not used by an earlier `await`, that matches `expect.event`. Events are hints, so only scenarios about events wait. |
| `within` | for `await`: milliseconds to wait (default 20000). For a `call`: it is sent again until its answer is the one in `expect.result`, for at most this long, for what more than one event leads up to. |
| `disconnect` | a client key (not `app`): its connection closes, as when its program quits. Nothing reconnects it unless a later step sends as it. |
| `connect` | a `later` client: it connects now. The answer is an envelope: ok with `result: { handshake }` (`welcome`, `unpaired`, or `pairing` once a pending client's request is up), or the ACCESS_DENIED error its refusal becomes. |
| `queue` | saves the extension made while Squurl did not answer, as its native host puts them in the Inbox: a list of `{ params, browser?, at? }`, each one `items.add` with notes or links, the browser it was made in and when (default now). The step ends when the entries are there, not when they are imported: ask for what follows with `within`. |
| `advanceDays` | the core's injected clock moves forward this many days (fractions allowed): the mock's clock, or the file `squurl rpc --stdio --fake-clock` reads. As when a day passes with the library open, the core runs its daily check (the thirty-day rules) before its next request. |
| `expect` | `result` (the ok result must match), `error` (the reply must be an error that matches), or `event` (for `await`). With neither `result` nor `error` the step must simply succeed. |
| `save` | `name: path`: keep a value for later steps, read from the response (`result.outcomes.0.id`), or from `{ event }` for `await` (`event.data.x`). A missing path fails a `call` or `connect` step; for `await` the variable is left unset, and a later step that uses it fails. |
| `note` | shown when the step fails |

Every reply to a `call` is also checked against the command's result schema (or the error schema), whatever the step expects; a `connect` reply is checked only when it is an error, and an awaited event against the event schema. The first failing step ends the scenario.

## Variables and patterns

`${name}` in `params`, `batch` and `expect` is replaced by a saved value (`${home}`, the home folder the core under test sees, is there from the start: the socket adapter gives its host the temporary folder that holds the library, otherwise it is the runner's own) (`${library}`, the library's package as the app-level service sees it, is there too when the adapter knows it: the mock and the socket, so a scenario that uses it is `layer: service`; `${given}`, the folder that holds those of `given-folders.ts`, for a move) (a whole-string `"${x}"` keeps its type; inside text it becomes text; an unknown name fails). Generators (wherever variables are replaced; scenarios use them in `params`): `{ $repeat: n, each: v }` makes n copies with `${i}` counting from 0; `{ $nest: n, objects?: true, value?: v }` builds v inside n arrays (or objects keyed `a`); `{ $long: n, of?: v }` is a text of n characters, the text v (default `x`) over and over; `{ $json: text }` is what that JSON text says, for what YAML cannot write (`'"\ud83d"'`, half of a surrogate pair).

An `expect` pattern matches when every key it lists matches (other keys are ignored); arrays must match element by element. Operators: `$any` (present), `$absent`, `$type` (`null`, `array`, or a JavaScript `typeof`), `$len`, `$gte`, `$lte`, `$contains` (some array element matches), `$includes` (text that holds the given text), `$not`, `$eq` (deep equality, no subset). An object with any `$` key is an operator object: all its `$` keys must hold, and its other keys are ignored, so do not mix the two.

## Running

- The mock: `pnpm test` (Vitest, `packages/core-mock/src/conformance.test.ts`); one scenario with `pnpm exec vitest run packages/core-mock -t "part of the name"`.
- The real core: `swift build --package-path native --product squurl`, then `node packages/api/conformance/run.ts --stdio native/.build/debug/squurl [part of the name]`. It plays the core scenarios over stdio, then all scenarios over the socket, served by the service the app itself runs (`ServiceComposition` in `native/Sources/SquurlService`), and fails if the filter matches nothing. `just test` runs all of it. Heavy commands go through `scripts/slot`.

## A new scenario

Add `scenarios/NN-short-name.yaml` with the next number after the highest on main and on any open branch that adds scenarios (files load in name order; 17 to 19 were never used, do not fill them). Two branches can pick the same number and git will not notice, since the names differ: the one that merges second renumbers its file. One concern per file. Set `layer` if it needs the service, list `covers`, and add `mockOnly` only while the Swift service lags on something other than a whole command (remove it when it catches up). A command a core does not answer yet belongs in `not-yet.json` instead: its scenarios wait, and the run fails when the core starts to answer it, so nobody has to remember. Run it against the mock and the real core before committing.

## Worked example

`scenarios/35-revoked-then-set-up.yaml` (shortened): a `later` client is connected after its label has been re-created.

```yaml
name: revoked label set up again
layer: service
clients:
  first: { kind: agent, name: Twin, label: twin }
  lost: { kind: agent, name: Twin, label: twin, state: unpaired, later: true }
steps:
  - call: clients.list
    expect: { result: { clients: [{ label: twin, state: active }] } }
    save: { twin: result.clients.0.id }
  - call: clients.revoke
    params: { id: "${twin}" }
  - call: clients.create
    params: { kind: agent, label: twin, name: Twin, scopes: [read], setup: manual }
    expect: { result: { client: { label: twin, state: active } } }
    note: setting the agent up again in Settings
  - connect: lost
    expect: { result: { handshake: unpaired } }
  - call: clients.list
    expect: { result: { pending: [] } }
```
