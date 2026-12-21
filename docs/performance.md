# Performance budgets

What Squurl has to be fast at, and how it is measured. The numbers live in the code that judges them: `BenchReport.budgets` in `native/Sources/SquurlBench/Report.swift`, `BUDGETS` in `apps/workbench/tests/bench/judge.ts`, and `apps/site/scripts/measure.ts`.

| What | Budget | Measured by |
|---|---|---|
| The app, zipped | 45 MB | `just bench` |
| Launch to the grid's first frame, 10,000 items | 1 s | `just bench window` |
| The longest frame in a 5 s scroll, 50,000 items | 16 ms | `just bench window` |
| A search, 95th percentile, 50,000 items | 50 ms | `just bench` |
| Memory after 60 idle seconds, 50,000 items | 250 MB | `just bench` |
| The interface's first JavaScript, gzipped | 300 KB | `just bench` |
| squurl.com's largest contentful paint | 1.5 s | `just bench`, `just site-test` |
| The answer to a common action: open, step through or close the focused view, a card's menu, the palette, a letter typed in it, another collection, the Inspector, a range of cards, Settings | 50 ms, median | `just bench clicks` |
| The palette's results for a typed word | 250 ms from the last key, median. 120 ms of it is the wait for typing to pause | `just bench clicks` |

An action's time runs from the input to the frame drawn with the answer. 100 ms is about where an answer stops feeling instant, and the budget is half of that.

A result depends on the Mac and on what else it is doing, so results are not kept in the repository, and a run on a busy Mac says so and judges nothing. `just bench` is run by hand, not on every change. [`native/App/scripts/README.md`](../native/App/scripts/README.md) says how each figure is taken.
