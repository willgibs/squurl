// swift-tools-version: 6.2
import PackageDescription

// Only SquurlShell, its checks and the executables may import AppKit; `just lint` enforces it.
// A target names every module of ours that it imports, also one that comes along with another:
// the build only knows by that name to build its files again when the module changes
// (scripts/native-imports.test.ts).
let package = Package(
    name: "SquurlKit",
    platforms: [.macOS(.v26)],
    products: [
        .library(name: "SquurlModels", targets: ["SquurlModels"]),
        .library(name: "SquurlStore", targets: ["SquurlStore"]),
        .library(name: "SquurlIngest", targets: ["SquurlIngest"]),
        .library(name: "SquurlIntelligence", targets: ["SquurlIntelligence"]),
        .library(name: "SquurlSpool", targets: ["SquurlSpool"]),
        .library(name: "SquurlCore", targets: ["SquurlCore"]),
        .library(name: "SquurlIPC", targets: ["SquurlIPC"]),
        .library(name: "SquurlMCP", targets: ["SquurlMCP"]),
        .library(name: "SquurlLink", targets: ["SquurlLink"]),
        .library(name: "SquurlService", targets: ["SquurlService"]),
        .library(name: "SquurlShell", targets: ["SquurlShell"]),
        .library(name: "SquurlShellChecks", targets: ["SquurlShellChecks"]),
        .executable(name: "squurl", targets: ["squurl"]),
        .executable(name: "SquurlNativeHost", targets: ["SquurlNativeHost"]),
        .executable(name: "squurl-bench", targets: ["squurl-bench"]),
    ],
    dependencies: [
        // SQLite toolkit. MIT. Pinned exactly; bump deliberately.
        .package(url: "https://github.com/groue/GRDB.swift", exact: "7.12.0"),
        // Command-line parsing for the `squurl` executable. Apache-2.0. Pinned exactly.
        .package(url: "https://github.com/apple/swift-argument-parser", exact: "1.8.2"),
        // The update check and install (the app's one automatic network call). MIT, with
        // zlib-, BSD- and MIT-style notices for code it carries. Pinned exactly.
        .package(url: "https://github.com/sparkle-project/Sparkle", exact: "2.10.1"),
    ],
    targets: [
        .target(name: "SquurlModels", dependencies: []),
        .testTarget(name: "SquurlModelsTests", dependencies: ["SquurlModels"]),
        .target(
            name: "SquurlStore",
            dependencies: [
                "SquurlModels", "SquurlICU", .product(name: "GRDB", package: "GRDB.swift"),
            ]),
        .testTarget(
            name: "SquurlStoreTests",
            dependencies: [
                "SquurlStore", "SquurlModels", "SquurlTestKit",
                .product(name: "GRDB", package: "GRDB.swift"),
            ]),
        .target(name: "SquurlIngest", dependencies: ["SquurlModels", "SquurlStore"]),
        .testTarget(
            name: "SquurlIngestTests",
            dependencies: [
                "SquurlIngest", "SquurlStore", "SquurlModels", "SquurlTestKit",
                .product(name: "GRDB", package: "GRDB.swift"),
            ]),
        // What the tests of the store and of what stands on it set up, in few words.
        .target(
            name: "SquurlTestKit", dependencies: ["SquurlStore", "SquurlModels"],
            path: "Tests/SquurlTestKit"),
        // The helpers that read PDFs and draw SVGs, in processes of their own (docs/adr/0015, 0016).
        // `squurl` alone names them, so nothing that runs in the app can open one
        // (scripts/pdf-door.test.ts).
        .target(name: "SquurlPDF", dependencies: ["SquurlIngest", "SquurlStore"]),
        .target(name: "SquurlIntelligence", dependencies: ["SquurlModels"]),
        .testTarget(name: "SquurlIntelligenceTests", dependencies: ["SquurlIntelligence"]),
        // The Inbox spool: no core, no database, so the native host can write entries.
        .target(name: "SquurlSpool", dependencies: ["SquurlModels"]),
        .testTarget(name: "SquurlSpoolTests", dependencies: ["SquurlSpool", "SquurlModels"]),
        .target(
            name: "SquurlCore",
            dependencies: [
                "SquurlModels", "SquurlStore", "SquurlIngest", "SquurlIntelligence",
                "SquurlSpool", "SquurlICU",
                .product(name: "GRDB", package: "GRDB.swift"),
            ]),
        // `HTTPHost` reads UTS 46 from the system's ICU through its public C header, and the
        // search index's tokenizer (registered with the system's SQLite, the one GRDB links)
        // reads characters there, composes them with the same ICU (`unorm2.h` is not in the SDK,
        // so `SquurlWords.c` declares the two functions it calls), reads full-width forms with
        // CoreFoundation, and has CoreFoundation take apart (form D) the letters of the five
        // scripts whose marks the search ignores (all ship with macOS; no new dependency).
        .target(
            name: "SquurlICU",
            linkerSettings: [
                .linkedLibrary("icucore"), .linkedLibrary("sqlite3"),
                .linkedFramework("CoreFoundation"),
            ]),
        .testTarget(
            name: "SquurlCoreTests",
            dependencies: [
                "SquurlCore", "SquurlStore", "SquurlModels", "SquurlIngest", "SquurlIntelligence",
                "SquurlSpool", "SquurlTestKit", .product(name: "GRDB", package: "GRDB.swift"),
            ]),
        .target(name: "SquurlIPC", dependencies: ["SquurlModels"]),
        .testTarget(name: "SquurlIPCTests", dependencies: ["SquurlIPC", "SquurlModels"]),
        .target(name: "SquurlMCP", dependencies: ["SquurlModels", "SquurlIPC"]),
        .testTarget(
            name: "SquurlMCPTests",
            dependencies: [
                "SquurlMCP", "SquurlIPC", "SquurlCore", "SquurlStore", "SquurlIngest",
                "SquurlModels", "SquurlTestKit",
            ]),
        // The client end of the app's socket as a `CoreLink`, for `squurl mcp` and the CLI.
        .target(name: "SquurlLink", dependencies: ["SquurlIPC", "SquurlMCP", "SquurlModels"]),
        .testTarget(
            name: "SquurlLinkTests",
            dependencies: [
                "SquurlLink", "SquurlIPC", "SquurlMCP", "SquurlModels", "squurl", "SquurlCore",
                "SquurlService", "SquurlStore",
            ]),
        // The app-level service over one library, for the app and for `squurl rpc --service`,
        // which the conformance scenarios play against.
        .target(
            name: "SquurlService",
            dependencies: [
                "SquurlCore", "SquurlIPC", "SquurlModels", "SquurlSpool", "SquurlStore",
            ]),
        .testTarget(
            name: "SquurlServiceTests",
            dependencies: [
                "SquurlService", "SquurlCore", "SquurlIPC", "SquurlModels", "SquurlSpool",
                "SquurlStore", "SquurlTestKit",
            ]),
        .target(
            name: "SquurlShell",
            dependencies: [
                "SquurlCore", "SquurlIPC", "SquurlModels", "SquurlService", "SquurlStore",
                "SquurlIngest", "SquurlSpool", .product(name: "Sparkle", package: "Sparkle"),
            ],
            exclude: ["BRIDGE.md"]),
        .testTarget(
            name: "SquurlShellTests",
            dependencies: [
                "SquurlShell", "SquurlCore", "SquurlIngest", "SquurlIPC", "SquurlModels",
                "SquurlService", "SquurlStore",
                "SquurlIntelligence", "SquurlSpool",
                .product(name: "GRDB", package: "GRDB.swift"), "SquurlTestKit",
            ]),
        // The app's checks, which the release app answers too: `--smoke`, `--bench…` and, in a debug
        // build, `--pictures` and `--off-screen`. Nothing in SquurlShell knows of them.
        .target(
            name: "SquurlShellChecks",
            dependencies: [
                "SquurlShell", "SquurlCore", "SquurlIPC", "SquurlIngest", "SquurlModels",
                "SquurlService", "SquurlSpool", "SquurlStore",
            ]),
        .testTarget(
            name: "SquurlShellChecksTests", dependencies: ["SquurlShellChecks", "SquurlShell"]),
        .executableTarget(
            name: "squurl",
            dependencies: [
                "SquurlCore", "SquurlIPC", "SquurlLink", "SquurlMCP", "SquurlModels",
                "SquurlService", "SquurlStore", "SquurlIngest", "SquurlPDF",
                .product(name: "ArgumentParser", package: "swift-argument-parser"),
            ]),
        // The bench's library maker and report (`just bench`); never linked into the app.
        .target(
            name: "SquurlBench",
            dependencies: [
                "SquurlCore", "SquurlIngest", "SquurlIntelligence", "SquurlModels", "SquurlStore",
                .product(name: "GRDB", package: "GRDB.swift"),
            ]),
        .testTarget(name: "SquurlBenchTests", dependencies: ["SquurlBench"]),
        .executableTarget(name: "squurl-bench", dependencies: ["SquurlBench"]),
        .executableTarget(
            name: "SquurlNativeHost", dependencies: ["SquurlIPC", "SquurlSpool", "SquurlModels"]),
        .testTarget(
            name: "SquurlNativeHostTests",
            dependencies: ["SquurlNativeHost", "SquurlIPC", "SquurlSpool", "SquurlModels"]),
    ],
    swiftLanguageModes: [.v6]
)
