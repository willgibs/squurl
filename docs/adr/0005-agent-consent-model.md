# 0005. Agent consent model

Status: accepted (2026-11-13)

## Context

Squurl exposes the whole library to agents through MCP and the CLI. The local socket is reachable by any process running as the same user, so a token cannot be a real security boundary against local malware.

## Decision

Agent access is intentional and visible:

- Off by default. Each agent app is paired once in Settings, with scopes chosen per client (read, add, organize, canvas, settings, destroy). Agents never get settings or destroy.
- Every action is logged with provenance (what an agent or the command line searches, reads and looks at, as counts, since contract 0.14.0), and every change has an inverse, so any change or whole agent session can be undone unless the same thing was changed since.
- A toolbar indicator shows when an agent is connected or acting; one click revokes a client and a switch pauses all agents. The pause holds agent apps and the command line. It does not hold the browser extension: a program on this Mac that can read the extension's credential can still add items, and each such item is listed in the activity under the browser extension's name.
- Nothing runs hidden and nothing launches the app in the background. If Squurl is closed the agent gets a clear "Open Squurl to continue" error; an optional setting lets agents open it visibly.
- Tokens identify clients for scoping and audit. The app states plainly that visibility and undo are the real controls.

## Consequences

- Core API commands carry a required scope, enforced in the core, not in the clients.
- The activity log and undo are part of the data model from the start.
- The UI needs pairing, activity and revoke surfaces in the first thin slice.
