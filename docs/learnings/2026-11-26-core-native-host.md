# Native host (core lane), 2026-11-26

- `sendNativeMessage` takes only the host's first message, so the host must never send anything unasked (an unasked `status` would read as the answer to a save).
- `SocketClient.notices` finishes when the connection ends; watching it is how a long-lived client learns of a drop before its next request.
- The test target imports the executable with `@testable import SquurlNativeHost`; that works because the entry point is `@main` in `Main.swift`, not a top-level `main.swift`.
- No build switch decides which extensions the host serves: release ids are compiled in, any other origin must be in `credentials/extension-origins.json`, which the app writes; a bad list means release ids only.
- `JSONSerialization` accepts a UTF-8 byte-order mark and UTF-16; check the first byte and run `JSONGuard` before it reads any file.
