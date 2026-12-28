# The library the first build that hides a collection writes

`Fixture.squurllibrary` is a library as the build that keeps a collection out of sight (`collections.hidden_at`) wrote it in December 2026, after its last migration (`v25_hidden_collections`), with `formatVersion` 1. `FixtureLibraryTests` (native/Tests/SquurlStoreTests) copies it to a temporary folder and checks it as it checks `main-2026-12`, and also that what only its hidden collection and the one inside it hold is out of sight, that what another collection holds too is not, and that the undo of what hid it brings all of it back.

What is in it: what is in `takes-2026-12`, with a hidden collection of two items, one of which is in a collection in sight too, and one inside it with one item.

How it is made: by the script in `pdfs-2026-12`, with `hidden-2026-12` as its argument (a debug build). Nothing is downloaded: the pictures and the PDFs are made by the script.

```sh
swift build --package-path native --product squurl
node native/Tests/Fixtures/libraries/pdfs-2026-12/make.mjs hidden-2026-12
```

Ids and times are the ones of the run that made it. Once a build that writes it has been released, do not run it again: it records what that build wrote. The rule for every fixture is in `main-2026-12/README.md` and docs/compatibility.md.
