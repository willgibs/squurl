# ui-from-app review (14 December 2026)

- An app's five quiet seconds (its capsule, the rail's working dot) pass on the page's clock: `page.clock.install()` before the story, then `page.clock.runFor(5100)`; never `waitForTimeout`.
- Two buttons in `.sq-shell-view-line` each took `margin-left: auto`, so the free space split between them; a second action needs its own margin rule (`:where(.sq-button) + .sq-button` keeps Biome's specificity order).
- WebKit reaches buttons with Option+Tab (`Alt+Tab`), as Safari does; a keyboard-order test picks the key by `browserName`.
