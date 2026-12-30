import Foundation
import ImageIO
import SquurlModels
import SquurlTestKit
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest
@testable import SquurlStore

/// Who made a picture, by its file's own words: found in every field that says it, and in no other.
@Suite struct SaidMakerTests {
    let dir: Scratch

    init() throws { dir = try Scratch() }

    private func picture(
        _ name: String, _ type: UTType = .jpeg, _ properties: [CFString: Any] = [:],
        _ metadata: CGImageMetadata? = nil
    ) throws -> URL {
        let url = dir.file(name)
        let image = Fixtures.image(width: 40, height: 30)
        let out = try #require(
            CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil))
        if let metadata {
            CGImageDestinationAddImageAndMetadata(out, image, metadata, nil)
        } else {
            CGImageDestinationAddImage(out, image, properties as CFDictionary)
        }
        try #require(CGImageDestinationFinalize(out))
        return url
    }

    private func maker(_ url: URL) async -> String? {
        await SaidMaker.read(url, limit: .seconds(300))
    }

    private static nonisolated(unsafe) let byline: [CFString: Any] = [
        kCGImagePropertyIPTCDictionary: [kCGImagePropertyIPTCByline: ["Lena Orsund"]]
    ]
    private static nonisolated(unsafe) let artist: [CFString: Any] = [
        kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFArtist: "Lena Orsund"]
    ]

    /// A picture's XMP with these creators, in their order.
    private func xmp(_ creators: [String], rights: String? = nil) throws -> CGImageMetadata {
        let items = creators.map { "<rdf:li>\($0)</rdf:li>" }.joined()
        let said = creators.isEmpty ? "" : "<dc:creator><rdf:Seq>\(items)</rdf:Seq></dc:creator>"
        let rights = rights.map {
            "<dc:rights><rdf:Alt><rdf:li xml:lang=\"x-default\">\($0)</rdf:li></rdf:Alt></dc:rights>"
        }
        let text = """
            <x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF \
            xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" \
            xmlns:dc="http://purl.org/dc/elements/1.1/">\(said)\(rights ?? "")</rdf:Description>\
            </rdf:RDF></x:xmpmeta>
            """
        return try #require(CGImageMetadataCreateFromXMPData(Data(text.utf8) as CFData))
    }

    @Test func itIsReadHoweverItIsSaid() async throws {
        for type in [UTType.jpeg, .png, .tiff, .heic] {
            let ext = type.preferredFilenameExtension ?? "x"
            for (how, said) in [("byline", Self.byline), ("artist", Self.artist)] {
                let url = try picture("\(how).\(ext)", type, said)
                #expect(await maker(url) == "Lena Orsund", "\(how) \(ext)")
            }
            let url = try picture("xmp.\(ext)", type, [:], try xmp(["Lena Orsund"]))
            #expect(await maker(url) == "Lena Orsund", "xmp \(ext)")
        }
        let png = try picture(
            "author.png", .png,
            [kCGImagePropertyPNGDictionary: [kCGImagePropertyPNGAuthor: "Lena Orsund"]])
        #expect(await maker(png) == "Lena Orsund")
    }

    @Test func severalAreAllNamed() async throws {
        let list = try picture(
            "list.jpg", .jpeg, [:], try xmp(["Lena Orsund", "Studio Quarterdeck"]))
        #expect(await maker(list) == "Lena Orsund, Studio Quarterdeck")
        let one = try picture(
            "one.jpg", .jpeg,
            [
                kCGImagePropertyTIFFDictionary: [
                    kCGImagePropertyTIFFArtist: "Lena Orsund; Studio Quarterdeck"
                ]
            ])
        #expect(await maker(one) == "Lena Orsund, Studio Quarterdeck")
    }

    /// Who owns the camera, holds the rights, wrote the caption or sold the picture did not make it.
    @Test func nobodyElseIsTakenForThem() async throws {
        let others: [CFString: Any] = [
            kCGImagePropertyTIFFDictionary: [
                kCGImagePropertyTIFFCopyright: "Somebody Else",
                kCGImagePropertyTIFFModel: "Camera One",
                kCGImagePropertyTIFFSoftware: "Darkroom",
            ],
            kCGImagePropertyExifDictionary: [
                kCGImagePropertyExifCameraOwnerName: "Somebody Else"
            ],
            kCGImagePropertyIPTCDictionary: [
                kCGImagePropertyIPTCCredit: "An Agency", kCGImagePropertyIPTCSource: "An Archive",
                kCGImagePropertyIPTCWriterEditor: "A Writer",
                kCGImagePropertyIPTCCopyrightNotice: "Somebody Else",
            ],
        ]
        #expect(await maker(try picture("others.jpg", .jpeg, others)) == nil)
        #expect(
            await maker(try picture("rights.jpg", .jpeg, [:], try xmp([], rights: "Else"))) == nil)
        let both = others.merging(Self.byline) { a, b in
            (a as? [CFString: Any] ?? [:]).merging(b as? [CFString: Any] ?? [:]) { _, new in new }
        }
        #expect(await maker(try picture("both.jpg", .jpeg, both)) == "Lena Orsund")
        #expect(await maker(try picture("plain.jpg")) == nil)
    }

    @Test func aFieldThatNamesNobodyLeavesTheNext() async throws {
        let url = try picture(
            "next.jpg", .jpeg,
            [
                kCGImagePropertyIPTCDictionary: [kCGImagePropertyIPTCByline: ["Unknown"]],
                kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFArtist: "Lena Orsund"],
            ])
        #expect(await maker(url) == "Lena Orsund")
    }

    @Test func whatIsNoPictureNamesNobody() async throws {
        let text = dir.file("words.jpg")
        try Data("by Lena Orsund".utf8).write(to: text)
        #expect(await maker(text) == nil)
        #expect(await maker(dir.file("gone.jpg")) == nil)
    }

    @Test func namesAreReadByTheOneRule() throws {
        struct Table: Decodable {
            struct Pair: Decodable {
                var said: [String]
                var name: String?
                init(from decoder: any Decoder) throws {
                    var list = try decoder.unkeyedContainer()
                    said = try list.decode([String].self)
                    name = try list.decodeIfPresent(String.self)
                }
            }
            var names: [Pair]
        }
        let file = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../../packages/api/conformance/maker-names.json").standardized
        let table = try JSONDecoder().decode(Table.self, from: Data(contentsOf: file))
        #expect(table.names.count > 20)
        for pair in table.names {
            #expect(SaidMaker.name(of: pair.said) == pair.name, "\(pair.said)")
        }
    }

    /// Read once, while the file is saved: a name that was given stays, and one that the person takes away
    /// does not come back when the file is looked at again.
    @Test func itIsKeptAsTheFileIsSaved() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let measure = h.worker.measure
        let options = ItemDetails(author: "Somebody Else")
        func saved(_ url: URL, _ options: ItemDetails = ItemDetails()) async throws -> ItemID {
            try await h.store.addItem(fromFile: url, options: options, measure: measure).itemID
        }
        let said = try await saved(try picture("said.jpg", .jpeg, Self.byline))
        #expect(try await h.store.items([said]).first?.author == "Lena Orsund")
        let given = try await saved(try picture("given.png", .png, Self.artist), options)
        #expect(try await h.store.items([given]).first?.author == "Somebody Else")
        _ = try await h.store.updateItemDetails(said, ItemDetailsPatch(author: .set(nil)))
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        #expect(try await h.store.items([said]).first?.author == nil)
    }

    @Test func aMoveAsksForItWhereNothingElseSaysIt() async throws {
        let h = try Harness()
        defer { Task { await h.finish() } }
        let url = try picture("moved.jpg", .jpeg, Self.byline)
        #expect(await h.worker.measureAhead(makers: true)(url)?.author == "Lena Orsund")
        #expect(
            await h.worker.measureAhead(makers: false)(url) == MediaHeader(width: 40, height: 30))
    }
}
