# The collection file the first build that writes one writes

`Smart ring.squurl` is a collection saved as one file (docs/protocols/collection-file.md) as the build that first made them wrote it in December 2026, with `reads` 1. `KeptCollectionFileTests` (native/Tests/SquurlCoreTests/CollectionFiles) opens it, adds it to an empty library and holds what is there then against `expected.json`: one line for each collection and each item.

What is in it: a collection with a color and a cover, another inside it, two pictures, one with a title, an author, a source, a note, two tags and a detail, one known only by its file's name, a link with a tag, and a note of two lines. The pictures are made by the test that wrote it; nothing is downloaded.

```sh
SQUURL_KEPT_OUT=<folder> swift test --package-path native --filter oneIsWritten
```

Once a build that writes it has been released, it is never written again: it records what that build wrote. A release that writes these files another way adds a folder of its own, and none is ever removed (docs/compatibility.md).
