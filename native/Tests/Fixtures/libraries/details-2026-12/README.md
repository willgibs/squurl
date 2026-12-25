# The library the first build that keeps details writes

`Fixture.squurllibrary` is a library as the build that keeps the parts of a picture somebody pointed at (`item_details`) wrote it in December 2026, after its last migration (`v21_details`), with `formatVersion` 1. `FixtureLibraryTests` (native/Tests/SquurlStoreTests) copies it to a temporary folder and checks it as it checks `main-2026-12`, and also that every detail reads as it was, that a search finds one by its words, and that one which was removed comes back with its undo.

What is in it: what is in `pdfs-2026-12`, with four details: one without words and one by an agent on a picture, one on the second page of a PDF, and one on the item in the Trash. Another was changed and then removed, and one was undone.

How it is made: by the script in `pdfs-2026-12`, with `details-2026-12` as its argument (a debug build). Nothing is downloaded: the pictures and the PDFs are made by the script.

```sh
swift build --package-path native --product squurl
node native/Tests/Fixtures/libraries/pdfs-2026-12/make.mjs details-2026-12
```

Ids and times are the ones of the run that made it. Once a build that writes it has been released, do not run it again: it records what that build wrote. The rule for every fixture is in `main-2026-12/README.md` and docs/compatibility.md.
