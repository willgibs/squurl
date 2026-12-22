import Foundation
import GRDB
import SquurlModels
import Testing

@testable import SquurlStore

/// The files and rows of a link's picture: given, taken away, brought back, and gone in the end.
@Suite struct LinkPictureTests {
    let dir: TempDir
    let clock: TestClock
    let store: LibraryStore
    let page = "https://example.com/work"

    init() throws {
        dir = try TempDir()
        clock = TestClock()
        store = try makeStore(dir, clock: clock)
    }

    private func picture(_ seed: UInt8 = 1) throws -> NewLinkPicture {
        .picture(
            try Data(contentsOf: dir.png("\(UUID().uuidString).png", seed: seed)),
            LinkPictureFacts(mime: "image/png", fileExtension: "png", width: 30, height: 20))
    }

    private func save(
        _ picture: NewLinkPicture?, _ url: String? = nil, givesPictures: Bool = true
    ) async throws -> (id: ItemID, picture: API.AddPicture?, activity: ActivityID?) {
        let answer = try await store.addItemsReportingPutBacks(
            [NewItem(.url(url ?? page), details: ItemDetails(title: "Work"), picture: picture)],
            givesPictures: givesPictures)
        switch try #require(answer.outcomes.first) {
        case .added(let id), .duplicate(let id, _, _, _):
            return (id, answer.pictures[0], answer.activity)
        case .failed(let error): throw error
        }
    }

    private func remove(_ id: ItemID) async throws -> ActivityID {
        try #require(
            try await store.updateItemDetails(id, ItemDetailsPatch(removesPicture: true)))
    }

    private func path(_ id: ItemID) async throws -> String? {
        try await store.items([id]).first?.originalPath
    }

    /// Every file under `originals/`, by its path in the library.
    private func originals() throws -> [String] {
        let root = store.package.root
        return
            (FileManager.default.enumerator(atPath: root.appending(path: "originals").path)?
            .compactMap { $0 as? String } ?? [])
            .filter { ($0 as NSString).pathExtension != "" }.map { "originals/\($0)" }.sorted()
    }

    /// How many rows each table has.
    private func rows(_ tables: [String]) async throws -> [Int] {
        try await store.pool.read { db in
            try tables.map { try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM \($0)") ?? -1 }
        }
    }

    /// What ingest and analysis make of a picture.
    private func ready(_ id: ItemID) async throws {
        try await store.recordAppearance(
            id, placeholder: 7,
            palette: [PaletteColor(hex: "#112233", l: 0.2, a: 0, b: 0, weight: 1)])
        _ = try await store.recordAnalysis(
            id, AnalysisResult(text: "kiosk", textMethod: "test/v1"))
        let folder = store.package.root.appending(path: LibraryStore.derivedFolder(of: id.rawValue))
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("thumb".utf8).write(to: folder.appending(path: "thumb256.heic"))
    }

    private func hasPreviews(_ id: ItemID) -> Bool {
        FileManager.default.fileExists(
            atPath: store.package.root
                .appending(path: LibraryStore.derivedFolder(of: id.rawValue)).path)
    }

    @Test func aNewLinkCarriesThePictureItCameWith() async throws {
        let saved = try await save(picture())
        #expect(saved.picture == .added)
        let item = try #require(try await store.items([saved.id]).first)
        #expect(item.kind == .url && item.width == 30 && item.height == 20)
        #expect(item.mimeType == "image/png")
        #expect(try originals() == [try #require(item.originalPath)])
        let row = try #require(try await store.queryLayout().rows.first)
        #expect(row.isPage && row.width == 30 && row.height == 20)
    }

    @Test func aPictureThatCannotBeWrittenNeverKeepsTheLinkOut() async throws {
        // A file where the folder should be: nothing can be written under it.
        let root = store.package.root.appending(path: "originals")
        try? FileManager.default.removeItem(at: root)
        try Data().write(to: root)
        let saved = try await save(picture())
        #expect(saved.picture == .failed)
        #expect(try await path(saved.id) == nil)
        #expect(try await store.queryLayout().rows.first?.isPage == false)
    }

    @Test func undoingWhatGaveOneTakesItAndRedoingBringsItBack() async throws {
        let bare = try await save(nil)
        #expect(bare.picture == nil)
        let given = try await save(picture())
        #expect(given.id == bare.id && given.picture == .added)
        #expect(try await store.activity(limit: 1).first?.summary == "Added a picture to 1 link")
        try await ready(bare.id)

        let activity = try #require(given.activity)
        let undone = try #require(try await store.undo(activity))
        #expect(try await path(bare.id) == nil)
        #expect(try await store.queryLayout().rows.first?.isPage == false)
        #expect(try await rows(["item_colors", "item_analysis"]) == [0, 0])
        #expect(!hasPreviews(bare.id))
        #expect(try originals().count == 1, "the picture waits for a redo")

        try await store.undo(undone)
        let item = try #require(try await store.items([bare.id]).first)
        #expect(item.width == 30)
        #expect(try await store.ingestTarget(bare.id)?.state == .pending)
        #expect(try originals() == [try #require(item.originalPath)])
        #expect(try await rows(["left_pictures"]) == [0])
    }

    @Test func whatIngestWroteSinceNeverStopsAnUndo() async throws {
        let bare = try await save(nil)
        let given = try await save(picture())
        try await ready(bare.id)
        _ = try await store.recordMediaFacts(
            bare.id,
            MediaFacts(
                kind: nil, mime: "image/jpeg", byteSize: 9, width: 60, height: 40, duration: nil))
        try await store.undo(try #require(given.activity))
        #expect(try await path(bare.id) == nil)
    }

    /// Ingest writes a picture's color outside the journal, so the undo of what gave the picture
    /// knows nothing of it.
    @Test func undoingWhatGaveOneLeavesNothingThatWasReadFromIt() async throws {
        let bare = try await save(nil)
        let given = try await save(picture())
        try await ready(bare.id)
        #expect(try await store.items([bare.id]).first?.placeholder == 7)
        try await store.undo(try #require(given.activity))
        let item = try #require(try await store.items([bare.id]).first)
        #expect(item.placeholder == nil && item.originalPath == nil && item.mimeType == nil)
        let row = try #require(try await store.queryLayout(ItemFilter()).rows.first)
        #expect(row.placeholder == nil && !row.isPage)
        let state = try await store.pool.read { db in
            try String.fetchOne(db, sql: "SELECT ingest_state FROM items")
        }
        #expect(state == IngestState.pending.rawValue)
    }

    /// An earlier version journaled an added link without a word of a picture. Undoing that add
    /// would throw the picture away that the link was given since.
    @Test(arguments: [false, true])
    func undoingAnAddSeesThePictureGivenSince(byAnEarlierVersion: Bool) async throws {
        let bare = try await save(nil)
        let add = try #require(bare.activity)
        if byAnEarlierVersion {
            try await store.pool.write { db in
                let row = try #require(
                    try String.fetchOne(
                        db, sql: "SELECT forward FROM activity WHERE id = ?",
                        arguments: [add.rawValue]))
                let old = row.replacingOccurrences(of: #""original_path":null,"#, with: "")
                    .replacingOccurrences(of: #","original_path":null"#, with: "")
                #expect(old != row)
                try db.execute(
                    sql: "UPDATE activity SET forward = ? WHERE id = ?",
                    arguments: [old, add.rawValue])
            }
        }
        #expect(try await save(picture()).picture == .added)
        await #expect(throws: StoreError.self) { try await store.undo(add) }
        #expect(try await path(bare.id) != nil)
    }

    @Test func oneThatHasAPictureKeepsIt() async throws {
        let first = try await save(picture(1))
        let kept = try await path(first.id)
        let second = try await save(picture(2))
        #expect(second.picture == .kept && second.activity == nil)
        #expect(try await path(first.id) == kept)
        #expect(try originals().count == 1)
    }

    /// Somebody deleted the file in the library folder: the link has no picture to keep.
    @Test func onePictureWhoseFileIsGoneMakesRoomForAnother() async throws {
        let first = try await save(picture(1))
        let gone = try #require(try await path(first.id))
        try FileManager.default.removeItem(at: store.package.root.appending(path: gone))
        #expect(try await save(picture(2), givesPictures: false).picture == .notAllowed)
        #expect(try await save(picture(2)).picture == .added)
        let now = try #require(try await path(first.id))
        #expect(now != gone)
        #expect(try originals() == [now])
        #expect(try await save(picture(3)).picture == .kept)
    }

    @Test func whoMayNotChangeWhatIsThereGivesNone() async throws {
        let bare = try await save(nil)
        let second = try await save(picture(), givesPictures: false)
        #expect(second.picture == .notAllowed && second.activity == nil)
        #expect(try await path(bare.id) == nil)
        #expect(try originals().isEmpty)
        #expect(
            try await save(picture(), "https://example.com/new", givesPictures: false).picture
                == .added)
    }

    @Test func twoOfTheSameAddressInOneAddLeaveOnePictureAndOneFile() async throws {
        let answer = try await store.addItemsReportingPutBacks(
            [
                NewItem(.url(page), picture: try picture(1)),
                NewItem(.url(page), picture: try picture(2)),
            ])
        #expect(answer.pictures == [.added, .kept])
        #expect(try originals().count == 1)
    }

    @Test func takenAwayItIsDerivedFromNoMoreAndUndoBringsItBack() async throws {
        let saved = try await save(picture())
        let had = try await path(saved.id)
        try await ready(saved.id)
        let activity = try await remove(saved.id)
        #expect(
            try await store.activity(limit: 1).first?.summary == "Removed the picture from 1 link")
        let bare = try #require(try await store.items([saved.id]).first)
        #expect(bare.originalPath == nil && bare.width == 0 && bare.height == 0)
        #expect(bare.mimeType == nil && bare.placeholder == nil && bare.title == "Work")
        #expect(try await rows(["item_colors", "item_text"]) == [0, 0])
        #expect(!hasPreviews(saved.id))

        try await store.undo(activity)
        #expect(try await path(saved.id) == had)
        #expect(try originals() == [had])
    }

    @Test func takingAwayWhatIsNotThereChangesNothing() async throws {
        let bare = try await save(nil)
        #expect(
            try await store.updateItemDetails(bare.id, ItemDetailsPatch(removesPicture: true))
                == nil)
        let image = try await store.addItems(
            [NewItem(.file(dir.png("a.png")))]).outcomes
        guard case .added(let id) = image[0] else {
            Issue.record("not added")
            return
        }
        #expect(
            try await store.updateItemDetails(id, ItemDetailsPatch(removesPicture: true)) == nil)
        #expect(try await path(id) != nil)
    }

    @Test func aResultForAPictureThatLeftIsNotStored() async throws {
        let saved = try await save(picture(1))
        let old = try await path(saved.id)
        _ = try await remove(saved.id)
        let colors = [PaletteColor(hex: "#112233", l: 0.2, a: 0, b: 0, weight: 1)]
        let facts = MediaFacts(
            kind: nil, mime: "image/png", byteSize: 9, width: 60, height: 40, duration: nil)
        for given in [false, true] {
            if given { #expect(try await save(picture(2)).picture == .added) }
            #expect(try await !store.recordMediaFacts(saved.id, facts, of: old))
            #expect(
                try await !store.recordAppearance(
                    saved.id, placeholder: 7, palette: colors, of: old))
            #expect(
                try await !store.recordAnalysis(
                    saved.id, AnalysisResult(text: "x", textMethod: "t"), of: old))
            #expect(
                try await !store.recordAnalysisFailure(saved.id, method: "t", reason: "r", of: old))
        }
        #expect(try await rows(["item_colors", "item_analysis"]) == [0, 0])
        #expect(try await store.items([saved.id]).first?.width == 30)
        #expect(try originals().count == 2, "the one taken away waits for its undo")
    }

    @Test func aPictureTakenAwayGoesWithTheUndoThatCouldBringItBack() async throws {
        let first = try await save(picture(1))
        let left = try #require(try await path(first.id))
        _ = try await remove(first.id)
        let second = try await save(picture(2))
        let now = try #require(try await path(first.id))
        #expect(second.picture == .added && now != left)
        #expect(try originals() == [left, now].sorted())

        clock.advance(29 * 86_400)
        _ = try await store.expire()
        #expect(try originals() == [left, now].sorted())
        clock.advance(2 * 86_400)
        _ = try await store.expire()
        #expect(try originals() == [now])
        #expect(try await rows(["left_pictures", "pending_removals"]) == [0, 0])
    }

    @Test func deletedForeverEveryPictureOfTheLinkGoes() async throws {
        let saved = try await save(picture(1))
        try await ready(saved.id)
        _ = try await remove(saved.id)
        #expect(try await save(picture(2)).picture == .added)
        #expect(try originals().count == 2)
        _ = try await store.setItemState(.trashed, true, ids: [saved.id])
        #expect(try originals().count == 2, "the Trash keeps them")
        _ = try await store.deleteForever([saved.id])
        #expect(try originals().isEmpty)
        #expect(!hasPreviews(saved.id))
        #expect(try await rows(["left_pictures", "pending_removals"]) == [0, 0])
    }

    @Test func aLinkInTheTrashGetsItsPictureAndStaysThere() async throws {
        let bare = try await save(nil)
        _ = try await store.setItemState(.trashed, true, ids: [bare.id])
        #expect(try await save(picture()).picture == .added)
        let item = try #require(try await store.items([bare.id]).first)
        #expect(item.trashedAt != nil && item.originalPath != nil)
    }

    /// The first came without a usable picture, the second with one: the link gets it, also from a
    /// client that may only add.
    @Test(arguments: [false, true])
    func aLaterInputOfTheSameSaveGivesTheNewLinkItsPicture(onlyAdds: Bool) async throws {
        for first in [nil, NewLinkPicture.unreadable] {
            let url = "https://example.com/\(first == nil)"
            let answer = try await store.addItemsReportingPutBacks(
                [NewItem(.url(url), picture: first), NewItem(.url(url), picture: try picture())],
                givesPictures: !onlyAdds)
            #expect(answer.pictures == [first.map { _ in .unreadable }, .added])
            guard case .added(let id) = answer.outcomes[0] else { return }
            let file = try #require(try await path(id))
            #expect(try originals().contains(file))
            // One save, one undo.
            try await store.undo(try #require(answer.activity))
            #expect(try await store.items([id]).isEmpty)
            #expect(try originals().contains(file), "a redo needs it")
        }
    }

    /// One save brings a new link and gives another its picture, and is undone. When the other is
    /// deleted forever the save's journal is emptied, which alone named the new link's file.
    @Test func whatAnUndoneSaveKeptGoesWhenItsJournalIsEmptied() async throws {
        let bare = try await save(nil)
        let both = try await store.addItemsReportingPutBacks([
            NewItem(.url("https://example.com/new"), picture: try picture(1)),
            NewItem(.url(page), picture: try picture(2)),
        ])
        #expect(both.pictures == [.added, .added])
        try await store.undo(try #require(both.activity))
        #expect(try originals().count == 2, "both wait for a redo")
        _ = try await store.setItemState(.trashed, true, ids: [bare.id])
        _ = try await store.deleteForever([bare.id])
        #expect(try originals().count == 1)
        clock.advance(31 * 86_400)
        try store.expire()
        #expect(try originals().isEmpty)
        #expect(try await rows(["left_pictures", "pending_removals"]) == [0, 0])
    }

    /// Its previews are queued for removal, and a removal that looked before the picture came back
    /// and went again does not strike out the line that was queued since.
    @Test func whatIsQueuedSinceTheLookStaysQueued() async throws {
        let saved = try await save(picture())
        let folder = LibraryStore.derivedFolder(of: saved.id.rawValue)
        let own = try #require(LibraryStore.ownFile(folder))
        let package = store.package
        let queued = "SELECT COUNT(*) FROM pending_removals"
        // Nothing is queued while the link carries its picture, and nothing is removed.
        try await ready(saved.id)
        #expect(
            try await store.pool.write { db in
                try LibraryStore.removeLeft(folder, own, package, db: db)
            } == .waits)
        #expect(hasPreviews(saved.id))
        // Taken away, the folder and its line go together.
        try await store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET original_path = NULL WHERE id = ?",
                arguments: [saved.id.rawValue])
            try db.execute(
                sql: "INSERT INTO pending_removals (path, since) VALUES (?, 0)",
                arguments: [folder])
            #expect(try LibraryStore.removeLeft(folder, own, package, db: db) == .gone)
            #expect(try Int.fetchOne(db, sql: queued) == 0)
        }
        #expect(!hasPreviews(saved.id))
    }

    /// An internet shortcut is matched by its bytes, as every file is, and its file is no picture.
    @Test func aShortcutKeptAsAFileIsNoPage() async throws {
        let file = dir.url.appending(path: "a.url")
        let holds = { (address: String) in Data("[InternetShortcut]\nURL=\(address)\n".utf8) }
        try holds("https://example.com/a").write(to: file)
        guard case .added(let id) = try await store.addItems([NewItem(.file(file))]).outcomes[0]
        else {
            Issue.record("the shortcut was not added")
            return
        }
        let item = try #require(try await store.items([id]).first)
        #expect(item.kind == .url)
        #expect(try await store.queryLayout(ItemFilter()).rows.first?.isPage == false)
        #expect(
            try await store.updateItemDetails(id, ItemDetailsPatch(removesPicture: true)) == nil)
        // Edited in the library folder, it no longer answers for what it held.
        let path = try #require(item.originalPath)
        try holds("https://example.com/b").write(to: store.package.root.appending(path: path))
        guard case .added = try await store.addItems([NewItem(.file(file))]).outcomes[0] else {
            Issue.record("the library holds other bytes and says it is already here")
            return
        }
    }

    @Test func theSamePictureSavedAsAnImageIsItsOwnItem() async throws {
        let file = try dir.png("same.png")
        let facts = LinkPictureFacts(mime: "image/png", fileExtension: "png", width: 30, height: 20)
        let link = try await save(.picture(try Data(contentsOf: file), facts))
        // Reading the original must not make the link known by its picture's bytes.
        _ = try await store.readOriginal(link.id)
        let outcome = try await store.addItems([NewItem(.file(file))]).outcomes[0]
        guard case .added(let image) = outcome else {
            Issue.record("the image is taken for the link: \(outcome)")
            return
        }
        #expect(image != link.id)
    }

    @Test func aFilterForPicturesFindsPagesToo() async throws {
        let page = try await save(picture())
        let bare = try await save(nil, "https://example.com/bare")
        var filter = ItemFilter()
        filter.picture = true
        #expect(try await store.queryLayout(filter).rows.map(\.id) == [page.id])
        filter.picture = false
        #expect(try await store.queryLayout(filter).rows.map(\.id) == [bare.id])
    }
}
