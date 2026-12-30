import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlStore

/// What the library knows of a file stays true when the file changes: its size and date say whether
/// it may hold something else, reading it says whether it does, and only then is all that was read of
/// it read anew.
@Suite struct OriginalReadsTests {
    let first = Data("the first bytes".utf8)
    /// As long as the first, so that only its date and what it holds tell them apart.
    let edited = Data("the other bytes".utf8)

    private func saved(_ store: LibraryStore, _ data: Data, _ name: String = "a.png") async throws
        -> (id: ItemID, file: URL)
    {
        let outcome = try await store.addItems([
            NewItem(.data(data, mime: "image/png", fileName: name))
        ]).outcomes.first
        guard case .added(let id)? = outcome else { throw StoreError.invalid("not added") }
        return (id, try #require(try await store.originalFileURL(for: id)))
    }

    /// Ingest and analysis of the picture, as they store what they find.
    private func read(_ store: LibraryStore, _ id: ItemID, _ word: String) async throws {
        let turn = try await store.ingestTarget(id)?.turn
        #expect(
            try await store.recordAppearance(
                id, placeholder: 1, palette: [.init(hex: "#112233", l: 1, a: 1, b: 1, weight: 1)],
                turn: turn))
        #expect(
            try await store.recordAnalysis(
                id,
                AnalysisResult(
                    text: word, textMethod: "t", tags: "[]", tagsMethod: "t",
                    vector: Data([1]), vectorMethod: "v", vectorDimensions: 1,
                    labels: ["label" + word]), turn: turn))
    }

    private func found(_ store: LibraryStore, _ text: String) async throws -> [ItemID] {
        try await store.queryLayout(ItemFilter(text: text)).rows.map(\.id)
    }

    private func line(_ store: LibraryStore, _ id: ItemID) async throws -> KnownOriginal.Read? {
        try await store.pool.read { try KnownOriginal.of(id, $0)?.read }
    }

    /// Sets when a file was last written, to the millisecond.
    private func date(_ file: URL, _ millis: Int64) {
        var times = [timeval(), timeval()]
        for i in 0..<2 {
            times[i] = timeval(tv_sec: Int(millis / 1000), tv_usec: Int32(millis % 1000) * 1000)
        }
        #expect(utimes(file.path, times) == 0)
    }

    private func look(_ store: LibraryStore) async throws -> ChangedOriginals {
        let found = try await store.lookAtOriginals(after: nil)
        #expect(found.last == nil)
        return found
    }

    /// Every table but those that hold what is read from files, and `items` without its facts.
    private func whatPeopleWrote(_ store: LibraryStore) async throws -> [String: [String]] {
        try await store.pool.read { db in
            let derived: Set<String> = [
                "item_colors", "item_text", "item_analysis", "embeddings", "original_reads",
                "models", "jobs", "item_pages", "page_text", "sqlite_sequence",
            ]
            var all: [String: [String]] = [:]
            for table in try String.fetchAll(
                db, sql: "SELECT name FROM sqlite_master WHERE type = 'table'")
            where !derived.contains(table) && !table.hasPrefix("item_search")
                && !table.hasPrefix("page_search") && !table.hasPrefix("detail_search")
            {
                all[table] = try Row.fetchAll(db, sql: "SELECT * FROM \(table)").map { row in
                    row.filter { column, _ in
                        table != "items" || !LibraryStore.ingestOwnedItemColumns.contains(column)
                    }.map { "\($0): \($1)" }.joined(separator: ", ")
                }
            }
            return all
        }
    }

    @Test func anAddNotesWhatItWrote() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let source = dir.url.appending(path: "source.png")
        try edited.write(to: source)
        date(source, 1_500_000_000_123)
        let (data, dataFile) = try await saved(store, first)
        guard case .added(let copied) = try await store.addItem(fromFile: source) else {
            throw StoreError.invalid("not added")
        }
        for (id, bytes, file) in [
            (data, first, dataFile),
            (copied, edited, try #require(try await store.originalFileURL(for: copied))),
        ] {
            let line = try #require(try await line(store, id))
            #expect(line.mark == FileLook.at(file.path)?.mark)
            #expect(line.mark.byteSize == Int64(bytes.count))
            #expect(line.sha256 == LibraryStore.sha256(bytes) && line.turn == 0)
        }
        #expect(try await line(store, copied)?.mark.modified == 1_500_000_000_123)
        #expect(try await look(store) == ChangedOriginals())
    }

    @Test func otherContentIsReadAnewAndNothingAPersonWroteChanges() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        let (other, _) = try await saved(store, Data("another".utf8), "b.png")
        try await read(store, id, "wombat")
        try await read(store, other, "wombat")
        _ = try await store.updateItemDetails(
            id, ItemDetailsPatch(title: .set("Mine"), note: .set("My note")))
        _ = try await store.tagItems(named: "kept", [id])
        let shelf = try await store.createCollection(named: "Shelf")
        _ = try await store.addItems([id], to: shelf)
        let before = try await whatPeopleWrote(store)
        let feed = try await store.feedCursor()

        try edited.write(to: file)
        #expect(try await look(store).redated == [id], "as long as before, and newer")
        #expect(try await found(store, "wombat").count == 2, "looking changes nothing")
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)

        #expect(try await found(store, "wombat").count == 2, "until it has been read")
        #expect(try await store.imageTexts([id])[id] == .pending, "as a new save")
        #expect(try await store.similarStart(id) == .unread)
        #expect(try await store.ingestTarget(id)?.state == .pending)
        #expect(try await store.itemsAwaitingIngest() == [id], "also when Squurl ends here")
        let item = try #require(try await store.items([id]).first)
        #expect(item.sha256 == LibraryStore.sha256(edited) && item.title == "Mine")
        #expect(try await whatPeopleWrote(store) == before)
        #expect(try await store.feedCursor() == feed)
        #expect(try await found(store, "kept") == [id])

        // Read once: the file is as it was then.
        #expect(try await look(store) == ChangedOriginals())
        try await read(store, id, "numbat")
        #expect(try await found(store, "numbat") == [id])
        #expect(try await found(store, "wombat") == [other])
        #expect(try await found(store, "labelwombat") == [other])
        #expect(try await store.waiting(for: .reading).isEmpty)
    }

    /// The new picture has no words, no vector and no colors, and its labels are read another time.
    @Test func aReadingThatFindsNothingLeavesNothingOfTheEarlierPicture() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        try await read(store, id, "wombat")
        try edited.write(to: file)
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
        #expect(try await store.recordAppearance(id, placeholder: 1, palette: [], turn: 1))
        #expect(
            try await store.recordAnalysis(
                id, AnalysisResult(text: "", textMethod: "t", labels: nil), turn: 1))
        try await expectNothing(store, id)
        #expect(try await store.waiting(for: .labels) == [id])
    }

    /// Whatever lies there now, a picture that cannot be read or a file of another kind, nobody can
    /// say more of it.
    @Test(arguments: [true, false])
    func whatCannotBeReadKeepsNothingOfTheEarlierPicture(_ isPicture: Bool) async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        try await read(store, id, "wombat")
        try edited.write(to: file)
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
        if isPicture {
            try await store.setIngestState(id, .failed, turn: 1)
            try await store.forgetColors(id)
            #expect(
                try await store.recordAnalysisFailure(id, method: "t", reason: "no", turn: 1))
        } else {
            let facts = MediaFacts(
                mime: "application/zip", byteSize: 1, width: 0, height: 0, duration: nil)
            #expect(try await store.recordMediaFacts(id, facts, state: .noPreview, turn: 1))
        }
        try await expectNothing(store, id)
    }

    private func expectNothing(_ store: LibraryStore, _ id: ItemID) async throws {
        #expect(try await found(store, "wombat").isEmpty)
        #expect(try await found(store, "labelwombat").isEmpty)
        #expect(try await store.palette(of: id).isEmpty)
        #expect(try await store.storedVector(of: id) == nil)
    }

    /// A sound save whose file only could not be read for a moment keeps its words.
    @Test func aFailedReadingOfTheSameContentKeepsTheWords() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, _) = try await saved(store, first)
        try await read(store, id, "wombat")
        #expect(try await store.recordAnalysisFailure(id, method: "t", reason: "no", turn: 0))
        #expect(try await found(store, "wombat") == [id])
    }

    /// A copy of the library, a backup brought back, a program that only touches.
    @Test func anotherDateOnTheSameContentIsNoted() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        try await read(store, id, "wombat")
        let activity = try await store.activity().count
        date(file, 1_600_000_000_000)
        #expect(try await look(store).redated == [id])
        #expect(try await store.checkOriginal(id, .whileOpen) == .same)
        #expect(try await found(store, "wombat") == [id])
        #expect(try await store.ingestTarget(id)?.state == .ready)
        #expect(try await look(store) == ChangedOriginals())
        #expect(try await store.activity().count == activity)
    }

    /// An editor's change that is taken back: other content came and went unseen.
    @Test func aChangeThatComesBackKeepsEverything() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        try await read(store, id, "wombat")
        try edited.write(to: file)
        try first.write(to: file)
        date(file, 1_700_000_000_000)
        #expect(try await store.checkOriginal(id, .whileOpen) == .same)
        #expect(try await found(store, "wombat") == [id])
    }

    @Test func aDriveWithCoarserDatesSaysNothingNew() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        date(file, 1_700_000_001_987)
        #expect(try await store.checkOriginal(id, .whileOpen) == .same)
        date(file, 1_700_000_000_000)
        #expect(try await look(store) == ChangedOriginals(), "two seconds, rounded down")
        date(file, 1_700_000_001_988)
        #expect(try await look(store).redated == [id], "later, however little")
    }

    @Test func datesThatNeverSettleAreNotAskedForEver() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        for start in 1...LibraryStore.movedMax {
            date(file, 1_600_000_000_000 + Int64(start) * 3_600_000)
            #expect(try await look(store).redated == [id], "start \(start)")
            #expect(try await store.checkOriginal(id, .afterStart(doubtsWords: true)) == .same)
        }
        date(file, 1_500_000_000_000)
        #expect(try await look(store) == ChangedOriginals())
        // Its size still says something, and so does the file when it is read.
        try Data("longer than the first bytes".utf8).write(to: file)
        #expect(try await look(store).resized == [id])
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
        try edited.write(to: file)
        date(file, 1_800_000_000_000)
        #expect(try await look(store).resized == [id])
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
        try first.write(to: file)
        date(file, 1_800_000_009_000)
        #expect(try await look(store).redated == [id], "asked again since it really changed")
    }

    /// A library copied to another Mac now and then, or on a drive whose dates move with the summer
    /// time, is not one whose dates never settle.
    @Test func datesThatSettledInBetweenAreAskedAgain() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        for copy in 1...LibraryStore.movedMax + 2 {
            date(file, 1_600_000_000_000 + Int64(copy) * 3_600_000)
            #expect(try await look(store).redated == [id], "copy \(copy)")
            #expect(try await store.checkOriginal(id, .afterStart(doubtsWords: true)) == .same)
            #expect(try await look(store) == ChangedOriginals(), "a start in between")
        }
    }

    /// What touches it while the library is open says nothing of its volume.
    @Test func aFileTouchedAgainAndAgainIsStillAsked() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        for n in 1...5 {
            date(file, 1_600_000_000_000 + Int64(n) * 3_600_000)
            #expect(try await store.checkOriginal(id, .whileOpen) == .same)
        }
        date(file, 1_700_000_000_000)
        #expect(try await look(store).redated == [id])
    }

    @Test func aCancelledReadingChangesNothing() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        let known = try #require(try await store.pool.read { try KnownOriginal.of(id, $0) })
        try edited.write(to: file)
        let held = LibraryStore.held(
            at: known.path, store.package, downloads: false, isAway: store.isAway,
            isStopped: { true })
        #expect(try await store.settle(id, known, held, .whileOpen) == .unreadable)
        #expect(try await line(store, id)?.turn == 0)
        #expect(try await look(store).redated == [id])
    }

    /// The size and date kept are those from before the reading.
    @Test func aFileWrittenToWhileItIsReadIsFoundTheNextTime() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        date(file, 1_600_000_000_000)
        let known = try #require(try await store.pool.read { try KnownOriginal.of(id, $0) })
        let held = LibraryStore.held(
            at: known.path, store.package, downloads: false, isAway: store.isAway)
        guard case .holds(_, let mark) = held else {
            Issue.record("\(held)")
            return
        }
        #expect(mark.modified == 1_600_000_000_000)
        try edited.write(to: file)
        #expect(try await store.settle(id, known, held, .whileOpen) == .same)
        #expect(try await look(store).redated == [id])
        // Compared with a line that is no longer there: nothing is written.
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
        #expect(try await store.settle(id, known, held, .whileOpen) == .changing)
        #expect(try await store.items([id]).first?.sha256 == LibraryStore.sha256(edited))
    }

    /// What was read of it is a mixture, so nothing is concluded from it.
    @Test func aFileWrittenToHalfwayThroughIsLeftForLater() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        let known = try #require(try await store.pool.read { try KnownOriginal.of(id, $0) })
        // Asked between two pieces of the file, which stands in for the moment.
        let held = LibraryStore.held(
            at: known.path, store.package, downloads: false, isAway: store.isAway,
            isStopped: {
                try? Data("longer than the first bytes".utf8).write(to: file, options: [])
                return false
            })
        guard case .changing = held else {
            Issue.record("\(held)")
            return
        }
        #expect(try await store.settle(id, known, held, .whileOpen) == .changing)
        #expect(try await line(store, id)?.turn == 0)
        #expect(try await look(store).resized == [id])
    }

    /// A step or a reading that was at work on the earlier content brings nothing of it back.
    @Test func whatWasBegunOnEarlierContentIsNotKept() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        try await read(store, id, "wombat")
        let earlier = try #require(try await store.ingestTarget(id))
        try edited.write(to: file)
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
        let old = AnalysisResult(text: "wombat", textMethod: "t")
        #expect(try await !store.recordAnalysis(id, old, turn: earlier.turn))
        #expect(
            try await !store.recordAnalysisFailure(id, method: "t", reason: "x", turn: earlier.turn)
        )
        #expect(
            try await !store.recordAppearance(id, placeholder: 1, palette: [], turn: earlier.turn))
        #expect(
            try await !store.recordMediaFacts(
                id, MediaFacts(mime: nil, byteSize: 1, width: 1, height: 1, duration: nil),
                turn: earlier.turn))
        #expect(try await !store.setIngestState(id, .ready, turn: earlier.turn))
        #expect(try await store.ingestTarget(id)?.state == .pending)
        #expect(try await store.imageTexts([id])[id] == .pending)
        #expect(try await store.ingestTarget(id)?.isStill(earlier) == false)
    }

    /// Read first of all, since a search finds it by the words of the earlier one until then.
    @Test func aReplacedPictureIsReadBeforeThoseThatWait() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (old, file) = try await saved(store, first)
        try await read(store, old, "wombat")
        for n in 1...3 {
            let (id, _) = try await saved(store, Data("picture \(n)".utf8), "\(n).png")
            try await store.setIngestState(id, .ready)
        }
        var backlog = try await store.analysisBacklog()
        try edited.write(to: file)
        #expect(try await store.checkOriginal(old, .whileOpen) == .replaced)
        try await store.setIngestState(old, .ready)
        for (row, replaced) in try await store.unreadRows(among: [old]) {
            #expect(replaced)
            backlog.insert(row, .reading, urgent: replaced)
        }
        #expect(backlog.count(.reading) == 4)
        let next = try #require(backlog.next)
        #expect(try await store.analysisCandidate(next.row, next.need)?.id == old)
        backlog.remove(next.row, next.need)
        let after = try #require(backlog.next)
        #expect(try await store.analysisCandidate(after.row, after.need)?.id != old)
        #expect(backlog.count(.reading) == 3)
    }

    // MARK: What is no file of its own

    enum Put: CaseIterable { case linkOut, linkIn, folder, pipe }

    /// Whatever somebody puts in an original's place, only a file there is read, and what is known of
    /// the save stays.
    @Test(arguments: Put.allCases)
    func onlyAFileIsReadInAnOriginalsPlace(_ put: Put) async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        let (_, other) = try await saved(store, Data("another".utf8), "b.png")
        try await read(store, id, "wombat")
        let secret = dir.url.appending(path: "secret.txt")
        try edited.write(to: secret)
        try FileManager.default.removeItem(at: file)
        switch put {
        case .linkOut: #expect(symlink(secret.path, file.path) == 0)
        case .linkIn: #expect(symlink(other.path, file.path) == 0)
        case .folder:
            try FileManager.default.createDirectory(at: file, withIntermediateDirectories: false)
        case .pipe: #expect(mkfifo(file.path, 0o600) == 0)
        }
        #expect(try await look(store) == ChangedOriginals())
        #expect(try await !store.mayHaveChanged(id))
        #expect(try await store.checkOriginal(id, .whileOpen) == .unreadable)
        #expect(try await store.ingestTarget(id)?.state == .ready)
        #expect(try await found(store, "wombat") == [id])
        #expect(try await store.items([id]).first?.sha256 == LibraryStore.sha256(first))
    }

    /// The watcher, the look at a start and an add of the same bytes, all at once.
    @Test func manyReadingsOfOneChangeCountItOnce() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        for round in 1...20 {
            let (id, file) = try await saved(store, Data("before \(round)".utf8), "\(round).png")
            let new = Data("after \(round), and longer".utf8)
            try new.write(to: file)
            async let checks = withTaskGroup(of: OriginalCheck?.self) { group in
                for n in 0..<6 {
                    group.addTask {
                        try? await store.checkOriginal(
                            id, n.isMultiple(of: 2) ? .whileOpen : .afterStart(doubtsWords: true))
                    }
                }
                return await group.reduce(into: [OriginalCheck?]()) { $0.append($1) }
            }
            async let added = store.addItems([
                NewItem(.data(new, mime: "image/png", fileName: "again.png"))
            ])
            let (all, outcomes) = (await checks, try await added.outcomes)
            #expect(all.count { $0 == .replaced } == 1, "\(all)")
            #expect(try await line(store, id)?.turn == 1)
            // One save alone answers for the bytes, whichever came first.
            let digest = LibraryStore.sha256(new)
            let holders = try await store.pool.read {
                try String.fetchAll(
                    $0, sql: "SELECT id FROM items WHERE sha256 = ?", arguments: [digest])
            }
            #expect(holders.count == 1, "\(outcomes)")
        }
    }

    // MARK: iCloud

    /// Any reading fails here, as the file gives no permission: what is answered was not read.
    @Test func aFileInICloudIsNeverReadForThis() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        try await read(store, id, "wombat")
        store.givenAway.withLock { $0 = { $0.hasSuffix(file.lastPathComponent) } }
        #expect(chmod(file.path, 0) == 0)
        #expect(try await look(store) == ChangedOriginals())
        #expect(
            try await store.addItems([
                NewItem(.data(first, mime: "image/png", fileName: "again.png"))
            ]).outcomes == [.duplicate(id, trashed: false, hidden: false)],
            "known by its size and date")
        #expect(chmod(file.path, 0o644) == 0)

        // Changed on another Mac: known to be another, and left until it is back.
        try edited.write(to: file)
        #expect(try await look(store) == ChangedOriginals())
        #expect(try await !store.mayHaveChanged(id))
        #expect(try await store.checkOriginal(id, .whileOpen) == .away)
        #expect(try await found(store, "wombat") == [id])
        store.givenAway.withLock { $0 = nil }
        #expect(try await look(store).redated == [id])
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
        #expect(try await store.imageTexts([id])[id] == .pending)
    }

    /// Its size and date do not speak for it any more, so only its bytes can: they are brought back.
    @Test func aDuplicateOfOneThatChangedInICloudIsRead() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        try edited.write(to: file)
        store.givenAway.withLock { $0 = { $0.hasSuffix(file.lastPathComponent) } }
        let outcome = try await store.addItems([
            NewItem(.data(first, mime: "image/png", fileName: "again.png"))
        ]).outcomes.first
        guard case .added(let new)? = outcome else {
            Issue.record("the library no longer has these bytes: \(String(describing: outcome))")
            return
        }
        #expect(new != id)
    }

    // MARK: A library from before

    /// As an earlier version left it: nothing noted of any file.
    private func forget(_ store: LibraryStore) async throws {
        try await store.pool.write { try $0.execute(sql: "DELETE FROM original_reads") }
    }

    @Test func theFirstLookNotesWhatNothingSpeaksAgainst() async throws {
        let dir = try TempDir()
        // By the real clock, as the files are.
        let store = try LibraryStore.create(at: dir.libraryURL, name: "Test")
        var ids: [ItemID] = []
        var files: [URL] = []
        for n in 0..<6 {
            let (id, file) = try await saved(store, Data("picture \(n)".utf8), "\(n).png")
            date(file, 1_600_000_000_000)
            ids.append(id)
            files.append(file)
            try await read(store, id, "wombat\(n)")
        }
        // Files are read later than they were touched last.
        try await store.pool.write { db in
            try db.execute(sql: "UPDATE item_analysis SET analyzed_at = analyzed_at + 60000")
        }
        // 1: another size. 2: written after its words were read, as long as before. 3: replaced by an
        // older file. 4: only touched after them. 5: gone.
        try Data("a longer picture".utf8).write(to: files[1])
        try Data("picture X".utf8).write(to: files[2])
        date(files[2], Date().millis + 120_000)
        date(files[4], Date().millis + 120_000)
        try FileManager.default.removeItem(at: files[5])
        try await store.pool.write { [ids] db in
            try db.execute(
                sql: "UPDATE item_analysis SET analyzed_at = 1700000000000 WHERE item_id = ?",
                arguments: [ids[3].rawValue])
        }
        try Data("picture Y".utf8).write(to: files[3])
        date(files[3], 1_600_000_000_000)
        try await forget(store)

        let looked = try await look(store)
        #expect(looked.resized == [ids[1]])
        #expect(looked.laterThanWords == [ids[2], ids[4]])
        #expect(looked.redated == [ids[3]])
        #expect(looked.unknown == 5)
        #expect(
            try await line(store, ids[0])?.sha256 == LibraryStore.sha256(Data("picture 0".utf8)))
        #expect(try await line(store, ids[5]) == nil)
        #expect(try await store.checkOriginal(ids[1], .whileOpen) == .replaced)
        #expect(try await store.checkOriginal(ids[2], .afterStart(doubtsWords: false)) == .replaced)
        #expect(try await store.checkOriginal(ids[3], .whileOpen) == .replaced)
        #expect(try await store.checkOriginal(ids[5], .whileOpen) == .missing)
        // It holds what its row says; whether its words were read since nobody can tell.
        #expect(try await store.checkOriginal(ids[4], .whileOpen) == .same)
        #expect(try await line(store, ids[4]) == nil, "not declared fresh")
        let digest = try await store.items([ids[4]]).first?.sha256
        #expect(try await store.checkOriginal(ids[4], .afterStart(doubtsWords: true)) == .doubted)
        #expect(try await store.items([ids[4]]).first?.sha256 == digest && digest != nil)
        // Nothing of it is lost while it waits to be read again, and its previews are of what it holds.
        #expect(try await found(store, "wombat4") == [ids[4]])
        #expect(try await store.ingestTarget(ids[4])?.state == .ready)
        #expect(try await store.waiting(for: .reading) == [ids[4]])
        #expect(try await look(store).unknown == 0)
    }

    @Test func aCopiedLibraryIsNotReadAnew() async throws {
        let dir = try TempDir()
        let store = try LibraryStore.create(at: dir.libraryURL, name: "Test")
        let (id, file) = try await saved(store, first)
        try await read(store, id, "wombat")
        date(file, Date().millis + 120_000)
        try await forget(store)
        #expect(try await look(store).laterThanWords == [id])
        #expect(try await store.checkOriginal(id, .afterStart(doubtsWords: false)) == .same)
        #expect(try await found(store, "wombat") == [id])
        #expect(try await look(store) == ChangedOriginals())
    }

    // MARK: After a restore

    @Test func afterARestoreExactlyWhatChangedSinceIsReadAgain() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let (a, fileA) = try await saved(store, first)
        let (b, _) = try await saved(store, Data("untouched".utf8), "b.png")
        try await read(store, a, "wombat")
        try await read(store, b, "numbat")
        let copy = try store.snapshot(reason: .daily)
        try edited.write(to: fileA)
        #expect(try await store.checkOriginal(a, .whileOpen) == .replaced)
        try await read(store, a, "quokka")
        try await store.close()

        try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy, now: clock.now)
        let restored = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(try await found(restored, "wombat") == [a], "the copy's words, of a file that went")
        let looked = try await look(restored)
        #expect(looked.redated == [a] && looked.resized.isEmpty && looked.unknown == 0)
        #expect(try await restored.checkOriginal(a, .whileOpen) == .replaced)
        #expect(try await restored.waiting(for: .reading).isEmpty, "after ingest, not before")
        try await read(restored, a, "quokka")
        #expect(try await found(restored, "quokka") == [a])
        #expect(try await found(restored, "wombat").isEmpty)
        #expect(try await found(restored, "numbat") == [b])
        try await restored.close()
    }

    // MARK: Other files

    @Test func aPDFThatTookAnothersPlaceIsCountedAndReadAnew() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let outcome = try await store.addItems([
            NewItem(.data(first, mime: "application/pdf", fileName: "a.pdf"))
        ]).outcomes.first
        guard case .added(let id)? = outcome else { throw StoreError.invalid("not added") }
        let path = try #require(try await store.ingestTarget(id)?.originalPath)
        try await store.recordPDF(id, .ready(count: 1, sizes: []), of: path)
        _ = try await store.recordPageTexts(
            id, from: 1, [PageWords(text: "kelp", truncated: false)], of: path)
        #expect(try await found(store, "kelp") == [id])
        let file = try #require(try await store.originalFileURL(for: id))
        try edited.write(to: file)
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
        #expect(try await store.pdfPages(id)?.pages == nil)
        #expect(try await found(store, "kelp") == [id], "until its pages are counted")

        // What was begun on the earlier one, also when its end comes after the new one was counted.
        let old = [PageWords(text: "kelp", truncated: false)]
        let one = PDFFacts.ready(count: 1, sizes: [])
        #expect(try await !store.recordPDF(id, one, of: path, turn: 0))
        #expect(try await store.pdfPages(id)?.pages == nil)
        #expect(try await store.recordPDF(id, one, of: path, turn: 1))
        #expect(try await found(store, "kelp").isEmpty)
        #expect(try await !store.recordPageTexts(id, from: 1, old, of: path, turn: 0))
        try await store.endPageTexts(id, turn: 0)
        #expect(try await store.pdfPages(id)?.pages?.textDone == false)
        #expect(try await found(store, "kelp").isEmpty)
        _ = try await store.recordPageTexts(
            id, from: 1, [PageWords(text: "dulse", truncated: false)], of: path, turn: 1)
        #expect(try await found(store, "dulse") == [id])
    }

    /// What ingest gave up on since is tried again at a start, and a PDF is not counted and read anew
    /// each time because its words cannot be read.
    @Test(arguments: ["ingest.probe", "ingest.small", "ingest.large", "ingest.pages"])
    func whatFailedSinceIsTriedAgainButForTheWordsOfAPDF(_ step: String) async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        let (untouched, _) = try await saved(store, Data("another".utf8), "b.png")
        try edited.write(to: file)
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
        for item in [id, untouched] {
            try await store.enqueue([JobSpec(kind: step, itemID: item)])
            let job = try #require(try await store.claimJobs(prefix: "ingest.", limit: 1).first)
            try await store.failJob(job.id, error: "no")
        }
        #expect(try await store.failedSinceReplaced() == (step == "ingest.pages" ? [] : [id]))
    }

    /// The same content under a new date, written by the library itself: nothing to compare.
    @Test func anOriginalThatWasPutBackIsNotedAsItIsNow() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let (id, file) = try await saved(store, first)
        date(file, 1_600_000_000_000)
        #expect(try await store.checkOriginal(id, .whileOpen) == .same)
        try FileManager.default.removeItem(at: file)
        #expect(
            try await store.addItems([
                NewItem(.data(first, mime: "image/png", fileName: "again.png"))
            ]).outcomes
                == [.duplicate(id, trashed: false, hidden: false, putBack: .restored)])
        #expect(try await line(store, id)?.mark == FileLook.at(file.path)?.mark)
        #expect(try await look(store) == ChangedOriginals())
    }

    /// What was noted is of the picture that left, and an undo or another one brings a file of its
    /// own.
    @Test func nothingStaysNotedOfALinksPictureThatWasTakenAway() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let facts = LinkPictureFacts(
            mime: "image/png", fileExtension: "png", width: 30, height: 20)
        let outcome = try await store.addItems([
            NewItem(.url("https://example.com/work"), picture: .picture(first, facts))
        ]).outcomes.first
        guard case .added(let id)? = outcome else { throw StoreError.invalid("not added") }
        #expect(try await line(store, id)?.sha256 == LibraryStore.sha256(first))
        #expect(try await store.items([id]).first?.sha256 == nil, "matched by its address")
        let removal = try #require(
            try await store.updateItemDetails(id, ItemDetailsPatch(removesPicture: true)))
        let lines = {
            try await store.pool.read {
                try Int.fetchOne($0, sql: "SELECT COUNT(*) FROM original_reads")
            }
        }
        #expect(try await lines() == 0)
        try await store.undo(removal)
        #expect(try await lines() == 0)
        let file = try #require(try await store.originalFileURL(for: id))
        #expect(try await store.checkOriginal(id, .whileOpen) == .same)
        try edited.write(to: file)
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
        #expect(try await store.items([id]).first?.sha256 == nil)
    }

    /// Undoing and redoing an add leaves a file nothing is noted of, and its words are not the
    /// journal's to know.
    @Test func anItemThatCameBackIsLookedAtAsOneFromBefore() async throws {
        let dir = try TempDir()
        let store = try LibraryStore.create(at: dir.libraryURL, name: "Test")
        let (id, file) = try await saved(store, first)
        try await read(store, id, "wombat")
        let add = try #require(try await store.activity().first { $0.kind == "items.add" }?.id)
        let undo = try #require(try await store.undo(add))
        try Data("a longer picture".utf8).write(to: file)
        try await store.undo(undo)
        #expect(try await line(store, id) == nil)
        try await store.setIngestState(id, .ready)
        #expect(try await look(store).resized == [id])
        #expect(try await store.checkOriginal(id, .whileOpen) == .replaced)
    }
}
