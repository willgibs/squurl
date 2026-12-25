import Foundation
import SQLite3
import SquurlModels
import Testing

/// A value in the database that ends whatever reads it, as a fault of a disk can leave one. SQLite
/// calls such a database whole.
@Suite struct UnreadableValueTests {
    /// Changes the closed library as nothing of ours would.
    private static func change(_ library: URL, _ sql: String) throws {
        var database: OpaquePointer?
        defer { sqlite3_close(database) }
        let path = library.appending(path: "squurl.db").path
        try #require(sqlite3_open(path, &database) == SQLITE_OK)
        try #require(sqlite3_exec(database, sql, nil, nil, nil) == SQLITE_OK)
    }

    /// The first start does not know yet. The second mends the value before anything reads it: without
    /// that, Squurl would end so each time.
    @Test(.timeLimit(.minutes(4))) func theSecondStartOpensTheLibrary() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "squurl-\(UUID())")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let library = folder.appending(path: "Test.squurllibrary")
        let first = try await PDFCrashTests.Host(library)
        let added = try await first.call(
            "app", "items.add", #"{"inputs":[{"kind":"note","text":"Teal chair"}]}"#)
        let id = try #require((added["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        try await first.idle()
        #expect(await first.process.finish() == 0)
        try Self.change(library, "UPDATE items SET added_at = 'soon'")

        let ends = try await PDFCrashTests.Host(library)
        ends.process.send(
            #"req app {"v":1,"id":"q","command":"items.get","params":{"ids":["\#(id)"]}}"#)
        #expect(await ends.process.finish() != 0)

        let opens = try await PDFCrashTests.Host(library)
        let answer = try await opens.call("app", "items.get", #"{"ids":["\#(id)"]}"#)
        let item = try #require((answer["items"] as? [[String: Any]])?.first)
        #expect(item["note"] as? String == "Teal chair" || item["text"] as? String == "Teal chair")
        // When it was made stands in its own id.
        let when = try #require(ItemID(id)?.date)
        let said = try Date(
            try #require(item["addedAt"] as? String),
            strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        #expect(abs(said.timeIntervalSince(when)) < 1)
        #expect(await opens.process.finish() == 0)
        let kept = try FileManager.default.contentsOfDirectory(
            atPath: library.appending(path: "snapshots").path)
        #expect(kept.contains { $0.hasSuffix("-prerestore.db") }, "\(kept)")
    }
}
