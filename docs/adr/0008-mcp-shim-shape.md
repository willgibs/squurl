# 0008. The MCP shim: dual-era, task-shaped tools, images by local path, library text as data

Status: proposed (2026-11-13)

## Context

Agents reach Squurl through `squurl mcp`, a stdio shim with no SDK. MCP's current revision (2026-07-28) drops the `initialize` handshake for per-request metadata, while agent apps in use may still speak the handshake-based revisions. Tool names, result shapes and the untrusted-data convention are what agents and users learn; changing them later breaks prompts and habits.

## Decision

- Dual-era: serve 2026-07-28 statelessly and 2025-11-25 / 2025-06-18 through `initialize`.
- Eighteen task-shaped tools with plain snake_case names, each mapped to Core API commands, with explicit annotations, an `outputSchema` and `structuredContent`. Reading and writing are separate tools so read-only annotations stay true.
- Images reach the agent as MCP `image` content that the shim reads from disk, using a path the core returns (`items.media`, proposed), checked to lie inside the open library and bounded in size. Paths never reach the agent.
- Every result carries a shim-written summary from numbers and ids only, and the data as JSON inside `<squurl-data>` with `<`, `>` and `&` escaped, so saved text cannot close the tag. The shim never acts on, fetches or opens anything found in library text, and never sends `force` or a `batchId`.
- An agent's changes land in a session batch that rotates after 10 minutes without a write, so "what the agent just did" undoes in one click.

## Consequences

- Two dispatch paths in the shim, one decision at the first message.
- The contract needs `items.media` and `items.similar` (proposed in `docs/protocols/mcp.md`).
- Details: `docs/protocols/mcp.md`.
