# Performance budgets

What Squurl has to be fast at, and how it is measured. The numbers live in the code that judges them: `BenchReport.budgets` in `native/Sources/SquurlBench/Report.swift`, `BUDGETS` in `apps/workbench/tests/bench/judge.ts`, `apps/mac-ui/check-bundle.ts` and `apps/site/scripts/measure.ts`.

| What | Budget | Measured by |
|---|---|---|
| The app, zipped | 45 MB | `just bench` |
| Launch to the grid's first frame, 10,000 items | 1 s | `just bench window` |
| The longest frame in a 5 s scroll, 50,000 items | 16 ms | `just bench window` |
| A search, 95th percentile, 50,000 items | 50 ms | `just bench` |
| Memory after 60 idle seconds, 50,000 items | 250 MB | `just bench` |
| The interface's first JavaScript, gzipped | 228 KB | every build of `mac-ui`, `just bench` |
| squurl.com's largest contentful paint | 1.5 s | `just bench`, `just site-test` |
| The answer to a common action: open, step through or close the focused view, a card's menu, the palette, a letter typed in it, another collection, the Inspector, a range of cards, Settings | 50 ms, median | `just bench clicks` |
| The palette's results for a typed word | 250 ms from the last key, median. 120 ms of it is the wait for typing to pause | `just bench clicks` |

Boards have goals of their own, measured by `just bench-boards`, which judges nothing. A board holds at most 5,000 things; people will make them of a few hundred.

| What | 500 things | 5,000 things |
|---|---|---|
| Something of the board shows | | 1 s |
| All of it shows, pictures too | 0.5 s | 3 s |
| Panning, everything in view | the screen's own rate | half of it |
| Zooming, and dragging 50 things | the screen's own rate | |
| Choosing all of it and moving it: the first answer | | 0.2 s |
| The board as a picture | | 12 s |
| Memory it still holds once it is left | | a tenth of what it took |

An action's time runs from the input to the frame drawn with the answer. 100 ms is about where an answer stops feeling instant, and the budget is half of that.

A result depends on the Mac and on what else it is doing, so results are not kept in the repository, and a run on a busy Mac says so and judges nothing. `just bench` is run by hand, not on every change. [`native/App/scripts/README.md`](../native/App/scripts/README.md) says how each figure is taken.
