import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// What other programs send is stored as what it is, with macOS's note of where it came from, and
/// no program is taken from them. A person's own file is taken as it is.
@Suite struct FromElsewhereTests {
    static let words = Data("only words".utf8)

    static func data(_ bytes: Data, _ mime: String, _ name: String? = nil) -> [String: Any] {
        var input: [String: Any] = [
            "kind": "data", "base64": bytes.base64EncodedString(), "mime": mime,
        ]
        input["fileName"] = name
        return input
    }

    /// The original of what was added, or the reason it was refused.
    static func add(_ session: Session, _ input: [String: Any], in harness: Harness) async throws
        -> (file: URL?, reason: String?)
    {
        let reply = try await session.send("items.add", ["inputs": [input]])
        let outcome = try #require((reply.result["outcomes"] as? [[String: Any]])?.first)
        return try await read(outcome, in: harness)
    }

    static func read(_ outcome: [String: Any], in harness: Harness) async throws
        -> (file: URL?, reason: String?)
    {
        if let error = outcome["error"] as? [String: Any] {
            #expect(error["code"] as? String == "INVALID")
            return (nil, (error["details"] as? [String: Any])?["reason"] as? String)
        }
        let id = try #require((outcome["id"] as? String).flatMap(ItemID.init))
        return (try await harness.core.store.originalFileURL(for: id), nil)
    }

    @Test(arguments: [API.ClientKind.agent, .extension, .phone, .cli])
    func noProgramIsTaken(from kind: API.ClientKind) async throws {
        let h = try Harness()
        let session = try await h.session(kind, scopes: [.read, .add])
        let inputs = [
            Self.data(Self.words, "application/octet-stream", "Chair.command"),
            Self.data(Self.words, "image/png", "Chair.terminal"),
            Self.data(Self.words, "application/octet-stream", "Chair.png.fileloc"),
            Self.data(Self.words, "application/x-apple-diskimage"),
            Self.data(Data([0xCF, 0xFA, 0xED, 0xFE]), "image/png", "Chair.png"),
        ]
        for input in inputs {
            #expect(try await Self.add(session, input, in: h).reason == "program", "\(input)")
        }
        let records = inputs.enumerated().map {
            ["externalId": "\($0)", "input": $1] as [String: Any]
        }
        let reply = try await session.send("sync.upsert", ["system": "zz", "records": records])
        for outcome in try #require(reply.result["outcomes"] as? [[String: Any]]) {
            #expect(try await Self.read(outcome, in: h).reason == "program")
        }
        #expect(try await session.send("items.query").result["total"] as? Int == 0)
    }

    @Test(arguments: [API.ClientKind.agent, .extension, .phone, .cli])
    func whatIsTakenIsCalledWhatItIsAndNoted(from kind: API.ClientKind) async throws {
        let h = try Harness()
        let session = try await h.session(kind, scopes: [.read, .add])
        for (input, ending) in [
            (Self.data(FakeFetchTransport.png, "image/png", "linear.app"), "png"),
            (Self.data(FakeFetchTransport.png + [1], "application/octet-stream", "a.html"), "png"),
            (Self.data(FakeFetchTransport.png + [2], "image/jpeg", "a.jpg"), "png"),
            (Self.data(Self.words, "text/plain", "a.txt"), "txt"),
            (Self.data(Self.words + [0x2E], "image/png", "a.png"), ""),
            (Self.data(Self.words + [0x2C], "text/html", "a.html"), ""),
            (Self.data(Data([0x50, 0x4B, 3, 4]), "application/zip", "Fonts.zip"), "zip"),
            (Self.data(Self.words + [0x3B], "application/octet-stream", "scene.c4d"), "c4d"),
        ] {
            let file = try #require(try await Self.add(session, input, in: h).file, "\(input)")
            #expect(file.pathExtension == ending, "\(input)")
            #expect(FromElsewhere.isNoted(file.path), "\(input)")
        }
    }

    /// Before ingest has looked at it, which is paused here: what its sender said that it is counts
    /// for nothing in the item, in its media, nor when the same bytes come again as something else.
    @Test func whatIsTakenIsAtOnceWhatItsBytesSay() async throws {
        let h = try Harness(pause: { .lowPower })
        let agent = try await h.session(.agent, scopes: [.read, .add])
        let png = FakeFetchTransport.png
        let unknown = "application/octet-stream"
        for (at, (input, kind, mime)) in [
            (Self.data(png, "image/jpeg", "a.jpg"), "image", "image/png"),
            (Self.data(png + [1], "video/mp4", "a.mp4"), "image", "image/png"),
            (Self.data(png + [2], "application/pdf", "a.pdf"), "image", "image/png"),
            (Self.data(png + [3], unknown, "a.png"), "image", "image/png"),
            (Self.data(Self.words, "image/png", "a.png"), "file", unknown),
            (Self.data(Self.words + [0x2E], "application/pdf"), "file", unknown),
            (Self.data(Self.words + [0x2C], "text/html", "a.txt"), "file", "text/plain"),
        ].enumerated() {
            func check(_ outcome: [String: Any]?, _ status: String) async throws {
                #expect(outcome?["status"] as? String == status, "\(input)")
                let id = try #require(outcome?["id"] as? String, "\(input)")
                let reply = try await agent.send("items.get", ["ids": [id]])
                let item = try #require((reply.result["items"] as? [[String: Any]])?.first)
                #expect(item["kind"] as? String == kind, "\(input)")
                #expect(item["mime"] as? String == mime, "\(input)")
                let shown = try await agent.send(
                    "items.media", ["ids": [id], "variant": "original"])
                let media = (shown.result["media"] as? [[String: Any]])?.first
                #expect(media?["mime"] as? String == mime, "\(input)")
            }
            // By `sync.upsert` first, and then the same bytes under another type.
            let record: [String: Any] = ["externalId": "\(at)", "input": input]
            let sent = try await agent.send(
                "sync.upsert", ["system": "zz", "records": [record]])
            try await check((sent.result["outcomes"] as? [[String: Any]])?.first, "created")
            var other = input
            other["mime"] = "image/gif"
            let again = try await agent.send("items.add", ["inputs": [other]])
            try await check((again.result["outcomes"] as? [[String: Any]])?.first, "duplicate")
        }
    }

    /// What the extension or a phone left as a file, which the core reads where it lies.
    @Test func aFileLeftInAFolderIsNoted() async throws {
        let h = try Harness()
        let root = h.dir.url.appending(path: "in", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let phone = try await h.session(
            .phone, scopes: [.add], options: SessionOptions(fileRoots: [root]))
        func left(_ name: String, _ bytes: Data) async throws -> (file: URL?, reason: String?) {
            let file = root.appending(path: name)
            try bytes.write(to: file)
            return try await Self.add(phone, ["kind": "file", "path": file.path], in: h)
        }
        let picture = try #require(try await left("a.jpg", FakeFetchTransport.png).file)
        #expect(picture.pathExtension == "png" && FromElsewhere.isNoted(picture.path))
        #expect(try await left("a.command", Self.words).reason == "program")
        // The file that was left is as it was.
        #expect(!FromElsewhere.isNoted(root.appending(path: "a.jpg").path))
    }

    @Test func aDownloadIsNotedWhoeverAskedForIt() async throws {
        let h = try Harness()
        for session in [try await h.session(), try await h.session(.agent)] {
            let file = try await Self.add(
                session,
                [
                    "kind": "url", "url": "https://\(FakeFetchTransport.host)/image.png",
                    "expect": "media",
                ],
                in: h
            ).file
            #expect(FromElsewhere.isNoted(try #require(file).path))
        }
    }

    /// Dropped, chosen or named on the command line, whatever it is.
    @Test func aPersonsOwnFileIsTakenAsItIs() async throws {
        let h = try Harness()
        for (at, kind) in [API.ClientKind.app, .cli].enumerated() {
            let session = try await h.session(kind)
            let file = h.dir.url.appending(path: "own\(at).command")
            try (Self.words + [UInt8(at)]).write(to: file)
            let input = ["kind": "file", "path": file.path]
            let stored = try #require(try await Self.add(session, input, in: h).file)
            #expect(stored.pathExtension == "command" && !FromElsewhere.isNoted(stored.path))

            // One that a browser downloaded keeps the browser's note.
            let download = h.dir.url.appending(path: "download\(at).png")
            try (FakeFetchTransport.png + [UInt8(at)]).write(to: download)
            let note = "0083;5f000000;Browser;"
            #expect(
                setxattr(download.path, FromElsewhere.attribute, note, note.utf8.count, 0, 0) == 0)
            let kept = try #require(
                try await Self.add(session, ["kind": "file", "path": download.path], in: h).file)
            #expect(FromElsewhere.isNoted(kept.path))
        }
    }

    /// An original that went missing and is sent again comes back with the note.
    @Test func whatIsPutBackIsNoted() async throws {
        let h = try Harness()
        let agent = try await h.session(.agent)
        let input = Self.data(FakeFetchTransport.png, "image/png")
        let file = try #require(try await Self.add(agent, input, in: h).file)
        try FileManager.default.removeItem(at: file)
        _ = try await agent.send("items.add", ["inputs": [input]])
        #expect(FileManager.default.fileExists(atPath: file.path))
        #expect(FromElsewhere.isNoted(file.path))
    }

    @Test func aPictureOfAPageIsNoted() async throws {
        let h = try Harness()
        let ext = try await h.session(.extension, scopes: [.add])
        let file = try await Self.add(
            ext,
            [
                "kind": "url", "url": "https://example.com/",
                "picture": ["base64": FakeFetchTransport.png.base64EncodedString()],
            ], in: h
        ).file
        #expect(FromElsewhere.isNoted(try #require(file).path))
    }
}
