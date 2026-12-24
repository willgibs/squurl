# How Squurl fits together

Squurl is two programs in one window: a core in Swift that owns the library, and an interface in React that asks it for things. Everything else that touches the library, an agent, the command line, the Chrome extension, asks the same core the same way.

```
 interface ──── CoreClient ──── bridge ─────────────────┐
                                                        │
 agent app ──── squurl mcp ───┐                         ▼
 terminal ───── squurl ───────┼── socket ── service ──► Core ──► SQLite and files
 Chrome ─────── native host ──┘                         ▲
                     └── if Squurl is closed ── Inbox ──┤
 watched folders, the iPhone's among them ──────────────┘
```

The service decides who may ask. The core does the work, then makes thumbnails and reads pictures in the background.

## One contract

Every feature is a command first: `items.add`, `collections.create`, `history.undo`. The commands are defined once, as Zod schemas in `packages/api/src`, and `just gen` writes the TypeScript types, the JSON Schema and the Swift types from them. No client has a private way in, so what a person can do in the window is there for an agent too, limited by the scopes it was given (read, add, organize). Agents never get the two scopes that change settings or delete forever.

The contract is version 1 and only grows. A copy of 1.0.0 is kept in `packages/api/frozen`, and a test compares every later version with it. [`docs/compatibility.md`](compatibility.md) lists what is promised across versions and the test that holds each promise.

## The core

`native/` is one Swift package, `SquurlKit`. The main parts, from the bottom up:

| Target | What it owns |
|---|---|
| `SquurlModels` | The generated types, ids and limits |
| `SquurlStore` | One open library: its database, its files, undo, snapshots, migrations |
| `SquurlIngest` | Thumbnails, posters, palettes and media facts for what was added; the pages of PDFs and their words |
| `SquurlPDF` | The only code that opens a PDF. It runs in a process of its own, behind a sandbox, since a PDF is a file from a stranger ([ADR 0015](adr/0015-pdfs-are-read-in-a-helper.md)) |
| `SquurlIntelligence` | Text in pictures, what a picture shows and what looks like it, with Apple's Vision framework, on the Mac |
| `SquurlCore` | The command bus: sessions, scopes, handlers, events, downloads, watched folders |
| `SquurlIPC` | The local socket and the service in front of the core: pairing, permissions, pause |
| `SquurlMCP`, `SquurlLink` | The MCP server's tools, and the client end of the socket |
| `SquurlSpool` | The Inbox folder: what is saved while Squurl is closed |
| `SquurlService` | The service put together over one library: the socket, the Inbox and the watched folders, started and stopped in one order. The app serves with it, and so does the host the conformance scenarios play against |
| `SquurlShell` | The window, the web view, menus, drag and drop, updates |
| `SquurlShellChecks` | The checks that run inside the real app, the release build included: `just smoke`, `just pictures`, `just bench` |

Only `SquurlShell`, its checks and the executables use AppKit, and `just lint` checks it. That leaves the rest free to move to an iPhone one day.

**A library is a folder.** `Main.squurllibrary` holds the original files, the database, thumbnails that can be made again, and daily copies of the database. The originals are ordinary files that are never rewritten.

**One writer.** `LibraryStore` is the only code that writes to the database. Each change goes through one function that records, in the same transaction, what changed (for clients that sync), who did it, and the operations that reverse it. That is why undo works the same for a person and an agent, for one change or a whole session.

**The honest boundary.** Any program running as the same user can reach the socket or read the library's files, so a token identifies an agent and is not a wall around the data. What protects a person is that agents are off until turned on, each app is allowed once, what an agent searches, looks at and changes is listed, and a change can be undone unless the same thing was changed since. What it moves to the Trash is deleted after 30 days. [ADR 0005](adr/0005-agent-consent-model.md) has the reasoning and [`docs/protocols/socket.md`](protocols/socket.md) the details.

## The interface

| Package | What it owns |
|---|---|
| `core-client` | `CoreClient`: typed commands and events over a transport it is given |
| `core-mock` | The same contract in the browser, over a library in memory |
| `data` | Live queries, stores and actions over a `CoreClient`. No React |
| `tokens` | Every visual value, for light and dark |
| `ui` | Components. They know nothing of the core |
| `app` | The whole interface: grid, focused view, search, palette, Settings |
| `canvas` | The surface a board is drawn on: its things, the selection, and a person's changes on their way to the core, which keeps the undo |

`app` never imports a transport. Its host gives it a `CoreClient` and a set of host services, so the same interface runs in three places: in the Mac app over the bridge, in the browser for development and tests over the mock, and on squurl.com as the live demo.

**The grid stays quick at 50,000 items by knowing very little about each.** `items.query` answers with ids, sizes and one color each. The layout is worked out from those, in `packages/app/src/grid/layout.ts`, with no DOM; full records and pictures are asked for only for the cards in view.

**The mock is a second implementation, not a stub.** It answers every command, and both cores play the same conformance scenarios, so what is built against one works on the other.

## From a click in Chrome to a card in the grid

1. A person chooses Save Image to Squurl. The extension builds an `items.add` request with the picture's address and the page it was on, and hands it to `SquurlNativeHost` through Chrome's native messaging.
2. The host sends it over the socket. If Squurl is closed, it writes the request to the Inbox folder, and the app plays it at the next launch.
3. The service checks who is asking and what it may do, then passes the request to a core session.
4. The core downloads the picture, refusing any address on the local network, and decides from its bytes whether it is a picture.
5. The store writes the file and the rows, with their inverse, in one transaction. The answer goes back to Chrome.
6. The core tells every client that something changed. The interface asks its query again, and the card appears in its own color.
7. Ingest makes the thumbnail and the palette, analysis reads the picture, and the card fills in.

## The other apps

- `apps/mac-ui` mounts `app` with the bridge and is bundled into the Mac app.
- `apps/extension` is the Chrome extension. It asks for access to no site and makes no request of its own.
- `apps/site` is squurl.com: static pages, with the live demo in a frame.
- `apps/workbench` is Storybook, where the interface's tests and screenshots run.

## Where to read next

- [`docs/adr/`](adr/): why things are as they are, one decision to a page.
- [`docs/protocols/`](protocols/): the socket, MCP, the Chrome host, the Inbox and the command line, exactly.
- [`packages/api/README.md`](../packages/api/README.md): every rule of the contract.
- [`native/Sources/SquurlShell/BRIDGE.md`](../native/Sources/SquurlShell/BRIDGE.md): what passes between the page and the Mac app.
- [`docs/testing.md`](testing.md): what each test suite proves.
- [`docs/privacy-facts.md`](privacy-facts.md): every way out to a network.
