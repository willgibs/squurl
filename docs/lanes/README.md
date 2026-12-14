# Lanes

The code is split into areas, called lanes. [`ownership.yaml`](ownership.yaml) maps paths to lanes; a branch is named `lane/<lane>/<topic>` after the area its change is mostly in. A change may cross lanes: one builder owns it from start to landing (root `CLAUDE.md`).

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

Scope lives in `docs/parity.yaml`; a row is done only with tests (`just parity`).
