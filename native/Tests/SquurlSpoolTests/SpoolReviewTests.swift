import Darwin
import Foundation
import SquurlModels
import Testing

@testable import SquurlSpool

/// Holes found in the security review of the spool, each pinned by a test.
@Suite struct SpoolReviewTests {
    let id = "01JD3T6W2K8M4N6P8Q0R2S4T6V"

    private func entry(params: String, files: String = "{}") -> String {
        #"{"spool":1,"id":"\#(id)","createdAt":"2026-11-13T09:30:00.000Z","source":{"kind":"extension"},"command":"items.add","params":\#(params),"files":\#(files)}"#
    }

    /// A hostile entry.json nested hundreds of levels deep is refused before it is decoded
    /// (the decoder, the core and the re-encoding all recurse once per level).
    @Test(arguments: [70, 100, 500, 5_000, 100_000])
    func deeplyNestedEntriesAreBadEntries(depth: Int) throws {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        try spool.prepare()
        let nested = String(repeating: "[", count: depth) + String(repeating: "]", count: depth)
        try spool.plant(
            id, json: entry(params: #"{"inputs":[{"kind":"note","text":"x"}],"tags":\#(nested)}"#))
        #expect(try spool.claimAndLoad(id) == "bad_entry")
    }

    /// A planted failure.json nested deep (in an input's error details) is listed as a record
    /// that cannot be read, never decoded: listing the Inbox must not crash the app.
    @Test(arguments: [100, 500, 5_000, 100_000])
    func aDeeplyNestedFailureRecordIsNotDecoded(depth: Int) throws {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        try spool.prepare()
        let folder = spool.folder("failed").appending(path: id)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        let nested = String(repeating: "[", count: depth) + String(repeating: "]", count: depth)
        let record =
            #"{"reason":"inputs_failed","message":"m","at":"2026-11-13T09:30:00.000Z","inputs":[{"index":0,"error":{"code":"INVALID","message":"m","details":{"x":\#(nested)}}}]}"#
        try Data(record.utf8).write(to: folder.appending(path: "failure.json"))
        let listed = try #require(try spool.failedEntries().first)
        #expect(listed.id == id && listed.reason == "bad_entry" && listed.inputs.isEmpty)
    }

    /// Brackets inside strings do not count towards the depth, and ordinary entries pass.
    @Test func bracketsInStringsAreNotNesting() throws {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        try spool.prepare()
        let text = String(repeating: "[{", count: 200) + #"\"]"#
        try spool.plant(id, json: entry(params: #"{"inputs":[{"kind":"note","text":"\#(text)"}]}"#))
        #expect(try spool.claimAndLoad(id) == nil)
    }

    /// An entry folder (and a folder inside it) locked to read-only by a same-user process can
    /// still be failed, listed and discarded: nothing sticks in `processing/` or as `.trash-`.
    @Test func aLockedDownEntryStillFailsAndIsDiscarded() throws {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        try spool.prepare()
        try spool.plant(id, json: "not json")
        let folder = spool.folder("new").appending(path: id)
        let inner = folder.appending(path: "inner")
        try FileManager.default.createDirectory(at: inner, withIntermediateDirectories: false)
        try Data("x".utf8).write(to: inner.appending(path: "f"))
        chmod(inner.path, 0o500)
        chmod(folder.path, 0o500)
        #expect(try spool.claimAndLoad(id) == "bad_entry")
        try spool.fail(id, SpoolFailure("bad_entry", "not json"))
        #expect(try spool.failedEntries().map(\.id) == [id])
        try spool.discard(id)
        let leftovers =
            (try? FileManager.default.contentsOfDirectory(
                atPath: spool.folder("failed").path)) ?? ["?"]
        #expect(leftovers.isEmpty)
        #expect(spool.names("processing").isEmpty)
    }

    /// The payload's extension comes from the MIME type first, as the core's own `data` path
    /// does, so a page cannot pick another type through the file name.
    @Test func thePayloadTypeFollowsTheMimeTypeLikeTheCore() throws {
        #expect(SpoolDraft.fileExtension(mime: "image/png", fileName: "evil.svg") == "png")
        #expect(SpoolDraft.fileExtension(mime: "image/jpeg", fileName: "a.html") == "jpeg")
        #expect(SpoolDraft.fileExtension(mime: "x-unknown/thing", fileName: "a.webp") == "webp")
        #expect(SpoolDraft.fileExtension(mime: "x-unknown/thing", fileName: "a.PNG/../x") == "bin")
        #expect(SpoolDraft.fileExtension(mime: "x-unknown/thing", fileName: nil) == "bin")
    }
}
