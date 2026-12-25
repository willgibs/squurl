import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Folders against a library that a person goes on working in, between a quit and the rest of them.
@Suite struct FolderMovesMeanwhileTests {
    typealias Given = FolderMovesTests

    /// It goes through its files from the first again. What somebody took out of a collection by then, or
    /// took a tag from, is not filed or tagged once more.
    @Test func goneOnItLeavesWhatWasDoneMeanwhile() async throws {
        var h = try Harness()
        let dir = h.dir
        let app = try await h.session()
        let library = try EagleLibraryTests.Maker(dir)
        for n in 1...420 { try library.picture(n, ["folders": ["F4"], "tags": ["brass"]]) }
        let move = try await Given.ready(h, library.url)
        try await CollectionFileMeanwhileTests.cutShort(h, app, move)
        let count = try await h.core.store.counts().library
        try #require((3..<420).contains(count), "\(count)")
        let ids = try await h.core.store.queryLayout().rows.map(\.id)
        let chairs = try #require(
            try await h.core.store.collectionInfos().first { $0.name == "Chairs" }?.id)
        let taken = try await app.send(
            "collections.removeItems", ["id": chairs.rawValue, "itemIds": [ids[0].rawValue]])
        #expect(taken.ok, "\(taken.error)")
        let tag = try #require(try await h.core.store.items([ids[1]]).first?.tags.first?.tagID)
        let untagged = try await app.send(
            "tags.remove", ["id": tag.rawValue, "itemIds": [ids[1].rawValue]])
        #expect(untagged.ok, "\(untagged.error)")
        await h.core.stop()
        try await h.core.store.close()

        h = try Harness(reopening: dir)
        let again = try await h.session()
        _ = try await h.core.moves.start(move.id, by: again.caller)
        let ended = try await Given.until(h.core.moves, move.id, [.ended])
        #expect(ended.end == .done && ended.progress.added == 420)
        let items = try await h.core.store.items([ids[0], ids[1], ids[2]])
        #expect(items.first { $0.id == ids[0] }?.collectionIDs == [], "it was taken out")
        #expect(
            items.first { $0.id == ids[0] }?.tags.map(\.tagID) == [tag], "and nothing else of it")
        #expect(items.first { $0.id == ids[1] }?.tags.isEmpty == true, "its tag was taken off")
        #expect(items.first { $0.id == ids[2] }?.tags.map(\.tagID) == [tag])
        #expect(try await h.core.store.collectionInfos([chairs]).first?.itemCount == 419)
        await h.core.stop()
    }
}
