// swift-tools-version: 6.2
// Spike UP0: one whole Sparkle 2 update, from 0.0.1 to 0.0.2, on a self-signed identity.
// Standalone, not part of the workspace. See docs/spikes/updates-and-signing.md.
import PackageDescription

let package = Package(
    name: "UpdateCycle",
    platforms: [.macOS(.v14)],
    dependencies: [.package(url: "https://github.com/sparkle-project/Sparkle", exact: "2.10.1")],
    targets: [
        .executableTarget(
            name: "UpdateSpike",
            dependencies: [.product(name: "Sparkle", package: "Sparkle")],
            path: "Sources/UpdateSpike",
            linkerSettings: [.unsafeFlags(["-Xlinker", "-rpath", "-Xlinker", "@executable_path/../Frameworks"])]),
        .executableTarget(name: "SpikeKeygen", path: "Sources/SpikeKeygen"),
    ]
)
