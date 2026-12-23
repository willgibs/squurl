# A library with PDFs from before their pages were read

`Fixture.squurllibrary` holds what `pdfs-2026-12` holds, written in December 2026 by the last build that knew only the first page of a PDF (its last migration is `v17_link_pictures`), with `formatVersion` 1. `FixtureLibraryTests` checks it as it checks every other, and `OlderPDFTests` (native/Tests/SquurlIngestTests) that its PDFs get their pages without anyone doing anything: the first two are read, and the one behind a password, which that build marked as failed, is known to be locked once a person opens it.

It was made by the script in `pdfs-2026-12`, with `SQUURL_BIN` naming that build's `squurl` and `pdfs-unread-2026-12` as its argument. That build is gone; do not make it again.
