# The library the first build that keeps searches writes

`Fixture.squurllibrary` is a library as the build that keeps the searches somebody made (`searches`) wrote it in December 2026, after its last migration (`v22_searches`), with `formatVersion` 1. `FixtureLibraryTests` (native/Tests/SquurlStoreTests) copies it to a temporary folder and checks it as it checks `main-2026-12`, and also that every search asks for what it asked for, that one which was deleted comes back with its undo, and that one whose tag was deleted is whole again once the tag is back.

What is in it: what is in `pdfs-2026-12`, with five kept searches, which together hold one of each condition; one of them asks for a tag that was deleted. A sixth was renamed and then deleted.

How it is made: by the script in `pdfs-2026-12`, with `searches-2026-12` as its argument (a debug build). Nothing is downloaded: the pictures and the PDFs are made by the script.

```sh
swift build --package-path native --product squurl
node native/Tests/Fixtures/libraries/pdfs-2026-12/make.mjs searches-2026-12
```

Ids and times are the ones of the run that made it. Once a build that writes it has been released, do not run it again: it records what that build wrote. The rule for every fixture is in `main-2026-12/README.md` and docs/compatibility.md.
