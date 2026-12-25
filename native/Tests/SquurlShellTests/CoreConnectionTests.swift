import Foundation
import SquurlStore
import Testing

@testable import SquurlShell

/// A library in a fresh temporary folder, closed and removed by the caller.
func temporaryLibrary() async throws -> (LibraryHost, URL) {
    let folder = FileManager.default.temporaryDirectory.appending(
        path: "squurl-shell-test-\(UUID().uuidString)", directoryHint: .isDirectory)
    // Parent folders are created on first open, like ~/Pictures/Squurl.
    let url = folder.appending(path: "nested/Test.squurllibrary", directoryHint: .isDirectory)
    return (try await LibraryHost.open(at: url), folder)
}

func json(_ text: String) throws -> [String: Any] {
    try #require(try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])
}

@Suite(.serialized) struct CoreConnectionTests {
    @Test func envelopesPassThroughAndEventsArriveInOrder() async throws {
        let (library, folder) = try await temporaryLibrary()
        defer { try? FileManager.default.removeItem(at: folder) }
        let connection = CoreConnection(session: Task { try await library.openAppSession() })

        let received = EventSink()
        let forward = await connection.forwardEvents { name, payload in
            received.append(name, payload)
        }

        let info = try json(
            await connection.handle(#"{"v":1,"id":"a-1","command":"library.info","params":{}}"#))
        #expect(info["status"] as? String == "ok")
        #expect(info["id"] as? String == "a-1")

        // batchId reaches the core: two notes in one batch undo together.
        let batch = "bat_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"
        for (index, text) in ["one", "two"].enumerated() {
            let reply = try json(
                await connection.handle(
                    #"{"v":1,"id":"add-\#(index)","command":"items.add","batchId":"\#(batch)","params":{"inputs":[{"kind":"note","text":"\#(text)"}]}}"#
                ))
            #expect(reply["status"] as? String == "ok")
        }
        let history = try json(
            await connection.handle(
                #"{"v":1,"id":"h","command":"history.list","params":{}}"#))
        let entries = (history["result"] as? [String: Any])?["activities"] as? [[String: Any]] ?? []
        #expect(entries.filter { $0["batchId"] as? String == batch }.count == 2)

        // Error details come back whole: issues from the core's own validation.
        let invalid = try json(
            await connection.handle(
                #"{"v":1,"id":"bad","command":"items.get","params":{"ids":[]}}"#))
        let error = try #require(invalid["error"] as? [String: Any])
        #expect(error["code"] as? String == "INVALID")
        #expect((error["issues"] as? [Any])?.isEmpty == false)

        // A text cut inside an emoji, as `JSON.stringify` writes it: refused under its id.
        let half = try json(
            await connection.handle(
                #"{"v":1,"id":"half","command":"items.add","params":{"inputs":[{"kind":"note","text":"\ud83d"}]}}"#
            ))
        #expect(half["id"] as? String == "half")
        #expect((half["error"] as? [String: Any])?["code"] as? String == "INVALID")

        // Over 32 MiB: the session answers INVALID with the request's id, as over squurl rpc.
        let big =
            #"{"v":1,"id":"big","command":"items.add","params":{"inputs":[{"kind":"note","text":""#
            + String(repeating: "x", count: 33 * 1024 * 1024) + #""}]}}"#
        let oversized = try json(await connection.handle(big))
        #expect(oversized["id"] as? String == "big")
        #expect((oversized["error"] as? [String: Any])?["code"] as? String == "INVALID")
        // And the bridge does not refuse it first.
        let request = try BridgeRequest.decode([
            "v": 1, "cmd": CoreConnection.requestCommand, "payload": big,
        ])
        #expect(request.payload.utf8.count == big.utf8.count)

        // Two committed adds: two `changes` events, in commit order.
        for _ in 0..<500 where await received.count < 2 {
            try await Task.sleep(for: .milliseconds(10))
        }
        let events = await received.all
        #expect(events.count >= 2)
        #expect(events.allSatisfy { $0.0 == CoreConnection.eventName })
        let seqs = try events.map { try json($0.1) }.compactMap {
            ($0["cursor"] as? [String: Any])?["seq"] as? Int
        }
        #expect(seqs == seqs.sorted())
        forward.cancel()
        await library.close()
    }

    @Test func aLibraryOpenOnlyOnce() async throws {
        let (library, folder) = try await temporaryLibrary()
        defer { try? FileManager.default.removeItem(at: folder) }
        await #expect(throws: StoreError.libraryLocked) {
            _ = try await LibraryHost.open(at: library.url)
        }
        await library.close()
        await library.close()  // twice is fine
        let again = try await LibraryHost.open(at: library.url)
        await again.close()
    }

    @Test func openFailureIsAnApiErrorWithTheRequestId() async throws {
        let locked = CoreConnection(session: Task { throw StoreError.libraryLocked })
        let reply = try json(
            await locked.handle(#"{"v":1,"id":"x-1","command":"library.info","params":{}}"#))
        #expect(reply["status"] as? String == "error")
        #expect(reply["id"] as? String == "x-1")
        let error = try #require(reply["error"] as? [String: Any])
        #expect(error["code"] as? String == "LIBRARY_LOCKED")
        #expect(error["retryable"] as? Bool == true)
    }

    @Test func onlyCoreRequestReachesTheCore() async throws {
        let handler = CoreConnection.commandHandler(nil)
        await #expect(throws: BridgeError.unknownCommand("items.query")) {
            _ = try await handler("items.query", "{}")
        }
        do {
            _ = try await handler(CoreConnection.requestCommand, "{}")
            Issue.record("expected unavailable")
        } catch let error as BridgeError {
            #expect(error.code == "unavailable")
        }
    }

    /// Its answers and events carry the id of the file's move, and its pictures come from its own library.
    @Test func aCollectionFileIsAskedByTheIDOfItsMove() async throws {
        let (library, folder) = try await temporaryLibrary()
        defer { try? FileManager.default.removeItem(at: folder) }
        let connection = CoreConnection(session: Task { try await library.openAppSession() })
        let handler = CoreConnection.commandHandler(connection)
        let request = #"{"v":1,"id":"o-1","command":"library.info","params":{}}"#
        for bad in ["{}", "[]", request] {
            await #expect(throws: BridgeError.self) {
                _ = try await handler(CoreConnection.openedRequestCommand, bad)
            }
        }
        let payload = try JSONSerialization.data(withJSONObject: [
            "move": "mov_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", "request": request,
        ])
        let reply = try json(
            try await handler(
                CoreConnection.openedRequestCommand, String(decoding: payload, as: UTF8.self)))
        #expect(reply["id"] as? String == "o-1")
        #expect((reply["error"] as? [String: Any])?["code"] as? String == "NOT_FOUND")
        await library.close()
    }

    @Test func mediaResolvesByIdAndVariantOnly() async throws {
        let (library, folder) = try await temporaryLibrary()
        defer { try? FileManager.default.removeItem(at: folder) }
        let resolver = library.mediaResolver
        for ref in [
            MediaRef(id: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", variant: "thumb768"),
            MediaRef(id: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", variant: "library.json"),
            MediaRef(id: "..", variant: "original"),
            MediaRef(id: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", variant: "../../library"),
        ] {
            #expect(await resolver.resolve(ref) == nil)
        }
        await library.close()
    }
}

/// Collects forwarded events on the main actor.
@MainActor final class EventSink: Sendable {
    nonisolated init() {}
    private var events: [(String, String)] = []
    func append(_ name: String, _ payload: String) { events.append((name, payload)) }
    var count: Int { events.count }
    var all: [(String, String)] { events }
}

@Suite struct LibraryChoiceTests {
    let home = URL(filePath: "/Users/someone", directoryHint: .isDirectory)

    @Test func defaultIsPicturesSquurlMain() {
        #expect(
            LibraryChoice.resolve(arguments: [], environment: [:], home: home)
                == .library(URL(filePath: "/Users/someone/Pictures/Squurl/Main.squurllibrary/")))
    }

    @Test func overridesAndSample() {
        #expect(
            LibraryChoice.resolve(
                arguments: [], environment: ["SQUURL_LIBRARY": "/tmp/a.squurllibrary"], home: home)
                == .library(URL(filePath: "/tmp/a.squurllibrary/")))
        #expect(
            LibraryChoice.resolve(
                arguments: ["app", "--library", "/tmp/b.squurllibrary"],
                environment: ["SQUURL_LIBRARY": "/tmp/a.squurllibrary"], home: home)
                == .library(URL(filePath: "/tmp/b.squurllibrary/")))
        #expect(
            LibraryChoice.resolve(arguments: ["app", "--sample-library"], environment: [:])
                == .sample)
        #expect(
            LibraryChoice.resolve(arguments: [], environment: ["SQUURL_SAMPLE_LIBRARY": "1"])
                == .sample)
    }
}

@Suite struct MediaContentTypeTests {
    @Test func onlyImageAndVideoTypes() {
        #expect(MediaContentType.forFile(URL(filePath: "/a/b.PNG")) == "image/png")
        #expect(MediaContentType.forFile(URL(filePath: "/a/b.mov")) == "video/quicktime")
        for ext in ["html", "htm", "xhtml", "xml", "js", "pdf", "txt", ""] {
            #expect(
                MediaContentType.forFile(URL(filePath: "/a/b.\(ext)"))
                    == "application/octet-stream")
        }
        for type in MediaContentType.allowed {
            #expect(
                type.hasPrefix("image/") || type.hasPrefix("video/")
                    || type == "application/octet-stream")
            #expect(!type.contains("html") && !type.contains("xml"))
        }
    }

    /// No view of Squurl's may draw a saved SVG, so none is ever sent as one.
    @Test(arguments: ["svg", "SVG", "svgz"]) func neverAnSVG(_ ext: String) {
        #expect(MediaContentType.forFile(URL(filePath: "/a/b.\(ext)")) == MediaContentType.fallback)
        #expect(!MediaContentType.allowed.contains("image/svg+xml"))
    }

    @Test func everythingIsSentWithTheSandboxPolicy() {
        for range in [RangeRequest.full, .partial(start: 0, end: 3), .unsatisfiable] {
            let head = MediaResponseHead.make(range: range, fileSize: 10, mimeType: "image/png")
            #expect(head.headers["Content-Security-Policy"] == "sandbox; default-src 'none'")
            #expect(head.headers["X-Content-Type-Options"] == "nosniff")
        }
        #expect(
            MediaResponseHead.commonHeaders["Content-Security-Policy"]
                == "sandbox; default-src 'none'")
    }
}
