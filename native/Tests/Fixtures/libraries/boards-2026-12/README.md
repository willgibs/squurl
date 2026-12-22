# The library the first build with boards writes

`Fixture.squurllibrary` is a library as the build that brought boards wrote it in December 2026, after its last migration (`v16_boards`), with `formatVersion` 1. `FixtureLibraryTests` (native/Tests/SquurlStoreTests) copies it to a temporary folder and checks it as it checks `main-2026-12`, and also that every thing on its boards reads as `expected.json` has it, and that a move on one of them can still be undone from the journal this build wrote.

What is in it: what `main-2026-12` holds, and two boards. One has a thing of each kind, a frame that holds two of them, a crop, a place whose item is in the Trash and an empty place whose item was deleted forever. The other is in the Trash. About 400 KB.

How it is made: `make.mjs`, as `main-2026-12` was, through `squurl rpc --stdio --library` (a debug build). Nothing is downloaded: the pictures are drawn by the script and the video is the project's own.

```sh
swift build --package-path native --product squurl
node native/Tests/Fixtures/libraries/boards-2026-12/make.mjs
```

Ids and times are the ones of the run that made it. Once a build that writes it has been released, do not run it again: it records what that build wrote. The rule for every fixture is in `main-2026-12/README.md` and docs/compatibility.md.
