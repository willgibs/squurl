# ui menu keys (FX3)
- AppKit gives every standard-selector NSMenuItem (Cut, Hide, Quit, Minimize…) an `image` of its own on macOS 26; a test that expects `image == nil` must look only at the app's own items.
- `usePaletteCommands` re-registers only on id or label change: any new closure field of `PaletteCommand` (as `checked`) must be read through `latest`, as `available` and `run` are, or it goes stale.
- A page key the menu bar also has (⌘Z, ⌘A, ⌘⌫) reaches the menu item unless the page calls `preventDefault()`; inside a menu or popover the page takes them and does nothing (Shell.tsx).
- NSMenuItem symbols can be compared in a test by `tiffRepresentation` against `NSImage(systemSymbolName:)`; NSImage keeps no public symbol name.
