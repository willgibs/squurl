# The library the first build that keeps descriptions writes

`Fixture.squurllibrary` is a library as the build that keeps what a picture shows (`item_descriptions`) wrote it in December 2026, after its last migration (`v23_descriptions`), with `formatVersion` 1. `FixtureLibraryTests` (native/Tests/SquurlStoreTests) copies it to a temporary folder and checks it as it checks `main-2026-12`, and also that every description reads as it was, that a search finds the words that stand and not those under them, and that one the person took away comes back with its undo.

What is in it: what is in `pdfs-2026-12`, with four descriptions: one by an agent, one by an agent that the person wrote over, one by the person on the item in the Trash, and one by an agent that the person removed.

How it is made: by the script in `pdfs-2026-12`, with `descriptions-2026-12` as its argument (a debug build). Nothing is downloaded: the pictures and the PDFs are made by the script.

```sh
swift build --package-path native --product squurl
node native/Tests/Fixtures/libraries/pdfs-2026-12/make.mjs descriptions-2026-12
```

Ids and times are the ones of the run that made it. Once a build that writes it has been released, do not run it again: it records what that build wrote. The rule for every fixture is in `main-2026-12/README.md` and docs/compatibility.md.
