import Foundation
import ImageIO
import SquurlModels
import Testing
import UniformTypeIdentifiers

@testable import SquurlCore
@testable import SquurlIngest
@testable import SquurlStore

/// A collection that is saved as one file: what goes along, what stays, and that the file is whole.
@Suite struct CollectionFileWriterTests {
    typealias Given = FolderMovesTests
    let h: Harness
    let app: Session

    init() async throws {
        h = try Harness()
        app = try await h.session()
    }

    func collection(_ name: String, in parent: String? = nil) async throws -> String {
        var params: [String: Any] = ["name": name]
        if let parent { params["parentId"] = parent }
        let made = try await app.send("collections.create", params)
        return try #require((made.result["collection"] as? [String: Any])?["id"] as? String)
    }

    @discardableResult
    func add(_ inputs: [[String: Any]], to collection: String) async throws -> [String] {
        let reply = try await app.send(
            "items.add", ["inputs": inputs, "collectionId": collection])
        let ids = (reply.result["outcomes"] as? [[String: Any]])?.compactMap { $0["id"] as? String }
        try #require(ids?.count == inputs.count, "\(reply.json)")
        return ids ?? []
    }

    func file(_ name: String, _ bytes: Data) throws -> String {
        let url = h.dir.url.appending(path: name)
        try bytes.write(to: url)
        return url.path
    }

    func save(_ id: String, _ more: [String: Any] = [:], as name: String = "Out") async throws
        -> Reply
    {
        let path = h.dir.url.appending(path: "\(name).squurl").path
        return try await app.send(
            "collections.saveFile", ["id": id, "path": path].merging(more) { _, new in new })
    }

    func opened(_ name: String = "Out") throws -> CollectionFileReader {
        try CollectionFileReader(h.dir.url.appending(path: "\(name).squurl").path)
    }

    static func leftOut(_ reply: Reply) -> [String: Int] {
        reply.result["leftOut"] as? [String: Int] ?? [:]
    }

    // MARK: The file

    @Test func anyoneCanOpenItAsAZIP() async throws {
        let ring = try await collection("Smart ring: v2/3")
        try await add(
            [
                [
                    "kind": "file", "path": try file("IMG 1.gif", Given.picture(1)),
                    "title": "../../etc/passwd",
                ],
                ["kind": "file", "path": try file("Größe.gif", Given.picture(2))],
                [
                    "kind": "file", "path": try file("c.gif", Given.picture(3)),
                    "title": String(repeating: "é\u{1F48D}", count: 200),
                ],
                ["kind": "note", "text": "Words"],
            ], to: ring)
        let reply = try await save(ring)
        #expect(reply.ok, "\(reply.json)")
        let path = h.dir.url.appending(path: "Out.squurl").path
        #expect(
            try FileManager.default.attributesOfItem(atPath: path)[.size] as? Int
                == reply.result["byteSize"] as? Int)
        // macOS's own reader of ZIP, which knows nothing of this one.
        for arguments in [["-tqq", path], ["-Z1", path]] {
            let tool = Process()
            tool.executableURL = URL(filePath: "/usr/bin/unzip")
            tool.arguments = arguments
            let pipe = Pipe()
            tool.standardOutput = pipe
            tool.standardError = pipe
            try tool.run()
            let said = String(
                decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
            tool.waitUntilExit()
            #expect(tool.terminationStatus == 0, "\(said)")
        }
        let zip = try Data(contentsOf: URL(filePath: path))
        #expect(CollectionFile.isOne(name: nil, head: zip))
        #expect(zip.dropFirst(CollectionFile.headBytes).starts(with: Data("{\"reads\":1,".utf8)))
        let handle = try FileHandle(forReadingFrom: URL(filePath: path))
        let entries = try StoredZipReader(handle.fileDescriptor, size: Int64(zip.count)).entries
        #expect(entries.first?.name == "squurl.json")
        // The newest first, and the note has none.
        #expect(entries[1].name.hasPrefix("Smart ring v2-3/002 é\u{1F48D}é"))
        #expect(entries[2].name == "Smart ring v2-3/003 Größe.gif")
        #expect(entries[3].name == "Smart ring v2-3/004 etc-passwd.gif")
        #expect(entries.allSatisfy { !$0.name.contains("..") && $0.name.utf8.count <= 512 })
        #expect(
            entries.dropFirst().allSatisfy {
                $0.name.split(separator: "/").last!.utf8.count <= 255
            })
    }

    @Test func itSaysWhatWasAskedForAndNothingElse() async throws {
        let ring = try await collection("Ring")
        let inside = try await collection("In", in: ring)
        _ = try await collection("Empty", in: ring)
        let secret = try await collection("Client who hates it", in: ring)
        let ids = try await add(
            [
                [
                    "kind": "file", "path": try file("a.gif", Given.picture(1)), "title": "A",
                    "note": "Private", "author": "Orsund",
                    "sourceUrl": "https://me:pw@example.com/a?id=7&X-Amz-Signature=abc#x",
                ],
                [
                    "kind": "file", "path": try file("b.gif", Given.picture(2)),
                    "sourceUrl": "http://192.168.1.4/pictures/b.gif",
                ],
                [
                    "kind": "file", "path": try file("hidden.gif", Given.picture(3)),
                    "title": "Hidden",
                ],
                ["kind": "file", "path": try file("gone.gif", Given.picture(4))],
                ["kind": "file", "path": try file("words.txt", Data("words".utf8))],
                ["kind": "url", "url": "https://example.com/?token=abc", "title": "Link"],
                ["kind": "note", "text": "A note", "title": "N"],
                ["kind": "file", "path": try file("trash.gif", Given.picture(5))],
            ], to: ring)
        for one in [ids[0], ids[5]] {
            try await app.send("collections.addItems", ["id": inside, "itemIds": [one]])
        }
        try await app.send("collections.addItems", ["id": secret, "itemIds": [ids[2]]])
        try await app.send("items.hide", ["ids": [ids[2]]])
        try await app.send("items.trash", ["ids": [ids[7]]])
        try await app.send("tags.add", ["itemIds": [ids[0]], "name": "brass"])
        try await app.send(
            "details.add",
            [
                "itemId": ids[0], "place": ["x": 0.25, "y": 0, "width": 0.5, "height": 1],
                "words": "Secret too",
            ])
        try await app.send(
            "collections.update", ["id": ring, "coverItemId": ids[0], "color": "#e0c02b"])
        try await app.send("collections.update", ["id": inside, "coverItemId": ids[2]])
        _ = try await h.core.store.tagItems(
            named: "suggested", [ItemID(unchecked: ids[0])], origin: .auto, confidence: 0.9)
        let gone = try #require(
            try await h.core.store.originalFileURL(for: ItemID(unchecked: ids[3])))
        try FileManager.default.removeItem(at: gone)

        let facts = try await app.send("collections.fileFacts", ["id": ring])
        #expect(facts.result["items"] as? Int == 4)
        #expect(facts.result["notes"] as? Int == 1)
        #expect(facts.result["details"] as? Int == 1)
        let left = ["hidden": 1, "missing": 1, "otherKinds": 1, "places": 0]
        #expect(Self.leftOut(facts) == left)

        let reply = try await save(ring)
        #expect(reply.result["items"] as? Int == 4)
        #expect(Self.leftOut(reply) == left)
        let whole = try Data(contentsOf: h.dir.url.appending(path: "Out.squurl"))
        for word in [
            "Private", "Secret", "Hidden", "hates", "Empty", "suggested", "192.168", "Signature",
            "me:pw", "itm_", "col_", h.dir.url.lastPathComponent, "Squurl",
        ] {
            #expect(whole.range(of: Data(word.utf8)) == nil, "\(word) went along")
        }
        let record = try opened().record
        #expect(record.collection == .init(name: "Ring", color: "#e0c02b", cover: 3))
        #expect(record.inside == [.init(name: "In")])
        #expect(record.items.count == 4)
        #expect(record.items[0].content == .note("A note") && record.items[0].title == "N")
        #expect(
            record.items[1].content == .link("https://example.com/?token=abc", picture: nil),
            "a link is the item itself, and goes whole")
        #expect(record.items[1].places == [0, 1])
        #expect(record.items[2].fileName == "b.gif" && record.items[2].source == nil)
        #expect(record.items[3].source == "https://example.com/a#x")
        #expect(record.items[3].tags == ["brass"] && record.items[3].author == "Orsund")

        let full = try await save(ring, ["notes": true, "details": true], as: "Full")
        #expect(full.ok)
        let other = try opened("Full").record.items[3]
        #expect(other.note == "Private")
        #expect(
            other.details == [
                .init(place: .init(x: 0.25, y: 0, width: 0.5, height: 1), words: "Secret too")
            ])
    }

    /// The color each picture has in the grid stands in its place on the other Mac until it is made there.
    @Test func itSaysTheColorOfEachPicture() async throws {
        try await h.core.start()
        let ring = try await collection("Ring")
        try await add(
            [
                ["kind": "file", "path": try file("a.gif", Given.picture(0x33_6699))],
                ["kind": "note", "text": "Words"],
            ], to: ring)
        #expect(await h.core.waitUntilIngestIdle())
        #expect(try await save(ring).ok)
        let items = try opened().record.items
        #expect(items.map(\.ground) == [nil, 0x33_6699])
        await h.core.stop()

        // Whatever else a stranger writes there is as if there were none.
        for color in ["336699", "#33669", "#3366999", "#33669g", "red", 5, ["#336699"]] as [Any] {
            let record: [String: Any] = [
                "name": "Ring", "items": [["kind": "file", "file": "a.gif", "color": color]],
            ]
            let zip = try MadeZip(record, [("a.gif", Given.picture(1))]).made()
            let url = h.dir.url.appending(path: "Theirs.squurl")
            try zip.write(to: url)
            #expect(try CollectionFileReader(url.path).record.items.map(\.ground) == [nil])
        }
    }

    @Test func theSameCollectionIsTheSameFile() async throws {
        let ring = try await collection("Ring")
        try await add(
            [["kind": "file", "path": try file("a.gif", Given.picture(1)), "title": "A"]], to: ring)
        #expect(try await save(ring).ok)
        #expect(try await save(ring, as: "Again").ok)
        let one = try Data(contentsOf: h.dir.url.appending(path: "Out.squurl"))
        #expect(try Data(contentsOf: h.dir.url.appending(path: "Again.squurl")) == one)
    }

    // MARK: Its place

    @Test func itIsWrittenWhereItMayBe() async throws {
        let ring = try await collection("Ring")
        #expect(try await save(ring).reason == "nothing_to_save")
        let ids = try await add(
            [["kind": "file", "path": try file("a.gif", Given.picture(1))]], to: ring)
        let inLibrary = h.core.store.package.root.appending(path: "originals/x.squurl").path
        #expect(try await save(ring, ["path": inLibrary]).reason == "inside_library")
        let link = h.dir.url.appending(path: "In").path
        try FileManager.default.createSymbolicLink(
            atPath: link, withDestinationPath: h.core.store.package.root.path)
        #expect(try await save(ring, ["path": link + "/x.squurl"]).reason == "inside_library")
        let nowhere = h.dir.url.path + "/Nowhere/x.squurl"
        #expect(try await save(ring, ["path": nowhere]).reason == "not_writable")
        for path in ["/x.zip", "/.squurl"] {
            #expect(try await save(ring, ["path": h.dir.url.path + path]).code == "INVALID")
        }

        #expect(try await save(ring).ok)
        #expect(try await save(ring).reason == "exists")
        #expect(try await save(ring, ["replace": true]).ok)
        // What is no file is not written over, and a link not followed.
        let mine = try file("mine.txt", Data("mine".utf8))
        let away = h.dir.url.appending(path: "Link.squurl").path
        try FileManager.default.createSymbolicLink(atPath: away, withDestinationPath: mine)
        #expect(try await save(ring, ["replace": true], as: "Link").reason == "exists")
        #expect(try Data(contentsOf: URL(filePath: mine)) == Data("mine".utf8))
        try FileManager.default.createDirectory(
            atPath: h.dir.url.path + "/Folder.squurl", withIntermediateDirectories: true)
        #expect(try await save(ring, ["replace": true], as: "Folder").reason == "exists")

        try await app.send("items.hide", ["ids": ids])
        #expect(try await save(ring, as: "Hidden").reason == "nothing_to_save")
        let left = try FileManager.default.contentsOfDirectory(atPath: h.dir.url.path)
        #expect(
            !left.contains { $0.hasPrefix("Hidden") || $0.hasPrefix(".") || $0.contains("whole") })
    }

    @Test func withoutRoomNothingIsWritten() async throws {
        let ring = try await collection("Ring")
        try await add([["kind": "file", "path": try file("a.gif", Given.picture(1))]], to: ring)
        var writer = try #require(
            try await CollectionFileWriter(CollectionID(unchecked: ring), in: h.core.store))
        writer.freeBytes = { _ in 5_000_000 }
        let path = h.dir.url.appending(path: "Out.squurl").path
        await #expect(throws: CoreError.self) { try await writer.save(to: path, .init()) }
        #expect(!FileManager.default.fileExists(atPath: path))
    }

    // MARK: Where a picture was taken

    /// A picture that says where it was taken, in the way of its type.
    static func located(_ type: UTType) throws -> Data {
        let made = Pictures.png(width: 40, height: 30)
        let source = try #require(CGImageSourceCreateWithData(made as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let data = NSMutableData()
        let out = try #require(
            CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil))
        let gps: [CFString: Any] = [
            kCGImagePropertyGPSLatitude: 52.5, kCGImagePropertyGPSLatitudeRef: "N",
            kCGImagePropertyGPSLongitude: 13.4, kCGImagePropertyGPSLongitudeRef: "E",
        ]
        CGImageDestinationAddImage(
            out, image,
            [
                kCGImagePropertyGPSDictionary: gps,
                kCGImagePropertyExifDictionary: [kCGImagePropertyExifLensModel: "Fifty"],
            ] as CFDictionary)
        #expect(CGImageDestinationFinalize(out))
        return data as Data
    }

    @Test func whereItWasTakenStaysHere() async throws {
        let ring = try await collection("Ring")
        try await add(
            [
                ["kind": "file", "path": try file("a.jpg", try Self.located(.jpeg))],
                ["kind": "file", "path": try file("b.png", try Self.located(.png))],
                ["kind": "file", "path": try file("c.png", Pictures.png(width: 20, height: 20))],
            ], to: ring)
        let facts = try await app.send("collections.fileFacts", ["id": ring])
        #expect(facts.result["places"] as? Int == 2)
        #expect(facts.result["items"] as? Int == 2)
        #expect(Self.leftOut(facts)["places"] == 1, "of a PNG it cannot be taken out")

        let reply = try await save(ring)
        #expect(reply.result["items"] as? Int == 2)
        #expect(Self.leftOut(reply)["places"] == 1)
        let folder = h.dir.url.appending(path: "Out")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let out = try await opened().takeOut(
            to: folder, isStopped: { false }, told: { _ in })
        #expect(out.originals.values.map(\.url.pathExtension).sorted() == ["jpg", "png"])
        for original in out.originals.values {
            #expect(await TakenPlace.look(in: original.url) == .notSaid)
        }
        let copy = try #require(out.originals.values.first { $0.url.pathExtension == "jpg" })
        let source = try #require(CGImageSourceCreateWithURL(copy.url as CFURL, nil))
        let kept = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let exif = kept?[kCGImagePropertyExifDictionary] as? [CFString: Any]
        #expect(exif?[kCGImagePropertyExifLensModel] as? String == "Fifty", "the rest stays")

        let whole = try await save(ring, ["places": true], as: "Whole")
        #expect(whole.result["items"] as? Int == 3)
        #expect(Self.leftOut(whole)["places"] == 0)
    }

    /// A camcorder writes the place where nobody here reads it: its video goes along, and that is said.
    @Test func aVideoThatCannotBeCheckedIsCounted() async throws {
        let ring = try await collection("Ring")
        let packet = [0x47] + [UInt8](repeating: 0, count: 187)
        try await add(
            [
                ["kind": "file", "path": try file("a.mts", Data(packet + packet + packet))],
                ["kind": "file", "path": try file("c.png", Pictures.png(width: 20, height: 20))],
            ], to: ring)
        let reply = try await save(ring)
        #expect(reply.result["items"] as? Int == 2)
        #expect(reply.result["unchecked"] as? Int == 1)
        #expect(Self.leftOut(reply)["places"] == 0)
        // Whoever sends the places along anyway has nothing to be told.
        let whole = try await save(ring, ["places": true], as: "Whole")
        #expect(whole.result["unchecked"] as? Int == 0)
    }
}
