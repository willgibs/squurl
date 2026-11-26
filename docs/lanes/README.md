# Lanes

Work is split into lanes. Each lane has owned paths in [`ownership.yaml`](ownership.yaml) and works on its own branch, `lane/<lane>/<topic>`, in its own worktree.

| Lane         | Owns                                                                  |
| ------------ | --------------------------------------------------------------------- |
| foundations  | Toolchain, hooks, CI, ADRs, parity tooling                            |
| api          | Core API schemas, generated code, core-client, core-mock, conformance |
| core         | Swift store, search, ingest, IPC, MCP, CLI, native host               |
| shell        | AppKit app, WKWebView host, URL schemes, bridge, packaging            |
| ui           | Interface packages, mac-ui, workbench                                 |
| canvas       | Boards engine                                                         |
| extension    | Chrome extension, sources extension                                   |
| site         | squurl.com                                                            |
| brand        | Identity, tokens, dither kit                                          |
| intelligence | On-device OCR, embeddings, tagging                                    |

## Rules

- Stay inside your paths. If you need a change elsewhere, say so in your report.
- Contract first: a schema change is its own change and merges before dependents.
- Gate: `just verify` before you report. Small changes, under about 400 lines (generated code excluded).
- Scope lives in `docs/parity.yaml`; a row is done only with tests (`just parity`).
- A brief names the goal, owned paths, contract version, gates and return format.
- Heavy commands: when several lanes run at once, wrap `just verify`, Swift builds and tests, Xcode and Playwright runs in `scripts/slot`. It lets only a few heavy jobs run on the machine at once (four by default; set `SQUURL_SLOTS` to change that) and passes the command's exit code through. Wrap only the outermost command, never one inside another.

Shared paths open to every lane: `docs/learnings/` (one new file per lane and topic; never edit another lane's file or `docs/learnings.md`), and the `docs/parity.yaml` status and tests of rows in your own lane.
