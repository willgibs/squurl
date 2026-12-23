# A library Squurl was ended over

`Fixture.squurllibrary` is a library as the first build that notes the files an add brings in wrote it in December 2026, after its last migration (`v18_incoming`), with `formatVersion` 1. The process was killed in the middle of an add: 24 pictures have their names in `originals/`, no row names them, and the table `incoming` still does. `FixtureLibraryTests` (native/Tests/SquurlStoreTests) copies it to a temporary folder and checks it as it checks `main-2026-12`, and also that these files stay: they were left under another start of the Mac, after which a note proves nothing.

What is in it otherwise: a picture, a link, one in the Trash, and a note out of sight. About 200 KB.

How it is made: `make.mjs`, through `squurl rpc --stdio --library` (a debug build), which it kills with a signal nothing can catch, again and again until that meets the moment. Nothing is downloaded: the pictures are one gray pixel.

```sh
swift build --package-path native --product squurl
node native/Tests/Fixtures/libraries/ended-2026-12/make.mjs
```

Ids and times are the ones of the run that made it. Once a build that writes it has been released, do not run it again: it records what that build wrote. The rule for every fixture is in `main-2026-12/README.md` and docs/compatibility.md.
