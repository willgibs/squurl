# Privacy facts: every network call

What Squurl, its helpers and the extension can send over a network, with the code that does it and what starts it. The site's privacy page is written from this list. It lists calls, not intentions: if code makes a new one, this file changes in the same change.

Squurl has no account, no server of its own, no analytics and no telemetry. Your library, search index and agent log stay on your Mac.

| # | Call | Code | Starts with | Automatic |
| --- | --- | --- | --- | --- |
| 1 | One HTTP GET for each address you save a picture, video or page from, to the address's own site | `native/Sources/SquurlCore/Core.swift:151` (the request), `native/Sources/SquurlCore/Fetcher.swift:215` (follows redirects, limits size), `native/Sources/SquurlCore/NetworkTransport.swift:84` (the connection) | A person (paste, drop, the Chrome extension's menu items, the `squurl` command line), or an agent's `add` request. Nothing else saves by address | No |
| 2 | A link you click in the interface opens in your default browser; Squurl only hands the address to macOS | `native/Sources/SquurlShell/Host/ShellHost.swift:245` (a clicked link) and `:257` (a link that asks for a new window), `native/Sources/SquurlShell/Native/HostCommands.swift:133` (`shell.openExternal`) and `:21` (the hand-off to macOS) | A person's click on a link | No |
| 3 | Update check | Not on this branch yet; the update lane adds it and this row | The app, on a schedule | Yes: the only automatic call |

## Not network calls, listed so nobody has to wonder

- **The interface.** The app loads its bundled interface through its own `squurl-app` scheme (`native/Sources/SquurlShell/Host/ShellHost.swift:98`, `:299`, `:311`). The page's policy allows scripts, images, video and `fetch` only from itself and `squurl-media:`, and no network (`native/Sources/SquurlShell/BRIDGE.md`, the Content-Security-Policy bullet). In a development build only, the interface may load from a local server at `localhost:5173` (`native/Sources/SquurlShell/Host/ShellConfiguration.swift:6`).
- **Animated pictures.** `fetch(src)` in `packages/app/src/shell/FocusPlayer.tsx:581` reads a picture from the app's own `squurl-media:` scheme (a file in your library), never the internet.
- **The Chrome extension** (`apps/extension/wxt.config.ts:32`) asks for `activeTab`, `contextMenus`, `nativeMessaging` and `storage`, and no host permissions. It makes no request of its own: it hands the address to the app through the native messaging host, and the app's call 1 does the fetching.
- **Agents (MCP) and the command line** reach the app over a local socket on your Mac (`native/Sources/SquurlIPC`, `native/Sources/SquurlMCP`). Agent access is off until you turn it on. An agent that asks Squurl to save an address causes call 1, with extra checks: for any caller other than the app itself, a name that resolves to a private or local address is refused (`native/Sources/SquurlCore/Handlers.swift:228`, `guarded`).
- **Search, tags and analysis** run on the device with Apple's frameworks (`native/Sources/SquurlIntelligence`, `SquurlSearch`); nothing in them makes a request.

Calls with a person or an agent behind them: 2 of 2 today. Automatic: none today, one planned (the update check).
