import Foundation
import GRDB
import SquurlModels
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
            "Part of your library is damaged, so Squurl didn\u{2019}t open it. Your saves are still in its folder.",
        .linkedFolder:
            "Squurl didn\u{2019}t open your library because its \u{201C}snapshots\u{201D} folder is a link to another place. Put a real folder there, then try again.",
        .notALibrary:
            "There is a folder where your library should be, but Squurl can\u{2019}t read it as a library.",
        .notAllowed:
            "Squurl isn\u{2019}t allowed to use the folder that holds your library. Check the folder\u{2019}s permissions in Finder, then try again.",
        .notCreated: "Squurl couldn\u{2019}t make a library in your Pictures folder.",
        .other: "Squurl couldn\u{2019}t open your library. Your saves are still in its folder.",
    ]

    static func made(in root: URL) async throws -> URL {
        let url = root.appending(path: "T.squurllibrary", directoryHint: .isDirectory)
        await (try LibraryHost.open(at: url)).close()
        return url
    }

    /// The reason `shell.libraryFailure` answers and the message every service request gets.
    static func answers(_ library: Task<LibraryHost, any Error>) async throws -> (
        [String: String], String
    ) {
        let commands = LibraryFailureCommands(library: library) {}
        let failure = try #require(
            try JSONSerialization.jsonObject(with: Data(await commands.failure().utf8))
                as? [String: String])
        let error = await library.result.failure ?? StoreError.closed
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
            "notALibrary", "folderNotUsable", "Error", "Domain",
        ] {
            #expect(!message.contains(name))
        }
    }

    /// Opens `url` and checks the answer and the message.
    static func expect(
        _ url: URL, root: URL, _ reason: Reason, folder: String? = nil
    ) async throws {
        let (failure, message) = try await answers(Task { try await LibraryHost.open(at: url) })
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
        let (failure, message) = try await Self.answers(Task { throw error })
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
            (posix(ENOSPC), .other),
            (StoreError.alreadyExists("T"), .other),
            (StoreError.invalid("library name is empty"), .other),
            (StoreError.nestingTooDeep, .other),
            (StoreError.unsafeFolder("elsewhere"), .other),
            (StoreError.folderIsAFile("snapshots"), .damaged),
            (StoreError.folderIsAFile("T.squurllibrary"), .notALibrary),
            (StoreError.folderNotUsable("derived"), .notAllowed),
            (StoreError.integrityCheckFailed(["x"]), .damaged),
            (LibraryNotCreated(underlying: posix(EACCES)), .notCreated),
        ]
        for (error, reason) in cases {
            let failure = LibraryOpenFailure(error)
            #expect(failure.reason == reason, "\(error)")
            #expect(failure.folder == nil)
        }
    }

    @Test func showInFinderShowsThePlaceTried() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await LibraryOpenFailureTests.linkedLibrary(in: root)
        let library = Task { try await LibraryHost.open(at: url) }
        let (native, effects) = hostCommands(
            OpeningLibraryMediaResolver(library: library, url: url))
        #expect(try await native.revealLibrary() == #"{"shown":true}"#)
        #expect(effects.revealed == [url])

        // Nothing at the place: nothing to show.
        let gone = root.appending(path: "Gone.squurllibrary", directoryHint: .isDirectory)
        let none = Task<LibraryHost, any Error> { throw StoreError.closed }
        let (other, seen) = hostCommands(OpeningLibraryMediaResolver(library: none, url: gone))
        await #expect(throws: BridgeError.self) { _ = try await other.revealLibrary() }
        #expect(seen.revealed.isEmpty)
    }

    @Test func anOpenLibraryHasNoFailure() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.made(in: root)
        let library = Task { try await LibraryHost.open(at: url) }
        let commands = LibraryFailureCommands(library: library) {}
        #expect(await commands.failure() == "{}")
        await (try library.value).close()
    }

    @Test func tryAgainAsksTheRelaunchOnce() async throws {
        var relaunched = 0
        let commands = LibraryFailureCommands(library: Task { throw StoreError.libraryLocked }) {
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

extension Result {
    var failure: Failure? {
        if case .failure(let error) = self { return error }
        return nil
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
            let (failure, message) = try await Self.answers(
                Task { try await LibraryHost.open(at: url) })
            #expect(failure == ["reason": "not-a-library"])
            #expect(message == Self.sentences[.notALibrary])
        }
    }

    /// Extra or malformed parameters are not read: the same answers, and one relaunch.
    @Test func oddRequestsAreAnsweredTheSame() async throws {
        var relaunched = 0
        let commands = LibraryFailureCommands(library: Task { throw StoreError.libraryLocked }) {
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
