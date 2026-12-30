# @squurl/core-mock

The Core API (`packages/api`) in the browser: an in-memory library with a seeded sample, used by
`just dev`, the workbench, the site's demo and the tests. It passes the same conformance scenarios
as the Swift core.

## The sample library

`src/sample/` is the one part people use: the Mac app's sample library and the site's live demo.
`openSampleCore()` (`@squurl/core-mock/sample`) starts the mock in a worker (`mock-worker.ts`) on
`library.json`, which `just samples` writes (`brand/samples/README.md`).

- **Its clock is the real one** (`clock: "live"`), and the list says how old each picture is, not a
  date, so the samples are always from the last ninety days. Everywhere else the clock starts on
  13 November 2026 and moves 1 ms per read, so that a test repeats.
- **The newest pictures are the first launch.** An empty library in the Mac app shows them at its foot
  (`packages/app/src/shell/useStart.tsx`), in the order the grid has: the least `age` first.
- **The list stays in the worker's chunk.** The page gets the pictures' file names from the worker;
  `apps/mac-ui/check-bundle.ts` and the site's `samples.spec.ts` hold that.
- **A worker that does not load** refuses what waits, so the window says the library could not be
  opened, and the next request (Try Again) starts another.
- Agent access is off, as in a new library, and no agent is connected.

## Boards

`src/boards.ts` is the commands, `src/board-rows.ts` what a row change means for a board; the
layout is the contract's own (`@squurl/api/board-layout`).

- **`boards.picture` draws nothing.** It refuses what the contract refuses and answers the size the
  picture would have, with `bytes: 1` and, for agents and the command line, a path to no file.
- **A given library may come with boards** (`GivenLibrary.boards`, `given-boards.ts`), which name
  its pictures by their files. They are seeded as rows, so the activity list starts empty.

## Picture analysis

`src/analysis.ts` stands in for the reading the Swift core does on pixels. It looks at no
pixels.

- **Which items.** Images, GIFs and videos (the mock makes no link previews). Seeded ones are
  `done`; a new one is `pending` (or `failed` when the mock could not measure it) and becomes
  `done` on a 0 ms timer, which emits `analysis.ready`. `new MockLibrary({ analysis: "manual" })`
  keeps new pictures pending until a test calls `finishAnalysis()`.
- **Palette.** Worked out from the item's `color` by a fixed rule (`mockPalette`): 3 to 5 entries
  whose shares add up to 1000.
- **A given library's readings** are its own: the colors, the text and its languages, the labels,
  and `GivenLibrary.apart`, how far apart its pictures look as the Swift core measured them.
  `items.similar` answers with those, and with the distance between two palettes for any picture
  that has none, such as one added since.
- **Sample texts.** The five newest sample images in the library carry invented texts; search
  `marche`, `kiln` or `lantern` to find them.
- **A test's own text.** A test gives a new PNG its text in a `tEXt` chunk whose keyword is
  `Squurl text` (Latin-1). This is a test affordance of the mock only: the Swift core reads the
  pixels and never this chunk. The reader stays inside the file (a chunk that claims more bytes
  stops at the end), always moves forward, stops at `IEND`, and the mock keeps at most the
  contract's 20,000 code points of the text (cut at a line end), with its whole length for
  `imageTextLength`.
- **The order by likeness.** The mock sees no likeness. A library given whole brings its walk with it
  (`GivenLibrary.likeness`, worked out by the Swift core for the sample library); any other picture
  comes after those, by its color.
- **A test's own palette.** In the same way a `tEXt` chunk whose keyword is `Squurl palette` gives a
  new PNG its palette, `BA6C73 900, 101010 100`: a color and its share in thousandths each. A
  scenario writes there what the Swift core finds in the pixels, so both cores answer from one
  palette.
