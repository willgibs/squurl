import Darwin
import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlIngest
@testable import SquurlStore

/// Libraries of the app Eagle, on a real disk. They are made here, after its public description: what
/// the conformance scenarios cannot show, which is mostly what a stranger's library can do.
@Suite struct EagleLibraryTests {
    typealias Given = FolderMovesTests

    /// A library that is being made.
    struct Maker {
        let url: URL
        var path: String { url.path }

        init(_ dir: TempDir, _ name: String = "Work.library", list: Any? = nil) throws {
            url = dir.url.appending(path: name, directoryHint: .isDirectory)
            try FileManager.default.createDirectory(
                at: url.appending(path: "images"), withIntermediateDirectories: true)
            try write(list ?? ["folders": Self.folders], to: "metadata.json")
        }

        static var folders: [[String: Any]] {
            [
                [
                    "id": "F1", "name": "Posters",
                    "children": [
                        [
                            "id": "F2", "name": "Swiss",
                            "children": [["id": "F3", "name": "1950s", "children": [Any]()]],
                        ] as [String: Any]
                    ],
                ],
                ["id": "F4", "name": "Chairs"],
                [
                    "id": "F5", "name": "Private", "password": "secret",
                    "children": [["id": "F6", "name": "Within"]],
                ],
            ]
        }

        func write(_ json: Any, to file: String) throws {
            let data = try json as? Data ?? JSONSerialization.data(withJSONObject: json)
            try data.write(to: url.appending(path: file))
        }

        /// An item with its record and its files, each picture another by its number.
        @discardableResult
        func item(
            _ id: String, _ record: Any?, _ files: [String: Data] = [:]
        ) throws -> URL {
            let folder = url.appending(path: "images/\(id).info", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            if let record { try write(record, to: "images/\(id).info/metadata.json") }
            for (name, data) in files { try data.write(to: folder.appending(path: name)) }
            return folder
        }

        /// An item as most are.
        @discardableResult
        func picture(_ n: Int, _ more: [String: Any] = [:]) throws -> URL {
            let record: [String: Any] = ["id": "K\(n)", "name": "p\(n)", "ext": "gif"]
            return try item(
                "K\(n)", record.merging(more) { _, new in new }, ["p\(n).gif": Given.picture(n)])
        }
    }

    private static func bring(
        _ h: Harness, _ library: Maker, starsAsTags: Bool = false
    ) async throws -> API.Move {
        let move = try await Given.ready(h, library.url)
        _ = try await h.core.moves.start(
            move.id, starsAsTags: starsAsTags, by: h.session().caller)
        return try await Given.until(h.core.moves, move.id, [.ended])
    }

    private static func all(_ h: Harness) async throws -> [ItemRecord] {
        let rows = try await h.core.store.queryLayout(ItemFilter(), limit: 5000).rows
        return try await h.core.store.items(rows.map(\.id))
    }

    private static func undo(
        _ app: Session, _ batch: BatchID
    ) async throws -> Reply {
        try await app.send("history.undo", ["target": ["kind": "batch", "id": batch.rawValue]])
    }

    // MARK: What comes along

    @Test func itsFoldersTagsNotesAndDatesComeAlongAndNothingInItChanges() async throws {
        let h = try Harness()
        let library = try Maker(h.dir)
        let day = 1_500_000_000_000.0
        try library.picture(
            1,
            [
                "folders": ["F4", "F3", "F2"], "tags": ["Seating", "teal", "SEATING", " "],
                "annotation": "Seen in Ulm.\nTwice.", "url": " https://example.com/chair ",
                "modificationTime": day, "star": 4,
            ])
        try library.picture(2, ["modificationTime": day + 1000, "star": 1])
        try library.picture(3, ["folders": ["F1"], "modificationTime": day - 1000])
        let before = try Given.facts(library.url)
        let ready = try await Given.ready(h, library.url)
        #expect(ready.from == .eagle)
        #expect(ready.names == ["Work"])
        #expect(ready.found.folders == 4)
        #expect((ready.found.tagged, ready.found.noted) == (1, 1))
        #expect(ready.noPlace == API.MoveNoPlace(stars: 2, comments: 0, smartFolders: 0))
        #expect(try await h.core.store.counts().library == 0)

        let move = try await Self.bring(h, library)
        #expect(move.end == .done)
        #expect(move.progress.added == 3)
        #expect(try Given.facts(library.url) == before)

        let collections = try await h.core.store.collections()
        // As they stand in Eagle, last what is in no folder there.
        #expect(
            collections.filter { $0.parentID == nil }.map(\.name) == ["Posters", "Chairs", "Work"])
        #expect(
            collections.filter { $0.parentID != nil }.map(\.name) == ["Swiss", "Swiss / 1950s"])
        #expect(ready.found.collections == collections.count)
        let items = try await Self.all(h)
        #expect(items.map(\.originalName) == ["p2.gif", "p1.gif", "p3.gif"])
        let chair = try #require(items.first { $0.originalName == "p1.gif" })
        #expect(chair.title == nil)
        #expect(chair.note == "Seen in Ulm.\nTwice.")
        #expect(chair.sourceURL == "https://example.com/chair")
        #expect(chair.capturedAt == Date(timeIntervalSince1970: day / 1000))
        #expect(try await h.core.store.tagInfos().map(\.name) == ["Seating", "teal"])
        #expect(try await h.core.store.tagInfos().map(\.itemCount) == [1, 1])
    }

    @Test func whatIsHiddenThereStaysOut() async throws {
        let h = try Harness()
        let library = try Maker(h.dir)
        try library.picture(1)
        try library.picture(2, ["isDeleted": true])
        // Locked by the folder, by the one it lies in, and beside an open one.
        try library.picture(3, ["folders": ["F5"]])
        try library.picture(4, ["folders": ["F6"]])
        try library.picture(5, ["folders": ["F4", "F6"]])
        // Both: it is in the trash.
        try library.picture(6, ["folders": ["F5"], "isDeleted": true])
        let move = try await Self.bring(h, library)
        #expect(move.progress.total == 1)
        #expect((move.leftOut.trashed, move.leftOut.locked) == (2, 3))
        #expect(try await Self.all(h).map(\.originalName) == ["p1.gif"])
    }

    /// A password that is no text, a second folder of the same id, and a list Eagle may write one day.
    /// The scenario of what is hidden shows more of it, on both cores.
    @Test func aFolderDeepInsideKeepsItsNameUnlessOneAboveItIsLocked() async throws {
        let h = try Harness()
        let deep: [String: Any] = [
            "id": "A", "name": "Harbor",
            "children": [
                ["id": "Z", "name": "Zoo"],
                [
                    "id": "B", "name": "Logos",
                    "children": [
                        [
                            "id": "C", "name": "Shut", "password": "x",
                            "children": [["id": "D", "name": "In", "children": [["id": "E"]]]],
                        ] as [String: Any],
                        ["id": "F", "name": "Old", "children": [["id": "G", "name": "2019"]]],
                    ],
                ],
            ],
        ]
        let library = try Maker(h.dir, list: ["folders": [deep]])
        for (n, folder) in ["Z", "D", "E", "G", "F"].enumerated() {
            try library.picture(n + 1, ["folders": [folder]])
        }
        let ready = try await Given.ready(h, library.url)
        #expect(ready.leftOut.locked == 2)
        #expect(ready.found.collections == 4)
        let move = try await Self.bring(h, library)
        #expect(move.progress.added == 3)
        let collections = try await h.core.store.collections()
        #expect(
            collections.map(\.name) == ["Harbor", "Zoo", "Logos / Old", "Logos / Old / 2019"])
    }

    @Test func aFolderIsLockedWhateverItsPasswordLooksLike() throws {
        func locked(_ password: Any) throws -> Bool {
            let list = ["folders": [["id": "F", "name": "a", "password": password]]]
            return try #require(EagleFolders(list)).locked.contains("f")
        }
        #expect(try locked("") == false)
        #expect(try locked(NSNull()) == false)
        #expect(try locked(false) == false)
        #expect(try locked(1234) == true)
        #expect(try locked(["hash": "x"]) == true)
        #expect(try locked(" ") == true)
        for rows in [["", "x"], ["x", ""]] {
            let list = ["folders": rows.map { ["id": "F", "name": "a", "password": $0] }]
            #expect(try #require(EagleFolders(list)).locked == ["f"])
        }
        // Its id stands in a locked folder as well, and what it holds only where it is open; and round
        // in a ring.
        let twice = try #require(
            EagleFolders([
                "folders": [
                    ["id": "A", "children": [["id": "B", "children": [["id": "A"]]]]],
                    ["id": "L", "password": "x", "children": [["children": [["id": "A"]]]]],
                    ["id": "O"],
                ]
            ]))
        #expect(twice.locked == ["l", "a", "b"])
        #expect(!twice.isWhole, "a folder without an id")
        #expect(EagleFolders([:]) == nil)
        #expect(EagleFolders(["folders": "none"]) == nil)
        let odd = try #require(EagleFolders(["folders": [1, "a", [String]()]]))
        #expect(odd.byID.isEmpty && !odd.isWhole)
        #expect(odd.hides(EagleItem(["folders": ["F"]])) == .unclear)
        #expect(odd.hides(EagleItem([:])) == nil)
    }

    @Test func whatIsHiddenAfterTheCountStaysOut() async throws {
        let h = try Harness()
        let library = try Maker(h.dir)
        for n in 1...5 { try library.picture(n, ["folders": n == 4 ? ["F4"] : ["F1"]]) }
        let ready = try await Given.ready(h, library.url)
        #expect(ready.progress.total == 5)
        // Thrown away, put into a locked folder, and in one that was locked.
        try library.picture(1, ["isDeleted": true])
        try library.picture(2, ["folders": ["F1", "F6"]])
        var folders = Maker.folders
        folders[1]["password"] = "x"
        try library.write(["folders": folders], to: "metadata.json")
        _ = try await h.core.moves.start(ready.id, by: h.session().caller)
        let move = try await Given.until(h.core.moves, ready.id, [.ended])
        #expect(move.end == .done)
        #expect((move.progress.total, move.progress.done, move.progress.added) == (2, 2, 2))
        #expect((move.leftOut.trashed, move.leftOut.locked) == (1, 2))
        #expect(Set(try await Self.all(h).map(\.originalName)) == ["p3.gif", "p5.gif"])
        #expect(try await h.core.moves.files(ready.id, .failed).files.isEmpty)
        #expect(try await h.core.store.collections().map(\.name) == ["Posters"])
    }

    /// Eagle writes its list anew at every change: half of it, or none, is there for a moment.
    @Test func aListThatIsBeingWrittenIsWaitedForAndOneThatIsGoneEndsTheMove() async throws {
        let dir = try TempDir()
        let library = try Maker(dir)
        try library.picture(1, ["folders": ["F4"]])
        let path = try #require(LibraryStore.realPath(library.path))
        let walk = try #require(
            await FolderWalk.run(
                [path], into: .top, limits: .init(), isStopped: { false }, told: { _ in }))
        let list = library.url.appending(path: "metadata.json")
        let whole = try Data(contentsOf: list)
        try whole.prefix(20).write(to: list)
        var waits = 0
        let turns = walk.eagleTurns(0..<1, starsAsTags: false) {
            waits += 1
            if waits == 2 { #expect((try? whole.write(to: list)) != nil) }
        }
        #expect((turns?.turns.count, waits) == (1, 2))
        try FileManager.default.removeItem(at: list)
        waits = 0
        let none = walk.eagleTurns(0..<1, starsAsTags: false) { waits += 1 }
        #expect(none == nil)
        #expect(waits == 4, "it is read five times before it counts as gone")
    }

    @Test func aFieldOfAnotherShapeIsPassedOverAndTheItemComes() {
        let now: Int64 = 1_700_000_000_000
        let odd = EagleItem(
            [
                "name": 5, "ext": ["gif"], "size": "large", "folders": "F1", "isDeleted": "no",
                "modificationTime": "yesterday", "star": "5", "comments": "none", "tags": ["a", 1],
                "annotation": ["x"], "url": "javascript:alert(1)",
            ], now: now)
        #expect(odd.name.isEmpty && odd.ext.isEmpty && odd.size == nil && odd.folders == ["f1"])
        #expect(!odd.isDeleted && odd.date == nil && odd.stars == 0 && !odd.hasComments)
        #expect(odd.tags == ["a"] && odd.note == nil && odd.address == nil)
        func date(_ value: Double) -> Int64? {
            EagleItem(["modificationTime": value], now: now).date
        }
        #expect(date(1_600_000_000_000) == 1_600_000_000_000)
        for wrong in [0, -1, 1e300, .infinity, .nan, 1_600_000_000, Double(now) + 1] {
            #expect(date(wrong) == nil)
        }
        #expect([-1, 0, 2.5, 6, 1e30].map { EagleItem(["star": $0]).stars } == [0, 0, 0, 0, 0])
        #expect(EagleItem(["star": 1]).starTag == "1 star")
        #expect(EagleItem(["star": 5]).starTag == "5 stars")
        for wrong in ["file:///etc/passwd", "https://", "https://a b", "http:/x", "https://a\n.b"] {
            #expect(EagleItem(["url": wrong]).address == nil, "\(wrong)")
        }
        let long = EagleItem([
            "annotation": String(repeating: "é", count: 30_000) + "\u{0}",
            "tags": (0..<1000).map { "\($0)" + String(repeating: "x", count: 200) },
            "folders": (0..<1000).map(String.init),
        ])
        #expect(long.note?.unicodeScalars.count == 20_000)
        #expect(long.tags.count == EagleItem.most)
        #expect(long.tags.allSatisfy { $0.unicodeScalars.count == 100 })
        #expect(long.folders.count == 1000, "the last of them can be a locked one")
        #expect(EagleItem(["ext": String(repeating: "x", count: 21)]).ext.isEmpty)
        #expect(EagleItem(["annotation": "a\u{0}\u{7}b\r\nc\td"]).note == "ab\nc\td")
    }

    @Test func theFileOfAnItemIsToldFromWhatLiesBesideIt() {
        func file(_ record: [String: Any], _ files: [(String, Int)]) -> String? {
            EagleItem(record).file(
                among: files.map { name, size in
                    var info = stat()
                    info.st_size = off_t(size)
                    return (name, info)
                })?.name
        }
        let png: [String: Any] = ["name": "a", "ext": "png", "size": 500]
        #expect(
            file(png, [("a_thumbnail.png", 90), ("a.png", 7), ("metadata.json", 1)]) == "a.png")
        // Renamed: by its size, though a preview is called otherwise.
        #expect(file(png, [("preview.png", 90), ("b.png", 500)]) == "b.png")
        #expect(file(png, [("b_thumbnail.png", 90), ("b.png", 501)]) == "b.png")
        #expect(file(png, [("a_thumbnail.png", 90)]) == nil, "a preview is not the picture")
        #expect(file(png, [("b.png", 500), ("c.png", 500)]) == nil)
        #expect(file(["name": "a_thumbnail", "ext": "png"], [("a_thumbnail.png", 9)]) != nil)
        // An accent as a disk may keep it.
        #expect(file(["name": "caf\u{E9}", "ext": "gif"], [("cafe\u{301}.gif", 9)]) != nil)
        #expect(file(["name": "metadata", "ext": "json"], [("metadata.json", 9)]) == nil)
        #expect(
            EagleItem(["name": "caf\u{E9}", "ext": "gif"]).title(ofFile: "cafe\u{301}.gif") == nil)
        #expect(EagleItem(["name": "a/b", "ext": "gif"]).title(ofFile: "a_b.gif") == "a/b")
    }

    // MARK: What a stranger's library can do

    @Test func nothingOutsideItIsOpened() async throws {
        let h = try Harness()
        let library = try Maker(h.dir)
        try library.picture(1)
        let outside = h.dir.url.appending(path: "outside", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
        try Given.picture(50).write(to: outside.appending(path: "secret.gif"))
        try JSONSerialization.data(withJSONObject: ["name": "secret", "ext": "gif"])
            .write(to: outside.appending(path: "metadata.json"))
        func link(_ path: String, to target: URL) throws {
            try FileManager.default.createSymbolicLink(
                at: library.url.appending(path: path), withDestinationURL: target)
        }
        // By a name that is a path, one that starts at the disk's root, and one of nothing.
        for (n, name) in ["../../../outside/secret", outside.path + "/secret", "", ".."]
            .enumerated()
        {
            try library.item("N\(n)", ["name": name, "ext": "gif"])
        }
        // An item's folder, its file and its record that are links.
        try link("images/L1.info", to: outside)
        try library.item("L2", ["name": "secret", "ext": "gif"])
        try link("images/L2.info/secret.gif", to: outside.appending(path: "secret.gif"))
        try library.item("L3", nil, ["secret.gif": Given.picture(51)])
        try link("images/L3.info/metadata.json", to: outside.appending(path: "metadata.json"))
        // A pipe would wait for ever.
        let pipe = try library.item("L4", nil).appending(path: "metadata.json")
        #expect(mkfifo(pipe.path, 0o600) == 0)
        let move = try await Self.bring(h, library)
        #expect(move.progress.total == 1)
        #expect(move.leftOut.links == 1)
        #expect(move.leftOut.unreadable == 7)
        #expect(try await Self.all(h).map(\.originalName) == ["p1.gif"])

        let real = try #require(LibraryStore.realPath(library.path))
        #expect(FolderMoves.isInPlace(real + "/images/K1.info/p1.gif"))
        #expect(!FolderMoves.isInPlace(real + "/images/L2.info/secret.gif"))
        #expect(!FolderMoves.isInPlace(real + "/images/L1.info/secret.gif"))

        // The whole of it swapped for a link once it was counted.
        let again = try Maker(h.dir, "Again.library")
        try again.picture(2)
        let ready = try await Given.ready(h, again.url)
        let folder = again.url.appending(path: "images/K2.info")
        try FileManager.default.moveItem(at: folder, to: outside.appending(path: "K2.info"))
        try FileManager.default.createSymbolicLink(
            at: folder, withDestinationURL: outside.appending(path: "K2.info"))
        _ = try await h.core.moves.start(ready.id, by: h.session().caller)
        let ended = try await Given.until(h.core.moves, ready.id, [.ended])
        #expect(ended.progress.failed == 1)
        #expect(try await h.core.store.counts().library == 1)
    }

    @Test func aRecordThatCannotBeReadLeavesItsItemOut() async throws {
        let h = try Harness()
        let library = try Maker(h.dir)
        try library.picture(1)
        let picture = ["a.gif": Given.picture(60)]
        let deep = String(repeating: "[", count: 200) + String(repeating: "]", count: 200)
        let records: [Any?] = [
            nil, Data(), Data(#"{ "name": "a", "ext": "#.utf8), Data("[1]".utf8),
            Data(#"{"name":"a","ext":"gif","x":\#(deep)}"#.utf8),
            Data("\u{0}{}".utf8), #"{"name":"a","ext":"gif"}"#.data(using: .utf16),
            Data(count: EagleJSON.itemBytes + 1),
        ]
        for (n, record) in records.enumerated() { try library.item("B\(n)", record, picture) }
        // Other things that are not pictures, and what a folder of Eagle's never has.
        try library.item("F1", ["name": "Grotesk", "ext": "ttf"], ["Grotesk.ttf": Data("x".utf8)])
        try library.item(
            "F2", ["name": "Page", "ext": "url", "url": "https://example.com"],
            ["Page_thumbnail.png": Data("x".utf8)])
        try library.item("F3", ["name": "No kind"])
        try Data("x".utf8).write(to: library.url.appending(path: "images/stray.info"))
        let ready = try await Given.ready(h, library.url)
        #expect(ready.found.images == 1)
        #expect(ready.leftOut.unreadable == records.count)
        #expect(ready.leftOut.other == 3)
        #expect(ready.blocked == nil)
    }

    /// Half of a character, as a program leaves it that cuts a name by its UTF-16.
    @Test func aNameCutInTheMiddleOfACharacterKeepsNothingOut() async throws {
        let h = try Harness()
        let library = try Maker(
            h.dir, list: Data(#"{"folders":[{"id":"F","name":"Lamps \ud83d"}]}"#.utf8))
        let record =
            #"{"name":"lamp \uD83D","ext":"gif","folders":["F"],"annotation":"\ud83d\udca1 \\ud83d"}"#
        try library.item("K1", Data(record.utf8), ["lamp \u{FFFD}.gif": Given.picture(1)])
        let move = try await Self.bring(h, library)
        #expect(move.progress.added == 1)
        let item = try #require(try await Self.all(h).first)
        #expect((item.title, item.note) == (nil, "\u{1F4A1} \\ud83d"))
        #expect(try await h.core.store.collections().map(\.name) == ["Lamps \u{FFFD}"])
        for whole in [#"{"a":"\ud83d\udca1"}"#, #"{"a":"\\ud83d"}"#, #"{"a":"\"#, #"\ud8"#] {
            #expect(EagleJSON.withWholeCharacters(Data(whole.utf8)) == nil, "\(whole)")
        }
        #expect(
            EagleJSON.withWholeCharacters(Data(#"\udca1\ud83d"#.utf8))
                == Data(#"\ufffd\ufffd"#.utf8))
    }

    @Test func aListOfFoldersThatCannotBeReadKeepsAllOfItOut() async throws {
        let h = try Harness()
        let nest = String(repeating: #"[{"id":"a","children":"#, count: 40)
        let deep = #"{"folders":"# + nest + "[]" + String(repeating: "}]", count: 40) + "}"
        for (n, list) in [Data(), Data("{".utf8), Data("{}".utf8), Data(deep.utf8)].enumerated() {
            let library = try Maker(h.dir, "\(n).library", list: list)
            try library.picture(1)
            let move = try await Given.ready(h, library.url)
            #expect(move.blocked == .libraryUnreadable, "\(n)")
            #expect(move.found.images == 0)
            let app = try await h.session()
            let refused = try await app.send("moves.start", ["id": move.id.rawValue])
            #expect(refused.code == "CONFLICT" && refused.reason == "library_unreadable")
        }
        let huge = try Maker(h.dir, "huge.library")
        try huge.picture(1)
        #expect(truncate(huge.path + "/metadata.json", off_t(EagleJSON.listBytes + 1)) == 0)
        #expect(try await Given.ready(h, huge.url).blocked == .libraryUnreadable)

        // Only in iCloud, as an older macOS leaves a file: the list, a record and a picture.
        let away = try Maker(h.dir, "away.library")
        let one = try away.picture(1)
        let two = try away.picture(2)
        try away.picture(3)
        for (folder, name) in [(one, "metadata.json"), (two, "p2.gif")] {
            try FileManager.default.moveItem(
                at: folder.appending(path: name), to: folder.appending(path: ".\(name).icloud"))
        }
        let some = try await Given.ready(h, away.url)
        #expect((some.found.images, some.leftOut.cloud) == (1, 2))
        try FileManager.default.moveItem(
            atPath: away.path + "/metadata.json", toPath: away.path + "/.metadata.json.icloud")
        let none = try await Given.ready(h, away.url)
        #expect((none.blocked, none.leftOut.cloud) == (.libraryUnreadable, 1))
    }

    @Test func itComesAloneAndIsKnownInsideAFolder() async throws {
        let h = try Harness()
        let library = try Maker(h.dir, "In/Work.library")
        try library.picture(1)
        try Given.picture(2).write(to: h.dir.url.appending(path: "In/a.gif"))
        let app = try await h.session()
        for other in ["In", "In/a.gif"] {
            let refused = try await app.send(
                "moves.look", ["paths": [library.path, h.dir.url.appending(path: other).path]])
            #expect(refused.reason == "one_library")
        }
        let folder = try await Given.ready(h, h.dir.url.appending(path: "In"))
        #expect(folder.from == nil && folder.noPlace == nil)
        #expect((folder.found.images, folder.leftOut.packages) == (1, 1))
    }

    @Test func moreItemsThanAMoveBringsInAreNotListed() async throws {
        let dir = try TempDir()
        let library = try Maker(dir)
        for n in 0..<30 { try library.picture(n) }
        // As `look` gives it: with no link on the way.
        let path = try #require(LibraryStore.realPath(library.path))
        let walk = try #require(
            await FolderWalk.run(
                [path], into: .top, limits: .init(files: 20), isStopped: { false },
                told: { _ in }))
        #expect(walk.isTooMany)
        #expect(walk.files.count == 20)
        // Many tags and folders make a group of few items, so that others can write between two.
        #expect(FolderMoves.group(walk, from: 0) == 0..<20)
        for n in 0..<30 {
            try library.picture(n, ["tags": (0..<48).map { "tag \($0)" }, "folders": ["F4"]])
        }
        let heavy = try #require(
            await FolderWalk.run(
                [path], into: .top, limits: .init(), isStopped: { false }, told: { _ in }))
        #expect(FolderMoves.group(heavy, from: 0) == 0..<8)
        #expect(FolderMoves.group(heavy, from: 24) == 24..<30)
        let stopped = await FolderWalk.run(
            [path], into: .top, limits: .init(), isStopped: { true }, told: { _ in })
        #expect(stopped == nil)
    }

    /// Many tags make its groups small. The first screenful is the same number of pictures all the same,
    /// and the newest.
    @Test func theFirstScreenfulIsMadeFirstHoweverSmallItsGroupsAre() async throws {
        let h = try Harness()
        let library = try Maker(h.dir)
        for n in 0..<60 {
            try library.picture(
                n,
                [
                    "tags": (0..<48).map { "tag \($0)" },
                    "modificationTime": 1_500_000_000_000 + Double(n) * 1000,
                ])
        }
        let move = try await Self.bring(h, library)
        #expect(move.progress.added == 60)
        let watched = try await h.core.store.claimJobs(
            prefix: "ingest.", limit: 99,
            priorities: IngestPipeline.Step.firstScreen..<Int.max)
        let newest = try await h.core.store.queryLayout(ItemFilter(), limit: 48).rows.map(\.id)
        #expect(watched.count == 48)
        #expect(Set(watched.compactMap(\.itemID)) == Set(newest))
    }

    // MARK: Eagle at work in it

    @Test func whatEagleWritesAfterTheCountIsReadAsItIsThen() async throws {
        let h = try Harness()
        let library = try Maker(h.dir)
        for n in 1...3 { try library.picture(n, ["annotation": "old"]) }
        let ready = try await Given.ready(h, library.url)
        try library.picture(1, ["annotation": "new", "tags": ["late"]])
        try library.write(Data(#"{ "name": "#.utf8), to: "images/K2.info/metadata.json")
        _ = try await h.core.moves.start(ready.id, by: h.session().caller)
        let move = try await Given.until(h.core.moves, ready.id, [.ended])
        #expect((move.progress.added, move.progress.failed) == (2, 1))
        #expect(Set(try await Self.all(h).map(\.note)) == ["new", "old"])
        let failed = try await h.core.moves.files(ready.id, .failed)
        // By the names Eagle shows, not by those of its folders on the disk.
        #expect(failed.files == [API.MoveFile(name: "p2.gif", folder: "Work")])
    }

    @Test func cutShortItGoesOnWithItsWordsAndStars() async throws {
        var h = try Harness()
        let dir = h.dir
        let library = try Maker(dir)
        for n in 0..<250 { try library.picture(n, ["star": 1 + n % 5, "folders": ["F4"]]) }
        let ready = try await Given.ready(h, library.url)
        let caller = try await h.session().caller
        _ = try await h.core.moves.start(ready.id, starsAsTags: true, by: caller)
        while try await h.core.store.counts().library == 0 {
            try await Task.sleep(for: .milliseconds(1))
        }
        await h.core.moves.close()
        try #require(try await h.core.store.counts().library < 250, "it was not cut short")
        await h.core.stop()
        try await h.core.store.close()

        h = try Harness(reopening: dir)
        let cut = try #require(try await h.core.moves.list().first)
        #expect((cut.state, cut.from) == (.cutShort, .eagle))
        // What it is told now changes nothing.
        _ = try await h.core.moves.start(cut.id, starsAsTags: false, by: caller)
        let move = try await Given.until(h.core.moves, cut.id, [.ended])
        #expect((move.end, move.progress.added) == (.done, 250))
        let tags = try await h.core.store.tagInfos()
        #expect(tags.map(\.name) == ["1 star", "2 stars", "3 stars", "4 stars", "5 stars"])
        #expect(tags.map(\.itemCount) == [50, 50, 50, 50, 50])
        _ = try await h.core.store.undo(batch: move.batchId)
        #expect(try await h.core.store.tagInfos().isEmpty)
        try await h.core.store.close()
    }

    /// Its trash would come in with the rest if it were a folder like any other then.
    @Test func cutShortItDoesNotGoOnWithoutItsList() async throws {
        var h = try Harness()
        let dir = h.dir
        let library = try Maker(dir)
        for n in 0..<250 { try library.picture(n, ["folders": ["F4"]]) }
        try library.picture(900, ["isDeleted": true])
        let ready = try await Given.ready(h, library.url)
        let caller = try await h.session().caller
        _ = try await h.core.moves.start(ready.id, by: caller)
        while try await h.core.store.counts().library == 0 {
            try await Task.sleep(for: .milliseconds(1))
        }
        await h.core.moves.close()
        let before = try await h.core.store.counts().library
        try #require(before < 250, "it was not cut short")
        await h.core.stop()
        try await h.core.store.close()
        try FileManager.default.removeItem(atPath: library.path + "/metadata.json")

        h = try Harness(reopening: dir)
        let cut = try #require(try await h.core.moves.list().first)
        _ = try await h.core.moves.start(cut.id, by: caller)
        #expect(try await Given.until(h.core.moves, cut.id, [.ended]).end == .folderGone)
        #expect(try await h.core.store.counts().library == before)
        try await h.core.store.close()
    }

    // MARK: What is there already, and back again

    @Test func whatIsThereKeepsItsWordsAndGetsFoldersAndTags() async throws {
        let h = try Harness()
        let app = try await h.session()
        let library = try Maker(h.dir)
        try library.picture(
            1,
            [
                "annotation": "Eagle's", "url": "https://example.com", "tags": ["a", "b"],
                "folders": ["F4"],
            ])
        let own = h.dir.url.appending(path: "mine.gif")
        try Given.picture(1).write(to: own)
        let added = try await app.send(
            "items.add", ["inputs": [["kind": "file", "path": own.path]], "tags": ["B"]])
        #expect(added.code == nil)
        let mine = try #require(try await Self.all(h).first)
        let move = try await Self.bring(h, library)
        #expect((move.progress.added, move.progress.there) == (0, 1))
        let now = try #require(try await Self.all(h).first)
        #expect((now.id, now.note, now.sourceURL) == (mine.id, nil, nil))
        #expect(try await h.core.store.tagInfos().map(\.name) == ["a", "B"])
        #expect(try await Self.undo(app, move.batchId).code == nil)
        #expect(try await h.core.store.tagInfos().map(\.name) == ["B"])
        #expect(try await h.core.store.tagInfos().map(\.itemCount) == [1])
        #expect(try await Self.all(h).count == 1)
        #expect(try await h.core.store.collections().isEmpty)
    }

    /// Small, and large enough to go in parts.
    @Test(arguments: [40, 330])
    func anUndoTakesItsTagsButNotThoseInUse(_ count: Int) async throws {
        let h = try Harness()
        let app = try await h.session()
        let library = try Maker(h.dir)
        for n in 0..<count {
            try library.picture(n, ["tags": ["all", "of \(n % 3)", "renamed"], "folders": ["F4"]])
        }
        let own = h.dir.url.appending(path: "mine.gif")
        try Given.picture(9000).write(to: own)
        _ = try await app.send("items.add", ["inputs": [["kind": "file", "path": own.path]]])
        let mine = try #require(try await Self.all(h).first).id
        let move = try await Self.bring(h, library)
        #expect(move.progress.added == count)
        #expect(try await h.core.store.tagInfos().count == 5)

        // What somebody did to one of its items stands in the way, and is named.
        let theirs = try #require(try await Self.all(h).first { $0.id != mine }).id
        let first = try #require(try await h.core.store.tagInfos().first { $0.name == "all" })
        let taken = try await app.send(
            "tags.remove", ["id": first.id.rawValue, "itemIds": [theirs.rawValue]])
        let refused = try await Self.undo(app, move.batchId)
        #expect(refused.reason == "changed_since")
        #expect(
            (refused.error["details"] as? [String: Any])?["itemId"] as? String == theirs.rawValue)
        #expect(try await h.core.store.counts().library == count + 1)
        _ = try await app.send(
            "history.undo",
            ["target": ["kind": "activity", "id": taken.result["activityId"] as? String ?? ""]])

        // A tag of its that is somebody's by now does not.
        _ = try await app.send("tags.add", ["name": "ALL", "itemIds": [mine.rawValue]])
        let renamed = try #require(try await h.core.store.tagInfos().first { $0.name == "renamed" })
        #expect(
            try await app.send("tags.rename", ["id": renamed.id.rawValue, "name": "kept"]).code
                == nil)
        let undone = try await Self.undo(app, move.batchId)
        #expect(undone.code == nil)
        #expect(try await Self.all(h).map(\.id) == [mine])
        let tags = try await h.core.store.tagInfos()
        #expect(tags.map(\.name) == ["all", "kept"])
        #expect(tags.map(\.itemCount) == [1, 0])
        #expect(try await h.core.store.collections().isEmpty)
        #expect(try await h.core.store.moveNotes().isEmpty)
        #expect(try await Self.searchIsWhole(h))
    }

    /// What was there before has exactly the tags it had, an agent's guess among them.
    @Test(arguments: [3, 330])
    func anUndoLeavesWhatWasThereAsItWas(_ count: Int) async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent)
        let library = try Maker(h.dir)
        var mine: [String] = []
        for n in 0..<count {
            try library.picture(n, ["tags": ["old", "new"], "folders": ["F4"]])
            try Given.picture(n).write(to: h.dir.url.appending(path: "\(n).gif"))
        }
        for start in stride(from: 0, to: count, by: 50) {
            let inputs = (start..<min(count, start + 50)).map {
                ["kind": "file", "path": h.dir.url.appending(path: "\($0).gif").path]
            }
            let added = try await app.send("items.add", ["inputs": inputs])
            mine += (added.result["outcomes"] as? [[String: Any]] ?? []).compactMap {
                $0["id"] as? String
            }
        }
        let guess: [String: Any] = [
            "name": "old", "itemIds": Array(mine.prefix(2)), "confidence": 0.5,
        ]
        #expect(try await agent.send("tags.add", guess).code == nil)
        func rows() async throws -> [String] {
            try await h.core.store.pool.read { db in
                try String.fetchAll(
                    db,
                    sql: """
                        SELECT concat_ws(' ', item_id, tag_id, origin, confidence, added_at, rev)
                            FROM item_tags
                        UNION ALL SELECT concat_ws(' ', id, name, color, rev) FROM tags ORDER BY 1
                        """)
            }
        }
        let before = try await rows()
        #expect(before.count == 3)
        let move = try await Self.bring(h, library)
        #expect((move.progress.there, move.progress.added) == (count, 0))
        #expect(try await rows().count == count * 2 + 2)
        #expect(try await Self.undo(app, move.batchId).code == nil)
        #expect(try await rows() == before)
        #expect(try await h.core.store.collections().isEmpty)
        #expect(try await Self.searchIsWhole(h))
    }

    /// Between two parts a tag is taken off an item, one is given to something else and one renamed.
    @Test func tagsThatAreUsedWhileItGoesBackStay() async throws {
        let h = try Harness()
        let app = try await h.session()
        let library = try Maker(h.dir)
        for n in 0..<330 {
            try library.picture(n, ["tags": ["all", "of \(n % 3)"], "folders": ["F4"]])
        }
        let move = try await Self.bring(h, library)
        let mine = try await app.notes(["mine"])
        let moves = h.core.moves
        moves.atPart.withLock { hook in
            hook = { @Sendable part in
                guard part == 1 else { return }
                let left = try await Self.all(h).first { $0.kind == .gif }?.id.rawValue ?? ""
                let ids = Dictionary(
                    uniqueKeysWithValues: try await h.core.store.tagInfos().map {
                        ($0.name, $0.id.rawValue)
                    })
                _ = try await app.send(
                    "tags.remove", ["id": ids["all"] ?? "", "itemIds": [left]])
                _ = try await app.send("tags.add", ["name": "of 1", "itemIds": mine])
                _ = try await app.send("tags.rename", ["id": ids["of 2"] ?? "", "name": "kept"])
            }
        }
        #expect(try await Self.undo(app, move.batchId).code == nil)
        #expect(try await moves.list().first?.back?.stayed == 1)
        // The note, and the item somebody was at, in its collection and with the tag it still had.
        #expect(try await h.core.store.counts().library == 2)
        #expect(try await h.core.store.collections().map(\.itemCount) == [1])
        let tags = try await h.core.store.tagInfos()
        #expect(!tags.contains { $0.name == "all" })
        #expect(Set(tags.map(\.name)).isSuperset(of: ["of 1", "kept"]))
        #expect(tags.map(\.itemCount).reduce(0, +) == 2)
        #expect(try await Self.searchIsWhole(h))
    }

    /// The search index has a line for each item, and no other. Asked of a new connection: one that has
    /// read the index before takes what was written since for damage.
    private static func searchIsWhole(_ h: Harness) async throws -> Bool {
        let database = try DatabaseQueue(
            path: h.core.store.package.databaseURL.path, configuration: .searchWords)
        return try await database.read { db in
            let lines = try Int64.fetchAll(db, sql: "SELECT rowid FROM item_search ORDER BY 1")
            let items = try Int64.fetchAll(db, sql: "SELECT rid FROM items ORDER BY 1")
            return try lines == items
                && String.fetchAll(db, sql: "PRAGMA quick_check") == ["ok"]
        }
    }

    @Test func aSmallOneCanBeDoneAgainWithItsTags() async throws {
        let h = try Harness()
        let app = try await h.session()
        let library = try Maker(h.dir)
        try library.picture(1, ["tags": ["a"], "annotation": "words"])
        let move = try await Self.bring(h, library)
        let undone = try await Self.undo(app, move.batchId)
        let undo = try #require((undone.result["activityIds"] as? [String])?.first)
        #expect(try await h.core.store.tagInfos().isEmpty)
        let again = try await app.send(
            "history.undo", ["target": ["kind": "activity", "id": undo]])
        #expect(again.code == nil)
        #expect(try await Self.all(h).map(\.note) == ["words"])
        #expect(try await h.core.store.tagInfos().map(\.itemCount) == [1])
        #expect(try await Self.searchIsWhole(h))
        #expect(try await Self.undo(app, move.batchId).code == nil)
        #expect(try await h.core.store.tagInfos().isEmpty)
        #expect(try await Self.searchIsWhole(h))
    }

    /// An agent that tagged one of its items: its work is not taken away unasked.
    @Test func anAgentsTagOnItsItemStandsInTheWay() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent)
        let library = try Maker(h.dir)
        try library.picture(1, ["tags": ["a"]])
        let move = try await Self.bring(h, library)
        let id = try #require(try await Self.all(h).first).id
        _ = try await agent.send("tags.add", ["name": "b", "itemIds": [id.rawValue]])
        #expect(try await Self.undo(app, move.batchId).reason == "depends_on_later")
    }
}
