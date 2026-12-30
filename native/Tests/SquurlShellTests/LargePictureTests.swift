import CoreGraphics
import Foundation
import ImageIO
import SquurlCore
import SquurlIngest
import SquurlModels
import SquurlTestKit
import Testing
import UniformTypeIdentifiers

@testable import SquurlShell

/// A picture that would take too much memory is handed on as any file is, and to no view of Squurl's.
@Suite struct LargePictureTests {
    /// Black, one byte a pixel: a large one is a small file.
    private static func write(_ side: Int, inPasses: Bool, to url: URL) throws {
        let context = try #require(
            CGContext(
                data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side,
                space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue))
        let picture = try #require(context.makeImage())
        let file = try #require(
            CGImageDestinationCreateWithURL(
                url as CFURL, UTType.png.identifier as CFString, 1, nil))
        let written: [CFString: Any] = [
            kCGImagePropertyPNGDictionary: [kCGImagePropertyPNGInterlaceType: inPasses ? 1 : 0]
        ]
        CGImageDestinationAddImage(file, picture, written as CFDictionary)
        try #require(CGImageDestinationFinalize(file))
    }

    @Test func itIsHandedOnAndNeverShown() async throws {
        let folder = FileManager.default.temporaryDirectory
            .appending(path: "squurl-large-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let host = try await LibraryHost.open(at: folder.appending(path: "Library.squurl"))
        // As many pixels each; the first is read a row at a time, the last is small.
        for (name, side, inPasses, isShown) in [
            ("plain.png", 8100, false, true), ("passes.png", 8100, true, false),
            ("small.png", 90, true, true),
        ] {
            let file = folder.appending(path: name)
            try Self.write(side, inPasses: inPasses, to: file)
            let id = try await host.store.addItem(fromFile: file).itemID
            let ref = MediaRef(id: id.rawValue, variant: "original")
            #expect(await host.mediaResolver.stored(ref) != nil, "\(name)")
            #expect((await host.mediaResolver.resolve(ref) != nil) == isShown, "\(name)")
        }
        await host.close()
    }

    @Test func whatIsNoPictureIsNotTooLarge() async throws {
        let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID()).png")
        defer { try? FileManager.default.removeItem(at: file) }
        try Data("no picture".utf8).write(to: file)
        #expect(await MediaProbe.isTooLargeToShow(file) == false)
        #expect(await MediaProbe.isTooLargeToShow(URL(filePath: "/nonexistent.png")) == false)
    }
}
