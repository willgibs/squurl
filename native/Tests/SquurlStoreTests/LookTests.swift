import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlStore

/// The look through the whole database, when an opening puts it off until the library is open.
@Suite(.timeLimit(.minutes(5))) struct LookTests {
    /// Opens the library as the app does.
    static func opened(_ dir: TempDir, _ clock: TestClock) throws -> LibraryStore {
        var options = clock.options
        options.looksAfter = true
        // A library of a test is looked through in a moment, and would never owe anything.
        options.looksFirstFor = .zero
        return try LibraryStore.open(at: dir.libraryURL, options: options)
    }

    /// A closed library whose look is due; with `items`, one whose look takes a while.
    static func due(items: Int = 0) async throws -> (TempDir, TestClock) {
        let (dir, clock) = (try TempDir(), TestClock())
        let store = try makeStore(dir, clock: clock)
        if items > 0 {
            try store.seedSyntheticItems(
                count: items, start: clock.now, taggedEvery: 10, tag: .generate(at: clock.now))
        }
        try await store.close()
        // SQLite leaves the newest pages in the log, where nothing done to the database would reach them.
        DatabaseFiles.foldWAL(into: store.package.databaseURL)
        clock.advance(25 * 3600)
        return (dir, clock)
    }

    static func isMarked(_ store: LibraryStore) -> Bool {
        FileManager.default.fileExists(atPath: store.package.damagedURL.path)
    }

    static func isDamage(_ error: any Error) -> Bool {
        if case StoreError.integrityCheckFailed = error { true } else { false }
    }

    // MARK: When it looks

    @Test func aDueLookWaitsUntilTheLibraryIsOpenAndIsThenOwedNoMore() async throws {
        let (dir, clock) = try await Self.due()
        let store = try Self.opened(dir, clock)
        #expect(!store.ranIntegrityCheck && !store.isLookedThrough)
        // It can be written to before it was looked through.
        _ = try await store.addItem(fromFile: try dir.png("a.png"))
        #expect(store.lookThrough() == .passed)
        #expect(store.isLookedThrough)
        try await store.close()
        let next = try Self.opened(dir, clock)
        #expect(!next.ranIntegrityCheck && next.isLookedThrough)
        try await next.close()
    }

    @Test func onlyWhoAsksForItGetsAnOpeningThatDoesNotLook() async throws {
        let (dir, clock) = try await Self.due()
        let store = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        #expect(store.ranIntegrityCheck && store.isLookedThrough)
        try await store.close()
    }

    /// Damage is likeliest then, what is typed before it is found would be lost, and whatever ended
    /// Squurl would do so at every start.
    @Test func afterABadEndItComesBeforeTheOpening() async throws {
        let (dir, clock) = (try TempDir(), TestClock())
        let store = try makeStore(dir, clock: clock)
        // The lock goes with the process, and nothing is closed.
        store.lock.release()
        let next = try Self.opened(dir, clock)
        #expect(next.ranIntegrityCheck && next.isLookedThrough)
        try await next.close()
        // A run that ended while it owed the look of the day is no other.
        clock.advance(25 * 3600)
        let owing = try Self.opened(dir, clock)
        #expect(!owing.isLookedThrough)
        owing.lock.release()
        let last = try Self.opened(dir, clock)
        #expect(last.ranIntegrityCheck && last.isLookedThrough)
        try await last.close()
    }

    /// A migration writes to every part of the database: what is wrong there is found before.
    @Test func aMigrationIsNotLetInBeforeIt() async throws {
        let (dir, clock) = try await Self.due()
        var options = clock.options
        options.looksAfter = true
        options.extraMigrations = [("later", { _ in })]
        let store = try LibraryStore.open(at: dir.libraryURL, options: options)
        #expect(store.ranIntegrityCheck && store.isLookedThrough)
        try await store.close()
    }

    @Test func oneThatIsCutShortIsOwedByTheNextOpening() async throws {
        let (dir, clock) = try await Self.due()
        let store = try Self.opened(dir, clock)
        store.endLook()
        #expect(store.lookThrough() == .stopped)
        #expect(!store.isLookedThrough)
        try await store.close()
        // Within the day, and closed as it should be.
        let next = try Self.opened(dir, clock)
        #expect(!next.isLookedThrough)
        #expect(next.lookThrough() == .passed)
        try await next.close()
    }

    @Test func oneThatRunsEndsWhenItIsToldTo() async throws {
        let (dir, clock) = try await Self.due(items: 5_000)
        let store = try Self.opened(dir, clock)
        let asked = Mutex(0)
        let outcome = store.lookThrough {
            asked.withLock { $0 += 1 }
            store.endLook()
            return true
        }
        #expect(outcome == .stopped)
        #expect(asked.withLock { $0 } == 1)
        #expect(!store.isLookedThrough && !Self.isMarked(store))
        try await store.close()
    }

    @Test func aLibraryThatClosesCutsItShort() async throws {
        let (dir, clock) = try await Self.due(items: 5_000)
        let store = try Self.opened(dir, clock)
        let begun = Mutex(false)
        let looking = Task.detached {
            await withCheckedContinuation { done in
                DispatchQueue.global().async {
                    let outcome = store.lookThrough {
                        begun.withLock { $0 = true }
                        return true
                    }
                    done.resume(returning: outcome)
                }
            }
        }
        while !begun.withLock({ $0 }) { try await Task.sleep(for: .milliseconds(1)) }
        try await store.close()
        #expect(await looking.value == .stopped)
        #expect(!Self.isMarked(store))
    }

    // MARK: Another library in its place

    /// The folder was moved while the library was open, and another put where it was: what is there
    /// says nothing of the one that is open, and nothing is written into it.
    @Test(arguments: [false, true])
    func whatHasComeToItsPlaceIsNotLookedAt(_ isDamaged: Bool) async throws {
        let (dir, clock) = try await Self.due()
        let other = try CopySafetyTests.Damaged()
        if !isDamaged { try other.repair() }
        let store = try Self.opened(dir, clock)
        try FileManager.default.moveItem(
            at: dir.libraryURL, to: dir.url.appending(path: "Aside.squurllibrary"))
        try FileManager.default.moveItem(at: other.dir.libraryURL, to: dir.libraryURL)
        #expect(store.lookThrough() == .stopped)
        #expect(!store.isLookedThrough && !Self.isMarked(store))
        try await store.close()
    }

    // MARK: One that cannot be made

    /// No copy is made until it has passed, so a person hears of it as of copies that fail.
    @Test func oneThatCannotBeMadeCountsAsACopyThatFailed() async throws {
        let (dir, clock) = try await Self.due()
        let store = try Self.opened(dir, clock)
        let file = store.package.databaseURL.path
        try #require(chmod(file, 0) == 0)
        #expect(store.lookThrough() == .stopped)
        chmod(file, 0o644)
        #expect(store.backupRecord.failure?.since == clock.now.millis)
        #expect(store.lookThrough() == .passed)
        try await store.close()
    }

    @Test func oneThatIsCutShortIsNoCopyThatFailed() async throws {
        let (dir, clock) = try await Self.due()
        let store = try Self.opened(dir, clock)
        store.endLook()
        #expect(store.lookThrough() == .stopped)
        #expect(store.backupRecord.failure == nil)
        try await store.close()
    }

    // MARK: Whom it gives way to

    /// Who opens Squurl for half a minute at a time would else never have a look that ended.
    @Test func afterADayItWaitsForNobody() async throws {
        let (dir, clock) = try await Self.due()
        let store = try Self.opened(dir, clock)
        #expect(store.lookMayWait)
        try await store.close()
        clock.advance(24 * 3600)
        let next = try Self.opened(dir, clock)
        #expect(!next.isLookedThrough && !next.lookMayWait)
        #expect(next.lookThrough() == .passed)
        try await next.close()
        // It begins anew with the next one that is due.
        clock.advance(25 * 3600)
        let last = try Self.opened(dir, clock)
        #expect(!last.isLookedThrough && last.lookMayWait)
        try await last.close()
    }

    /// It was written down while the clock was ahead. Until its day has come, nothing would be looked through.
    @Test func oneFromDaysToComeSaysNothing() async throws {
        let (dir, clock) = try await Self.due()
        clock.advance(365 * 24 * 3600)
        let ahead = try Self.opened(dir, clock)
        #expect(ahead.lookThrough() == .passed)
        try await ahead.close()
        clock.advance(-364 * 24 * 3600)
        let store = try Self.opened(dir, clock)
        #expect(!store.isLookedThrough && !store.lookMayWait)
        #expect(store.lookThrough() == .passed)
        try await store.close()
        let next = try Self.opened(dir, clock)
        #expect(next.isLookedThrough)
        try await next.close()
    }

    @Test func oneThatWaitsForNobodyDoesNotAsk() async throws {
        let (dir, clock) = try await Self.due(items: 5_000)
        clock.advance(24 * 3600)
        let store = try Self.opened(dir, clock)
        let asked = Mutex(0)
        let outcome = store.lookThrough {
            asked.withLock { $0 += 1 }
            return true
        }
        #expect(outcome == .passed && asked.withLock { $0 } == 0)
        try await store.close()
    }

    // MARK: Until it has passed

    @Test func nothingIsCopiedOrTakenAwayByItself() async throws {
        let (dir, clock) = (try TempDir(), TestClock())
        let store = try makeStore(dir, clock: clock)
        let old = try await store.addItem(fromFile: try dir.png("old.png")).itemID
        try await store.trash([old])
        try await store.close()
        clock.advance(31 * 86_400)
        let next = try Self.opened(dir, clock)
        func isThere() throws -> Bool {
            try next.pool.read { db in
                try Bool.fetchOne(
                    db, sql: "SELECT EXISTS (SELECT 1 FROM items WHERE id = ?)",
                    arguments: [old.rawValue]) == true
            }
        }
        #expect(try next.snapshotIfDue() == nil)
        #expect(try next.snapshots().isEmpty)
        #expect(try isThere())
        #expect(next.lookThrough() == .passed)
        try next.expire()
        #expect(try !isThere())
        #expect(try next.snapshotIfDue() != nil)
        try await next.close()
    }

    // MARK: Damage

    @Test func aBrokenPageIsFoundAfterTheOpeningAndBeforeTheNextOne() async throws {
        let damaged = try CopySafetyTests.Damaged()
        damaged.clock.advance(25 * 3600)
        let store = try Self.opened(damaged.dir, damaged.clock)
        guard case .damaged(let problems) = store.lookThrough() else {
            Issue.record("not found")
            return
        }
        #expect(!problems.isEmpty && !store.isLookedThrough)
        #expect(try store.snapshotIfDue() == nil)
        #expect(Self.isMarked(store))
        try await store.close()
        // Within the day and closed as it should be: the next opening knows all the same.
        #expect { try Self.opened(damaged.dir, damaged.clock) } throws: { Self.isDamage($0) }
        #expect {
            try LibraryStore.open(at: damaged.dir.libraryURL, options: damaged.clock.options)
        } throws: {
            Self.isDamage($0)
        }
        // Whole again, whoever did that: it opens after a look, and is as any other from then on.
        try damaged.repair()
        let whole = try Self.opened(damaged.dir, damaged.clock)
        #expect(whole.ranIntegrityCheck && whole.isLookedThrough && !Self.isMarked(whole))
        try await whole.close()
    }

    // MARK: In a moment

    /// Most libraries are small, and are looked through before anything reads them.
    @Test func aSmallLibraryIsLookedThroughBeforeItOpens() async throws {
        let (dir, clock) = try await Self.due(items: 200)
        var options = clock.options
        options.looksAfter = true
        options.looksFirstFor = .seconds(60)
        let store = try LibraryStore.open(at: dir.libraryURL, options: options)
        #expect(store.ranIntegrityCheck && store.isLookedThrough)
        try await store.close()
    }

    /// What was begun and cut short says nothing: neither that it is whole nor that it is not.
    @Test func whatDoesNotEndInAMomentIsOwed() async throws {
        let (dir, clock) = try await Self.due(items: 3_000)
        var options = clock.options
        options.looksAfter = true
        for microseconds in [1, 100, 500, 1000, 2000, 4000] {
            clock.advance(25 * 3600)
            options.looksFirstFor = .microseconds(microseconds)
            let store = try LibraryStore.open(at: dir.libraryURL, options: options)
            #expect(store.ranIntegrityCheck == store.isLookedThrough)
            #expect(store.searchIndexesMadeAgain.isEmpty && !Self.isMarked(store))
            #expect(store.lookThrough() == .passed)
            try await store.close()
        }
    }

    // MARK: What can be made again

    static func matches(_ word: String, in store: LibraryStore) async throws -> Int? {
        try await store.pool.read { db in
            try Int.fetchOne(
                db, sql: "SELECT count(*) FROM item_search WHERE item_search MATCH ?",
                arguments: [word])
        }
    }

    /// Whatever is wrong with the search index alone keeps nobody out, and is not called damage. It
    /// is made again behind the opening or, where the database has to be closed for it, by the next.
    @Test(arguments: SearchIndexAgainTests.Disagreement.allCases)
    func aSearchIndexThatDisagreesIsNoDamage(
        _ disagreement: SearchIndexAgainTests.Disagreement
    ) async throws {
        let dir = try TempDir()
        let clock = TestClock(Date())
        let package = try await SearchIndexAgainTests.made(dir, clock)
        try disagreement.make(package)
        clock.advance(25 * 3600)
        var store = try Self.opened(dir, clock)
        if store.lookThrough() == .leftToOpening {
            #expect(!store.isLookedThrough)
            try await store.close()
            store = try Self.opened(dir, clock)
        }
        #expect(store.isLookedThrough && !Self.isMarked(store))
        #expect(store.searchIndexesMadeAgain.contains("item_search"))
        #expect(try await Self.matches("teal", in: store) == 1)
        #expect(try await Self.matches("ghost", in: store) == 0)
        try await store.close()
        let next = try Self.opened(dir, clock)
        #expect(!next.ranIntegrityCheck && next.isLookedThrough)
        #expect(next.searchIndexesMadeAgain.isEmpty)
        try await next.close()
    }

    /// Nothing is made while the library is open: the next opening does it, with all that came meanwhile.
    @Test(arguments: ["TRIGGER item_search_insert", "INDEX items_trashed"])
    func aPartThatIsGoneIsLeftToTheNextOpening(_ part: String) async throws {
        let (dir, clock) = (try TempDir(), TestClock(Date()))
        let package = try await SearchIndexAgainTests.made(dir, clock)
        try SearchIndexAgainTests.change(package, "DROP \(part)")
        clock.advance(25 * 3600)
        let store = try Self.opened(dir, clock)
        #expect(!store.ranIntegrityCheck)
        let id = try await store.addItem(fromFile: dir.png("later.png", seed: 9)).itemID
        _ = try await store.updateItemDetails(id, ItemDetailsPatch(title: .set("ochre")))
        let before = try await store.pool.read { db in try SchemaObject.all(in: db).count }
        #expect(store.lookThrough() == .leftToOpening)
        #expect(Self.isMarked(store) && !store.isLookedThrough)
        #expect(try await store.pool.read { db in try SchemaObject.all(in: db).count } == before)
        try await store.close()
        let next = try Self.opened(dir, clock)
        #expect(next.ranIntegrityCheck && next.isLookedThrough && !Self.isMarked(next))
        let missing = try await next.pool.read { db in try LibraryStore.check(db).missing.count }
        #expect(missing == 0)
        #expect(try await Self.matches("ochre", in: next) == 1)
        #expect(try await Self.matches("teal", in: next) == 1)
        try await next.close()
    }

    /// A value that would end Squurl as it is read, of those that SQLite itself sees.
    @Test func aValueNobodyCanReadIsLeftToTheNextOpening() async throws {
        let (dir, clock) = (try TempDir(), TestClock(Date()))
        let package = try await SearchIndexAgainTests.made(dir, clock)
        try ValuesMendedTests.change(
            package, whileItSays: [("added_at INTEGER NOT NULL", "added_at INTEGER")],
            "UPDATE items SET added_at = NULL")
        clock.advance(25 * 3600)
        let store = try Self.opened(dir, clock)
        #expect(!store.ranIntegrityCheck)
        #expect(store.lookThrough() == .leftToOpening)
        #expect(Self.isMarked(store))
        try await store.close()
        let next = try Self.opened(dir, clock)
        #expect(next.ranIntegrityCheck && next.isLookedThrough && !Self.isMarked(next))
        let kind = try await next.pool.read { db in
            try String.fetchOne(db, sql: "SELECT typeof(added_at) FROM items")
        }
        #expect(kind == "integer")
        #expect(try await next.mended() != nil)
        try await next.close()
    }

    /// One of the right type that breaks its column's rule, which is seen only by who could write.
    @Test func aValueThatBreaksARuleIsLeftToTheNextOpening() async throws {
        let (dir, clock) = try await Self.due(items: 3_000)
        try SearchIndexAgainTests.change(
            LibraryPackage(root: dir.libraryURL),
            """
            PRAGMA ignore_check_constraints = ON;
            UPDATE item_tags SET origin = 'usgr'
            WHERE item_id = (SELECT item_id FROM item_tags ORDER BY item_id LIMIT 1 OFFSET 150)
            """)
        let store = try Self.opened(dir, clock)
        #expect(!store.ranIntegrityCheck)
        #expect(store.lookThrough() == .leftToOpening)
        try await store.close()
        let next = try Self.opened(dir, clock)
        #expect(next.ranIntegrityCheck && next.isLookedThrough && !Self.isMarked(next))
        let broken = try await next.pool.read { db in
            try Int.fetchOne(db, sql: "SELECT count(*) FROM item_tags WHERE origin = 'usgr'")
        }
        #expect(broken == 0)
        #expect(try await next.mended() != nil)
        try await next.close()
    }

    /// Which migrations ran is asked before anything else, also before a look: a value there that cannot
    /// be read is damage at every start, and ends Squurl at none.
    @Test(arguments: [false, true])
    func whatSaysWhichMigrationsRanCanBeRead(_ wasClosed: Bool) async throws {
        let (dir, clock) = try await Self.due()
        let package = LibraryPackage(root: dir.libraryURL)
        try SearchIndexAgainTests.change(
            package,
            """
            UPDATE grdb_migrations SET identifier = CAST(identifier AS BLOB)
            WHERE identifier = 'v21_details'
            """)
        if !wasClosed { try FileManager.default.removeItem(at: package.cleanCloseURL) }
        for _ in 0..<2 {
            #expect { try Self.opened(dir, clock) } throws: { Self.isDamage($0) }
        }
    }

    /// A thing that search does not know, far from the first and the last: no glance sees that.
    @Test func whatSearchDoesNotKnowIsAddedBehindTheOpening() async throws {
        let (dir, clock) = try await Self.due(items: 3_000)
        let package = LibraryPackage(root: dir.libraryURL)
        try SearchIndexAgainTests.change(
            package,
            """
            DELETE FROM item_search
            WHERE rowid = (SELECT rid FROM items WHERE title = 'poster 1500')
            """)
        let store = try Self.opened(dir, clock)
        #expect(!store.ranIntegrityCheck)
        #expect(try await Self.matches("poster", in: store) == 29)
        #expect(store.lookThrough() == .passed)
        #expect(store.searchIndexesMadeAgain == ["item_search"] && !Self.isMarked(store))
        #expect(try await Self.matches("poster", in: store) == 30)
        try await store.close()
    }

    /// A page in the middle of it that cannot be read. What is open is closed for that.
    @Test func aPartOfItThatCannotBeReadIsLeftToTheNextOpening() async throws {
        let (dir, clock) = try await Self.due(items: 3_000)
        let package = LibraryPackage(root: dir.libraryURL)
        let answer = try SearchIndexAgainTests.tool(
            "/usr/bin/sqlite3",
            [
                package.databaseURL.path,
                """
                SELECT (pageno - 1) * pgsize FROM dbstat
                WHERE name = 'item_search_content' AND pagetype = 'leaf'
                ORDER BY pageno LIMIT 1 OFFSET 3
                """,
            ])
        let place = try #require(
            UInt64(String(decoding: answer, as: UTF8.self).trimmingCharacters(in: .newlines)))
        let file = try FileHandle(forWritingTo: package.databaseURL)
        try file.seek(toOffset: place)
        try file.write(contentsOf: Data(repeating: 0xFF, count: 60))
        try file.close()

        let store = try Self.opened(dir, clock)
        #expect(!store.ranIntegrityCheck)
        #expect(store.lookThrough() == .leftToOpening)
        #expect(!store.isLookedThrough && Self.isMarked(store))
        #expect(LibraryStore.damage(ofLibraryAt: dir.libraryURL) == nil, "it is no damage")
        #expect(try store.snapshotIfDue() == nil)
        try await store.close()
        // Within the day and closed as it should be, it looks before it opens.
        let next = try Self.opened(dir, clock)
        #expect(next.ranIntegrityCheck && next.isLookedThrough && !Self.isMarked(next))
        #expect(next.searchIndexesMadeAgain.contains("item_search"))
        #expect(try await Self.matches("poster", in: next) == 30)
        try await next.close()
        let third = try Self.opened(dir, clock)
        #expect(!third.ranIntegrityCheck && third.isLookedThrough)
        try await third.close()
    }

    /// What a crash or a full disk leaves most often: the end of the file is not there.
    @Test func aFileThatIsCutShortDoesNotOpen() async throws {
        let (dir, clock) = try await Self.due(items: 3_000)
        let file = try FileHandle(
            forUpdating: LibraryPackage(root: dir.libraryURL).databaseURL)
        try file.truncate(atOffset: try file.seekToEnd() / 2)
        try file.close()
        #expect { try Self.opened(dir, clock) } throws: { Self.isDamage($0) }
    }

    /// Found at a glance, on a day that owes no look.
    @Test func aBrokenSmallTableDoesNotOpen() async throws {
        let (dir, clock, _) = try await CopySafetyTests.crashed(.aPage)
        FileManager.default.createFile(
            atPath: LibraryPackage(root: dir.libraryURL).cleanCloseURL.path, contents: nil)
        #expect { try Self.opened(dir, clock) } throws: { Self.isDamage($0) }
    }

    /// Adding while it looks writes to every part it reads, the search index too.
    @Test func whatIsWrittenMeanwhileIsNoDamage() async throws {
        let (dir, clock) = try await Self.due(items: 2_000)
        let store = try Self.opened(dir, clock)
        let isOver = Mutex(false)
        async let writing = {
            var n = 0
            while !isOver.withLock({ $0 }) {
                n += 1
                let id = try await store.addItem(fromFile: try dir.png("\(n).png")).itemID
                if n % 5 == 0 { try await store.trash([id]) }
            }
            return n
        }()
        for _ in 0..<40 {
            store.look.become(.owed)
            #expect(store.lookThrough() == .passed)
        }
        isOver.withLock { $0 = true }
        #expect(try await writing > 0)
        try await store.close()
    }

    // MARK: What is known then

    @Test func whatCameSinceACopyIsCountedAndPlaced() async throws {
        let dir = try TempDir()
        let clock = TestClock()
        let store = try makeStore(dir, clock: clock)
        let earlier = try Snapshots.take(store.package, reason: .manual, now: clock.now)
        clock.advance(60)
        var ids: [ItemID] = []
        for seed in 1...3 {
            let file = try dir.png("\(seed).png", seed: UInt8(seed))
            ids.append(try await store.addItem(fromFile: file).itemID)
        }
        try await store.trash([ids[2]])
        clock.advance(60)
        let later = try Snapshots.take(store.package, reason: .daily, now: clock.now)
        try await store.close()
        #expect(LibraryStore.added(since: later) == nil)

        let queue = try DatabaseQueue(
            path: store.package.databaseURL.path, configuration: .searchWords)
        let known = try await queue.read { [package = store.package] db in
            try LibraryStore.sinceCopies(db, package)
        }
        try queue.close()
        LibraryStore.noteDamage(store.package, known)
        let since = try #require(LibraryStore.added(since: earlier))
        #expect(since.added == 2 && since.files == 2)
        let folder = try #require(since.folder)
        #expect(
            FileManager.default.fileExists(atPath: dir.libraryURL.appending(path: folder).path))
        let nothing = try #require(LibraryStore.added(since: later))
        #expect(nothing.added == 0 && nothing.files == 0 && nothing.folder == nil)
        // What is known stays when the next look cannot read as much.
        LibraryStore.noteDamage(store.package, nil)
        #expect(LibraryStore.added(since: earlier) == since)
    }

    @Test func nothingIsSaidOfALibraryThatCannotBeRead() async throws {
        let (dir, clock) = try await Self.due()
        try Data(repeating: 0x5A, count: 8_192).write(
            to: LibraryPackage(root: dir.libraryURL).databaseURL)
        #expect { try Self.opened(dir, clock) } throws: { Self.isDamage($0) }
        #expect(LibraryStore.damage(ofLibraryAt: dir.libraryURL) == nil)
    }

    /// The note lies in the library, and a library can come from anywhere.
    @Test func aNoteSomebodyElseWroteSaysOnlyWhatOneOfOursCould() async throws {
        let (dir, _) = try await Self.due()
        let place = LibraryPackage(root: dir.libraryURL).damagedURL
        func said(_ json: String) throws -> AddedSince? {
            try Data(json.utf8).write(to: place)
            return LibraryStore.damage(ofLibraryAt: dir.libraryURL)?.since.first
        }
        let own = try #require(
            try said(#"{"since":[{"copy":0,"added":2,"files":1,"folder":"originals/2026/12"}]}"#))
        #expect(own.folder == "originals/2026/12" && own.added == 2)
        for folder in ["../../Documents", "originals/2026/12/..", "Call 555 0100", ""] {
            let other = try said(
                #"{"since":[{"copy":0,"added":2,"files":1,"folder":"\#(folder)"}]}"#)
            #expect(other != nil && other?.folder == nil, "\(folder)")
        }
        #expect(try said(#"{"since":[{"copy":0,"added":-1,"files":0}]}"#) == nil)
        #expect(try said(#"{"since":[{"copy":0,"added":1,"files":5}]}"#) == nil)
        #expect(try said(String(repeating: " ", count: 20_000) + #"{"since":[]}"#) == nil)
        try FileManager.default.removeItem(at: place)
        let elsewhere = dir.url.appending(path: "elsewhere")
        try Data(#"{"since":[{"copy":0,"added":2,"files":1}]}"#.utf8).write(to: elsewhere)
        try FileManager.default.createSymbolicLink(at: place, withDestinationURL: elsewhere)
        #expect(LibraryStore.damage(ofLibraryAt: dir.libraryURL) == nil)
    }

    @Test func aCopyThatTakesItsPlaceIsNotCalledDamaged() async throws {
        let (dir, clock) = try await Self.due()
        let before = try LibraryStore.open(at: dir.libraryURL, options: clock.options)
        let copy = try before.snapshot()
        try await before.close()
        let package = LibraryPackage(root: dir.libraryURL)
        LibraryStore.noteDamage(package, nil)
        #expect(LibraryStore.looksFirst(package))
        try LibraryStore.restore(libraryAt: dir.libraryURL, from: copy)
        #expect(!LibraryStore.looksFirst(package))
    }
}
