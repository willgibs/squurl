import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlIngest
@testable import SquurlStore

/// A collection file from a stranger, read by `CollectionFileReader`: what it refuses, and what it takes
/// out of one that is right.
@Suite struct CollectionFileReaderTests {
    let dir: TempDir

    init() throws { dir = try TempDir() }

    func write(_ bytes: Data, _ name: String = "Ring.squurl") throws -> String {
        let url = dir.url.appending(path: name)
        try bytes.write(to: url)
        return url.path
    }

    /// The reason it is refused for; nil when it opens.
    func refusal(_ bytes: Data) throws -> String? {
        let path = try write(bytes)
        do {
            _ = try CollectionFileReader(path)
            return nil
        } catch {
            guard case .string(let reason)? = error.error.details?["reason"] else { return "?" }
            #expect(!error.error.message.contains(dir.url.lastPathComponent), "no path is told")
            return reason
        }
    }

    func takeOut(_ zip: MadeZip) async throws -> (CollectionFileReader.Contents, URL) {
        let file = try CollectionFileReader(try write(zip.made(), "\(UUID().uuidString).squurl"))
        let folder = dir.url.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let out = try await file.takeOut(to: folder, isStopped: { false }, told: { _ in })
        return (out, folder)
    }

    // MARK: The container

    @Test func whatIsRightOpens() throws {
        #expect(try refusal(HostileCollections.plain().made()) == nil)
        var other = HostileCollections.plain()
        // What other programs write along: a comment of an entry, extra fields, the mode of a file.
        other.entries[1].extra = Data([0x55, 0x54, 1, 0, 1])
        other.entries[1].localExtra = Data([0x55, 0x54, 2, 0, 1, 1])
        other.entries[1].comment = Data("hello".utf8)
        other.entries[1].madeBy = 3
        other.entries[1].attributes = 0o100644 << 16
        other.entries[1].flags = 0
        #expect(try refusal(other.made()) == nil)
    }

    @Test func whatIsWrongIsRefusedAndSaysWhy() throws {
        for (name, reason, bytes) in HostileCollections.refused() {
            #expect(try refusal(bytes) == reason, "\(name)")
        }
    }

    @Test func cutAnywhereItIsDamaged() throws {
        let whole = HostileCollections.plain().made()
        // Whatever is left of it; the first bytes say what it is.
        for end in stride(from: CollectionFile.headBytes, to: whole.count, by: 1) {
            #expect(try refusal(whole.prefix(end)) == "damaged", "\(end) of \(whole.count) bytes")
        }
    }

    /// No byte of the container can be changed to something that opens otherwise than it did: it is
    /// refused, or what comes out is a file less.
    @Test func aChangedByteIsRefusedOrLeavesAnOriginalOut() async throws {
        let zip = HostileCollections.plain()
        let whole = zip.made()
        for at in whole.indices {
            for bit: UInt8 in [1, 0x80] {
                var changed = whole
                changed[at] ^= bit
                guard try refusal(changed) == nil else { continue }
                let file = try CollectionFileReader(dir.url.appending(path: "Ring.squurl").path)
                let folder = dir.url.appending(path: UUID().uuidString)
                try FileManager.default.createDirectory(
                    at: folder, withIntermediateDirectories: true)
                let out = try await file.takeOut(
                    to: folder, isStopped: { false }, told: { _ in })
                for original in out.originals.values {
                    #expect(try Data(contentsOf: original.url) == HostileCollections.picture)
                }
            }
        }
    }

    @Test func aLinkAPipeAndAFolderAreNoFiles() throws {
        let path = dir.url.appending(path: "Pipe.squurl").path
        #expect(mkfifo(path, 0o600) == 0)
        #expect(throws: CoreError.self) { try CollectionFileReader(path) }
        #expect(!CollectionFileReader.isOne(path))
        let folder = dir.url.appending(path: "Folder.squurl")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        #expect(!CollectionFileReader.isOne(folder.path))
        #expect(CollectionFileReader.isOne(dir.url.path + "/Gone.squurl"))
        // One that lost its ending on the way, and one that only has it.
        #expect(CollectionFileReader.isOne(try write(HostileCollections.plain().made(), "a.zip")))
        #expect(CollectionFileReader.isOne(try write(Data("a".utf8), "a.squurl")))
        #expect(!CollectionFileReader.isOne(try write(Data("a".utf8), "a.txt")))
    }

    // MARK: What it says

    @Test func anythingMayBeOfAnotherShape() async throws {
        let turned = "\u{202E}gpj.exe\u{0}\u{200B} Ring"
        let items: [Any] = [
            [
                "kind": "file", "file": "a", "title": 7, "tags": "brass", "in": "0", "note": [1],
                "details": ["x"], "source": "javascript:alert(1)", "author": NSNull(),
            ],
            ["kind": "link", "url": "file:///etc/passwd"],
            ["kind": "link", "url": "javascript:alert(1)"],
            ["kind": "link", "url": "https://me:secret@example.com/"],
            ["kind": "link", "url": "https://example.com/", "picture": "none of them"],
            ["kind": "link"], ["kind": "note"], ["kind": "note", "text": "  \u{200B}\n "],
            ["kind": "board", "file": "b"], ["kind": 3], "a", 1, NSNull(), [],
            [
                "kind": "note", "text": "One\r\ntwo\u{7}", "title": turned,
                "in": [0, 0, -1, 9, 1.5, 1],
                "tags": ["a", 1, "", " a ", "b"],
            ],
        ]
        let (out, _) = try await takeOut(
            MadeZip(
                [
                    "name": turned, "color": "red", "cover": "a", "items": items,
                    "inside": [["name": NSNull(), "color": "#ABCDEF", "cover": 14], "x"],
                ],
                [("a", HostileCollections.picture)]))
        let record = out.record
        #expect(record.collection == .init(name: "gpj.exe Ring"))
        #expect(record.inside.map(\.name) == ["Collection", "Collection"])
        #expect(record.inside.first?.color == "#abcdef")
        #expect(record.items.count == 3)
        #expect(record.items[0].title == nil && record.items[0].source == nil)
        #expect(record.items[0].places == [0] && record.items[0].tags.isEmpty)
        #expect(record.items[1].content == .link("https://example.com/", picture: "none of them"))
        #expect(record.items[2].content == .note("One\ntwo"))
        #expect(record.items[2].title == "gpj.exe Ring")
        #expect(record.items[2].places == [0, 1])
        #expect(record.items[2].tags == ["a", "a", "b"])
        #expect(record.inside[0].cover == 2, "its place among those that are left")
        #expect(out.leftOut.other == 1)
        #expect(out.leftOut.unreadable == 11)
        #expect(out.found.bytes == HostileCollections.picture.count)
    }

    @Test func textsEndAtTheContractsLengths() async throws {
        func long(_ count: Int) -> String { String(repeating: "\u{1F48D}", count: count) }
        let detail: [String: Any] = ["x": 0, "y": 0, "width": 1, "height": 1, "words": long(3000)]
        let (out, _) = try await takeOut(
            MadeZip(
                [
                    "name": long(300),
                    "items": [
                        [
                            "kind": "file", "file": "a", "fileName": long(300), "title": long(600),
                            "author": long(300), "note": long(21_000), "sourceTitle": long(600),
                            "source": "https://example.com/" + long(5000),
                            "tags": (0..<300).map { "\($0)" + long(200) },
                            "details": Array(repeating: detail, count: 60),
                        ]
                    ],
                ], [("a", HostileCollections.picture)]))
        let item = try #require(out.record.items.first)
        #expect(out.record.collection.name.utf16.count <= 200)
        #expect(item.fileName?.unicodeScalars.count == 255)
        #expect(item.title?.unicodeScalars.count == 500)
        #expect(item.author?.unicodeScalars.count == 200)
        #expect(item.note?.unicodeScalars.count == 20_000)
        #expect(item.sourceTitle?.unicodeScalars.count == 500)
        #expect(item.source == nil)
        #expect(item.tags.count == 200 && item.tags.allSatisfy { $0.unicodeScalars.count == 100 })
        #expect(item.details.count == API.Limits.detailsMax)
        let words = item.details.reduce(0) { $0 + ($1.words?.unicodeScalars.count ?? 0) }
        #expect(words == API.Limits.detailsWordsMax)
    }

    /// One of them is on every item, and stays on the last as well.
    @Test func aFileBringsSoManyDifferentTagsAndNoMore() async throws {
        let items = (0..<40).map { n in
            ["kind": "note", "text": "\(n)", "tags": ["Same"] + (0..<30).map { "\(n)-\($0)" }]
        }
        let (out, _) = try await takeOut(MadeZip(["items": items]))
        #expect(Set(out.record.items.flatMap(\.tags)).count == SavedCollection.maxDifferentTags)
        #expect(out.record.items.last?.tags == ["Same"])
    }

    @Test func detailsHaveToPointAtThePicture() async throws {
        let sides: [[Double]] = [
            [0, 0, 1, 1], [0.5, 0.5, 0.5, 0.5], [-0.1, 0, 0.5, 0.5], [0.6, 0, 0.5, 0.5],
            [0, 0, 0, 0.5], [0, 0, 1e300, 1], [2, 2, 0.1, 0.1],
        ]
        let details =
            sides.map { ["x": $0[0], "y": $0[1], "width": $0[2], "height": $0[3]] }
            + [["x": 0, "y": 0, "width": 1, "height": 1, "page": 1e18, "at": -1]]
        let (out, _) = try await takeOut(
            MadeZip(
                ["items": [["kind": "file", "file": "a", "details": details]]],
                [("a", HostileCollections.picture)]))
        #expect(
            out.record.items.first?.details.map(\.place) == [
                .init(x: 0, y: 0, width: 1, height: 1),
                .init(x: 0.5, y: 0.5, width: 0.5, height: 0.5),
                .init(x: 0, y: 0, width: 1, height: 1),
            ])
    }

    /// Half of an emoji, as a program that cuts a text by its units leaves it.
    @Test func halfOfACharacterCostsNothingElse() throws {
        var zip = MadeZip()
        zip.entries = [
            MadeZip.Entry(
                "squurl.json",
                Data(
                    #"{"reads":1,"name":"Ring \ud83d","items":[{"kind":"note","text":"a\udc8db"}]}"#
                        .utf8))
        ]
        let file = try CollectionFileReader(try write(zip.made()))
        #expect(file.record.collection.name == "Ring \u{FFFD}")
        #expect(file.record.items.first?.content == .note("a\u{FFFD}b"))
    }

    // MARK: Its originals

    @Test func onlyWhatShowsComesOutWhateverItIsCalled() async throws {
        let script = Data("#!/bin/sh\nopen -a Calculator\n".utf8)
        let html = Data("<!doctype html><html><script>alert(1)</script></html>".utf8)
        var image = Data([0x78, 0xDA, 0x63]) + Data(repeating: 0, count: 600)
        image += Data("koly".utf8) + Data(repeating: 0, count: 508)
        let nested = HostileCollections.plain().made()
        let machine = Data([0xCF, 0xFA, 0xED, 0xFE]) + Data(repeating: 7, count: 400)
        let files: [(String, Data)] = [
            ("a.jpg", script), ("b.command", script), ("c.mov", script), ("d.svg", html),
            ("e.pdf", html), ("f.dmg", image), ("g.mp4", image), ("h.png", nested),
            ("i.squurl", nested), ("j.mkv", machine), ("k.app", machine), ("l.webloc", html),
            ("m.gif", HostileCollections.picture), ("n.command", FolderMovesTests.picture(2)),
            ("o", FolderMovesTests.picture(3)), ("p.txt", Data("<svg/>".utf8)),
            ("q.svg", Data("<svg xmlns=\"http://www.w3.org/2000/svg\"/>".utf8)),
            ("r.mov", Data([0, 0, 0, 20]) + Data("ftypqt  ".utf8) + Data(count: 100)),
            ("s.exe", Data("%PDF-1.4".utf8)), ("t.avi", Data()),
        ]
        let items = files.map { ["kind": "file", "file": $0.0] }
        let (out, folder) = try await takeOut(MadeZip(["items": items], files))
        #expect(
            out.originals.sorted { $0.key < $1.key }.map(\.value.url.pathExtension) == [
                "gif", "gif", "gif", "svg", "mov", "pdf",
            ])
        #expect(out.leftOut.other == 0)
        #expect(out.leftOut.unreadable == 14)
        #expect(out.found.images == 4 && out.found.videos == 1 && out.found.pdfs == 1)
        // Nothing else stays behind, and what is there has a name of ours and the mark.
        let there = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        #expect(Set(there) == Set(out.originals.values.map(\.url.lastPathComponent)))
        for name in there {
            let path = folder.path + "/" + name
            #expect(getxattr(path, FromElsewhere.attribute, nil, 0, 0, 0) > 0, "\(name)")
            var info = stat()
            #expect(stat(path, &info) == 0 && info.st_mode & 0o111 == 0)
        }
    }

    @Test func aDamagedOriginalStaysOutAndTheRestComes() async throws {
        var zip = MadeZip(
            [
                "cover": 2,
                "items": ["a.gif", "b.gif", "c.gif"].map { ["kind": "file", "file": $0] },
            ], (1...3).map { ("\(["a", "b", "c"][$0 - 1]).gif", FolderMovesTests.picture($0)) })
        zip.entries[2].checksum = 7
        let (out, folder) = try await takeOut(zip)
        #expect(out.leftOut.unreadable == 1)
        #expect(out.record.items.count == 2)
        #expect(out.record.collection.cover == 1)
        #expect(try Data(contentsOf: out.originals[1]!.url) == FolderMovesTests.picture(3))
        #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path).count == 2)
    }

    /// One of a few megabytes, named by every item, would fill the disk.
    @Test func anOriginalBelongsToOneItem() async throws {
        let (out, _) = try await takeOut(
            MadeZip(
                ["items": Array(repeating: ["kind": "file", "file": "a.gif"], count: 2000)],
                [("a.gif", HostileCollections.picture)]))
        #expect(out.record.items.count == 1)
        #expect(out.leftOut.unreadable == 1999)
        #expect(out.found.bytes == HostileCollections.picture.count)
        let file = try CollectionFileReader(
            try write(
                MadeZip(
                    ["items": Array(repeating: ["kind": "file", "file": "a.gif"], count: 2000)],
                    [("a.gif", HostileCollections.picture), ("b.gif", Data(count: 100_000))]
                ).made()))
        #expect(file.bytes == HostileCollections.picture.count, "nor does what no item names count")
    }

    /// What was looked at is what is used: the file is open, and another in its place is not read.
    @Test func theFileMayBeReplacedMeanwhile() async throws {
        let path = try write(HostileCollections.plain().made())
        let file = try CollectionFileReader(path)
        try FileManager.default.removeItem(atPath: path)
        try Data("another".utf8).write(to: URL(filePath: path))
        let folder = dir.url.appending(path: "Out")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let out = try await file.takeOut(to: folder, isStopped: { false }, told: { _ in })
        #expect(out.record.items.count == 1)

        // Written into, it holds something else than its checksum says.
        try HostileCollections.plain().made().write(to: URL(filePath: path))
        let other = try CollectionFileReader(path)
        let handle = try FileHandle(forWritingTo: URL(filePath: path))
        try handle.seek(toOffset: UInt64(other.record.items.count == 1 ? 190 : 0))
        try handle.write(contentsOf: Data(repeating: 9, count: 40))
        try handle.close()
        let second = dir.url.appending(path: "Out2")
        try FileManager.default.createDirectory(at: second, withIntermediateDirectories: true)
        let changed = try await other.takeOut(to: second, isStopped: { false }, told: { _ in })
        for original in changed.originals.values {
            #expect(try Data(contentsOf: original.url) == HostileCollections.picture)
        }
    }

    /// macOS asks before it runs what came from the internet, and says from where.
    @Test func theMarkOfTheFileIsKept() async throws {
        let path = try write(HostileCollections.plain().made())
        let mark = "0083;5f5e1000;Mail;"
        #expect(setxattr(path, FromElsewhere.attribute, mark, mark.utf8.count, 0, 0) == 0)
        let folder = dir.url.appending(path: "Out")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let out = try await CollectionFileReader(path).takeOut(
            to: folder, isStopped: { false }, told: { _ in })
        var bytes = [UInt8](repeating: 0, count: 100)
        let copy = try #require(out.originals[0]?.url.path)
        let count = getxattr(copy, FromElsewhere.attribute, &bytes, 100, 0, 0)
        #expect(String(decoding: bytes.prefix(max(0, count)), as: UTF8.self) == mark)
    }

    @Test func stoppedItEnds() async throws {
        let file = try CollectionFileReader(try write(HostileCollections.plain().made()))
        let folder = dir.url.appending(path: "Out")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        await #expect(throws: CollectionFileReader.Unfinished.stopped) {
            try await file.takeOut(to: folder, isStopped: { true }, told: { _ in })
        }
    }
}
