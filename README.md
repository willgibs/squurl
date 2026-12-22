# Squurl

A free Mac app for collecting design inspiration. Save pictures, videos, links and notes, and find them again by word, by color or by what they look like. The library stays on your Mac, and your AI agent can work in it if you let it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/site/src/static/still/hero-dark-2x.webp">
  <img alt="The library: a grid of saved pictures under a floating search field, with collections at the side" src="apps/site/src/static/still/hero-light-2x.webp">
</picture>

Squurl is not released yet. [squurl.com](https://squurl.com) runs this interface live, in the browser, on a sample library.

## What it does

- **Save from anywhere.** Drop or paste a file, right-click a picture in Chrome, watch a folder, or share from an iPhone through your own iCloud Drive.
- **Find it again.** Search reads titles, notes, tags, the words inside pictures and what they show. Pick a color to find what holds it, or ask for more like one you have.
- **Keep it in order.** Collections, tags, an Inbox for what is not filed, and an undo for what you change.
- **Let an agent help.** An MCP server is built in. It is off until you turn it on, each app asks once, you choose what it may do, and a change can be undone unless the same thing was changed since.
- **Keep it to yourself.** No account, no server, no telemetry. Pictures are read on the Mac. [`docs/privacy-facts.md`](docs/privacy-facts.md) lists every way out to a network, with the code behind it.

| | |
|---|---|
| ![A saved picture opened large, with its tags, palette and similar pictures beside it](docs/pictures/item.webp) | ![A search for a blue: the pictures that hold it, closest first](docs/pictures/color.webp) |

These show the sample library: original pictures made for Squurl, with invented brands in them. [`brand/PROVENANCE.md`](brand/PROVENANCE.md) says how each was made.

## Build and run

You need a Mac with Apple silicon and macOS 26, Xcode 26 or later, [Homebrew](https://brew.sh) and Node 22.

```sh
brew install just
just bootstrap    # the other tools, the packages and the git hooks
just dev          # the interface in a browser, on a sample library held in memory
just build        # the Mac app, the Chrome extension and the site
```

The app is then at `native/.build/xcode/Build/Products/Release/Squurl.app`. Opening it makes a library in `~/Pictures/Squurl`. To try it on a temporary folder instead, follow [`docs/dev/debug-session.md`](docs/dev/debug-session.md).

`just --list` names every command, and [`docs/testing.md`](docs/testing.md) says which tests to run when.

## How it fits together

A Swift core owns the library: SQLite and ordinary files. The interface is React in a web view inside a small AppKit app. The interface, agents, the command line and the Chrome extension all send the core the same commands, defined once in [`packages/api`](packages/api).

```
 interface ───────── bridge ───────┐
 agent ───── squurl mcp ─┐         │
 terminal ── squurl ─────┼─ socket ┴─► Core ─► SQLite and files
 Chrome ──── native host ┘
```

[`docs/architecture.md`](docs/architecture.md) follows one picture from a click in Chrome to a card in the grid.

## Worth a look

- **A grid that stays quick at 50,000 items.** [`packages/app/src/grid`](packages/app/src/grid) works out the whole layout with no DOM, then draws only what is in view. The lasso, the arrow keys and the way a card opens all read that same layout.
- **One contract, two cores.** [`packages/api`](packages/api) generates TypeScript, JSON Schema and Swift from one set of schemas. The Swift core and an in-browser one play the same [scenarios](packages/api/conformance/scenarios), so the site's demo is the real interface and not a film of it.
- **Undo that covers agents.** [`LibraryStore`](native/Sources/SquurlStore/LibraryStore.swift) writes each change with the operations that reverse it, in one transaction, so a person can take back an agent's whole session in one step, unless they have changed the same things since.
- **Downloading for an agent, safely.** [`Fetcher.swift`](native/Sources/SquurlCore/Fetcher.swift) and [`AddressPolicy.swift`](native/Sources/SquurlCore/AddressPolicy.swift) keep a request from an agent from being turned against the local network.
- **Contrast as a test.** [`packages/tokens`](packages/tokens/src/index.test.ts) checks each text color on each ground, with glass over pure black and pure white.

And the thinking behind it: the [design principles](docs/design/principles.md), [how Squurl writes](docs/design/words.md), and the [decisions](docs/adr), one to a page.

## License

[MIT](LICENSE). [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) lists what Squurl is built with. Made by [Will Gibson](https://squurl.com).
