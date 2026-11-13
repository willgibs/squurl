// swift-tools-version: 6.0
// Spike package: the generated SquurlAPI target plus a round-trip harness. Swift 6 language mode.
import PackageDescription

let package = Package(
    name: "SquurlAPISpike",
    platforms: [.macOS(.v15)],
    products: [.library(name: "SquurlAPI", targets: ["SquurlAPI"])],
    targets: [
        .target(name: "SquurlAPI"),
        .executableTarget(name: "RoundTrip", dependencies: ["SquurlAPI"]),
    ]
)
