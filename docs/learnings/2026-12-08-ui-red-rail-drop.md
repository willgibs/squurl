# The rail drag test and the 2 px between rows (red main, 8 December)

- Rail rows are 30 px tall at a 32 px pitch: a point between two rows hits the nav, not a `[data-drop]` row, so no target lights.
- A test that rests the pointer at a fixed point over a list that scrolled a timing-dependent distance lands in that gap about one run in ten; aim at a measured row center instead.
- `dragging.spec.ts:266` failed the same way before and after pull request 126; a flake is measured on the commit before the suspect landing before anyone blames it.
