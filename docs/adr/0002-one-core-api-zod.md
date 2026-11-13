# 0002. One Core API, Zod as the source of truth

Status: accepted (2026-11-13)

## Context

The UI, MCP server, CLI and Chrome extension all need the same capabilities. Separate private paths per client would drift and give agents less than the UI.

## Decision

Every feature is a command named `noun.verb` on one Core API. Zod schemas in `packages/api` are the single source of truth and generate TypeScript types, JSON Schema (MCP tool inputs) and Swift types. Generated code is committed and CI fails on drift. A conformance suite runs the same scenarios against the mock core, the real core headless and the MCP shim. A schema change is its own change and merges before anything that depends on it.

## Consequences

- No client has a private path into the data; agents can verify features without a human.
- Generated code must never be hand-edited; fix the schema and run `just gen`.
- The Swift generator is a spike item; until it lands, `just gen` is a no-op.
