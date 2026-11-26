# Native host (core lane), 2026-11-26

- `sendNativeMessage` takes only the host's first message, so the host must never send anything unasked (an unasked `status` would read as the answer to a save).
- `SocketClient.notices` finishes when the connection ends; watching it is how a long-lived client learns of a drop before its next request.
- The test target imports the executable with `@testable import SquurlNativeHost`; that works because the entry point is `@main` in `Main.swift`, not a top-level `main.swift`.
- `UTType(mimeType: "image/jpeg")` gives `jpeg`, not `jpg`: spool payloads from JPEG data are `N.jpeg`.
- Release helpers are built with `swift build -c release`, so `#if DEBUG` code (the development extension id, `SQUURL_SOCKET`) is absent from `just build`'s app.
