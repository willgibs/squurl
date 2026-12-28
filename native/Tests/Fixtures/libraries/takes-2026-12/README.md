# The library the first build that keeps what a picture is for writes

`Fixture.squurllibrary` is a library as the build that keeps what each picture is on a board for (`board_nodes.take`) wrote it in December 2026, after its last migration (`v24_board_takes`), with `formatVersion` 1. `FixtureLibraryTests` (native/Tests/SquurlStoreTests) copies it to a temporary folder and checks it as it checks `main-2026-12`, and also that every place on the board says what it said, and that what was taken away last comes back with its undo.

What is in it: what is in `descriptions-2026-12`, with a board whose three pictures say what they are for: two kinds with words, a "Not This" on a cropped picture that was then taken away, and words alone.

How it is made: by the script in `pdfs-2026-12`, with `takes-2026-12` as its argument (a debug build). Nothing is downloaded: the pictures and the PDFs are made by the script.

```sh
swift build --package-path native --product squurl
node native/Tests/Fixtures/libraries/pdfs-2026-12/make.mjs takes-2026-12
```

Ids and times are the ones of the run that made it. Once a build that writes it has been released, do not run it again: it records what that build wrote. The rule for every fixture is in `main-2026-12/README.md` and docs/compatibility.md.
