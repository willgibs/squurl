import CryptoKit
import Foundation
import GRDB
import SquurlIPC
import SquurlService
import Testing

@testable import SquurlShell
@testable import SquurlStore

/// A library written by a newer Squurl is refused in one sentence, and not one byte of its package
/// changes (docs/compatibility.md). Temporary folders only.
///
/// "The package" is every entry under the library's folder, folders and files alike, each by its
/// path, its kind and the SHA-256 of its bytes: the manifest, `squurl.db` and its `-wal`,
/// `squurl.lock` (the lock opens it without writing), `squurl.closed`, and the `originals`,
/// `derived` and `snapshots` folders with what is in them. One file is judged by its presence
/// alone: `squurl.db-shm`, SQLite's shared-memory index, which any reader (the read-only look at
/// the migration ledger too) writes its read marks into. It holds no library data: SQLite
/// rebuilds it from the database and the `-wal`. A refused open makes no new file, except that
/// `-shm` (beside a `-wal` without it) and an empty `squurl.lock` are made when missing.
@Suite(.serialized) struct NewerLibraryTests {
    static let sentence =
        "This library was last opened by a newer version of Squurl. Update Squurl to open it. Nothing in it was changed."

    /// Every entry under `root`, by its relative path: "dir", "link" or the file's SHA-256.
    static func fingerprint(_ root: URL) throws -> [String: String] {
        var result: [String: String] = [:]
        let base = root.standardizedFileURL.path(percentEncoded: false)
        let entries = try #require(FileManager.default.enumerator(atPath: base))
        for case let relative as String in entries {
            let path = base + (base.hasSuffix("/") ? "" : "/") + relative
            let type =
                try FileManager.default.attributesOfItem(atPath: path)[.type] as? FileAttributeType
            switch type {
            case .typeDirectory?: result[relative] = "dir"
            case .typeSymbolicLink?: result[relative] = "link"
            case _ where relative.hasSuffix(".db-shm"):
                result[relative] = "shared-memory index"
            default:
                let digest = SHA256.hash(data: try Data(contentsOf: URL(filePath: path)))
                result[relative] = digest.map { String(format: "%02x", $0) }.joined()
            }
        }
        return result
    }

    static func library(in root: URL) async throws -> URL {
        let url = root.appending(path: "N.squurllibrary", directoryHint: .isDirectory)
        await (try LibraryHost.open(at: url)).close()
        return url
    }

    /// Opens `url` as the app does, expects the refusal and the sentence, and checks the bytes.
    static func expectRefusedUntouched(_ url: URL) async throws {
        let before = try fingerprint(url)
        #expect(before["squurl.db"] != nil && before["squurl.lock"] != nil)
        let library = AppLibrary.test(at: url)
        do {
            _ = try await library.library()
            Issue.record("a newer library opened")
        } catch {
            #expect(error as? StoreError == .newerFormat(found: 2, supported: 1))
        }
        let connection = CoreConnection(library: library, service: Task { nil })
        let reply = try AppServiceTests.object(
            Data(
                await connection.handle(#"{"v":1,"id":"n-1","command":"library.info","params":{}}"#)
                    .utf8))
        let answer = reply["error"] as? [String: Any]
        #expect(answer?["message"] as? String == sentence)
        let after = try fingerprint(url)
        let changed = Set(before.keys).union(after.keys).filter { before[$0] != after[$0] }
        #expect(changed.isEmpty, "changed: \(changed.sorted())")
    }

    /// One of the libraries that were left was used with a newer Squurl since: it is refused in the same
    /// words, and stays among them, and the one that is open goes on.
    @Test func aNewerOneAmongTheEarlierIsRefusedAndStays() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.library(in: root)
        let package = LibraryPackage(root: url)
        var manifest = try package.readManifest()
        manifest.formatVersion = 2
        try package.writeManifest(manifest)
        let mine = root.appending(path: "Mine.squurllibrary", directoryHint: .isDirectory)
        await (try LibraryHost.open(at: mine)).close()
        let support = root.appending(path: "support", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: support, withIntermediateDirectories: true)
        func record(_ url: URL) throws -> LibraryRecord {
            LibraryRecord(
                id: try #require(LibraryStore.id(ofLibraryAt: url)),
                path: url.path(percentEncoded: false), disk: nil)
        }
        let entry = EarlierRecord(library: try record(url))
        try LibraryPlaceFile(support: support.path(percentEncoded: false)).save(
            .library(try record(mine), earlier: [entry]))
        let before = try Self.fingerprint(url)

        let library = AppLibrary.ofApp(usual: mine, support: support, volumes: OneDisk())
        let open = try await library.library()
        let refused = await #expect(throws: ServiceError.self) {
            _ = try await library.openEarlier(.init(id: entry.id))
        }
        // By its name, since another one is open.
        let named = LibraryOpenFailure(StoreError.newerFormat(found: 2, supported: 1), of: "N")
        #expect(refused?.error.message == named.sentence)
        #expect(library.now === open)
        #expect(await library.get().earlier?.map(\.id) == [entry.id])
        #expect(try Self.fingerprint(url) == before)
        await library.close()
    }

    @Test func aNewerManifestIsRefusedAndNothingChanges() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.library(in: root)
        let package = LibraryPackage(root: url)
        var manifest = try package.readManifest()
        manifest.formatVersion = 2
        try package.writeManifest(manifest)
        try await Self.expectRefusedUntouched(url)
    }

    /// A later Squurl that adds a migration without raising `formatVersion`.
    @Test func aNewerDatabaseIsRefusedAndNothingChanges() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.library(in: root)
        var options = LibraryStore.OpenOptions(dailySnapshot: false)
        options.extraMigrations = [("v999_future", { db in try db.execute(sql: "SELECT 1") })]
        try await LibraryStore.open(at: url, options: options).close()
        try await Self.expectRefusedUntouched(url)

        // And with no `-wal` or `-shm` beside it (checkpointed first, so nothing is lost).
        let queue = try DatabaseQueue(path: url.appending(path: "squurl.db").path)
        try await queue.writeWithoutTransaction { db in
            try db.execute(sql: "PRAGMA wal_checkpoint(TRUNCATE)")
        }
        try queue.close()
        for name in ["squurl.db-wal", "squurl.db-shm"] {
            try FileManager.default.removeItem(at: url.appending(path: name))
        }
        try await Self.expectRefusedUntouched(url)
    }

    /// A newer library with neither a lock file nor a shared-memory index: a refused open adds
    /// at most those two, the lock empty, and changes nothing else.
    @Test func aRefusedOpenAddsOnlyAnEmptyLockAndTheSharedMemoryIndex() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = try await Self.library(in: root)
        let package = LibraryPackage(root: url)
        var manifest = try package.readManifest()
        manifest.formatVersion = 2
        try package.writeManifest(manifest)
        for name in ["squurl.lock", "squurl.db-shm"] {
            try? FileManager.default.removeItem(at: url.appending(path: name))
        }
        let before = try Self.fingerprint(url)
        #expect(before["squurl.db"] != nil)
        #expect(before["squurl.lock"] == nil && before["squurl.db-shm"] == nil)
        do {
            _ = try await LibraryHost.open(at: url)
            Issue.record("a newer library opened")
        } catch {
            #expect(error as? StoreError == .newerFormat(found: 2, supported: 1))
        }
        let after = try Self.fingerprint(url)
        let changed = Set(before.keys).union(after.keys).filter { before[$0] != after[$0] }
        #expect(
            changed.isSubset(of: ["squurl.lock", "squurl.db-shm"]), "changed: \(changed.sorted())")
        #expect(Set(before.keys).isSubset(of: Set(after.keys)))
        if after["squurl.lock"] != nil {
            let lock = try FileManager.default.attributesOfItem(
                atPath: url.appending(path: "squurl.lock").path)
            #expect((lock[.size] as? Int) == 0)
        }
    }
}
