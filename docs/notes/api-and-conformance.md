# API contract, generator, mock core and conformance

## Contract and generator
- The contract is frozen at 1.0.0: it only grows (`packages/api/CLAUDE.md`). `frozen/1.0.0/` is never edited.
- `/** */` comments on schema fields never reach JSON Schema or Swift; only `named(..., { description })` does. A constant reaches the generator only if `src/index.ts` re-exports it.
- Zod 4's `z.url()` accepts `file:`, `javascript:` and `data:` and trims its input; constrain the scheme separately.
- ICU's `$` matches before a final line terminator; the generator emits `\z`.
- A refused-payload case in `codegen/payloads.ts` is checked by Zod, JSON Schema and Swift at once: the cheapest proof that a rule agrees across languages.
- Node 22 runs `.ts` by type stripping only: no parameter properties, enums or namespaces. The mock needs `node --experimental-transform-types` to run directly.
- `core-client` must not import `@squurl/api` statically (it pulls Zod into the page); use the subpath exports.

## Adding a command or event
- A new service command needs its row in the mock's `Handlers` table in `core-mock/src/handlers.ts`; `pnpm run typecheck` names a missing row, Vitest only says "handler is not a function".
- A new event goes into `EVENTS` in `core-client/src/transports.ts`, into `APP_ONLY_EVENTS` in `core-mock/src/library.ts` if agents must not hear it, and into the Swift socket's client events, or socket clients hear nothing.
- A command's `mcp` flag is metadata: SquurlMCP's catalog builds the tools by hand.

## Mock core
- The mock dedupes `items.add` by bytes: test pictures must differ (a PNG `tEXt` chunk with a number; `distinctPng`). A chunk keyed `Squurl text` is read as the picture's text.
- The seeded library (seed 3) nests Motion inside Typography, already has a Posters collection, tags and memberships: pick fresh names and set state before counting.
- Mock events arrive in a microtask: `await Promise.resolve()` before asserting.
- The mock matches text by substring, the Swift core by FTS tokens: a scenario's query must be found by both.
- Production `CoreClient` does not validate results: UI code must tolerate values outside the contract.

## Conformance
- `node packages/api/conformance/run.ts --stdio native/.build/debug/squurl <name>` plays scenarios whose name holds `<name>`, over stdio and the socket; build `squurl` first (`swift build --product squurl`).
- The runner stops a scenario at its first failing step and cannot assert that an event did not arrive; prove absence in each core's unit tests.
- An `await` step consumes the event it matched: one await per expected event.
- On the socket the temporary home sits under `/var`, a link to `/private/var`: assert `displayPath`, not `path`.

## Random series
- A test that lets a refusal pass can be green because nothing was done. In a series of random changes the first undo took back the making of the collection, and every filing after it was refused unheard, so a wrong rule for the Inbox went by. Have each step say what it did, and expect every kind to have been done (`KINDS` in `packages/data/src/anyChange.fixture.ts`).
- Then break by hand each rule such a test holds, and see it red. One that stays green tells more than all the green ones.
