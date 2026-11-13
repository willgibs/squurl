# native/

SwiftPM package `SquurlKit` (Swift 6 language mode, macOS 26) plus the thin app in `App/`.

## Layout

- `Sources/SquurlModels`, `SquurlStore`, `SquurlSearch`, `SquurlIngest`, `SquurlIntelligence`, `SquurlCore`, `SquurlIPC`, `SquurlMCP`, `SquurlShell`: library targets.
- `Sources/squurl` (CLI, `mcp`, `rpc`) and `Sources/SquurlNativeHost` (Chrome bridge): executables, copied into `Squurl.app/Contents/Helpers/`.
- `Tests/<Target>Tests`: Swift Testing (`import Testing`, `@Test`, `#expect`). No XCTest.
- `App/project.yml`: XcodeGen spec. The `.xcodeproj` is generated and gitignored. Never edit it.

## Rules

- Only `SquurlShell` and the executables may import AppKit. Everything else must be able to compile for iPhone later. `just lint` enforces this.
- No third-party dependencies yet. Add one in the lane that needs it (GRDB, Sparkle, swift-argument-parser, swift-collections) and say so in your report.
- Types shared with the API are generated into `SquurlModels/Generated/`; never hand-edit them.
- Format with `swift format -i -r native/Sources native/Tests native/App/Sources`; `just lint` runs it with `--strict`.
- Swift 6 strict concurrency stays on. Fix isolation properly; do not weaken the language mode.

## Commands

- `swift build --package-path native`, `swift test --package-path native`
- `just build` builds the interface, release helpers and `Squurl.app` (in `native/.build/xcode/Build/Products/Release/`).
- The app build copies `apps/mac-ui/dist` into `Contents/Resources/ui/` and the helpers into `Contents/Helpers/`; build the UI and helpers first (`just build` orders this).

## Signing

Ad-hoc for now. See `docs/adr/0003-free-route-signing.md`.
