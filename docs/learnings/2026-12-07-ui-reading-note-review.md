# Reading note review (2026-12-07)

- Playwright's WebKit does not Tab to links (Safari's default): press `Alt+Tab` there, as inspector-palette.spec does.
- To prove an announcement is heard once, record `[data-announcer]` with a MutationObserver: its text stays the same, so a text check cannot see a repeat.
- `LibraryStore.loadInfo` drops every read but the latest started; a test that holds answers back (resolve the newer first) shows it, and a probe that removes the guard fails it.
- Node follows `LC_ALL`/`LANG` for `toLocaleString()`; a unit test can stub `Number.prototype.toLocaleString` with another locale's `Intl.NumberFormat`.
