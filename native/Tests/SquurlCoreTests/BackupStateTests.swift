import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// The app hears that daily copies fail once they have for three days with none that worked, and
/// why.
@Suite struct BackupStateTests {
    typealias Open = DailySnapshotCoreTests.Open

    private static func heard(_ o: Open, _ kind: API.ClientKind = .app) async throws
        -> API.BackupState?
    {
        let session = try await o.core.openSession(
            id: kind == .app ? o.store.appClientID : .generate(), name: kind.rawValue, kind: kind,
            scopes: [.read])
        defer { session.close() }
        let info = try await session.send("library.info").result
        guard let state = info["backup"] else { return nil }
        return try APICoders.decoder().decode(
            API.BackupState.self, from: JSONSerialization.data(withJSONObject: state))
    }

    /// Looks for a copy that is due, `days` later, as at a launch: opening a session is a write,
    /// and would put it off.
    private static func look(_ o: Open, after days: Double = 0) {
        o.clock.advance(days * 86_400)
        o.core.copyIfDue(now: o.clock.now, atStart: true)
    }

    private static func fill(_ o: Open) { room(o, free: 1000) }

    /// Puts numbers in the place of what the volume says; none, and it is asked again.
    private static func room(_ o: Open, free: Int64? = nil, withCleared: Int64? = nil) {
        o.store.givenRoom.withLock {
            $0 =
                free == nil && withCleared == nil
                ? nil : .init(free: free, withCleared: withCleared)
        }
    }

    private static func remembered(_ o: Open) throws -> BackupRecord.Failure? {
        try o.store.pool.read { db in BackupRecord.Failure.remembered(db) }
    }

    @Test func aFullDiskIsToldAfterThreeDaysAndNoLongerOnceACopyWorks() async throws {
        let o = try Open()
        #expect(try await Self.heard(o) == API.BackupState())
        Self.look(o)
        let made = o.clock.now
        #expect(try await Self.heard(o) == API.BackupState(lastAt: made))
        #expect(try Self.remembered(o) == nil)
        Self.fill(o)
        Self.look(o, after: 1)
        let since = o.clock.now
        // Hour by hour, as an app that stays open looks.
        for _ in 0..<71 {
            Self.look(o, after: 1.0 / 24)
            #expect(try await Self.heard(o) == API.BackupState(lastAt: made))
        }
        Self.look(o, after: 1.0 / 24)
        let state = try #require(try await Self.heard(o))
        let failing = try #require(state.failing)
        #expect(state.lastAt == made && failing.since == since && failing.reason == .noRoom)
        #expect(try #require(failing.bytesNeeded) > 1000)
        #expect(
            try FileManager.default.contentsOfDirectory(atPath: o.store.package.snapshotsURL.path)
                .count == 1, "nothing is left of a try")
        // Nobody else is told.
        for kind in API.ClientKind.allCases where kind != .app {
            #expect(try await Self.heard(o, kind) == nil, "\(kind)")
        }

        Self.room(o)
        Self.look(o)
        #expect(try await Self.heard(o) == API.BackupState(lastAt: o.clock.now))
        #expect(o.daily.count == 2)
        #expect(try Self.remembered(o) == nil)
        try await o.store.close()
    }

    /// The app is seldom open for three days on end: the library remembers. What it remembers says
    /// nothing until a copy fails in this run too.
    @Test func theLibraryRemembersFromOneLaunchToTheNext() async throws {
        var o = try Open()
        Self.look(o)
        let made = o.clock.now
        var since: Date?
        for day in 1...4 {
            try await o.store.close()
            o.clock.advance(86_400)
            o = try Open(again: o)
            #expect(try await Self.heard(o) == API.BackupState(lastAt: made), "day \(day)")
            Self.fill(o)
            Self.look(o)
            since = since ?? o.clock.now
            #expect(try await Self.heard(o)?.failing?.since == (day == 4 ? since : nil))
        }
        // The disk has room again at the next launch: nothing is said before the copy is made.
        try await o.store.close()
        o = try Open(again: o)
        #expect(try await Self.heard(o) == API.BackupState(lastAt: made))
        Self.look(o)
        #expect(try await Self.heard(o) == API.BackupState(lastAt: o.clock.now))
        try await o.store.close()
    }

    /// Days on which none was tried are no failures: a week between two of them counts as a day.
    @Test func aMacThatWasOffForAWeekIsNoWeekOfFailures() async throws {
        var o = try Open()
        Self.fill(o)
        Self.look(o)
        let since = o.clock.now
        try await o.store.close()
        o.clock.advance(7 * 86_400)
        o = try Open(again: o)
        Self.fill(o)
        Self.look(o)
        #expect(try await Self.heard(o) == API.BackupState())
        Self.look(o, after: 1)
        #expect(try await Self.heard(o) == API.BackupState())
        Self.look(o, after: 1)
        #expect(try await Self.heard(o)?.failing?.since == since)
        #expect(try await Self.heard(o)?.lastAt == nil)
        try await o.store.close()
    }

    /// A clock that goes back adds nothing and hides nothing, and a time to come is never named.
    @Test func aClockThatIsSetBack() async throws {
        let o = try Open()
        Self.look(o)
        let made = o.clock.now
        Self.fill(o)
        Self.look(o, after: 1)
        Self.look(o, after: 400)
        #expect(try await Self.heard(o)?.failing == nil, "a day, for all the clock says")
        Self.look(o, after: -400)
        Self.look(o, after: 1)
        Self.look(o, after: 1)
        let failing = try #require(try await Self.heard(o)?.failing)
        #expect(failing.since == made.addingTimeInterval(86_400))
        // Set back to before all of it.
        Self.look(o, after: -30)
        let earlier = o.clock.now
        #expect(
            try await Self.heard(o)
                == API.BackupState(
                    failing: .init(
                        since: earlier, reason: .noRoom, bytesNeeded: failing.bytesNeeded)))
        // The copy of a clock that was ahead is not the newest, and keeps none from being told.
        Self.room(o)
        Self.look(o)
        #expect(try await Self.heard(o) == API.BackupState(lastAt: earlier))
        #expect(o.daily.count == 2)
        try await o.store.close()
    }

    /// A restored library remembers what was so when it was copied; copies made since end that.
    @Test func aRestoredLibraryThatRemembersAFailure() async throws {
        var o = try Open()
        Self.fill(o)
        for _ in 0..<5 { Self.look(o, after: 1) }
        #expect(try await Self.heard(o)?.failing != nil)
        let copy = try o.store.snapshot()
        Self.room(o)
        Self.look(o, after: 1)
        let made = o.clock.now
        try await o.store.close()
        try LibraryStore.restore(libraryAt: o.store.package.root, from: copy, now: o.clock.now)
        o.clock.advance(2 * 86_400)
        o = try Open(again: o)
        #expect(try Self.remembered(o) != nil)
        #expect(try await Self.heard(o) == API.BackupState(lastAt: made))
        Self.fill(o)
        Self.look(o)
        #expect(try await Self.heard(o) == API.BackupState(lastAt: made))
        #expect(o.store.backupRecord.failure?.since == o.clock.now.millis)
        try await o.store.close()
    }

    /// Whatever stands in the row, the library opens, and the next failure starts over.
    @Test(arguments: [
        "'nonsense'", "''", "x'00ff'", "17", "'{\"since\":1}'",
        """
        '{"since":-9223372036854775808,"latest":9223372036854775807,"lasted":9223372036854775807,"reason":"failed"}'
        """,
        """
        '{"since":1,"latest":1,"lasted":300000000,"reason":"somethingElse"}'
        """,
    ])
    func aRowThatCannotBeRead(_ value: String) async throws {
        var o = try Open()
        try await o.store.pool.write { db in
            try db.execute(
                literal:
                    "INSERT INTO settings (key, value, rev) VALUES ('backup.failing', \(sql: value), 0)"
            )
        }
        try await o.store.close()
        o = try Open(again: o)
        Self.fill(o)
        Self.look(o)
        #expect(try await Self.heard(o) == API.BackupState())
        #expect(o.store.backupRecord.failure?.lasted == 0)
        #expect(try Self.remembered(o) == o.store.backupRecord.failure)
        try await o.store.close()
    }

    /// The disk is so full that the library cannot be written to: it stands while it is open.
    @Test func aFailureThatCannotBeNoted() async throws {
        let o = try Open()
        Self.fill(o)
        try await o.store.pool.writeWithoutTransaction { db in
            try db.execute(sql: "PRAGMA query_only = 1")
        }
        for _ in 0..<4 { Self.look(o, after: 1) }
        #expect(o.core.backupState().failing?.reason == .noRoom)
        #expect(try Self.remembered(o) == nil)
        try await o.store.pool.writeWithoutTransaction { db in
            try db.execute(sql: "PRAGMA query_only = 0")
        }
        Self.look(o, after: 1.0 / 24)
        #expect(try Self.remembered(o) == o.store.backupRecord.failure)
        try await o.store.close()
    }

    /// The folder is closed to Squurl while the library is open. (One that is when it opens keeps
    /// the library from opening, and the window says so.)
    @Test func aFolderThatCannotBeWrittenTo() async throws {
        let o = try Open()
        Self.look(o)
        let folder = o.store.package.snapshotsURL.path
        defer { chmod(folder, 0o755) }
        for mode: mode_t in [0o555, 0o000] {
            chmod(folder, mode)
            guard access(folder, W_OK) != 0 else { return }  // running as root: nothing fails
            for _ in 0..<4 { Self.look(o, after: 1) }
            let state = try #require(try await Self.heard(o))
            #expect(state.failing?.reason == .noAccess && state.failing?.bytesNeeded == nil)
            #expect(state.lastAt != nil, "what is known of the last one stays")
        }
        chmod(folder, 0o755)
        Self.look(o)
        #expect(try await Self.heard(o) == API.BackupState(lastAt: o.clock.now))
        try await o.store.close()
    }

    /// The folder could not be read for an hour, and today's copy is in it after all: nothing has
    /// failed, and nothing is remembered.
    @Test func aCopyThatIsFoundAgainEndsIt() async throws {
        let o = try Open()
        Self.look(o)
        let made = o.clock.now
        let folder = o.store.package.snapshotsURL.path
        chmod(folder, 0)
        defer { chmod(folder, 0o755) }
        guard access(folder, R_OK) != 0 else { return }  // running as root
        Self.look(o, after: 1.0 / 24)
        #expect(try Self.remembered(o) != nil)
        chmod(folder, 0o755)
        Self.look(o, after: 1.0 / 24)
        #expect(o.store.backupRecord == BackupRecord(lastAt: made))
        #expect(try Self.remembered(o) == nil)
        #expect(o.daily.count == 1)
        try await o.store.close()
    }

    /// Copies a person deletes are not said to be there.
    @Test func aCopyThatWasDeletedIsNotTheLast() async throws {
        let o = try Open()
        Self.look(o)
        try FileManager.default.removeItem(at: o.store.package.snapshotsURL)
        Self.fill(o)
        Self.look(o, after: 1)
        #expect(try await Self.heard(o) == API.BackupState())
        try await o.store.close()
    }

    /// A copy that is not whole (earlier versions could leave one) is not the last backup, however
    /// new its name is.
    @Test func aBrokenCopyIsNotTheLast() async throws {
        let o = try Open()
        Self.look(o)
        let made = o.clock.now
        o.clock.advance(5 * 86_400)
        try Data(count: 64 * 1024).write(
            to: o.store.package.snapshotsURL.appending(
                path: Snapshots.name(
                    date: o.clock.now.addingTimeInterval(-90_000), reason: .daily)))
        Self.fill(o)
        Self.look(o)
        #expect(try await Self.heard(o) == API.BackupState(lastAt: made))
        try await o.store.close()
    }

    /// The library's disk goes away while it is open: that is no reason to say there never was a
    /// copy, nor that the folder is closed to Squurl.
    @Test func aLibraryThatIsNoLongerThere() async throws {
        let o = try Open()
        Self.look(o)
        let made = o.clock.now
        let above = o.dir.url
        try FileManager.default.moveItem(
            at: o.store.package.root, to: above.appending(path: "Away"))
        // Nor can a folder be made where it was.
        chmod(above.path, 0o555)
        defer { chmod(above.path, 0o755) }
        guard access(above.path, W_OK) != 0 else { return }  // running as root
        for _ in 0..<4 { Self.look(o, after: 1) }
        let state = o.core.backupState()
        #expect(state.lastAt == made && state.failing?.reason == .failed)
        chmod(above.path, 0o755)
        try FileManager.default.moveItem(
            at: above.appending(path: "Away"), to: o.store.package.root)
        Self.look(o)
        #expect(o.core.backupState() == API.BackupState(lastAt: o.clock.now))
        try await o.store.close()
    }

    /// Only a volume that says it has too little keeps a copy from being tried: not one that says
    /// nothing, or 0, nor one the Mac would clear for it.
    @Test func whenACopyIsTried() async throws {
        let o = try Open()
        for (free, withCleared, isTried) in [
            (1000, nil, false), (1000, 0, false), (0, 1000, false), (nil, 1000, false),
            (0, 0, true), (0, nil, true), (1000, 1 << 40, true), (1 << 40, 0, true),
        ] as [(Int64?, Int64?, Bool)] {
            let before = o.daily.count
            Self.room(o, free: free, withCleared: withCleared)
            Self.look(o, after: 1)
            #expect(
                o.daily.count == before + (isTried ? 1 : 0),
                "\(String(describing: free)), \(String(describing: withCleared))")
        }
        try await o.store.close()
    }

    /// SQLite says of a full disk, too, that it cannot open a file it was to make, or that it could
    /// not write: the folder and the disk are asked before a person is sent to look at either.
    @Test func whyACopyFailedOnAFullDisk() async throws {
        let o = try Open()
        let folder = o.store.package.snapshotsURL.path
        defer { chmod(folder, 0o755) }
        func why(_ code: ResultCode, free: Int64) -> BackupRecord.Failure? {
            Self.room(o, free: free, withCleared: 1 << 40)
            o.store.noteBackup(failed: DatabaseError(resultCode: code), at: o.clock.now)
            return o.store.backupRecord.failure
        }
        for code in [ResultCode.SQLITE_CANTOPEN, .SQLITE_IOERR] {
            let full = why(code, free: 1000)
            #expect(full?.reason == .noRoom)
            #expect((full?.bytesNeeded ?? 0) > 1000)
            let roomy = why(code, free: 1 << 40)
            #expect(roomy?.reason == .failed && roomy?.bytesNeeded == nil)
        }
        chmod(folder, 0o555)
        guard access(folder, W_OK) != 0 else { return }  // running as root
        #expect(why(.SQLITE_CANTOPEN, free: 1000)?.reason == .noAccess)
        chmod(folder, 0o755)
        try await o.store.close()
    }

    @Test func whyACopyFailed() {
        let reasons: [(any Error, BackupRecord.Reason)] = [
            (StoreError.noRoomForCopy(1), .noRoom),
            (DatabaseError(resultCode: .SQLITE_FULL), .noRoom),
            (CocoaError(.fileWriteOutOfSpace), .noRoom),
            (POSIXError(.ENOSPC), .noRoom), (POSIXError(.EDQUOT), .noRoom),
            (DatabaseError(resultCode: .SQLITE_CANTOPEN), .noAccess),
            (DatabaseError(resultCode: .SQLITE_READONLY), .noAccess),
            (CocoaError(.fileReadNoPermission), .noAccess),
            (CocoaError(.fileWriteNoPermission), .noAccess),
            (CocoaError(.fileWriteVolumeReadOnly), .noAccess),
            (POSIXError(.EROFS), .noAccess),
            (StoreError.snapshotNotWhole, .failed),
            (DatabaseError(resultCode: .SQLITE_BUSY), .failed),
            (POSIXError(.EIO), .failed),
        ]
        for (error, reason) in reasons {
            #expect(BackupRecord.Reason(error) == reason, "\(error)")
        }
    }
}
