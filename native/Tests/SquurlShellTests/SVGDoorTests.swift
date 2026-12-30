import Foundation
import SquurlCore
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlShell

/// No view of Squurl's is given the original of an SVG, and everything that hands a file on is.
@Suite struct SVGDoorTests {
    private static let drawing = #"<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>"#

    @Test func theOriginalOfAnSVGIsHandedOnAndNeverDrawn() async throws {
        let folder = FileManager.default.temporaryDirectory
            .appending(path: "squurl-svg-door-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let host = try await LibraryHost.open(at: folder.appending(path: "Library.squurl"))
        for name in ["logo.svg", "LOGO.SVG", "packed.svgz", "words.txt"] {
            let file = folder.appending(path: name)
            // Each its own bytes: the same twice is one save.
            try Data((Self.drawing + "<!-- \(name) -->").utf8).write(to: file)
            let id = try await host.store.addItem(fromFile: file).itemID
            let ref = MediaRef(id: id.rawValue, variant: "original")
            let opening = OpeningLibraryMediaResolver(library: .test(at: host.url) { _, _ in host })
            let panel = PanelMedia(opening)
            panel.give([id.rawValue], notAnyMore: [])
            for resolver in [host.mediaResolver, opening, panel] as [any MediaResolver] {
                #expect(
                    await resolver.stored(ref)?.pathExtension.lowercased()
                        == (name as NSString).pathExtension.lowercased(), "\(name)")
                #expect((await resolver.resolve(ref) == nil) == (name != "words.txt"), "\(name)")
            }
        }
        await host.close()
    }
}
