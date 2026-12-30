import Foundation
import ImageIO
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization
import Testing
import UniformTypeIdentifiers

@testable import SquurlCore

/// A link's picture through the whole core: what its bytes may be, that it is made ready and read
/// as an image's is, and that it goes when it is taken away, also in the middle of it.
@Suite(.timeLimit(.minutes(5))) struct LinkPictureCoreTests {
    static let page = "https://example.com/work"

    private func save(_ session: Session, _ picture: Data?, _ url: String = page) async throws
        -> [String: Any]
    {
        var input: [String: Any] = ["kind": "url", "url": url]
        if let picture { input["picture"] = ["base64": picture.base64EncodedString()] }
        let reply = try await session.send("items.add", ["inputs": [input]])
        return try #require((reply.result["outcomes"] as? [[String: Any]])?.first, "\(reply.json)")
    }

    private static func encoded(
        _ type: UTType, frames: Int = 1, width: Int = 300, height: Int = 200
    )
        -> Data
    {
        let source = CGImageSourceCreateWithData(
            Pictures.png(width: width, height: height, bands: [(0x2050C0, 0.6), (0xF2EEE4, 0.4)])
                as CFData, nil)!
        let image = CGImageSourceCreateImageAtIndex(source, 0, nil)!
        let data = NSMutableData()
        let to = CGImageDestinationCreateWithData(data, type.identifier as CFString, frames, nil)!
        for _ in 0..<frames { CGImageDestinationAddImage(to, image, nil) }
        CGImageDestinationFinalize(to)
        return data as Data
    }

    @Test func whatALinkCanCarryIsToldByTheBytes() async throws {
        let h = try Harness()
        let app = try await h.session()
        for (index, (bytes, expected)) in [
            (Self.encoded(.png), "added"), (Self.encoded(.jpeg), "added"),
            (Self.encoded(.gif), "unreadable"), (Self.encoded(.tiff), "unreadable"),
            (Self.encoded(.png, frames: 3), "unreadable"),
            (Self.encoded(.png, width: 4096, height: 2), "added"),
            (Self.encoded(.png, width: 4097, height: 2), "unreadable"),
            (Data("<svg xmlns='http://www.w3.org/2000/svg'/>".utf8), "unreadable"),
            (Data("%PDF-1.7".utf8), "unreadable"), (Data(), "unreadable"),
            // Its header is whole and the rest is not there: it is carried and has no previews.
            (Self.encoded(.jpeg).prefix(40), "unreadable"),
        ].enumerated() {
            let outcome = try await save(app, bytes, "https://example.com/\(index)")
            #expect(outcome["status"] as? String == "added", "\(index)")
            #expect(outcome["picture"] as? String == expected, "\(index)")
        }
        #expect(try await save(app, nil, "https://example.com/none")["picture"] == nil)
    }

    @Test func itsPictureIsMadeReadyReadAndFound() async throws {
        let analyzer = WordsAnalyzer(words: "autumn kiosk")
        let h = try Harness(
            analysis: AnalysisConfiguration(
                analyzer: analyzer, errorWait: .milliseconds(50), pauseReason: { nil }))
        try await h.core.start()
        let app = try await h.session()
        let id = try #require(try await save(app, Self.encoded(.jpeg))["id"] as? String)
        #expect(await h.core.waitUntilIngestIdle())
        #expect(try await h.waitUntilAnalysed())

        let item = try #require(
            (try await app.send("items.get", ["ids": [id]]).result["items"] as? [[String: Any]])?
                .first)
        #expect(item["kind"] as? String == "url" && item["url"] as? String == Self.page)
        #expect(item["mediaState"] as? String == "ready" || item["mediaState"] == nil)
        for variant in ["original", "thumbnail", "large"] {
            let media = try await app.send("items.media", ["ids": [id], "variant": variant])
            #expect((media.result["media"] as? [[String: Any]])?.count == 1, "\(variant)")
        }
        for filter: [String: Any] in [
            ["text": "kiosk"], ["color": 0x2050C0], ["picture": true],
        ] {
            let found = try await app.send("items.query", ["filter": filter])
            #expect((found.result["rows"] as? [[Any]])?.first?.first as? String == id, "\(filter)")
            #expect(found.result["pages"] as? [Int] == [0], "\(filter)")
        }

        // Taken away, none of it is left.
        #expect(try await app.send("items.update", ["id": id, "picture": NSNull()]).ok)
        for filter: [String: Any] in [
            ["text": "kiosk"], ["color": 0x2050C0], ["picture": true],
        ] {
            let found = try await app.send("items.query", ["filter": filter])
            #expect(found.result["total"] as? Int == 0, "\(filter)")
        }
        let media = try await app.send("items.media", ["ids": [id], "variant": "thumbnail"])
        #expect(media.result["missing"] as? [String] == [id])
        await h.core.stop()
    }

    /// The picture leaves while it is being read: what was read of it is not stored, and the one
    /// that comes next is read from the start.
    @Test func aPictureTakenAwayWhileItIsReadLeavesNothing() async throws {
        let analyzer = WordsAnalyzer(words: "first", held: true)
        let h = try Harness(
            analysis: AnalysisConfiguration(
                analyzer: analyzer, errorWait: .milliseconds(50), pauseReason: { nil }))
        try await h.core.start()
        let app = try await h.session()
        let id = try #require(try await save(app, Self.encoded(.png))["id"] as? String)
        #expect(try await analyzer.begun(1))
        #expect(try await app.send("items.update", ["id": id, "picture": NSNull()]).ok)
        #expect(try await save(app, Self.encoded(.jpeg))["picture"] as? String == "added")
        analyzer.say("second")
        #expect(await h.core.waitUntilIngestIdle())
        #expect(try await analyzer.begun(2))
        #expect(try await h.waitUntilAnalysed())
        for (word, total) in [("first", 0), ("second", 1)] {
            let found = try await app.send("items.query", ["filter": ["text": word]])
            #expect(found.result["total"] as? Int == total, "\(word)")
        }
        let locator = MediaLocator(store: h.core.store)
        let thumb = await locator.locate(ItemID(unchecked: id), .thumb256)
        #expect(thumb != nil)
        await h.core.stop()
    }

    @Test func anUndoneRemovalIsMadeReadyAgain() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let id = try #require(try await save(app, Self.encoded(.png))["id"] as? String)
        #expect(await h.core.waitUntilIngestIdle())
        let locator = MediaLocator(store: h.core.store)
        let gone = try await app.send("items.update", ["id": id, "picture": NSNull()])
        #expect(await locator.locate(ItemID(unchecked: id), .thumb256) == nil)
        let activity = try #require(gone.result["activityId"] as? String)
        #expect(
            try await app.send("history.undo", ["target": ["kind": "activity", "id": activity]]).ok)
        #expect(await h.core.waitUntilIngestIdle())
        for variant in [MediaVariant.original, .thumb256, .thumb1536] {
            #expect(await locator.locate(ItemID(unchecked: id), variant) != nil, "\(variant)")
        }
        #expect(try await h.waitUntilAnalysed())
        await h.core.stop()
    }

    /// A picture that cannot be drawn is no reason to call the link broken forever: it stays a
    /// link, and the next picture is tried on its own.
    @Test func aLinkStaysALinkWhateverLiesInItsPicture() async throws {
        let h = try Harness()
        let app = try await h.session()
        let id = try #require(try await save(app, Self.encoded(.png))["id"] as? String)
        let original = try #require(
            await MediaLocator(store: h.core.store).locate(ItemID(unchecked: id), .original))
        try Self.encoded(.gif, frames: 4).write(to: original)
        try await h.core.start()
        #expect(await h.core.waitUntilIngestIdle())
        let item = try #require(
            (try await app.send("items.get", ["ids": [id]]).result["items"] as? [[String: Any]])?
                .first)
        #expect(item["kind"] as? String == "url")
        await h.core.stop()
    }

    /// The folder cannot be written: the link is saved as a plain one, with nothing left to do.
    @Test func aRecordWhosePictureCannotBeWrittenIsAPlainLink() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let originals = h.core.store.package.root.appending(path: "originals").path
        try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: originals)
        defer {
            try? FileManager.default.setAttributes(
                [.posixPermissions: 0o755], ofItemAtPath: originals)
        }
        let input: [String: Any] = [
            "kind": "url", "url": Self.page,
            "picture": ["base64": Self.encoded(.png).base64EncodedString()],
        ]
        let reply = try await app.send(
            "sync.upsert",
            ["system": "test", "records": [["externalId": "1", "input": input]]])
        let id = try #require(
            (reply.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        #expect(await h.core.waitUntilIngestIdle())
        #expect(try await h.core.store.ingestTarget(ItemID(unchecked: id))?.state == .pending)
        #expect(try await h.core.ingest.status().failed == 0)
        await h.core.stop()
    }

    @Test func aRecordFromElsewhereBringsAPictureForTheLinkItMakes() async throws {
        let h = try Harness()
        let app = try await h.session()
        let picture = ["base64": Self.encoded(.png).base64EncodedString()]
        func upsert(_ url: String, title: String) async throws -> String? {
            let reply = try await app.send(
                "sync.upsert",
                [
                    "system": "raindrop",
                    "records": [
                        [
                            "externalId": url,
                            "input": [
                                "kind": "url", "url": url, "title": title, "picture": picture,
                            ],
                        ]
                    ],
                ])
            return (reply.result["outcomes"] as? [[String: Any]])?.first?["status"] as? String
        }
        #expect(try await upsert(Self.page, title: "One") == "created")
        var pages = try await app.send("items.query", ["filter": ["picture": true]])
        #expect(pages.result["total"] as? Int == 1)
        // Of a link that is there it updates the details, as before, and gives it no picture.
        let bare = try #require(
            try await save(app, nil, "https://example.com/bare")["id"] as? String)
        #expect(try await upsert("https://example.com/bare", title: "Two") != "created")
        pages = try await app.send("items.query", ["filter": ["picture": true]])
        #expect(pages.result["total"] as? Int == 1, "\(bare)")
        let folder = h.core.store.package.root.appending(path: "originals")
        let files = (FileManager.default.enumerator(atPath: folder.path)?.allObjects ?? [])
            .compactMap { $0 as? String }.filter { $0.hasSuffix(".png") }
        #expect(files.count == 1, "the picture nobody took is not left behind: \(files)")
    }
}

/// Reads the same words in every picture; held, it waits to be told what they are.
private final class WordsAnalyzer: PictureAnalyzing, Sendable {
    private let state: Mutex<(words: String?, begun: Int)>

    init(words: String, held: Bool = false) {
        first = words
        state = Mutex((held ? nil : words, 0))
    }

    private let first: String
    var method: String { "words/v1" }

    func say(_ words: String) { state.withLock { $0.words = words } }

    /// Waits until so many readings have begun; false after two minutes.
    func begun(_ count: Int) async throws -> Bool {
        let end = ContinuousClock.now + .seconds(120)
        while state.withLock({ $0.begun }) < count {
            guard ContinuousClock.now < end else { return false }
            try await Task.sleep(for: .milliseconds(5))
        }
        return true
    }

    func analyze(_ pictures: [URL]) async throws -> PictureOutcome {
        let turn = state.withLock { state -> Int in
            state.begun += 1
            return state.begun
        }
        while state.withLock({ $0.words }) == nil { try await Task.sleep(for: .milliseconds(5)) }
        let words = state.withLock { $0.words } ?? ""
        // The first reading began with the first picture, whatever is said since.
        return .done(
            AnalysisResult(text: turn == 1 ? first : words, textMethod: method))
    }
}
