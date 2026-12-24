# The library the first build that notes what each original was writes

`Fixture.squurllibrary` is a library as the build that keeps the size and date of each original it reads (`original_reads`) wrote it in December 2026, after its last migration (`v20_original_reads`), with `formatVersion` 1. `FixtureLibraryTests` (native/Tests/SquurlStoreTests) copies it to a temporary folder and checks it as it checks `main-2026-12`, and also that something is noted of every original, and that the one which was edited is known by what it holds now. A checkout gives every file a new date, so the look at every original that follows a start finds all of them with another date on the same content, and must keep everything.

What is in it: what is in `pdfs-2026-12`, with one picture edited after it was saved, as another app would.

How it is made: by the script in `pdfs-2026-12`, with `reads-2026-12` as its argument (a debug build). Nothing is downloaded: the pictures and the PDFs are made by the script.

```sh
swift build --package-path native --product squurl
node native/Tests/Fixtures/libraries/pdfs-2026-12/make.mjs reads-2026-12
```

Ids and times are the ones of the run that made it. Once a build that writes it has been released, do not run it again: it records what that build wrote. The rule for every fixture is in `main-2026-12/README.md` and docs/compatibility.md.
