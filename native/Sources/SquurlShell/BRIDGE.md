# Mac bridge: the page-side contract

How the interface talks to the Mac app. This is what `bridgeTransport` in `packages/core-client` implements. The native side lives in `Bridge/` (`ShellBridge.swift`, `BridgeFrame.swift`, `BridgeScript.swift`); change this file and the script together.

## What the page gets

The shell injects a script at document start into the main frame (page world). It defines a frozen, non-writable `window.squurlBridge`:

```ts
interface SquurlBridge {
  readonly version: 1;
  /** Page to native. Resolves with the reply as a JSON string; rejects with SquurlBridgeError. */
  request(command: string, payload?: string /* JSON, default "{}" */): Promise<string>;
  /** Native to page. The listener gets the event payload as a JSON string. Returns unsubscribe. */
  subscribe(event: string, listener: (payload: string) => void): () => void;
  /** The error class used for rejections, for `instanceof`. */
  readonly SquurlBridgeError: new (code: string, message: string) => Error & { code: string };
}
declare global { interface Window { squurlBridge?: SquurlBridge } }
```

Feature-detect with `window.squurlBridge`; it is absent in a browser, the workbench and the site demo, which use the mock core. `_deliver` is internal; do not call it.

## Requests

- `command` is a dotted name: a lowercase first segment, then one or more segments of ASCII letters and digits (`items.query`, `canvas.applyOps`, `shell.contextMenu`). At most 64 characters.
- `payload` and the reply are **JSON strings**, not objects. Stringify before sending and `JSON.parse` the reply. Large replies are about three times cheaper this way (measured in the spike), and the core can encode off the main thread. Payloads above 32 MB are refused, except for `core.request` (below).
- Commands under `shell.` are answered by the shell itself (below). The only other commands are `core.request` and `opened.request`; anything else rejects with `unknown_command`.

## Core requests

The interface talks to the real core through one command and one event, carrying whole Core API envelopes (`packages/api`), the same bytes `squurl rpc --stdio` carries:

- `request("core.request", JSON.stringify(requestEnvelope))` resolves with the **response envelope** as a JSON string, `{status: "ok", id, result}` or `{status: "error", id, error}`. API errors (INVALID with `issues`, SCOPE_DENIED with `details`, anything else) arrive inside the envelope, not as a rejection. `batchId` passes through. The shell does not apply its own 32 MB cap here: the core answers an envelope over `MAX_REQUEST_BYTES` with INVALID and the envelope's id.
- `subscribe("core.event", listener)`: each payload is one event envelope (`{event: "changes", …}`, `job.progress`, `agent.activity`, `media.ready`, `client.presence`), in the order the core sent them.
- The page is one session of kind `app` with every scope, opened when the app starts. It may add files by path. If the library could not be opened, every response is an error envelope (LIBRARY_LOCKED, retryable, when another process holds it; INTERNAL otherwise), and the interface shows its error state. It never falls back to sample data.

### A collection file

A collection saved as one file is opened as a move (`moves.look`). While one looks around in it, it has a library of its own, made by the core as the first request for it comes and gone when the move is put away or has ended:

- `request("opened.request", JSON.stringify({move, request}))`, `move` being the id of the move and `request` a request envelope as a string, resolves with the response envelope as `core.request` does. It answers `library.info`, `items.query`, `items.get`, `items.pages`, `collections.list` and `tags.list`, and nothing that changes anything or names a path. For a move that is not `ready` it answers NOT_FOUND.
- `subscribe("opened.event", listener)`: each payload is `{move, event}`, `event` being one event envelope. More items come in after the first answer (`changes`), and their pictures as they are made (`media.ready`). When some were lost, `core.reconnected` says so for these too.
- Its pictures are `squurl-media://opened/<item id>/<variant>`, as those of the library are under `media`. Nothing of it can be dragged out, copied or shown in Finder.
- A rejection (`unavailable` when the app runs the sample library, `busy`, `forbidden`) is a shell-level failure; `bridgeTransport` turns it into an error envelope.

## The library

- The app opens one library at launch and keeps one `Core` over it (`LibraryHost`) until it quits, when it stops ingest and closes the store.
- Default: `~/Pictures/Squurl/Main.squurllibrary`, created (with its folders) when missing.
- Override for tests and development: `--library <path>` or `SQUURL_LIBRARY=<path>` (the argument wins). The smoke check always uses a temporary library; nothing automated may use the default one.
- Demo switch: `--sample-library` or `SQUURL_SAMPLE_LIBRARY=1` opens no library; `shell.info` reports `sampleLibrary: true` and the page runs the bundled sample library, marked as such. Without the switch the page never shows sample data.
- Requests are begun in the order they were sent and may then run in parallel; each promise settles exactly once. Of two `shell.setPreference` sent at once the later is the one kept. At most 256 may be unanswered at a time; beyond that a request rejects at once with `busy`. A request made while a native menu is open settles after the menu closes.
- Only the interface's main frame may call the bridge: `squurl-app://app`, or `http://localhost:5173` in a Debug build run with `SQUURL_UI_DEV=1`. Anything else is rejected with `forbidden`.

### Errors

A rejection is a `SquurlBridgeError` with a string `code` and a `message`:

| code | meaning |
|---|---|
| `bad_request` | Malformed command name or payload. |
| `unknown_command` | No `shell.` command by that name. |
| `unavailable` | Cannot be done right now (no core yet, no window, no mouse button held for a drag). |
| `busy` | One-at-a-time native piece already in use (menu, drag, colour sampler), or 256 requests already in flight. |
| `forbidden` | Not from the interface's main frame. |
| `failed` | Anything else; `message` says what. |

What the core refuses is no rejection: it is in the envelope that `core.request` answers. On the wire, native rejects with the message string `{"code":"…","message":"…"}`, which the injected script parses.

## Events

- Native calls `emit(event, payloadJSON)`. Events emitted within one display frame are delivered together on the next frame, in emission order, as one call.
- Event names follow the command naming rule. Listeners receive the payload as a JSON string. Events with no listener are dropped; there is no replay, so subscribe before asking for something that emits.
- A listener that throws does not stop the others; the error is rethrown asynchronously.
- No frame comes while the window cannot be seen (ordered out or hidden; measured on 8 December 2026: a window at alpha 0 or moved off every screen still gets frames), so events wait. At most 10,000 wait (delivering that many blocked the page for about 45 ms). Past that the core's events (`core.event`) are not kept, nor any later one until the next batch, and that batch starts with one `core.reconnected`; other events are kept in order, and only if they alone pass the bound are the oldest of them dropped. Pending events are dropped when the page navigates.
- `core.reconnected` (payload `null`): the page may have missed some of the core's events. `bridgeTransport` passes it to `CoreClient.onReconnect`, and every store reads again what it shows, as at load, without a reload. Live-only views built from events alone (the agents at work, the marks on collections, and what they announce) are not brought back for what happened meanwhile; Activity has it.
- `shell.settings` (payload `null`, or `{page: "general"}` from "Check for Updates…", `{page: "about"}` from About Squurl, `{page: "whats-new"}` from Help › What’s New): the app menu's Settings… (or one of those) was chosen; the page opens that page (What’s New: About's list of changes). The shell first brings the window back if it was closed. The Mac host (`apps/mac-ui`, `connectSettings`) opens Settings through the controls the interface hands it, the same ones the page's own Cmd+, uses, so nothing opens over a consent prompt. The page takes Cmd+, itself, so the menu item runs only when chosen with the mouse or when the page did not have the key; the item is disabled while a sheet is up.
- `shell.menuCommand` (payload `{command: "<registry id>"}`): a menu bar item that runs a page command was chosen (File, Edit, View and Go: View › Hide Sidebar is `rail.toggle`). The shell first brings the window back if it was closed. The page closes a menu it has open, then runs the palette registry's command of that id if it is available now, else nothing (`HostServices.onMenuCommand`).
- `shell.updateChanged` (payload: the whole update state, as `shell.updateState` answers): sent on every change. Not replayed, so the page subscribes to it before it asks `shell.updateState`.
- `shell.libraryGiven` (payload `null`, never a path): the system gave the app a library (a double click in Finder, a drop on the Dock icon). The page takes it with `shell.takeLibrary` and asks the person. Not replayed: the page also asks once it knows where its own library is.
- `shell.filesOpened` (payload `null`, never a path): the system gave the app files (a drop on the Dock icon, Open With in Finder, `open -a`, the Services item "Add to Squurl") and the library is open. The page answers with `shell.takeOpened`. It is not replayed, so the page also asks once when it starts; the shell holds the paths until then.
- `shell.showItem` (payload `{id: "itm_…"}`, with `open: true` from the panel over another app, and then the page opens the item instead of selecting it): "Show in Squurl" in the browser extension's popup, through the native host and the hand-over notification (`SingleInstance`, native-host.md "Show and open"). The shell has already brought the window forward and checked the id's form. The page reads the item (`items.get`) and selects it, scrolled into view, in the Inbox while it is in no collection, in All once filed; a trashed, hidden or missing item is not shown. Not replayed: a show that arrives before the page subscribes only brings the window forward.

## Leaving

A field is saved when it is left, and nobody leaves it by quitting. So before the library closes the shell calls

```ts
window.squurlLeave(limit: number /* ms */): Promise<string[]>
```

which `apps/mac-ui` sets to `leave` of `packages/app/src/leaving.ts`. It leaves the field in use, has whatever holds a change back send it (`onLeaving`: a board's last steps by the arrows, the words of a new detail), and waits until every change of the library under way is answered, or for `limit`. It answers with the changes that are not saved, as the command and the refusal's code (`items.update LIBRARY_LOCKED`), never with what was typed: the shell writes them to the log. The shell waits 2 s at most in all (`ShellBridge.leaveFields`), so a page that hangs cannot stop a quit. The page stays open and usable: a quit that another app stops loses nothing.

## Shell commands

Coordinates are CSS pixels in the viewport, origin top-left (the web view's magnification is off, so they equal window points).

| command | payload | reply |
|---|---|---|
| `shell.ping` | any JSON | the same JSON |
| `shell.info` | `{}` | `{frameRateOverride: "applied" \| "featureNotFound" \| "apiMissing" \| "didNotStick", screenMaxFPS, titlebarHeight, trafficLights: [[x,y,w,h]×3], vibrancy, devServer, sampleLibrary, macOS}` (`macOS` is the system's major and minor version and the patch when it is not 0, for example `"26.7"`; About's Copy details writes it) |
| `shell.takeDrop` | `{}` | `{paths: string[], release: string \| null, source: {url, title?} \| null, links: {url, title?}[], missing?: number}`: what the drop that just reached the page carried (once, within 10 s); `missing`, present only above zero, counts the promised files that did not arrive. This answer and those of `shell.takeOpened` and `shell.pasteFiles` have `collections: string[]` when some of `paths` are collections saved as one file, told by the ending `.squurl` or, for a file whose name says no picture and no video, by its first 41 bytes (docs/compatibility.md). The page asks about those, so a drop that has some brings the window forward as it is taken; any other leaves the app it came from in front |
| `shell.takeOpened` | `{}` | `{paths: string[], release: string \| null}`: the files opened with the app, once (at most 10,000 paths; nothing while the library opens, nothing when none is open). Picture data from the Services item comes one file at a time with a `release` token, as a paste does; more to take is said by `shell.filesOpened` again |
| `shell.chooseFiles` | `{}` | `{paths: string[], release: null}`: the open panel as a sheet (pictures, movies, PDFs and folders); empty when cancelled |
| `shell.chooseFolders` | `{}` | The same, from a panel that offers folders alone |
| `shell.chooseFolder` | `{}` | `{path: string \| null}`: the open panel for one folder, as a sheet (Settings → Capture); null when canceled |
| `shell.chooseLibrary` | `{}` | `{path: string \| null}`: the open panel for one Squurl library (`com.squurl.library`), as a sheet; null when canceled. The page gives the path to `place.about` and `place.open` |
| `shell.takeLibrary` | `{}` | `{path: string \| null}`: the library the system gave the app last, once, also while none is open; null when there is none. It is only a path that a person pointed at: `place.about` says whether it is a library |
| `shell.pasteFiles` | `{}` | `{paths: string[], release: string \| null}`: files on the clipboard, or pasted image data written to a temporary file |
| `shell.releasePasted` | `{release: string}` | `null`: removes that temporary file (by token; never a path) |
| `shell.moveWindow` | `{}` (not read) | `null`: the press the page was just given moves the window |
| `shell.setMenuItems` | `{items: [{command, title, enabled, checked?}…], editing?}`, the whole list | `null`. Each page item's title, whether it is enabled and whether it shows a check (`checked`, default false); `editing` (default false) says a text field in the page has focus, so Undo and Select All go to the field (`undo:`, `selectAll:`) and the items that act on saves (Open, Show in Finder, Open in Default App, Hide, Move to Trash, Select All's page form, Deselect All) are disabled. An item left out (or never described) is disabled. `bad_request`, and nothing changes, for a command the menu bar has no item for, a title that is empty, over 80 characters or holds a control character, or a `checked` or `editing` that is not a boolean. The page sends it at its start and when a title or state changes, once per frame at most (`packages/app/src/menuBar.ts` holds the titles) |
| `shell.firstFrame` | `{screen: "library" \| "welcome" \| "error" \| "collections"}` | `null`. The page has drawn its first real screen (two frames after it first showed; the library once its first layout page is laid out): the window, ordered in transparent at launch, appears. Once; later calls do nothing. Without it the window appears 2 s after it was made, or at once when the first load fails (`WindowReveal`) |
| `shell.setWindowButtons` | `{centerY: number \| null}` | `null`. The window buttons' centers, in CSS pixels from the window's top (32 while the rail is hidden: the toolbar's line), keeping their horizontal place; `null` gives them back to the system. `bad_request` outside 0 to 120. Reapplied after a resize, leaving full screen and a change of key window; nothing moves in full screen (private title-bar layout, as `.customInset`) |
| `shell.hideWindowButtons` | `{hidden: boolean}` | `null`. The window buttons fade out, or back in: while a board is presented they go and come with the pointer. Out of sight only: they can be pressed all the time. They are back at once when the page is loaded again or its process ends and when the window closes, and always seen in full screen |
| `shell.presentingBoard` | `{on: boolean}` | `null`. A board is presented or a collection plays from here on, or no more. The display stays on meanwhile, while the window is there to be seen: not when it is closed or minimized, or Squurl is hidden. It has ended when the page is loaded again or its process ends, and at quit. A copy that runs a check never keeps the display on |
| `shell.contextMenu` | `{x, y, items: MenuItem[]}` | `{id: string \| null}` (null when dismissed) |
| `shell.beginFileDrag` | `{items: MediaRef[], links?: {url, title?}[], notes?: string[], grab?: {x, y}, pressed?: {kind: "items" \| "links" \| "notes", index}}` (1 to 500 saves of every kind together) | `{operation: "copy" \| "none"}` when the drag ends |
| `shell.quickLook` | `{items: MediaRef[], index?}`; empty `items` closes the panel | `{shown: boolean}` |
| `shell.sampleColor` | `{}` | `{cancelled: true}` or `{cancelled: false, r, g, b, a, hex}` (sRGB, 0 to 1; hex `#rrggbb`) |
| `shell.share` | `{items?: MediaRef[], urls?: string[] (http/https), text?, x, y}` | `{shown: true}` once the picker is up; files under their items' names |
| `shell.openExternal` | `{url: string}` (http/https, at most 4,096 characters) | `{opened: true}` once handed to the default browser |
| `shell.copyText` | `{text: string}` (1 to 100,000 characters) | `{copied: true}`: the one entry on the general pasteboard, plain text |
| `shell.reveal` | `{itemId: string}` or `{itemIds: string[]}` (1 to 500) | `{shown: true}`: the item's original file selected in Finder; with `itemIds`, every original selected in one Finder window (one id with no file refuses the whole) |
| `shell.copyPicture` | `{itemIds: string[]}` (1 to 500) | `{copied: true}`: the originals' files, under their items' names (below, "Names"), are the general pasteboard's entries; for one picture of a kind AppKit reads (at most 100 MB), its image data too. `unavailable` when one has no file; the card's menu says "Could not copy." |
| `shell.keepInSight` | `{itemIds: string[]}` (1 to 500) | `{kept: number}`: so many of them are in sight, each in a bare window over every app (below, "In sight"); or `{most: 5, already: number}`, and none was opened. `unavailable` when none has a picture to show |
| `shell.readyBoardPicture` | a board's picture (below), or `null` | `{width, height}` once it is made; `null` for `null`, which lets go of the one that waits |
| `shell.saveBoardPicture` | a board's picture | `{saved: boolean}`: the save panel as a sheet, false when canceled. `failed` when it could not be drawn or written |
| `shell.copyBoardPicture` | a board's picture | `{copied: true}`: its file and its image data are on the general pasteboard |
| `shell.readyLifted` | what is lifted out of a picture (below), or `null` | `{width, height}` once the file is made; `null` for `null`, which lets go of the one that waits |
| `shell.copyLifted` | what is lifted out of a picture | `{copied: true}`: its file and its image data are on the general pasteboard. `failed` when nothing in the picture stands out |
| `shell.dragLifted` | `{lifted, grab?: {x, y}}` | `{operation: "copy" \| "none"}` when the drag ends; `none` when the button came up before the file was made |
| `shell.readyBoardPDF` | a board's PDF (below), or `null` | `{pages, bytes}` once it is made; `null` for `null`, which lets go of the one that waits |
| `shell.saveBoardPDF` | a board's PDF | `{saved: boolean}`: the save panel as a sheet, false when canceled. `failed` when it could not be made or written, `busy` when it was stopped |
| `shell.stopBoardPDF` | `{}` | `null`: the one that is being made is given up, also when it was to be saved |
| `shell.readyBoardMovie` | a board's movie (below), or `null` | `{bytes, stands}` once it is made: its size, and how many of its things were to play and stand; `null` for `null`, which lets go of the one that waits |
| `shell.saveBoardMovie` | a board's movie | `{saved: boolean}`: the save panel as a sheet, false when canceled. `failed` when it could not be made or written, `busy` when it was stopped |
| `shell.stopBoardMovie` | `{}` | `null`: the one that is being made is given up, also when it was to be saved |
| `shell.readyCollectionFile` | a collection's file (below), or `null` | its answer once the file is made; `null` for `null`, which lets go of the one that waits |
| `shell.saveCollectionFile` | a collection's file | its answer: the save panel as a sheet, `done` false when canceled |
| `shell.shareCollectionFile` | `{file, x, y}`: a collection's file and a place in the page | its answer once the share picker is up there |
| `shell.dragCollectionFile` | `{file, grab?: {x, y}}` | its answer once the drag has ended, `done` when it was dropped somewhere |
| `shell.dragBoardPicture` | `{picture, grab?: {x, y}}` | `{operation: "copy" \| "none"}` when the drag ends; `none` when the button came up before the picture was made |
| `shell.giveKeptPicture` | `{jpeg: string}` (base64), or `null` | `{width, height}` once it is taken; `null` for `null`, which lets go of it. `bad_request` for anything but one JPEG of at most 20 MiB, 8,192 px a side and 32 Mi pixels (below, "A picture the page drew") |
| `shell.saveKeptPicture` | `{}` (not read) | `{saved: boolean}`: the save panel as a sheet, false when canceled. `unavailable` when none was given |
| `shell.copyKeptPicture` | `{}` (not read) | `{copied: true}`: its file and its image data are on the general pasteboard |
| `shell.dragKeptPicture` | `{grab?: {x, y}}` | `{operation: "copy" \| "none"}` when the drag ends |
| `shell.shareKeptPicture` | `{x, y}` | `{shown: true}` once the share picker is up |
| `shell.openFile` | `{itemId: string}` | `{opened: true}` once the original is handed to its default app; `{opened: false}` once it is shown in Finder instead, because it is not a file that is opened from Squurl (below, "Files that are opened"); `failed` when the system refused, `unavailable` when there is no file. The card's menu says "Could not open the file." |
| `shell.defaultApp` | `{itemId: string}` | `{name: string \| null, opens: boolean, tooLarge?: true}`: the display name (without ".app") of the app the Mac opens the original with, null when there is none; `opens` is false for a file that is not opened from Squurl; `tooLarge` is there for a picture whose original is not sent (below, media). The page asks for each item: two that are said to be of one kind need not be |
| `shell.revealLibrary` | `{}` (not read) | `{shown: true}`: the open library's folder selected in Finder; when the library did not open, whatever is at the place it was tried. `unavailable` when nothing is there |
| `shell.libraryCopies` | `{chosen?: boolean}` | `{copies: [{date, reason, since?}]}`: copies of the database that pass the check, newest first, `date` ISO 8601. `since` is `{added, files, folder?}`: how many items were added after the copy, how many of these have a file of their own, and the one folder in the library all those files are in; absent where the damaged database could not be read for it. Empty unless a library is closed because its database is damaged (`integrityCheckFailed`): the app's own, or with `chosen` the one of the person's that they chose last with `place.open` or `place.openEarlier`. Never one for the other |
| `shell.openLibraryCopy` | `{date, chosen?: boolean}` (ISO 8601, one of the offered; `chosen` as in `shell.libraryCopies`) | `{opened: true}` once the copy is in place (the damaged database kept as a `prerestore` copy) and the library opened once; then the app starts again. A library that was chosen opens at once instead, which `place.changed` tells. `busy` while one runs, `failed` when the copy no longer passes |
| `shell.libraryFailure` | `{}` (not read) | `{reason, folder?}` when the library did not open, `{}` when it is open, and when it is missing, of which `place.get` tells. `reason` is one of `locked`, `newer`, `damaged`, `linked-folder`, `not-a-library`, `not-ours`, `not-allowed`, `not-created`, `disk-full`, `read-only`, `other`; `folder` only with `linked-folder`: `snapshots`, `originals` or `derived`, or the path inside the library of what else is a link. The person's sentence for it is the message every core request answers (`LibraryOpenFailure`) |
| `shell.libraryMended` | `{}` (not read) | `{leftOut: boolean}`: part of the library could not be read and was left out as it opened, and the person was not told of it yet |
| `shell.libraryMendedTold` | `{show: boolean}` | `{told: true}`: it is not said again. With `show` the database as it was, or the folder of the copies, is selected in Finder. `unavailable` when no library is open |
| `shell.relaunch` | `{}` (not read) | `{relaunching: true}`, answered just before the app quits and starts again ("Try again" on the failure screen; the library is opened once per launch). A second request while it quits starts nothing more. Never in a smoke or bench run; command-line arguments are not carried over |
| `shell.revealApp` | `{}` (not read) | `{shown: true}`: the running app selected in Finder |
| `shell.revealFolder` | `{id}` (a watched folder's id) | `{shown: true}`: the folder selected in Finder; the path is the core's own (`inbox.folders`), so an id it does not list, or a folder that is not there, is refused `unavailable` |
| `shell.setAppearance` | `{appearance: "light" \| "dark" \| "system"}` | `{}` once the whole app (every window, menu and panel) takes it; `"system"` gives the choice back to macOS. The web view's `prefers-color-scheme` follows, so the page sets no `data-scheme`. Any other value is refused `bad_request` and changes nothing. Settings → General calls it at start with the stored `window.appearance` and on each choice. The shell keeps the last accepted value in `appearance.json` in the support folder and applies it at the next launch before its window is made; the page's value replaces it when the page starts. |
| `shell.setTextSize` | `{percent: 100 \| 110 \| 125 \| 150}` | `{}`. How large the whole interface is drawn: the page zoom of the window at once, and of the panel over other apps the next time it comes (no larger than its screen has room for). The page lays itself out for a window that much smaller, so every length and place in this file is in the page's own pixels, and the shell takes them times the zoom. The smallest window grows with it as far as the screen has room, and a window that is now too small grows from its top left. Any other value is refused `bad_request`. Settings → General calls it at start with the stored `window.textSize` and on each choice. The shell keeps the last accepted one in `text-size.json`, for the next launch's first frame |
| `shell.licenses` | `{}` (not read: the page cannot name a file) | `{packages: [{name, version, license, text}]}` from the `THIRD-PARTY-NOTICES.json` in the app's own Resources and nothing else; a missing, unreadable, malformed or over-1 MiB file is `failed`. For About's "Open-source licenses"; never a Core API command |
| `shell.loadPreferences` | `{}` | `{values: {[key]: string}}`: every stored preference |
| `shell.setPreference` | `{key: string, value: string \| null}` | `{}` once kept; a `null` value removes the key |
| `shell.updateState` | `{}` | the update state (see "Updates"); it only answers |
| `shell.checkForUpdates` | `{}` | `{}`; starts a quiet check unless one runs or an update is ready (nothing while `off`) |
| `shell.setAutomaticUpdateChecks` | `{on: boolean}` | `{}`; the framework's own daily-check switch |
| `shell.restartToUpdate` | `{}` | `{}` as the ready update installs and the new Squurl starts; `failed` when none is ready |
| `shell.dismissUpdateNote` | `{version: string}` (1 to 32 characters) | `{}`; the note for that version is not shown again (one version kept) |
| `shell.acknowledgeUpdated` | `{}` | `{}`; `updatedFrom` becomes null |

```ts
type MediaRef = { id: string; variant: string }; // e.g. { id: "itm_…", variant: "original" }
type MenuItem =
  | { separator: true }
  | { id?: string; title: string; enabled?: boolean; checked?: boolean; items?: MenuItem[] };
```

Notes per command:

- **Moving the window.** The injected script does this for you, at each press, by what the page's own hit test found on top. A press on an element with `data-drag-region` moves the window: tag empty strips with it. Only the element itself counts, never what is in it or over it, so controls need no mark. What draws its own ground hears `squurl-window-press` (bubbling, `detail: {x, y}`) before the press and cancels it where a press would land on nothing (`windowPress.ts` in the interface). The page gets nothing of a press the window takes. A double-click follows the system setting (zoom, minimise or nothing). In full screen neither does anything. Use `shell.info.trafficLights` and `titlebarHeight` to keep content clear of the window buttons.
- **Context menu.** Call from a `contextmenu` listener and `preventDefault()`. The script already suppresses WebKit's default menu except in editable fields and over a text selection. Up to 200 items, nested at most 4 deep. One menu at a time (`busy` otherwise). The page keeps animating while the menu is open; bridge replies wait for it.
- **File drag-out.** Call while the mouse button is held: from `mousedown` plus about 4 px of movement, or from a `dragstart` you cancel. The shell starts the drag from the last mouse event the web view saw (no older than 2 s) and rejects with `unavailable` if the button is up. Files come from the media resolver, never from paths the page supplies.
- **Quick Look.** Space-bar handling is the page's job; call `shell.quickLook` to open and again with `items: []` to close. Its panel has a button that opens the file it shows, so a file that is not opened from Squurl, or that is in iCloud alone and cannot be looked at yet, is left out; `{shown: false}` when none is left.
- **Files that are opened.** A library holds what agents, web pages and other people's folders gave it, and macOS picks the app by a file's ending alone. So only pictures, movies, sound, PDFs, fonts and the documents designers keep are handed to their app, and only when their first bytes say what their ending says (`FileKinds` in SquurlStore names every ending; nothing an app on this Mac declares adds to it). Everything else is shown in Finder. `HostEffects.openFile` takes a `FileToOpen`, which only that look can make, so a new way to open a file cannot leave it out.
- **Colour sampler.** Opens the system loupe. While it is open the app defers quitting (up to 10 s) and refuses to reload, because the loupe belongs to a system service that stays on screen if the app goes away.
- **Share.** Shows the system share picker anchored at `{x, y}`.
- **Host commands.** Opening an address, copying and "Show in Finder" go through the Mac's own calls, not through what the web view allows. The shell checks every parameter itself: `openExternal` takes only an address starting `http://` or `https://` with a host, no user name or password, no space, control or line-break character, no backslash and nothing invisible in the host (`bad_request` otherwise); `copyText` counts characters in UTF-16 units, as the page does; `reveal` takes an item id (a token, never a path), finds the original the way Quick Look does and shows it only when it is a regular file inside the library once links are resolved (`unavailable` when there is none). `copyPicture`, `openFile`, `defaultApp` and `reveal` with `itemIds` find each original the same way. They are the app's own interface only: never a Core API command, never reachable from MCP, the command line or the extension. The card's menu uses them through `HostServices.copyPicture`, `openFile`, `defaultApp`, `revealItems` and `share` (which calls `shell.share`). `revealLibrary` and `revealApp` take nothing from the page (their payload is never read): they show the folder of the library the app has open and the running app bundle, and answer `unavailable` when there is no library folder or the app is not in a bundle. The interface uses `openExternal`, `copyText` and `reveal` where the host offers them (`HostServices.openExternal`, `copyText`, `reveal`) and shows a toast when one is refused; `HostServices.revealLibrary` and `revealApp` carry the other two, and a browser has neither. Tests and the smoke run give the shell fake effects (`HostEffects`): no gate opens a browser, writes the general pasteboard or opens a Finder window.
- **Preferences.** How this copy of the app shows things (the card size), kept on this Mac in `preferences.json` in the support folder, beside `window.json`, so a debug session with `SQUURL_SUPPORT` and every check keeps its own. Not library content and not a Core API command: no agent, extension or phone reaches it. A flat table of text keys and text values; the shell never looks inside a value (the page keeps JSON there). A key is 1 to 80 characters matching `^[a-z][A-Za-z0-9._:-]*$`, a value at most 16,384 bytes of UTF-8, at most 128 keys; anything outside those is `bad_request` and changes nothing, never cut short. So is a change that would make the file larger than 1 MiB. A write is a new file renamed over the old one (mode 0600), never through a link in its place. A file that is missing, unreadable (a link, someone else's, a FIFO), larger than 1 MiB or not such a table reads as empty and is replaced by the next write; it never stops a launch. The two commands read and write that one file and nothing else. The page reads every value once before its first render (`boot()` in apps/mac-ui) and sends each change; a refused or failed change is simply not remembered.
- **Files in.** The page adds files by path with `items.add` file inputs, so nothing large is read into JavaScript. On a `drop` event it asks `shell.takeDrop`: the shell read the drag before WebKit handed the drop on, in this order: file URLs, else a browser's promised files (received into a 0700 folder kept as a paste is, waiting at most 15 s), else PNG, JPEG or TIFF data (written there as a paste is); `release` removes what was kept. `source` is the http or https address the drag carried beside those (`public.url` and its `public.url-name`, the page's or the picture's own as the browser chooses), saved as the input's `sourceUrl` and `sourceTitle`; with no file and no picture, `links` holds every such address (empty otherwise), each saved as a link. Each address is checked as `shell.openExternal` checks one; a name is trimmed and cut to 500 UTF-16 code units; on a `paste` with files, `shell.pasteFiles`; the Add button calls `shell.chooseFiles`, whose panel takes files and folders, and Bring In a Folder… `shell.chooseFolders`, the same answer from a panel for folders alone. With no paths (an image dragged from a web page has no file) the page reads the event's files as in a browser. After adding pasted data, call `shell.releasePasted`; leftovers are removed at quit. Each of the four answers (`shell.takeDrop`, `shell.pasteFiles`, `shell.chooseFiles`, `shell.takeOpened`) also says, only when there are some, which of its `paths` are folders (`folders`; a package such as an app is none), which the page has counted with `moves.look` together with all the others given, and which the window does not take: `collections`, those that are a collection saved as one file, and `unsupported`, those that show as no picture, video or PDF. The shell tells both by the bytes, whatever a file is called (`GivenFile`), and the page adds the rest without judging a name; the panel offers the same kinds. Pasted files live in a 0700 folder per running process, so launching a second copy (or the smoke check) removes only the folders of copies that are no longer running. The shell never adds anything itself.
- **Saves out.** A drag of the page's own that goes 24 px past the window's edge calls `shell.beginFileDrag` and ends its own drag; until the answer (or the next press in the page) the window takes no drop. It must begin from a mouse event under 2 s old with the left button held (else `unavailable`); one drag at a time (`busy`). Files go as APFS clones of their originals under their items' names ("Names"). Links go as their address with `public.url-name` for the title (http or https, as `shell.openExternal` checks them), notes as text (at most 100,000 characters). The system's drag picture is the page's stack, 150 px wide, from the saves' `thumb768` files; `grab` is where the pointer holds the top picture, as fractions; `pressed` names the entry under the pointer, drawn on top (without it, notes lie under links under files, the last of each on top); a `pressed` that names no entry is `badRequest`. Nothing in the library changes.
- **Names.** A file that leaves by a drag, a copy or the share sheet is a clone of its original, called what its item is called: the shell asks the library by the item's id (`MediaResolver.names`), so the page names no file and cannot. The item's title comes first; without one, or when it is the file name again, the name of the file it was saved from; else the stored name (`OutgoingName`). The ending is the stored file's own, except where the bytes were found to be another kind of picture than it says (a WebP saved as `photo.jpg`), and never the title's. Titles come from web pages, so they are strangers' text: `/` and `:` become `-` between letters or digits and a space elsewhere, control, invisible and direction-turning characters and leading dots go, and the whole is at most 255 bytes, cut between characters. Files of one name in one go are numbered (" 2", " 3"). The clones lie in a 0700 folder inside the process's pasted-files folder and go at quit; copies that are still on the clipboard then give way to the originals, so that a paste still brings something. A file that cannot be cloned goes as it is stored. Show in Finder, Open and Quick Look are given the original itself.

## Main menu

The menus, item by item (separators as `—`; the debug build's name replaces "Squurl"):

- **Squurl**: About Squurl (Settings at About, `shell.settings`), Check for Updates… (starts a check and opens Settings at General; disabled while updates are `off`, hidden in a build without the update feed, `reason: "not-set-up"`), Restart to Update (shown only while an update is `ready`; installs at once) — Settings… Cmd+, (the `shell.settings` event above; disabled while a sheet is up) — Services (the system's submenu, `NSApp.servicesMenu`, which holds "Add to Squurl") — Hide Squurl Cmd+H, Hide Others Option-Cmd+H, Show All — Quit Squurl Cmd+Q.
- **File**: New Collection Cmd+N (`collection.new`), Add… (`library.add`), Bring In a Folder… (`library.bringIn`), Save Collection as File… (`collection.saveFile`) — Open (`item.openFocused`), Show in Finder (`selection.reveal`), Open in Default App (`selection.openFile`; the page names the app, "Open in Preview", once the host has) — Hide (`selection.hide`, turning to Unhide where Hidden shows), Move to Trash Cmd+Delete (`selection.trash`) — Close Window Cmd+W.
- **Edit**: Undo Cmd+Z (`history.undo`; the field's `undo:` while editing), Redo Shift-Cmd+Z (always the system's: the contract has no redo) — Cut, Copy, Paste (always the system's; the page's `copy` and `paste` events do the rest), Select All Cmd+A (`selection.all`; the field's `selectAll:` while editing), Deselect All (`selection.none`) — Find… Cmd+F (`view.search`).
- **View**: section headers Order (Most Alike, shown only while it can run, `order.alike`; Newest First, Oldest First, `order.<id>`), Show (All Kinds `kinds.all`; Images, GIFs, Videos, Links, Posts, Notes, Files, `kinds.<kind>`) and Card Size (Small, Medium, Large, `cards.<size>`), each checked as the window's View menu checks it — Show Inspector Cmd+I (`focus.inspector`, turning to Hide Inspector), Hide Sidebar Control-Cmd+S (`rail.toggle`, turning to Show Sidebar) — Larger Text, Smaller Text (`text.larger`, `text.smaller`) — Play Option-Cmd+P (`view.play`, where the grid shows something), Present with the same key (`board.present`, on an open board with something on it) — Command Palette… Cmd+K (`palette.open`). Enter Full Screen is left to AppKit, which adds its own (the shell adds none; a run finds none in the menus before one opens).
- **Go**: Library (`mode.library`, no key: Cmd+1 is the focused view's), Collections Cmd+2 (`mode.collections`) — All, Inbox, Hidden, Trash (`view.<place>`) — Go to Page… Option-Cmd+G (`focus.page`, only while a PDF of several pages is open).
- **Window**: Minimize Cmd+M, Zoom — Squurl (shown only while the window is closed; brings it back as the Dock does) — Bring All to Front, and the window list.
- **Help** (`NSApp.helpMenu`, with the system's search field): Squurl Help (opens `https://squurl.com/guides` in the default browser, only when chosen), What’s New (Settings at About's list of changes).

Page items (File, Edit, View, Go) run page commands: each carries its palette registry id (`representedObject`), is disabled until the page describes it with `shell.setMenuItems` and while the window is closed, and when chosen emits `shell.menuCommand` (the window first). The page enables an item exactly when its command is available, and disables every page item while no library is open or a dialog is over the library (Hide Sidebar excepted, as built). WebKit offers a key equivalent to the page first: the page takes every key it answers with `preventDefault()`, so a page item runs only when chosen with the pointer: never twice. No item takes Cmd+0, Cmd+1, Cmd+=, Cmd+Shift+= or Cmd+-: the focused view zooms with them (`MainMenu.pageKeys`). System items go to the first responder, so text fields edit and the page gets its `copy` and `paste` events. To add an item, add a row in `MainMenu` and one in `packages/app/src/menuBar.ts`. Closing the window keeps the app and library running; the Dock icon and Window › Squurl bring the same window and page back.

## Updates

About the app, not the library, so never a Core API command: only the page reaches it (the commands above and `shell.updateChanged`). Sparkle 2 checks `SUFeedURL` once a day while `automatic` is on, with a user driver of Squurl's own, so the framework never shows a window. A found update downloads by itself and installs when Squurl quits; Squurl never restarts by itself. The state, every key always present: `{phase: "off" | "idle" | "checking" | "downloading" | "ready" | "installing" | "failed", reason: "not-set-up" | "not-in-applications" | null, automatic: boolean, current: string, available: string | null, lastChecked: string | null (ISO 8601, the end of the last attempt, failed or not), error: "offline" | "bad-signature" | "other" | null, noteDismissed: boolean, updatedFrom: string | null}`. `off` with `not-set-up`: the bundle has no update key (every build until the key is made, and the checks' runs); with `not-in-applications`: the app runs from a disk image, a translocated copy or a temporary folder (`AppPlace.transient`). `failed` with `available` set: that version failed to download or install (also on the first start after an install on quit that did not happen); with `available` null: the check itself failed. The shell keeps `updates.json` in the support folder (the dismissed note's version, the last version run, the version ready at quit).

## Links

- External `http`, `https` and `mailto` links open in the default browser (through the same `HostEffects` as `shell.openExternal`), never in the app's web view; every other navigation away from the interface is blocked. This is not gated on a real mouse event: a script-triggered link click opens too, which is acceptable only because the CSP forbids untrusted script and saved content is rendered as data.

## Media and the origin

- The bundled interface is served from `squurl-app://app/` (a secure context). Extensionless paths that are not files serve `index.html`, so client-side routes survive a reload.
- Library files are `squurl-media://media/<item id>/<variant>`; ids and variants are letters, digits, `_`, `-` and `.`, not starting with a dot. Variants are `thumb256`, `thumb768`, `thumb1536`, `original` and `poster`, resolved through `MediaLocator` inside the library package; a variant that is not ready (or an unknown one) answers 404. A query string is ignored: the interface adds `?v=<n>` when a `media.ready` event names the item, so an image that missed (asked for before its thumbnail existed) is requested again without a reload. The page never names a path.
- The pages of a saved PDF have addresses of their own, `squurl-media://media/<item id>/page.<n>.…`, answered with a JPEG that is drawn for the request (`PageArtist`) and kept in no file; 404 when there is no such page, the page cannot be drawn, or the PDF is locked, unreadable or set aside; 503 when it cannot be drawn now (too slow, no helper, the library busy, the file being replaced) and is worth asking for again. An answer of 200 is a whole picture, never an empty one.
  - `page.<n>.w<px>`: page n whole, that many pixels wide (at most 8,192 on a side and 24 million pixels; a page that would be more comes back smaller).
  - `page.<n>.z<scale>.<x>.<y>.<w>.<h>`: the part of page n that stands at x, y and is w by h, in pixels of the page drawn at `scale` thousandths of a pixel to the point: what is on screen of a page looked at closely. A Retina screen at 300% asks for `z6000`.
  - A saved SVG has one page, itself, by the same two forms (a point is one of its own pixels), answered with a PNG, which can be clear. One that moves has none: 404, and its preview stands.
  - One is drawn at a time, in the order asked; a request the page has dropped is not drawn. The web view never gets the PDF itself to show, and the app never opens it: a helper draws it in a process of its own (docs/adr/0015), and nothing in it acts. A page that takes too much memory comes back half as large.
- Many small pictures come in one answer, `squurl-media://media/small/<side>?ids=<item id>,…` (8, 16, 32 or 64 pixels a side, up to 256 ids), for everything seen at once: a byte for each id, 1 where its picture is there, then each picture pressed into a square of that side, four bytes a pixel, one under the other. A 0 is for what has no preview, is clear somewhere (a logo) or lies in iCloud alone; the page then asks for its preview. They are kept on sheets in the app's caches, by library (`SmallPictures`), made as they are asked for or while nobody is at work, and leave them when their item is deleted for good. Those of an item that was hidden or moved to the Trash leave them at the next opening. Once the library is being closed the answer is 404.
- The icon of an agent app or a browser on this Mac is `squurl-media://icon/<word>`, a PNG of 128 pixels a side; the word is the contract's (`AgentAppSetup`, `BrowserId`), and no other is known. 404 when the app is not here, for `claude_code`, which is a command line, and in every page but the main window's. No client of the core can ask for one.
- The `Content-Type` comes from an allow-list of image and video types by extension (`MediaContentType`); anything else, HTML, XHTML and XML included, is `application/octet-stream`. The original of an SVG is never sent: it answers 404, and its type is not on the list (docs/adr/0016). Neither is that of a picture whose header asks for more memory than a preview may take (`MediaProbe.isTooLargeToShow`): it answers 404 too, and still opens in another app, copies and shows in Finder. Every response carries `X-Content-Type-Options: nosniff`. Responses support single `Range` requests (206 with `Content-Range`, 416 when out of range), send `Access-Control-Allow-Origin: *` and `Content-Security-Policy: sandbox; default-src 'none'` (a saved HTML file stays inert even as a document), expose `Content-Range`, so `fetch` with a `Range` header and `<video crossorigin="anonymous">` drawn to a canvas both work.
- Content-Security-Policy for the bundled interface, sent on every `squurl-app` response: scripts and workers only from `'self'` (no inline, no eval, no `blob:` workers), styles from `'self'` plus inline, images, video and `fetch` from `'self'` and `squurl-media:`, no frames, no plugins, no network. If the interface needs more (a WebAssembly module, say), change `ContentSecurityPolicy.bundledInterface`.

## A collection as one file

`collections.saveFile` is a Core API command; the shell says where the file goes, which the page never does. The page names it as `{id, name, notes, details, descriptions, places, version}`: what the command takes, the file's name without its extension (the page's text, cleaned as other names are, "Names") and `version`, another string for every change of the collection. The answer is `{done, refused?, file?}`: `file` is what the command answered (its `path` is always `/`), `refused` the reason it gave (`no_room`, `nothing_to_save`), for the page's own words.

Save asks first and has the core write the file to its place, since it can be gigabytes. A drag and the share picker need a file that is there: the shell keeps one ready, in the process's folder of dragged files, and takes it for both as long as the page asks for the same six fields. The page has it made as the pointer comes near the small file in the panel, unless it is large.

## A board's picture

`boards.picture` is a Core API command; the core asks the shell to draw (`BoardArtist`, `BoardPainter`). The shell loads the same bundled interface at `squurl-app://app/index.html#board-picture` in a second web view that belongs to no window and has **no bridge**: `apps/mac-ui/src/main.tsx` then starts no interface and sets `window.squurlPicture`, a promise of `apps/mac-ui/src/picture.ts`. The shell calls

```ts
(await window.squurlPicture).lay(board: string /* JSON, BoardSheet */): Promise<string /* JSON, or "null" when there is nothing */>
// { page: { w, h }, density, ratio, width, height, scale }
```

with everything that is on the board, and takes a snapshot of the page once it answers. The page lays the board out at its top left, `page` large in its own px, which is a little more than the picture; `density` is the picture's pixels for one of those, `ratio` the page's `devicePixelRatio`. It can load the interface's own files and, from `squurl-media:`, those of the items on its board (any other is answered as one without a file), and it goes nowhere. It gets no display frames, so nothing in it may wait for `requestAnimationFrame`, an observer or a transition.

One board is drawn at a time, for at most 30 s when a program asked and two minutes when the person did, and a person's comes before a program's. The web view goes with its board. One that is given up tells its asker at once and is kept until WebKit has answered whatever it was asked, since a view let go of before that takes the app down when its process ends. The next board begins beside it. While two are finishing none begins, and after a minute of that a board is refused as busy.

**Out of the app.** The page names a picture as `{id, frameId?, scale, background, name, version}`: `boards.picture`'s own parameters, the file's name without its extension (the page's text, cleaned as other names are, "Names") and `version`, another string for every change of the board. The host keeps one picture ready. The page asks for it with `shell.readyBoardPicture` as the pointer comes near the preview, since a drag must begin while the button is down and drawing takes up to a few seconds; Copy, Save and a drag with the same six fields use that one. Another picture asked for ends the drawing of the one before, unless something is being done with it. A picture that was handed out lies in the process's folder of dragged files until the app quits. `busy` and `failed` carry the core's plain sentence, for the log; without a library these are `unavailable`.

## What is lifted out of a picture

`items.cutout` is a Core API command. The page names what it wants as `{id, at?, name, version}`: a point on each of the things (none: all of them), the file's name without its extension ("Names") and `version`, another string once the picture itself is another. The host keeps one file ready, a PNG as sharp as the picture with a clear ground, as it does a board's picture; it is held by its own shape, with no card behind it.

On the page itself the things are `squurl-media://media/<item id>/cutout.<side>.<from>.<point>…`, as large as the whole picture and clear where the things are not, so they lie over it. `side` is the longer side, 512, 1536 or 4096 (a smaller picture is not made larger). `from` is `0`, or the part of the picture they were looked for in, `x`, `y`, `w` and `h` in 9,999ths of the picture, four digits each. Each point is `x` and `y` in the same digits, at most eight points; none is all the things. The core makes the file when it is asked for and it is missing, and keeps it among the previews; 404 when nothing stands out there.

## A picture the page drew

Everything in a view at once is drawn by the page on a canvas, so its picture comes from there. The page sends bytes and says nothing about them: no name, no place, no type. The shell reads them as one plain JPEG within bounds, draws its pixels anew and writes those to a file of its own, named here ("Everything, 25 December 2026.jpg"). So nothing that was hidden in the bytes leaves the app, and no page can choose a path. It lies in the process's folder of dragged files; what nobody took goes when the next is given or the page lets go of it, the others when the app quits.

## A board's PDF

`boards.pdf` is drawn by the same page in the same kind of web view, in line with the pictures (`Easel+Pages.swift`). The shell calls

```ts
(await window.squurlPicture).pagesOf(board: string /* JSON, BoardSheet */): string /* JSON: each page's title */
(await window.squurlPicture).layPage(at: number): Promise<string> // { width, height, links: { url, x, y, w, h }[] }
```

and has WebKit write each page as a PDF of its own (`createPDF`) once it is laid out: one px of the page is a point. The interface decides which pages there are and in which order, by the code Present uses (`pagesOf` in `packages/canvas`). No side is longer than 14,400, past which WebKit begins another page: a longer frame is drawn smaller.

WebKit puts a picture into a PDF whole, with what a crop leaves out and with what a camera wrote into its file. So the page first puts in the place of every picture a canvas with the part that shows, at the pixels it needs (`cutPictures`). Words over a picture are drawn once for each layer of their soft shade, and found as often, so the shade goes through a filter that makes a mere picture of it.

`PDFBinder` makes one file of the pages, on no thread of the app's own and without PDFKit (docs/adr/0015): it takes them apart as text, gives their objects new numbers, packs the pictures as JPEG and writes the outline, the links and the file's details. The addresses are checked as `shell.openExternal` checks them. It reads only what macOS has written until now and refuses anything else, so a macOS that writes PDFs otherwise makes `PDFBinderTests` fail and the person read "could not be drawn".

A page has 60 s; the whole has no limit but `BOARD_PDF_PAGES_MAX`, since the person sees how far it is and can stop it.

With `credits` in the board, the pages that say who made what is on it follow its own, laid out by the interface like them (`packages/app/src/boards/credits.ts`); the shell does not tell them apart.

**Out of the app.** The page names a PDF as `{id, background, credits, name, version}`, as it does a picture. One is kept ready, made as the pointer comes near Save or by Save itself. The event `shell.boardPDFDrawn` `{done, of}` says how many of its pages are drawn. Closing the panel lets go of one that nobody saves; one that is being saved goes on.

## A board's movie

`boards.movie` is made of stills by the same page in the same kind of web view, in line with the pictures. The shell calls

```ts
(await window.squurlPicture).filmOf(board: string /* JSON, BoardSheet */): string /* JSON, Film, or "null" when there is nothing */
(await window.squurlPicture).layPiece(at: number): Promise<string>
```

`filmOf` lays nothing out. It answers with all that is seen, by the code Present uses for its way and its flight (`packages/canvas/src/movie.ts` and `film.ts`): each frame's view of the board, how far the mat is closed in it, where something plays, and the still pieces it takes, each with the first and the last frame it is seen in. `layPiece` then lays out one of them, for a snapshot.

No frame of the movie waits for a web view to draw it, so none is dropped and two movies of one board are the same. The shell holds the pieces as textures, moves and blends them with Metal as the page would (`FilmProjector`: in sRGB as it is written, not in light), reads the videos and the animated pictures itself (`FilmReel`), puts them into their places under whatever lies over them, and hands each frame to the encoder (`FilmWriter`: H.264, 60 a second, tagged as sRGB). `FilmMaker` asks for a piece only as its first frame comes near and lets go of it after its last, so a long board takes no more memory than a short one.

WebKit keeps what it has decoded of a picture for as long as its `<img>` lives, at the picture's full size. So here a scene starts with the smallest previews, each large original comes from the shell as `squurl-media://media/<item id>/page.most<px>.…`, no longer than that on its longer side and without what a camera wrote (only this page is answered so, `BoardMedia`), and each `<img>` gives way to a canvas with the part that shows.

What cannot be played stands as its picture and is named in the answer. A piece has 60 s; the movie has no limit but `BOARD_MOVIE_SECONDS_MAX`, which is known before anything is drawn. The file grows in the library's `tmp/pictures`, never where the person saves it, and goes when the movie is stopped, fails or finds the disk full (`CONFLICT`, `no_room`). That folder is emptied when the library closes and when it opens, so a quit or a crash in the middle leaves nothing either.

**Out of the app.** The page names a movie as `{id, background, shape, pace, name, version}`, as it does a PDF. It is made by Save alone: it takes too long to be made in case. The event `shell.boardMovieDrawn` `{done, of}` says, in seconds of the movie, how far it is. One that is being saved goes on when the panel or the window closes.

## Timing guidance from the spike

- A sequential round trip is about 0.1 ms; 1,000 parallel requests finish in about 15 ms.
- Do not insert hundreds of images in one frame (100 to 400 ms stalls); about 25 per frame is clean.
- `performance.now()` is clamped to 1 ms in this web view; run `SQUURL_FRAME_PROBE=1` for native frame pacing.

## Squurl from any app

A small panel over the app the person is in (`AnyApp/`). It is off until they choose a shortcut in Settings › General, and there is none of it with the sample library (`shell.info` says `anyApp`).

**The shortcut** is the shell's own, kept in `any-app.json` beside `window.json` (`AnyAppShortcut`), so it works with the window closed. The window's page has three commands for it. Each of the first two answers `{keys, works, suggestion: {code, modifiers, keys}, refused}`: the key caps of the one there is or null, whether macOS gave it, one to offer, and why the one just asked for was not taken.

- `shell.anyAppShortcut` `{}`.
- `shell.setAnyAppShortcut` `{shortcut: {code, modifiers} | null}`: `code` is `KeyboardEvent.code`, `modifiers` any of `control`, `option`, `shift`, `command`. A refused one (`key`, `modifier`, `apps`, `system`, `refused`) leaves the one before.
- `shell.pauseAnyAppShortcut` `{on}`: while the person presses a new one, the old one opens nothing. A page that goes ends it.

**The panel** has a web view and a bridge of its own, on the interface's page at `#any-app`. That bridge knows only what is listed here, with `shell.copyText`, `shell.copyPicture`, `shell.keepInSight`, `shell.beginFileDrag` and `shell.loadPreferences`; its `core.request` is a session of its own that takes only `library.info`, `collections.list`, `tags.list`, `items.query` and `items.get`, and rejects anything else with `forbidden`. It answers for the library alone (`PanelSession`): a question may name no scope but `library` and `unsorted`, `items.get` leaves out what is hidden or in the Trash, and `squurl-media://`, a copy and a drag have only the files of items it was given. Of the preferences it gets what was opened last.

- `shell.anyAppOpened` (event, `null`): the key was pressed. The page starts anew and says `shell.anyAppDrawn` once that is drawn; the panel, up and clear until then, is shown (after 400 ms in any case, 2 s when its page had to be made).
- `shell.anyAppReady` `{}`: the page hears events from here on. A press that came before is told now.
- `shell.anyAppTakesKeys` `{}`: the field is empty and has the caret. The panel has the keyboard from the press on, before there is a page, and keeps what is typed until this; then it hands the keys over in order, as the events they were. Escape is never kept: it puts the panel away.
- `shell.anyAppHeight` `{height}`: the glass is this tall, from the same top. The page stays 440 px tall and is cut there.
- `shell.anyAppCopied` `{}`: the keyboard goes back to the app underneath at once, and the panel goes half a second later.
- `shell.anyAppShow` `{itemId}`: the panel goes, the window comes forward, and `shell.showItem` opens the item.
- `shell.anyAppClose` `{}`.

**In sight** (`InSight/`): pictures, GIFs and videos of the library in windows the shell draws itself, five at most. They are the shell's alone, as a copy is: no command of the Core API opens one or tells of one, so agents have no part in them. Asked for again, one that is there comes forward and takes clicks. Each goes when its item is hidden, moved to the Trash or deleted, and all go when the library closes or Squurl quits; none comes back by itself. A run that is no person's copy makes no window (`UnseenSights`). The Window menu brings all back, whole and taking clicks, or closes them, also with no window open.

Once a drag has left the glass the panel is clear and lets the pointer through, so that what is under it can take the drop. Taken, the panel goes; given up, it comes back as it was.

No state is without a way out. The panel goes by itself when the keyboard goes elsewhere, at a press beside the glass, when its display is gone or the screen is locked, a second and a half after the button came up in a drag whose end is not told, and when Squurl begins to quit, which also gives the key back.

A test, `just smoke` and `just pictures` never take a key and never show the panel: the two things that could (`SystemShortcuts`, `PersonsStage`) can be made only in a copy a person started (`PersonsCopy`), and `AnyAppTests` holds that. Such a copy was started by the system, as Finder, the Dock and `open` have it do, and with no word on its command line. One started by its path, from a script, a terminal or Xcode, says that macOS did not give it the shortcut; to try the panel by hand, `open -n --env SQUURL_SUPPORT=<folder> <the Debug app>`.
