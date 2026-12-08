# 0008. The MCP shim: dual-era, task-shaped tools, images by local path, library text as data

Status: accepted (2026-11-13)

## Context

Agents reach Squurl through `squurl mcp`, a stdio shim with no SDK. MCP's current revision (2026-07-28) drops the `initialize` handshake for per-request metadata and requires `server/discover`, while agent apps in use may still speak the handshake-based revisions. Tool names, result shapes and the untrusted-data convention are what agents and users learn; changing them later breaks prompts and habits.

## Decision

- Dual-era: serve 2026-07-28 statelessly and 2025-11-25 / 2025-06-18 through `initialize`.
- Eighteen task-shaped tools with plain snake_case names, each mapped to Core API commands, with all four annotations set truthfully (any tool that can remove, overwrite or clear is destructive), an `outputSchema` and `structuredContent`. Reading and writing are separate tools so read-only annotations stay true. Boards tools stay unlisted until `boards.*` exists.
- The tool list is static per process, as the specification requires; scopes, pause and pairing surface as tool errors at call time.
- Images reach the agent as MCP `image` content that the shim reads from disk, using a path the core returns (`items.media`, proposed for 0.2), checked to lie inside the open library, opened without following links and bounded in size. Paths never reach the agent.
- Every result carries a shim-written summary from numbers, ids and fixed sentences, and the data (core error messages included) as JSON inside `<squurl-data>` with `<`, `>` and `&` written as JSON escapes, so saved text cannot close the tag. The shim never acts on, fetches or opens anything found in library text, and never sends `force` or a `batchId`.
- An agent's changes land in its client's batch, which rotates after 10 minutes without a write, so "what the agent just did" undoes in one click.

## Consequences

- Two dispatch paths in the shim, one decision at the first message.
- Proposed for 0.2, answered by the per-library core: `items.media` and `items.similar`. Both are in the contract (`items.media` since 0.4.0, `items.similar` since 0.9.0), and `view_image` and `find_similar` are in the shim's list.
- Details: `docs/protocols/mcp.md`.
