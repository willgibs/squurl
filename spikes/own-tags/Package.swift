// swift-tools-version: 6.2
// Spike OT0: the tags this Mac would suggest, measured. Standalone, not part of the workspace;
// depends on the repo's SquurlKit by path. See docs/spikes/own-tags.md.
import PackageDescription

let package = Package(
    name: "OwnTags",
    platforms: [.macOS(.v26)],
    products: [.executable(name: "own-tags", targets: ["OwnTags"])],
    dependencies: [.package(path: "../../native")],
    targets: [
        .executableTarget(
            name: "OwnTags",
            dependencies: [.product(name: "SquurlIntelligence", package: "native")],
            path: "Sources/OwnTags")
    ]
)
