// swift-tools-version: 6.2
// Spike CO0: which pictures "have" a picked color, measured. Standalone, not part of the
// workspace; depends on the repo's SquurlKit by path. See docs/spikes/color-nearness.md.
import PackageDescription

let package = Package(
    name: "ColorNearness",
    platforms: [.macOS(.v26)],
    products: [.executable(name: "color-nearness", targets: ["ColorNearness"])],
    dependencies: [.package(path: "../../native")],
    targets: [
        .executableTarget(
            name: "ColorNearness",
            dependencies: [
                .product(name: "SquurlIngest", package: "native"),
                .product(name: "SquurlCore", package: "native"),
            ],
            path: "Sources/ColorNearness")
    ]
)
