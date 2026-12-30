# The app's scripts

`smoke.sh` and `smoke-debug.sh` are `just smoke` (see their headers). `bench.sh` is `just bench`.
Every script that starts the app sources `real-folders.sh` first and asks it last whether the
folders of a Squurl in use are as they were.

## `just bench`

Measures the budgets of `docs/performance.md` in the Release app, on a library it generates in
a temporary folder, and writes the table to the terminal and to `bench/latest.json` (not
committed: the numbers depend on the Mac and its load). It fixes nothing; a missed budget is a
finding. It is not part of `just verify`, and it runs under `scripts/slot`.

- `just bench`: shows no window. It builds, then starts its own copy of Squurl as `just smoke`
  does (an accessory app: no Dock icon, no focus, the window never put on a screen) on a
  temporary support folder, and quits it. It measures the app zipped, the launch to the grid
  laid out (not painted; printed, not judged), the 95th percentile of 200 fixed searches through
  the socket, the memory after 60 idle seconds (read from outside the app: the app and the
  WebKit processes `lsappinfo` names after it whose parent entry is the app's or one of its
  helpers, or, with no parent given, that started after it, each named; "window not shown"; "not
  measured" with the reason when a kind is missing or there are two), the
  interface's first JavaScript gzipped, and the site's LCP (`apps/site/scripts/measure.ts`,
  called as it is). It exits 1 when a budget is missed, 2 when a
  figure could not be measured, and 0 when the one-minute load is above the number of cores
  ("this Mac is too busy to judge").
  Before it writes anything it checks the disk: with less free than the run needs plus 5 GB it
  says both numbers and exits 75.
- `just bench report`: the same, and never fails.
- `just bench window`: also the two figures that need drawn frames, the cold launch to the
  grid's first frame (10,000 items) and the longest frame of a 5 s scripted scroll (50,000
  items). It shows a 1280 by 800 Squurl window, in front without taking the focus, for about
  two minutes, after you press Return; the whole run (the build, the library, 60 idle seconds) is
  longer, and the prompt says how long. It never waits and never measures on a busy Mac: before
  its prompt it refuses, with exit 75 and a sentence, when the one-minute load is above the
  number of cores or when no slot is free (it takes its slot with `scripts/slot --try`), and
  nothing is built, written or started first. Only a person runs it, by hand; no script, gate
  or agent does.
- Under a command already wrapped in `scripts/slot` (which sets `SQUURL_SLOT_HELD=1` for it), it uses that slot and takes no second one.
- Waits are said aloud: `scripts/slot` prints `slot: waiting for a turn (N of N slots in use)`
  when it finds no free slot (and `slot: still waiting (120s)` each minute on a terminal), the
  other modes wait for their slot that way, and each stage that can last more than ten seconds
  names itself before it starts. Control-C at any point releases the slot and removes the
  temporary folder.
- `just bench compare`: times the real ingest (pictures added through the socket, waiting for
  thumbnails and analysis) against the bench's writer, on 1,000 pictures.
- `just bench clicks`: how fast the interface answers the common actions (open, step through
  and close the focused view, a card's menu, the palette and a word typed in it, a collection,
  the Inspector, a shift-click selection, Settings), against the budgets in
  `apps/workbench/tests/bench/judge.ts` (the budgets of `docs/performance.md`). It builds the workbench and runs
  `tests/bench/clicks.spec.ts` in Playwright's headless WebKit, on the story App/Bench: the mock
  core with 10,000 items, colour placeholders, a 1280 by 800 page (800 by 800 for the Inspector,
  which comes over the picture only under 832). Each time runs from the input event's own
  timestamp to the end of the first frame drawn with the answer, two warm-up rounds then 15
  rounds in rotation, and the median is judged. It exits 1 on a missed budget or an action that
  never answers, and passes with "too busy to judge" when the one-minute load before or after
  is above the number of cores. The mock core answers inside the page, so its own work is in the
  times (the palette's search reads 10,000 items in JavaScript) and the real core's is not.
  `just bench` and `just bench report` run it too, after the site, and it writes
  `bench/clicks.json`.

## `just bench-boards`

How large boards feel in the Release app on the real core (`bench-boards.sh`, whose head says what
can be asked for; `ShellBoardsBench.swift` holds the steps). It shows nothing: the window is ordered
in clear, touching one corner of the fastest screen by one point (`UnseenWindow`), so its frames run
at that screen's rate, and the app never takes the focus. The displays must be awake.

- `just bench-boards` takes about a minute once the library is made (three minutes): a mixed board
  of 500 things and one of 5,000, three rounds. `just bench-boards all` takes about fifteen.
- Look at the still page first: it must run at the screen's rate, or the rest does not count. A
  number taken at a load above about 6 is worth less; the load stands beside each board.
- Now and then one frame takes 230 to 350 ms, on a still page too. It is not the board's.
- A board of 500 and more is made of elements at "about 75" and "drag 50". With more in view it
  draws itself on one canvas (`far.ts`), which costs little.
- Last on each board it is presented: the longest frame of each way, the first long one over the
  whole board among them.
- `just bench-boards photos-5000,mix-5000 memory` counts the page's own caches too, which the first
  round fills: read the later ones, on a library without other boards.
- `SQUURL_BENCH_BOARDS_LIBRARY=<folder>` keeps the library for the next run, and
  `SQUURL_BENCH_BOARDS_LINES=<file>` every round as it came.

## The library of `just bench`

Procedural pictures 540 px wide (squurl-bench `BenchArt`, fixed seed 1, generated
by us), filled by `squurl-bench fill`, which adds each picture through the real ingest worker
for its thumbnails and writes its analysis row directly, because Vision on 50,000 pictures takes
hours. The searches come from a command-line client made as Settings makes one, paced under the
command line's rate limit so that no request waits for it.
