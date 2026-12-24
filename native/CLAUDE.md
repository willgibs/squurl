# native/

SwiftPM package `SquurlKit` (Swift 6 language mode, macOS 26) plus the thin app in `App/`.

## Layout

- `Sources/Squurl*`: library targets (`SquurlICU` is a small C target over the system ICU).
- `Sources/SquurlPDF` is the only code that opens a PDF. It runs in a process of its own, which is `squurl` started by Squurl (docs/adr/0015); nothing but `squurl` links it (`scripts/pdf-door.test.ts`).
- `Sources/SquurlShellChecks` is what `just smoke`, `just pictures` and `just bench` run inside the app, release build included. `LaunchMode` says which arguments start what, `ChecksRunner` is all the app knows of it, and `SquurlShell` never names it. What it needs of the shell is `package`.
- `Sources/squurl` (CLI, `mcp`, `rpc`) and `Sources/SquurlNativeHost` (Chrome bridge): executables, copied into `Squurl.app/Contents/Helpers/`. `squurl-bench` serves `just bench`.
- `Tests/<Target>Tests`: Swift Testing (`import Testing`, `@Test`, `#expect`), no XCTest. `Tests/Fixtures/libraries/` holds libraries made by earlier builds; a release that adds a migration adds one.
- `App/project.yml`: XcodeGen spec. The `.xcodeproj` is generated and gitignored, so edits to it are lost.
- `App/scripts/`: smoke, bench, pictures and update-test scripts.

## Rules

- Only `SquurlShell`, its checks and the executables import AppKit, so the rest can compile for iPhone later; `just lint` enforces it.
- Dependencies are GRDB, swift-argument-parser and Sparkle, pinned exactly in `Package.swift`.
- Swift 6 strict concurrency stays on: fix isolation rather than weakening the language mode.
- Format with `swift format -i -r native/Sources native/Tests native/App/Sources`.

## Commands

- `swift build --package-path native`, `swift test --package-path native` (`--filter` takes a regular expression).
- `just build` builds the interface, the release helpers and `Squurl.app`, in that order, because the app copies `apps/mac-ui/dist` and the helpers into its bundle.

## Signing

Ad-hoc for now. See `docs/adr/0003-free-route-signing.md`.
