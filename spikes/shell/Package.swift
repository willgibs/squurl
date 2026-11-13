// swift-tools-version: 6.0
// Throwaway spike: AppKit + WKWebView shell. No dependencies. See docs/spikes/shell.md.
import PackageDescription

let package = Package(
    name: "ShellSpike",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(
            name: "ShellSpike",
            path: "Sources/ShellSpike",
            swiftSettings: [.swiftLanguageMode(.v5)],
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("WebKit"),
                .linkedFramework("Quartz"),
                .linkedFramework("AVFoundation"),
                .linkedFramework("ImageIO"),
            ]
        )
    ]
)
