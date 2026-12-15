import Foundation
import Testing

/// "Read on this Mac, with nothing sent anywhere": the module that reads pictures names nothing
/// that can reach the network. What it calls instead is Vision, which runs on the Mac.
@Suite struct OnThisMacTests {
    @Test func theReadingOfPicturesNamesNoNetworkAPI() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appending(path: "../../Sources/SquurlIntelligence").standardizedFileURL
        let files = try FileManager.default.subpathsOfDirectory(atPath: root.path)
            .filter { $0.hasSuffix(".swift") }
        #expect(files.contains("ItemAnalyzer.swift"))
        for file in files {
            let text = try String(contentsOf: root.appending(path: file), encoding: .utf8)
            for name in [
                "URLSession", "URLRequest", "NWConnection", "CFStream", "CFSocket",
                "import Network",
                "https://", "http://",
            ] {
                #expect(!text.contains(name), "\(file) names \(name)")
            }
        }
    }
}
