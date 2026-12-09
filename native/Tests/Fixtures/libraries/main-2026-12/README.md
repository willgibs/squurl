# The library the December 2026 main branch writes

`Fixture.squurllibrary` is a library as the main branch wrote it in December 2026, after its last migration (`v13_who_and_twins`), with `formatVersion` 1. `FixtureLibraryTests` (native/Tests/SquurlStoreTests) copies it to a temporary folder, opens it with the current store and checks that it migrates, that a copy from before the migration is kept, that every item, collection, tag and activity row reads with the ids in `expected.json`, and that a search finds what it should. Nothing opens it in place.

What is in it: six items (two pictures, a video with its poster and facts, two links, a note), two collections, one inside the other, three tags, one item in the Trash, one hidden, and the activity rows those changes wrote. About 400 KB.

How it is made: `make.mjs`, through `squurl rpc --stdio --library` (a debug build), that is the app's own store and ingest. Nothing is downloaded: the pictures are drawn by the script, the video is the project's `apps/workbench/src/shell/media/dusk.mp4`, and the links are never fetched. The script waits for ingest, vacuums the database, checkpoints it and removes the empty `-wal` and `-shm`, and writes `expected.json` from what the database holds. The empty `snapshots` folder is not kept by git; the store makes it again on open.

```sh
swift build --package-path native --product squurl
node native/Tests/Fixtures/libraries/main-2026-12/make.mjs
```

Ids and times are the ones of the run that made it, so running the script again gives the same counts and new ids. Do not run it again for this fixture: it records what this main wrote.

## The rule

Every release that adds a migration adds its own fixture beside this one (`libraries/<branch>-<yyyy-mm>/`, made by a copy of this script), and adds its folder name to the test's arguments. No fixture is ever removed. See docs/compatibility.md.
