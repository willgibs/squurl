# The library the first build that reads the pages of PDFs writes

`Fixture.squurllibrary` is a library as the build that counts the pages of a PDF and reads their words wrote it in December 2026, after its last migration (`v19_pdf_pages`), with `formatVersion` 1. `FixtureLibraryTests` (native/Tests/SquurlStoreTests) copies it to a temporary folder and checks it as it checks `main-2026-12`, and also that each PDF says how many pages it has and is found by a word on one of them.

What is in it: what is in `pages-2026-12`, and three PDFs: one of four pages (one turned, one small, one empty), one of a single page and one that opens only with a password.

How it is made: `make.mjs`, as `pages-2026-12` was, through `squurl rpc --stdio --library` (a debug build). Nothing is downloaded: the pictures and the PDFs are made by the script.

```sh
swift build --package-path native --product squurl
node native/Tests/Fixtures/libraries/pdfs-2026-12/make.mjs
```

Ids and times are the ones of the run that made it. Once a build that writes it has been released, do not run it again: it records what that build wrote. The rule for every fixture is in `main-2026-12/README.md` and docs/compatibility.md.
