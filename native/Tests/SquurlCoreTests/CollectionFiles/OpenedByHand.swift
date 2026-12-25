import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Not tests: two doors for somebody who looks for a file that does harm.
///
/// `SQUURL_HOSTILE_OUT=<folder> swift test --package-path native --filter theyAreWrittenOut` writes the
/// files the tests know. `SQUURL_OPEN=<file or folder> swift test --package-path native --filter
/// theyAreOpened` opens each collection file there in a scratch library, adds it and takes it back, and
/// prints what became of it.
@Suite struct OpenedByHand {
    static let out = ProcessInfo.processInfo.environment["SQUURL_HOSTILE_OUT"]
    static let given = ProcessInfo.processInfo.environment["SQUURL_OPEN"]

    @Test(.enabled(if: out != nil)) func theyAreWrittenOut() throws {
        let folder = URL(filePath: try #require(Self.out), directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try HostileCollections.plain().made().write(to: folder.appending(path: "right.squurl"))
        for (at, (name, reason, bytes)) in HostileCollections.refused().enumerated() {
            let title = String(format: "%03d %@ (%@).squurl", at + 1, name, reason)
            try bytes.write(to: folder.appending(path: title))
        }
    }

    @Test(.enabled(if: given != nil)) func theyAreOpened() async throws {
        let given = URL(filePath: try #require(Self.given))
        let inside = try? FileManager.default.contentsOfDirectory(
            at: given, includingPropertiesForKeys: nil)
        for file in (inside ?? [given]).sorted(by: { $0.path < $1.path }) {
            let h = try Harness()
            let app = try await h.session()
            let began = ContinuousClock.now
            func say(_ text: String) {
                print("OPENED \(file.lastPathComponent): \(text) [\(ContinuousClock.now - began)]")
            }
            let reply = try await app.send("moves.look", ["paths": [file.path]])
            guard let move = reply.result["move"] as? [String: Any],
                let id = (move["id"] as? String).map(API.MoveID.init(unchecked:))
            else {
                say("refused, \(reply.reason ?? "?"): \(reply.error["message"] ?? "")")
                #expect(CollectionFileMoveTests.waiting(h).isEmpty)
                continue
            }
            let ready = try await FolderMovesTests.until(h.core.moves, id, [.ready])
            say(
                "\(ready.found) left out \(ready.leftOut) blocked \(ready.blocked?.rawValue ?? "no")"
            )
            guard ready.blocked == nil else { continue }
            _ = try await h.core.moves.start(id, .asNew, by: app.caller)
            let ended = try await FolderMovesTests.until(h.core.moves, id, [.ended])
            say("added: \(ended.end?.rawValue ?? "?") \(ended.progress)")
            for row in try await h.core.store.queryLayout().rows.prefix(50) {
                let item = try await h.core.store.items([row.id]).first
                let path = try await h.core.store.originalFileURL(for: row.id)?.lastPathComponent
                say("item \(item?.kind.rawValue ?? "?") \(item?.title ?? "-") \(path ?? "-")")
            }
            let undone = try await CollectionFileMoveTests.undo(app, ended.batchId)
            say("taken back: \(undone.ok ? "all of it" : "\(undone.error)")")
            #expect(try await h.core.store.counts().library == 0)
            #expect(try await CollectionFileMoveTests.isEmptySoon(h))
        }
    }
}
