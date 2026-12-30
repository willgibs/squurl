import CoreGraphics
import Foundation
import ImageIO
import SquurlModels
import SquurlTestKit
import Testing
import UniformTypeIdentifiers

@testable import SquurlCore
@testable import SquurlIngest
@testable import SquurlStore

/// What goes along that the person was not told.
@Suite struct CollectionFileSenderTests {
    @Test(
        arguments: [
            ("https://example.com/a;jsessionid=x?id=7", "https://example.com/a?id=7"),
            ("https://example.com/a?id=7;token=x", "https://example.com/a"),
            ("https://example.com/a?private_key=x", "https://example.com/a"),
            ("https://example.com/a?authkey=x", "https://example.com/a"),
            ("https://example.com/a?pw=x", "https://example.com/a"),
            ("https://example.com/#/back?access_token=x", "https://example.com/"),
            ("https://example.com/a?monkey=y;b=2", "https://example.com/a?monkey=y;b=2"),
            ("https://example.com/a;v=2/b", "https://example.com/a;v=2/b"),
            ("http://mac.tail1234.ts.net/a", nil), ("http://nas.localdomain/a", nil),
            ("http://nas%2Elocal/a", nil), ("http://NAS.LOCAL/a", nil),
        ] as [(String, String?)])
    func aSourceLeavesItsKeysHere(_ address: String, _ sent: String?) {
        #expect(SentAddress.source(address) == sent, "\(address)")
    }

    @Test func aLinkNeverGoesWithItsPassword() {
        for address in [
            "https://me:pw@example.com/", "https://me:pw@exa mple.com/",
            "https://me:pw@[::1%25en0]/",
            "https://me:pw@exa%20mple.com/", "https://me:pw@example.com:99999/", "https://me:pw@/a",
        ] {
            let sent = SentAddress.link(address)
            #expect(sent.map { !$0.contains("pw") } ?? !HTTPURL.isValid(address), "\(address)")
        }
    }

    /// An address on the local network stays here, and so does what the page there was called. What a file
    /// was called stays here once it has a title.
    @Test func whatStaysIsNotNamedElsewhere() async throws {
        let h = try Harness()
        let app = try await h.session()
        let ring = try await h.core.store.createCollection(named: "Ring", parent: nil, color: nil).0
        var inputs: [[String: Any]] = []
        for (n, more) in [
            ["sourceUrl": "http://wiki.corp/a", "sourceTitle": "Plans for spring"],
            ["sourceUrl": "https://example.com/a", "sourceTitle": "A page", "title": "Named"],
            ["sourceTitle": "Only a title"],
        ].enumerated() {
            let file = h.dir.url.appending(path: "client \(n).gif")
            try FolderMovesTests.picture(n + 1).write(to: file)
            inputs.append(
                (["kind": "file", "path": file.path] as [String: Any]).merging(more) { a, _ in a })
        }
        let added = try await app.send(
            "items.add", ["inputs": inputs, "collectionId": ring.rawValue])
        try #require(added.ok, "\(added.error)")
        let path = h.dir.url.appending(path: "Out.squurl").path
        #expect(try await app.send("collections.saveFile", ["id": ring.rawValue, "path": path]).ok)
        let items = try CollectionFileReader(path).record.items
        #expect(items.map(\.sourceTitle) == ["Only a title", "A page", nil])
        #expect(items.map(\.fileName) == ["client 2.gif", nil, "client 0.gif"])
    }

    /// A picture can hold a second one behind it, as some cameras write a small copy: that says as much.
    @Test func whatLiesBehindAPictureIsLookedAtToo() async throws {
        let dir = try TempDir()
        let plain = try Self.jpeg(located: false)
        let located = try Self.jpeg(located: true)
        for (name, bytes, isSaid) in [
            ("plain", plain, false), ("two", plain + plain, false),
            ("behind", plain + located, true),
            ("both", located + located, true),
        ] {
            let url = dir.url.appending(path: "\(name).jpg")
            try bytes.write(to: url)
            #expect(await (TakenPlace.look(in: url) == .said) == isSaid, "\(name)")
            let copy = dir.url.appending(path: "\(name) copy.jpg")
            let removed = await TakenPlace.remove(from: url, to: copy)
            let sent = removed ? try Data(contentsOf: copy) : Data()
            #expect(!Self.holdsPlace(sent), "\(name)")
        }
    }

    static func jpeg(located: Bool) throws -> Data {
        let source = try #require(
            CGImageSourceCreateWithData(Pictures.png(width: 40, height: 30) as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let data = NSMutableData()
        let out = try #require(
            CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil))
        let gps: [CFString: Any] = [
            kCGImagePropertyGPSLatitude: 52.5, kCGImagePropertyGPSLatitudeRef: "N",
            kCGImagePropertyGPSLongitude: 13.4, kCGImagePropertyGPSLongitudeRef: "E",
        ]
        CGImageDestinationAddImage(
            out, image,
            (located ? [kCGImagePropertyGPSDictionary: gps] : [:]) as CFDictionary)
        #expect(CGImageDestinationFinalize(out))
        return data as Data
    }

    /// Whether any JPEG that begins in the bytes says a place.
    static func holdsPlace(_ data: Data) -> Bool {
        var from = data.startIndex
        while let at = data.range(of: Data([0xFF, 0xD8, 0xFF]), in: from..<data.endIndex) {
            if let source = CGImageSourceCreateWithData(
                Data(data[at.lowerBound...]) as CFData, nil),
                let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                let gps = facts[kCGImagePropertyGPSDictionary] as? [CFString: Any],
                gps[kCGImagePropertyGPSLatitude] != nil
            {
                return true
            }
            from = at.upperBound
        }
        return false
    }
}
