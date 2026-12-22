# The library the first build with pictures of pages writes

`Fixture.squurllibrary` is a library as the build whose links carry a picture of their page wrote it in December 2026, after its last migration (`v17_link_pictures`), with `formatVersion` 1. `FixtureLibraryTests` (native/Tests/SquurlStoreTests) copies it to a temporary folder and checks it as it checks `main-2026-12`, and also that every such link has its picture, and that one taken away comes back with an undo.

What is in it: a picture, a note, a link without a picture, one with, one with in the Trash and one whose picture was taken away, two collections, a tag, and a board with three of them on it. About 300 KB.

How it is made: `make.mjs`, as `main-2026-12` was, through `squurl rpc --stdio --library` (a debug build). Nothing is downloaded: the pictures are drawn by the script.

```sh
swift build --package-path native --product squurl
node native/Tests/Fixtures/libraries/pages-2026-12/make.mjs
```

Ids and times are the ones of the run that made it. Once a build that writes it has been released, do not run it again: it records what that build wrote. The rule for every fixture is in `main-2026-12/README.md` and docs/compatibility.md.
