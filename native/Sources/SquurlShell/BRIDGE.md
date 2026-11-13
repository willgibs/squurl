# Mac bridge: the page-side contract

How the interface talks to the Mac app. This is what the Mac transport in `packages/core-client` implements. The native side lives in `Bridge/` (`ShellBridge.swift`, `BridgeFrame.swift`, `BridgeScript.swift`); change this file and the script together.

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
- `payload` and the reply are **JSON strings**, not objects. Stringify before sending and `JSON.parse` the reply. Large replies are about three times cheaper this way (measured in the spike), and the core can encode off the main thread. Payloads above 32 MB are refused.
- Commands under `shell.` are answered by the shell itself (below). Every other command goes unchanged to the core's command handler: `(command, payloadJSON) async throws -> replyJSON`. Until the core lands, those reject with `unavailable`.
- Requests may run in parallel; each promise settles exactly once. At most 256 may be unanswered at a time; beyond that a request rejects at once with `busy`. A request made while a native menu is open settles after the menu closes.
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

The core may throw its own codes; they arrive the same way. On the wire, native rejects with the message string `{"code":"…","message":"…"}`, which the injected script parses.

## Events

- Native calls `emit(event, payloadJSON)`. Events emitted within one display frame are delivered together on the next frame, in emission order, as one call.
- Event names follow the command naming rule. Listeners receive the payload as a JSON string. Events with no listener are dropped; there is no replay, so subscribe before asking for something that emits.
- A listener that throws does not stop the others; the error is rethrown asynchronously.
- If the page stalls, at most 10,000 events wait; older ones are dropped beyond that. Pending events are dropped when the page navigates.

## Shell commands

Coordinates are CSS pixels in the viewport, origin top-left (the web view's magnification is off, so they equal window points).

| command | payload | reply |
|---|---|---|
| `shell.ping` | any JSON | the same JSON |
| `shell.info` | `{}` | `{frameRateOverride: "applied" \| "featureNotFound" \| "apiMissing" \| "didNotStick", screenMaxFPS, titlebarHeight, trafficLights: [[x,y,w,h]×3], vibrancy, devServer}` |
| `shell.setDragRegions` | `{drag: [[x,y,w,h]…], noDrag: [[x,y,w,h]…]}` (≤ 512 each) | `null` |
| `shell.contextMenu` | `{x, y, items: MenuItem[]}` | `{id: string \| null}` (null when dismissed) |
| `shell.beginFileDrag` | `{items: MediaRef[]}` (1 to 500) | `{operation: "copy" \| "none"}` when the drag ends |
| `shell.quickLook` | `{items: MediaRef[], index?}`; empty `items` closes the panel | `{shown: boolean}` |
| `shell.sampleColor` | `{}` | `{cancelled: true}` or `{cancelled: false, r, g, b, a, hex}` (sRGB, 0 to 1; hex `#rrggbb`) |
| `shell.share` | `{items?: MediaRef[], urls?: string[] (http/https), text?, x, y}` | `{shown: true}` once the picker is up |

```ts
type MediaRef = { id: string; variant: string }; // e.g. { id: "itm_…", variant: "original" }
type MenuItem =
  | { separator: true }
  | { id?: string; title: string; enabled?: boolean; checked?: boolean; items?: MenuItem[] };
```

Notes per command:

- **Drag regions.** The injected script does this for you: it reports the rectangles of every `[data-drag-region]` element and every `[data-no-drag]` element, at most once per frame and only when they change. Tag the title-bar strip and other empty chrome with `data-drag-region`, and controls inside it with `data-no-drag`. A mouse-down inside a drag region (and outside every no-drag rectangle) moves the window; a double-click follows the system setting (zoom, minimise or nothing). Use `shell.info.trafficLights` and `titlebarHeight` to keep content clear of the window buttons.
- **Context menu.** Call from a `contextmenu` listener and `preventDefault()`. The script already suppresses WebKit's default menu except in editable fields and over a text selection. Up to 200 items, nested at most 4 deep. One menu at a time (`busy` otherwise). The page keeps animating while the menu is open; bridge replies wait for it.
- **File drag-out.** Call while the mouse button is held: from `mousedown` plus about 4 px of movement, or from a `dragstart` you cancel. The shell starts the drag from the last mouse event the web view saw (no older than 2 s) and rejects with `unavailable` if the button is up. Files come from the media resolver, never from paths the page supplies.
- **Quick Look.** Space-bar handling is the page's job; call `shell.quickLook` to open and again with `items: []` to close.
- **Colour sampler.** Opens the system loupe. While it is open the app defers quitting (up to 10 s) and refuses to reload, because the loupe belongs to a system service that stays on screen if the app goes away.
- **Share.** Shows the system share picker anchored at `{x, y}`.

## Links

- External `http`, `https` and `mailto` links open in the default browser, never in the app's web view; every other navigation away from the interface is blocked. This is not gated on a real mouse event: a script-triggered link click opens too, which is acceptable only because the CSP forbids untrusted script and saved content is rendered as data.

## Media and the origin

- The bundled interface is served from `squurl-app://app/` (a secure context). Extensionless paths that are not files serve `index.html`, so client-side routes survive a reload.
- Library files are `squurl-media://media/<item id>/<variant>`; ids and variants are letters, digits, `_`, `-` and `.`, not starting with a dot. Responses support single `Range` requests (206 with `Content-Range`, 416 when out of range), send `Access-Control-Allow-Origin: *` and `Content-Security-Policy: sandbox; default-src 'none'` (a saved SVG or HTML file stays inert even as a document), expose `Content-Range`, so `fetch` with a `Range` header and `<video crossorigin="anonymous">` drawn to a canvas both work.
- Content-Security-Policy for the bundled interface, sent on every `squurl-app` response: scripts and workers only from `'self'` (no inline, no eval, no `blob:` workers), styles from `'self'` plus inline, images, video and `fetch` from `'self'` and `squurl-media:`, no frames, no plugins, no network. If the interface needs more (a WebAssembly module, say), the shell lane changes `ContentSecurityPolicy.bundledInterface`.

## Timing guidance from the spike

- A sequential round trip is about 0.1 ms; 1,000 parallel requests finish in about 15 ms.
- Do not insert hundreds of images in one frame (100 to 400 ms stalls); about 25 per frame is clean.
- `performance.now()` is clamped to 1 ms in this web view; run `SQUURL_FRAME_PROBE=1` for native frame pacing.
