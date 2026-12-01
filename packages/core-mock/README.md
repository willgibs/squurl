# @squurl/core-mock

The Core API (`packages/api`) in the browser: an in-memory library with a seeded sample, used by
`just dev`, the workbench, the site's demo and the tests. It passes the same conformance scenarios
as the Swift core, plus the ones marked `mockOnly` that the Swift core does not answer yet.

## Picture analysis (contract 0.7.0)

`src/analysis.ts` stands in for the reading the Swift core does on pixels (lane BE2). It looks at
no pixels.

- **Which items.** Images, GIFs and videos (the mock makes no link previews). Seeded ones are
  `done`; a new one is `pending` (or `failed` when the mock could not measure it) and becomes
  `done` on a 0 ms timer, which emits `analysis.ready`. `new MockLibrary({ analysis: "manual" })`
  keeps new pictures pending until a test calls `finishAnalysis()`.
- **Palette.** Worked out from the item's `color` by a fixed rule (`mockPalette`): 3 to 5 entries
  whose shares add up to 1000.
- **Sample texts.** The five newest sample images in the library carry invented texts; search
  `marche`, `kiln` or `lantern` to find them.
- **A test's own text.** A test gives a new PNG its text in a `tEXt` chunk whose keyword is
  `Squurl text` (Latin-1). This is a test affordance of the mock only: the Swift core reads the
  pixels and never this chunk. The reader stays inside the file (a chunk that claims more bytes
  stops at the end), always moves forward, stops at `IEND`, and the mock keeps at most the
  contract's 20,000 code points of the text (cut at a line end), with its whole length for
  `imageTextLength`.
