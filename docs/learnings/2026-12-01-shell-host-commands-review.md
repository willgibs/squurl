# Lane CC review: host commands

- `connectHost` runs in the Shell's effect, after its children's first render: decide "does the host open this?" at the click, never during render.
- The smoke run's fake `HostEffects` go in before `host.start` (`ShellSmoke.installFakeEffects`, called by the app delegate), so nothing the page does while loading can reach the browser, the pasteboard or Finder.
- Swift's `URL(string:)` turns a Unicode host into punycode and escapes invisible characters in the path, so those contract-valid addresses open; only a user name, a password or an invisible character in the host is refused beyond the contract.
- Testing a held Return on an item-menu entry: reopen the story for each case; the repeats after the menu closes land on the grid.
