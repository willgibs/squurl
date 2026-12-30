import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// A description belongs to the picture it was written for: what stands once the item has another.
@Suite struct DescriptionPictureTests {
    private let dir: TempDir
    private let store: LibraryStore
    private let agent: MutationContext

    init() async throws {
        dir = try TempDir()
        store = try makeStore(dir)
        agent = MutationContext(client: try await DescriptionHistoryTests.agent(store))
    }

    private func bytes(_ seed: UInt8) throws -> Data {
        try Data(contentsOf: dir.png("\(UUID().uuidString).png", seed: seed))
    }

    private func link(_ seed: UInt8) async throws -> ItemID {
        let picture = NewLinkPicture.picture(
            try bytes(seed),
            LinkPictureFacts(mime: "image/png", fileExtension: "png", width: 30, height: 20))
        let outcome = try await store.addItemsReportingPutBacks(
            [NewItem(.url("https://example.com/work"), picture: picture)], givesPictures: true
        ).outcomes.first
        switch try #require(outcome) {
        case .added(let id), .duplicate(let id, _, _, _): return id
        case .failed(let error): throw error
        }
    }

    @discardableResult
    private func say(_ words: String, of id: ItemID) async throws -> API.DescriptionStatus? {
        try await store.writeDescriptions(
            [(id, words)], language: nil, replace: false, asPerson: false, context: agent
        ).outcomes.first?.status
    }

    private func isOfEarlier(_ id: ItemID) async throws -> Bool? {
        try await store.items([id]).first?.description?.isOfEarlierPicture
    }

    private func wanted() async throws -> [ItemID] {
        try await store.queryLayout(ItemFilter(description: .wanted)).rows.map(\.id)
    }

    /// Ingest has made the first preview of what the original holds.
    private func show(_ id: ItemID) async throws {
        let turn = try await store.ingestTarget(id)?.turn
        #expect(try await store.recordAppearance(id, placeholder: 1, palette: [], turn: turn))
    }

    /// Writes other bytes over an original, as another app does, and has the library read it.
    private func edit(_ id: ItemID, _ seed: UInt8) async throws -> OriginalCheck {
        let file = try #require(try await store.originalFileURL(for: id))
        try bytes(seed).write(to: file)
        return try await store.checkOriginal(id, .whileOpen)
    }

    @Test func aPictureEditedInAnotherApp() async throws {
        let id = try await store.addItem(fromFile: try dir.png("a.png", seed: 1)).itemID
        try await show(id)
        try await say("A lighthouse", of: id)
        #expect(try await isOfEarlier(id) == false)
        #expect(try await edit(id, 2) == .replaced)
        #expect(try await isOfEarlier(id) == true)
        try await show(id)
        #expect(try await wanted() == [id])
        // Put back as it was, it is the picture the words were written for.
        #expect(try await edit(id, 1) == .replaced)
        #expect(try await isOfEarlier(id) == false)
        try await show(id)
        #expect(try await wanted() == [])
    }

    /// The file a link's picture lies in keeps its name when another app writes into it.
    @Test func aLinksPictureEditedInAnotherApp() async throws {
        let id = try await link(1)
        try await show(id)
        try await say("A page about ferns", of: id)
        #expect(try await isOfEarlier(id) == false)
        #expect(try await edit(id, 2) == .replaced)
        #expect(try await isOfEarlier(id) == true)
        try await show(id)
        #expect(try await wanted() == [id])
        #expect(try await say("A page about mosses", of: id) == .written)
        #expect(try await isOfEarlier(id) == false)
        #expect(try await wanted() == [])
    }

    /// Taken away and brought back by an undo it is the same picture.
    @Test func aLinksPictureTakenAwayAndBroughtBack() async throws {
        let id = try await link(1)
        try await show(id)
        try await say("A page about ferns", of: id)
        let removed = try await store.updateItemDetails(id, ItemDetailsPatch(removesPicture: true))
        #expect(try await isOfEarlier(id) == true)
        #expect(try await wanted() == [])
        try await store.undo(try #require(removed))
        #expect(try await isOfEarlier(id) == false)
        _ = try await store.lookAtOriginals(after: nil)
        #expect(try await isOfEarlier(id) == false)
        _ = try await store.updateItemDetails(id, ItemDetailsPatch(removesPicture: true))
        #expect(try await link(2) == id)
        #expect(try await isOfEarlier(id) == true)
    }

    /// Until ingest has made a preview of what lies there now, everyone who asks for the picture is
    /// shown the one before. What an agent says of it then is of that one, and it is asked again once
    /// the new one can be seen.
    @Test(arguments: [false, true])
    func whatAnAgentSaysBeforeTheNewPictureIsShown(ofALink: Bool) async throws {
        let id =
            ofALink
            ? try await link(1)
            : try await store.addItem(fromFile: try dir.png("a.png", seed: 1)).itemID
        try await show(id)
        #expect(try await edit(id, 2) == .replaced)
        #expect(try await wanted() == [], "it would be shown the picture before")
        #expect(try await say("A lighthouse", of: id) == .written)
        #expect(try await isOfEarlier(id) == true)
        try await show(id)
        #expect(try await isOfEarlier(id) == true)
        #expect(try await wanted() == [id])
        #expect(try await say("A windmill", of: id) == .written)
        #expect(try await isOfEarlier(id) == false)
        #expect(try await wanted() == [])
    }

    /// One that was just saved has no picture before this one: who saved it may say what it shows.
    @Test func whatIsSaidOfANewPictureStands() async throws {
        let id = try await store.addItem(fromFile: try dir.png("a.png", seed: 1)).itemID
        #expect(try await wanted() == [id])
        try await say("A lighthouse", of: id)
        try await show(id)
        #expect(try await isOfEarlier(id) == false)
        #expect(try await wanted() == [])
    }

    /// The undo of the add and its redo bring the same file back.
    @Test func anAddDoneAgain() async throws {
        let added = try await store.addItems([NewItem(.file(try dir.png("a.png")))])
        guard case .added(let id)? = added.outcomes.first else {
            throw StoreError.invalid("not added")
        }
        try await show(id)
        _ = try await store.writeDescriptions(
            [(id, "A lighthouse")], language: nil, replace: false, asPerson: true)
        _ = try await edit(id, 2)
        try await show(id)
        _ = try await store.writeDescriptions(
            [(id, "A windmill")], language: nil, replace: false, asPerson: true)
        let add = try #require(added.activity)
        let gone = try #require(try await store.undo(add))
        try await store.undo(gone)
        #expect(try await isOfEarlier(id) == false)
        #expect(try await store.items([id]).first?.description?.words == "A windmill")
    }

    private func mark(_ id: ItemID, hasLarge: Bool = true) async throws -> String? {
        try await store.pictureVersions(of: [id])[id]?.text(hasLarge: hasLarge)
    }

    private func write(_ words: String?, of id: ItemID, seen: String?) async throws
        -> API.DescriptionOutcome?
    {
        try await store.writeDescriptions(
            [(id, words)], seen: seen.map { [id: $0] } ?? [:], language: nil, replace: true,
            asPerson: false, context: agent
        ).outcomes.first
    }

    /// An agent looks, the picture is replaced and drawn anew, and the agent writes.
    @Test(arguments: [false, true])
    func whatWasLookedAtBeforeAnotherPictureCame(ofALink: Bool) async throws {
        let id =
            ofALink
            ? try await link(1)
            : try await store.addItem(fromFile: try dir.png("a.png", seed: 1)).itemID
        try await show(id)
        let lighthouse = try #require(try await mark(id))
        #expect(try await mark(id) == lighthouse, "the same picture has the same mark")
        #expect(try await edit(id, 2) == .replaced)
        #expect(
            try await mark(id) != lighthouse, "the one before is still shown, but no more is it")
        let between = try #require(try await mark(id))
        try await show(id)
        let windmill = try #require(try await mark(id))
        #expect(windmill != lighthouse && windmill != between)

        for seen in [lighthouse, between] {
            let outcome = try await write("A lighthouse", of: id, seen: seen)
            #expect(outcome?.status == .written || outcome?.status == .unchanged)
            #expect(try await isOfEarlier(id) == true)
            #expect(try await wanted() == [id])
        }
        #expect(try await write("A windmill", of: id, seen: windmill)?.reason == nil)
        #expect(try await isOfEarlier(id) == false)
        #expect(try await wanted() == [])
        // Neither words nor their removal come from who saw the picture before.
        for words in ["A lighthouse", nil] {
            let outcome = try await write(words, of: id, seen: lighthouse)
            #expect(outcome?.status == .kept && outcome?.reason == .earlierPicture)
        }
        #expect(try await store.items([id]).first?.description?.words == "A windmill")
        // Without a mark they are of the picture the item has, also when it had another at the look.
        #expect(try await edit(id, 3) == .replaced)
        try await show(id)
        let unmarked = try await write("A mill", of: id, seen: nil)
        #expect(unmarked?.status == .written && unmarked?.reason == nil)
        #expect(try await isOfEarlier(id) == false)
        #expect(try await wanted() == [])
    }

    /// The large preview of a new picture is there a moment before its step is over, and can come between
    /// the question which picture it is and the one for the preview. Nothing was replaced: what an agent
    /// writes then is of this picture, and nobody is told otherwise.
    @Test(arguments: [false, true])
    func aPictureThatTookNoOthersPlaceHasOneMark(ofALink: Bool) async throws {
        let id =
            ofALink
            ? try await link(1)
            : try await store.addItem(fromFile: try dir.png("a.png", seed: 1)).itemID
        let first = try #require(try await mark(id, hasLarge: false))
        #expect(try await mark(id, hasLarge: true) == first)
        try await show(id)
        try await store.enqueue([
            JobSpec(kind: "ingest.large", itemID: id, dedupeKey: "ingest.large:\(id)")
        ])
        #expect(try await mark(id, hasLarge: false) == first)
        let seen = try #require(try await mark(id, hasLarge: true))
        #expect(seen == first)
        let outcome = try await write("A lighthouse", of: id, seen: seen)
        #expect(outcome?.status == .written && outcome?.reason == nil)
        #expect(try await isOfEarlier(id) == false)
        #expect(try await wanted() == [])
    }

    /// The small preview comes first and the large ones in a later step: until then the large ones that
    /// are there are of the picture before. A new picture has none, and what is shown of it is its own.
    @Test func whileTheLargePreviewsAreStillToCome() async throws {
        let id = try await store.addItem(fromFile: try dir.png("a.png", seed: 1)).itemID
        try await show(id)
        let large = JobSpec(kind: "ingest.large", itemID: id, dedupeKey: "ingest.large:\(id)")
        func done() async throws {
            for job in try await store.claimJobs(prefix: "ingest.large", limit: 5) {
                try await store.finishJob(job.id)
            }
        }
        try await store.enqueue([large])
        let first = try #require(try await mark(id, hasLarge: false))
        #expect(try await wanted() == [id])
        try await done()
        #expect(try await mark(id) == first)

        #expect(try await edit(id, 2) == .replaced)
        try await show(id)
        try await store.enqueue([large])
        let between = try #require(try await mark(id))
        #expect(try await wanted() == [], "the sheet would show the picture before")
        try await done()
        #expect(try await mark(id) != between && between != first)
        #expect(try await wanted() == [id])
        #expect(try await write("A lighthouse", of: id, seen: between)?.reason == .earlierPicture)
        #expect(try await wanted() == [id])
    }
}
