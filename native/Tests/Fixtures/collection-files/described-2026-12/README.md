# The first collection file that says what its pictures show

`Smart ring.squurl` is the collection of `../first-2026-12` as the build that first put descriptions into such a file wrote it in December 2026, in format 2, with `reads` 1: a build that knows format 1 alone opens it too, and passes them over. `KeptCollectionFileTests` holds what is in an empty library after it was added against `expected.json`, as for the first.

What it has beside the first: a description by the sender on one picture, and one by an agent, with its name and its language, on another. The pictures are made by the test that wrote it; nothing is downloaded.

```sh
SQUURL_KEPT_OUT=<folder> swift test --package-path native --filter oneIsWritten
```

Once a build that writes it has been released, it is never written again (docs/compatibility.md).
