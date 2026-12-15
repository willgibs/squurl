# packages/api

The Core API contract. Zod schemas here are the single source of truth for every client.

## Rules

- Every feature is a command named `noun.verb` (`items.query`, `items.add`, `history.undo`). Add the command here before any client uses it.
- Schemas generate TypeScript types, JSON Schema (MCP tool inputs) and Swift types (`native/Sources/SquurlModels/Generated/`). Generated code is committed. Never hand-edit it; change the schema and run `just gen`. CI fails on drift.
- A schema change is its own change and merges before anything that depends on it.
- Each command declares its scope: read, add, organize, canvas, settings or destroy. Agents never get settings or destroy (see `docs/adr/0005-agent-consent-model.md`).
- Queries are windowed: `items.query` returns a total, a page of `[id, width, height, color]` rows and a cursor; full records are fetched only for what is on screen.
- Conventions (patches, cursors, errors, timestamps, page size) and how to add a command: `README.md`.
- Stable ids, a revision on every row, a change feed with cursors, and external references (system plus external id) support sync and idempotent imports.
- Names are plain. A themed word belongs in the interface's copy, never in a command name.

## Conformance

`conformance/` holds scenarios played against the mock core (in Vitest), the real core headless (`squurl rpc --stdio`) and the app's service over its socket (`conformance/run.ts`). A command without a scenario is not done.

## Version

`API_VERSION` in `src/index.ts` is a semantic version, 1.0.0 since the contract was frozen. Within 1.x the contract only grows. Nothing is removed or renamed: no command, event, parameter, result field, enum value, error code or error reason (`details.reason`). No command changes the scope it needs. No parameter becomes required and no new parameter is required. What a parameter accepts never narrows. A result field that was always present stays always present. A change that adds raises the minor; a change of words only raises the patch. A client ignores a result field it does not know, and treats an enum value or an error code it does not know as it treats an unknown one today. `src/frozen.test.ts` holds it against `frozen/1.0.0/`, which is never edited (README, "Versions"). Lane briefs name the version they build against.
