import Foundation
import GRDB
import SquurlModels
import SquurlService
import Testing

@testable import SquurlShell
@testable import SquurlStore

/// A library that did not open says why in a person's words: one reason and one sentence for
/// each way the open fails, no case name and no path; "Try again" asks the relaunch once; "Show
/// in Finder" shows the place the open tried. Temporary folders only; nothing is relaunched and
/// Finder is a recording stand-in.
@MainActor @Suite(.serialized) struct LibraryFailureTests {
    typealias Reason = LibraryOpenFailure.Reason

    /// The decided sentences, word for word.
    static let sentences: [Reason: String] = [
        .locked:
            "Your library is open in another copy of Squurl or in another tool. Close it there, then try again.",
        .newer: NewerLibraryTests.sentence,
        .damaged:
            "Part of your library is damaged, so Squurl keeps it closed. Your files are still in its folder.",
        .linkedFolder:
            "The \u{201C}snapshots\u{201D} folder in your library is a link to another place. Put a real folder there, then try again.",
        .notALibrary:
            "There is a folder where your library should be, but Squurl cannot read it as a library.",
        .notOurs:
            "This library holds something Squurl did not make, so Squurl did not open it. Nothing in it was changed.",
        .notAllowed:
            "Squurl is not allowed to use the folder that holds your library. Check the folder\u{2019}s permissions in Finder, then try again.",
        .notCreated: "Squurl could not make a library in your Pictures folder.",
        .readOnly:
            "This library is on a disk that can only be read, and Squurl has to write to it. Copy the library to this Mac, then choose the copy.",
        .diskFull:
            "The disk your library is on is full. Make some room on it, then try again. Your items are still in the library\u{2019}s folder.",
        .other:
            "Your items are still in the library’s folder. Try again, or look at the folder in Finder.",
    ]

    static func made(in root: URL) async throws -> URL {
        let url = root.appending(path: "T.squurllibrary", directoryHint: .isDirectory)
        await (try LibraryHost.open(at: url)).close()
        return url
    }

    /// The reason `shell.libraryFailure` answers and the message every service request gets.
    static func answers(_ library: AppLibrary) async throws -> (
        [String: String], String
    ) {
        let commands = LibraryFailureCommands(library: library) {}
        let failure = try #require(
            try JSONSerialization.jsonObject(with: Data(await commands.failure().utf8))
                as? [String: String])
        let error = await library.failure() ?? StoreError.closed
        let reply = try #require(
            try JSONSerialization.jsonObject(
                with: CoreConnection.openFailure(error, request: #"{"id":"t-1"}"#))
                as? [String: Any])
        let message = try #require((reply["error"] as? [String: Any])?["message"] as? String)
        return (failure, message)
    }

    static func expectPlain(_ message: String, _ reason: Reason, root: URL) {
        #expect(message == sentences[reason])
        #expect(!message.contains(root.lastPathComponent))
        #expect(!message.contains("/"))
        for name in [
            "libraryLocked", "newerFormat", "integrityCheckFailed", "unsafeFolder",
            "notALibrary", "notOurs", "folderNotUsable", "Error", "Domain",
        ] {
            #expect(!message.contains(name))
        }
    }

    /// Opens `url` and checks the answer and the message.
    static func expect(
        _ url: URL, root: URL, _ reason: Reason, folder: String? = nil
    ) async throws {
        let (failure, message) = try await answers(.test(at: url))
        #expect(failure["reason"] == reason.rawValue)
        #expect(failure["folder"] == folder)
        expectPlain(message, reason, root: root)
    }

    @Test func aLockedLibrary() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.made(in: root)
        let held = try await LibraryHost.open(at: url)
        try await Self.expect(url, root: root, .locked)
        await held.close()
    }

    @Test func aNewerLibrary() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.made(in: root)
        let manifest = url.appending(path: "library.json")
        var json = try #require(
            try JSONSerialization.jsonObject(with: Data(contentsOf: manifest)) as? [String: Any])
        json["formatVersion"] = 99
        try JSONSerialization.data(withJSONObject: json).write(to: manifest)
        try await Self.expect(url, root: root, .newer)
    }

    @Test func aDamagedLibrary() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.made(in: root)
        for name in ["squurl.db-wal", "squurl.db-shm"] {
            try? FileManager.default.removeItem(at: url.appending(path: name))
        }
        try Data(repeating: 0x5A, count: 8192).write(to: url.appending(path: "squurl.db"))
        try await Self.expect(url, root: root, .damaged)
    }

    @Test func aLinkedFolder() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await LibraryOpenFailureTests.linkedLibrary(in: root)
        try await Self.expect(url, root: root, .linkedFolder, folder: "snapshots")
    }

    @Test func aFolderThatIsNotALibrary() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = root.appending(path: "T.squurllibrary", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        try await Self.expect(url, root: root, .notALibrary)
    }

    @Test func aFolderThisUserCannotWrite() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.made(in: root)
        let originals = url.appending(path: "originals")
        try FileManager.default.setAttributes(
            [.posixPermissions: 0o500], ofItemAtPath: originals.path)
        defer {
            try? FileManager.default.setAttributes(
                [.posixPermissions: 0o700], ofItemAtPath: originals.path)
        }
        try await Self.expect(url, root: root, .notAllowed)
    }

    /// macOS asks before an app may read a removable disk. After "Don't Allow" the folder can be seen
    /// and nothing in it read: that is the permission, and Settings is where it is given.
    @Test func aLibraryThisUserMayNotRead() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.made(in: root)
        chmod(url.appending(path: "library.json").path(percentEncoded: false), 0)
        try await Self.expect(url, root: root, .notAllowed)
        let error = try #require(await AppLibrary.test(at: url).failure())
        #expect(
            LibraryOpenFailure(error, onOtherDisk: true).sentence.contains("System Settings"))
    }

    /// A create that fails, for a permission too, is "not created".
    @Test func aLibraryThatCouldNotBeMade() async throws {
        let root = try AppServiceTests.folder()
        let parent = root.appending(path: "shut", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: parent.path)
        defer {
            try? FileManager.default.setAttributes(
                [.posixPermissions: 0o700], ofItemAtPath: parent.path)
            try? FileManager.default.removeItem(at: root)
        }
        let url = parent.appending(path: "T.squurllibrary", directoryHint: .isDirectory)
        try await Self.expect(url, root: root, .notCreated)
        #expect(!FileManager.default.fileExists(atPath: url.path(percentEncoded: false)))
    }

    @Test func anInjectedErrorIsOther() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let error = NSError(domain: "made.up", code: 7)
        let (failure, message) = try await Self.answers(.failing(error))
        #expect(failure == ["reason": "other"])
        Self.expectPlain(message, .other, root: root)
    }

    /// Answer 3's sorting, one case per code; and lane CE1's two cases.
    @Test func eachErrorHasItsReason() {
        let posix = { (code: Int32) in NSError(domain: NSPOSIXErrorDomain, code: Int(code)) }
        let cases: [(any Error, Reason)] = [
            (posix(EACCES), .notAllowed),
            (posix(EPERM), .notAllowed),
            (POSIXError(.EACCES), .notAllowed),
            (CocoaError(.fileReadNoPermission), .notAllowed),
            (CocoaError(.fileWriteNoPermission), .notAllowed),
            (
                NSError(
                    domain: NSCocoaErrorDomain, code: 4,
                    userInfo: [NSUnderlyingErrorKey: posix(EPERM)]), .notAllowed
            ),
            (DatabaseError(resultCode: .SQLITE_PERM), .notAllowed),
            (DatabaseError(resultCode: .SQLITE_READONLY), .notAllowed),
            (DatabaseError(resultCode: .SQLITE_AUTH), .notAllowed),
            (DatabaseError(resultCode: .SQLITE_READONLY_DBMOVED), .notAllowed),
            (DatabaseError(resultCode: .SQLITE_CANTOPEN), .other),
            (CocoaError(.fileWriteUnknown), .other),
            (StoreError.diskReadOnly, .readOnly),
            (posix(ENOSPC), .other),
            (StoreError.alreadyExists("T"), .other),
            (StoreError.invalid("library name is empty"), .other),
            (StoreError.nestingTooDeep, .other),
            (StoreError.unsafeFolder("elsewhere"), .other),
            (StoreError.folderIsAFile("snapshots"), .damaged),
            (StoreError.folderIsAFile("T.squurllibrary"), .notALibrary),
            (StoreError.folderNotUsable("derived"), .notAllowed),
            (StoreError.notOurs("trigger x"), .notOurs),
            (StoreError.integrityCheckFailed(["x"]), .damaged),
            (LibraryNotCreated(underlying: posix(EACCES)), .notCreated),
            (StoreError.diskFull, .diskFull),
            (LibraryNotCreated(underlying: StoreError.diskFull), .notCreated),
        ]
        for (error, reason) in cases {
            let failure = LibraryOpenFailure(error)
            #expect(failure.reason == reason, "\(error)")
            #expect(failure.folder == nil)
        }
    }

    /// What leads out of a library somebody else made is named, so that it can be put right, and its
    /// name does nothing to the sentence it stands in.
    @Test func whatLeadsOutIsNamed() {
        let failure = LibraryOpenFailure(StoreError.leadsOut("originals/2026/12/lamp.png"))
        #expect(failure.reason == .linkedFolder)
        #expect(
            failure.sentence
                == "“\u{2068}originals/2026/12/lamp.png\u{2069}” in this library is a link to another place, so the library stays closed. Put the real file or folder there, then try again."
        )
        let turned = LibraryOpenFailure(StoreError.leadsOut("a\u{202E}b\n\u{2028}c\u{2069}"))
        #expect(turned.sentence.hasPrefix("“\u{2068}ab c\u{2069}” in this library"))
        let long = LibraryOpenFailure(
            StoreError.leadsOut("originals/" + String(repeating: "x", count: 900) + "/end.png"))
        #expect(long.sentence.count < 260 && long.sentence.contains("originals/xx"))
        #expect(long.sentence.contains("/end.png\u{2069}”"))
        #expect(!StoreError.leadsOut("Interiors 2026").description.contains("Interiors"))
    }

    /// A person opens it themselves while another one is open, or missing. "Your library" would be that
    /// other one, so each sentence calls this one by its name.
    @Test func whatAPersonOpensIsCalledByItsName() {
        let errors: [any Error] = [
            StoreError.libraryLocked, StoreError.newerFormat(found: 9, supported: 1),
            StoreError.integrityCheckFailed([]), StoreError.unsafeFolder("snapshots"),
            StoreError.leadsOut("originals/a.png"), StoreError.notALibrary("x"),
            StoreError.notOurs("x"), StoreError.folderNotUsable("derived"), StoreError.diskFull,
            StoreError.diskReadOnly, StoreError.nestingTooDeep,
        ]
        for error in errors {
            for onOtherDisk in [false, true] {
                let failure = LibraryOpenFailure(error, onOtherDisk: onOtherDisk, of: "Main")
                let said = failure.sentence
                #expect(said.contains("“\u{2068}Main\u{2069}”"), "\(said)")
                for other in ["your library", "Your library", "his library", "the library"] {
                    #expect(!said.contains(other), "\(said)")
                }
            }
        }
        #expect(
            LibraryOpenFailure(StoreError.integrityCheckFailed([]), of: "Main").sentence
                == "Part of “\u{2068}Main\u{2069}” is damaged, so Squurl keeps it closed. Your files are still in its folder."
        )
        // However long, and whatever it is made of.
        let long = LibraryOpenFailure(
            StoreError.libraryLocked,
            of: "Every\u{202E}thing\n" + String(repeating: "x", count: 900))
        #expect(long.sentence.hasPrefix("“\u{2068}Everything xxxx"))
        #expect(long.sentence.contains("x…\u{2069}” is open in another"))
        #expect(long.sentence.count < 160)
    }

    /// A full disk is told as that, from what the error says or from what the disk says when SQLite
    /// only could not write; and nothing else is.
    @Test func aFullDiskIsToldAsThat() {
        typealias Room = LibraryStore.Room
        let (full, roomy) = (
            Room(free: 1_150_976, total: 24 << 20), Room(free: 1 << 40, total: 1 << 41)
        )
        let silent = Room(free: 0, total: 0)
        let posix = { (code: Int32) in NSError(domain: NSPOSIXErrorDomain, code: Int(code)) }
        let wrapped = NSError(
            domain: NSCocoaErrorDomain, code: 512, userInfo: [NSUnderlyingErrorKey: posix(ENOSPC)])
        for error in [
            DatabaseError(resultCode: .SQLITE_FULL), posix(ENOSPC), posix(EDQUOT),
            CocoaError(.fileWriteOutOfSpace), wrapped,
        ] as [any Error] {
            #expect(LibraryStore.diskIsFull(after: error, room: roomy), "\(error)")
        }
        for code in [ResultCode.SQLITE_IOERR, .SQLITE_IOERR_SHMSIZE, .SQLITE_CANTOPEN] {
            let error = DatabaseError(resultCode: code)
            #expect(LibraryStore.diskIsFull(after: error, room: full), "\(code)")
            for room in [roomy, silent, Room()] {
                #expect(!LibraryStore.diskIsFull(after: error, room: room), "\(code)")
            }
        }
        for error in [
            StoreError.integrityCheckFailed(["x"]), StoreError.libraryLocked, posix(EACCES),
            DatabaseError(resultCode: .SQLITE_CORRUPT), DatabaseError(resultCode: .SQLITE_READONLY),
        ] as [any Error] {
            #expect(!LibraryStore.diskIsFull(after: error, room: full), "\(error)")
        }
    }

    /// No older copy is offered for it, however good: nothing in the library is damaged.
    @Test func aFullDiskOffersNoCopy() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.made(in: root)
        let store = try LibraryStore.open(at: url, options: .init(dailySnapshot: false))
        try store.snapshot()
        try await store.close()
        for (error, reason, copies) in [
            (DatabaseError(resultCode: .SQLITE_FULL), .diskFull, 0),
            (StoreError.integrityCheckFailed(["x"]), .damaged, 1),
        ] as [(any Error, Reason, Int)] {
            let library = AppLibrary.test(at: url) { url, how in
                try await LibraryHost.open(at: url, making: how.makes) { _, _ in throw error }
            }
            #expect(await LibraryCopies(library: library).offered().count == copies)
            let (failure, message) = try await Self.answers(library)
            #expect(failure == ["reason": reason.rawValue])
            Self.expectPlain(message, reason, root: root)
        }
    }

    /// A library that could not be made for want of room: no items are promised, and nothing stays
    /// in its place that would keep the next try from making it.
    @Test func aFullDiskAtTheFirstLaunch() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = root.appending(path: "T.squurllibrary", directoryHint: .isDirectory)
        let library = AppLibrary.test(at: url) { url, how in
            try await LibraryHost.open(at: url, making: how.makes) { url, _ in
                var options = LibraryStore.OpenOptions(dailySnapshot: false)
                options.prepare = { _ in throw DatabaseError(resultCode: .SQLITE_FULL) }
                return try LibraryStore.create(at: url, name: "T", options: options)
            }
        }
        let (failure, message) = try await Self.answers(library)
        #expect(failure == ["reason": "not-created"])
        #expect(
            message
                == "Squurl could not make a library, since the disk is full. Make some room on it, then try again."
        )
        #expect(!FileManager.default.fileExists(atPath: url.path(percentEncoded: false)))
        await (try LibraryHost.open(at: url)).close()
    }

    @Test func showInFinderShowsThePlaceTried() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await LibraryOpenFailureTests.linkedLibrary(in: root)
        let (native, effects) = hostCommands(
            OpeningLibraryMediaResolver(library: .test(at: url)))
        #expect(try await native.revealLibrary() == #"{"shown":true}"#)
        #expect(effects.revealed == [url])

        // Nothing at the place: nothing to show.
        let gone = root.appending(path: "Gone.squurllibrary", directoryHint: .isDirectory)
        let (other, seen) = hostCommands(
            OpeningLibraryMediaResolver(library: .failing(StoreError.closed, at: gone)))
        await #expect(throws: BridgeError.self) { _ = try await other.revealLibrary() }
        #expect(seen.revealed.isEmpty)
    }

    @Test func anOpenLibraryHasNoFailure() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.made(in: root)
        let library = AppLibrary.test(at: url)
        let commands = LibraryFailureCommands(library: library) {}
        #expect(await commands.failure() == "{}")
        await library.close()
    }

    @Test func tryAgainAsksTheRelaunchOnce() async throws {
        var relaunched = 0
        let commands = LibraryFailureCommands(library: .failing(StoreError.libraryLocked)) {
            relaunched += 1
        }
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        commands.register(on: bridge)
        for _ in 0..<2 {
            let reply = await bridge.handle(["v": 1, "cmd": "shell.relaunch", "payload": "{}"])
            #expect(reply.0 as? String == #"{"relaunching":true}"#)
        }
        for _ in 0..<20 where relaunched == 0 { await Task.yield() }
        try await Task.sleep(for: .milliseconds(50))
        #expect(relaunched == 1)
    }
}

extension LibrarySeat {
    /// Why it did not open.
    func failure() async -> (any Error)? {
        do {
            _ = try await library()
            return nil
        } catch { return error }
    }
}

/// Review additions: SQLite's own errors as GRDB throws them, hostile folder names and odd
/// requests.
extension LibraryFailureTests {
    /// A real SQLite refusal, as GRDB throws it (not a hand-made error), sorts as "not allowed";
    /// a real CANTOPEN is "anything else".
    @Test func realSQLiteErrorsAreSorted() throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let path = root.appending(path: "r.db").path(percentEncoded: false)
        try DatabaseQueue(path: path).write { try $0.execute(sql: "CREATE TABLE t(a)") }
        var config = Configuration()
        config.readonly = true
        let queue = try DatabaseQueue(path: path, configuration: config)
        do {
            try queue.write { try $0.execute(sql: "INSERT INTO t VALUES (1)") }
            Issue.record("a read-only database took a write")
        } catch {
            #expect((error as? DatabaseError)?.resultCode == .SQLITE_READONLY)
            #expect(LibraryOpenFailure(error).reason == .notAllowed)
        }
        let missing = root.appending(path: "no/such/folder/r.db").path(percentEncoded: false)
        do {
            _ = try DatabaseQueue(path: missing)
            Issue.record("a database opened in a missing folder")
        } catch {
            #expect((error as? DatabaseError)?.resultCode == .SQLITE_CANTOPEN)
            #expect(LibraryOpenFailure(error).reason == .other)
        }
    }

    /// Control characters, direction overrides, invisible and look-alike characters and a
    /// 255-byte name: nothing of the name reaches the answer or the sentence.
    @Test func aHostileFolderNameNeverReachesTheWindow() async throws {
        let names = [
            "Lib\u{0007}\u{001B}[31m\n.squurllibrary",
            "\u{202E}yrarbillruqs.\u{200B}\u{FEFF}Main",
            "M\u{0430}in\u{2215}x.squurllibrary",
            String(repeating: "a", count: 241) + ".squurllibrary",
        ]
        for name in names {
            let root = try AppServiceTests.folder()
            defer { try? FileManager.default.removeItem(at: root) }
            let url = root.appending(path: name, directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
            let (failure, message) = try await Self.answers(.test(at: url))
            #expect(failure == ["reason": "not-a-library"])
            #expect(message == Self.sentences[.notALibrary])
        }
    }

    /// Extra or malformed parameters are not read: the same answers, and one relaunch.
    @Test func oddRequestsAreAnsweredTheSame() async throws {
        var relaunched = 0
        let commands = LibraryFailureCommands(library: .failing(StoreError.libraryLocked)) {
            relaunched += 1
        }
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        commands.register(on: bridge)
        for payload in ["", "not json", "[]", #"{"reason":"other","x":[1,{"y":null}]}"#] {
            let failure = await bridge.handle([
                "v": 1, "cmd": "shell.libraryFailure", "payload": payload,
            ])
            #expect(failure.0 as? String == #"{"reason":"locked"}"#)
            let again = await bridge.handle(["v": 1, "cmd": "shell.relaunch", "payload": payload])
            #expect(again.0 as? String == #"{"relaunching":true}"#)
        }
        try await Task.sleep(for: .milliseconds(50))
        #expect(relaunched == 1)
    }
}
