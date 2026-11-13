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
- Names are plain. Themed words (Cache, Forage, Kernel) stay in the UI copy, not in command names, until Checkpoint 1 confirms them.

## Conformance

`conformance/` holds scenarios that run against the mock core, the real core headless (`squurl rpc --stdio`) and the MCP shim. A command without a scenario is not done.

## Version

`API_VERSION` in `src/index.ts` is bumped on every contract change; lane briefs name the version they build against.
