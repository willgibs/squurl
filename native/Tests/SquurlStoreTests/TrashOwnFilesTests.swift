import Foundation
import GRDB
import SquurlModels
import Synchronization
import Testing

@testable import SquurlStore

/// Deleting forever removes only an item's own original and derived folder, checked when the
/// files are removed, for every path in `pending_removals`.
@Suite struct TrashOwnFilesTests {
    private let files = FileManager.default

    private func picture(_ store: LibraryStore, _ dir: TempDir, seed: UInt8) async throws -> ItemID
    {
        guard
            case .added(let id) = try await store.addItem(
                fromFile: try dir.png("p\(seed).png", seed: seed))
        else { throw StoreError.invalid("no add") }
        return id
    }

    private func queue(_ store: LibraryStore, _ path: String) async throws {
        try await store.pool.write { db in
            try db.execute(
                sql: "INSERT OR IGNORE INTO pending_removals (path, since) VALUES (?, 0)",
                arguments: [path])
        }
    }

    private func waiting(_ store: LibraryStore) async throws -> Int {
        try await store.pool.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM pending_removals") ?? 0
        }
    }

    private func derivedFolder(_ store: LibraryStore, _ id: ItemID) throws -> URL {
        let folder = store.package.root.appending(path: LibraryStore.derivedFolder(of: id.rawValue))
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: folder.appending(path: "thumb256.heic"))
        return folder
    }

    /// A file, or a folder holding one, at a library-relative path.
    private func put(_ root: URL, _ relative: String, folder: Bool = false) throws {
        let url = root.appending(path: relative)
        let file = folder ? url.appending(path: "thumb256.heic") : url
        try files.createDirectory(
            at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("keep".utf8).write(to: file)
    }

    /// Everything under a folder, each file with its bytes (a folder's are empty), the database
    /// aside: what must stay is compared whole, not only for being there.
    private func everything(_ root: URL) throws -> [String: Data] {
        var result: [String: Data] = [:]
        for path in try files.subpathsOfDirectory(atPath: root.path)
        where !path.hasPrefix("squurl.db") {
            result[path] = (try? Data(contentsOf: root.appending(path: path))) ?? Data()
        }
        return result
    }

    private func retry(_ store: LibraryStore) -> (Int, [String]) {
        let lines = Mutex<[String]>([])
        let left = store.retryPendingRemovals { line in lines.withLock { $0.append(line) } }
        return (left, lines.withLock { $0 })
    }

    private func line(_ refused: Int) -> String {
        "Left \(refused) queued paths in place: not an item's own files."
    }

    @Test func pathsThatAreNotAnItemsOwnFilesAreLeftAndForgotten() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let living = try await picture(store, dir, seed: 1)
        let livingOriginal = try #require(try await store.originalFileURL(for: living))
        _ = try derivedFolder(store, living)
        let root = store.package.root
        let month = livingOriginal.deletingLastPathComponent()
        let monthRelative = "originals/" + month.pathComponents.suffix(2).joined(separator: "/")
        let livingRelative = monthRelative + "/" + livingOriginal.lastPathComponent
        let named = [
            "squurl.db", "library.json", "originals", monthRelative, "derived", "snapshots",
            livingRelative, LibraryStore.derivedFolder(of: living.rawValue),
            "originals/2026/01/notes.txt", "derived/zz/loose",
        ]
        try put(root, "snapshots/kept.txt")
        try put(root, "originals/2026/01/notes.txt")
        let before = try everything(root)
        for path in named { try await queue(store, path) }
        let (left, lines) = retry(store)
        #expect(left == 0)
        #expect(try await waiting(store) == 0)
        #expect(try everything(root) == before)
        #expect(files.fileExists(atPath: root.appending(path: "squurl.db").path))
        #expect(lines == [line(named.count)])
        #expect(try await store.originalFileURL(for: living) != nil)
    }

    @Test func aFolderWhereAnOriginalShouldBeIsNeverRemoved() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = ItemID.generate()
        let relative = "originals/2026/05/gone--\(id.rawValue).png"
        let folder = store.package.root.appending(path: relative)
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: folder.appending(path: "inside.txt"))
        let before = try everything(store.package.root)
        try await queue(store, relative)
        let (left, lines) = retry(store)
        #expect(left == 0)
        #expect(try everything(store.package.root) == before)
        #expect(lines == [line(1)])
    }

    @Test func aLivingItemKeepsItsFilesWhateverIsQueued() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        // One living item, and one in the trash: still a row, so it keeps its files too.
        let ids = [try await picture(store, dir, seed: 1), try await picture(store, dir, seed: 2)]
        try await store.trash([ids[1]])
        for id in ids {
            let original = try #require(try await store.originalFileURL(for: id))
            _ = try derivedFolder(store, id)
            try await queue(
                store, "originals/" + original.pathComponents.suffix(3).joined(separator: "/"))
            try await queue(store, LibraryStore.derivedFolder(of: id.rawValue))
        }
        let before = try everything(store.package.root)
        let (left, lines) = retry(store)
        #expect(left == 0)
        #expect(lines == [line(4)])
        #expect(try everything(store.package.root) == before)
    }

    @Test func aRowThatNamesAnotherPathProtectsThatPath() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir, seed: 1)
        // A path in the shape of another, gone, item's file that the living item's row names.
        let odd = "originals/2026/05/odd--\(ItemID.generate().rawValue).png"
        try put(store.package.root, odd)
        try await store.pool.write { db in
            try db.execute(
                sql: "UPDATE items SET original_path = ? WHERE id = ?",
                arguments: [odd, id.rawValue])
        }
        let before = try everything(store.package.root)
        try await queue(store, odd)
        #expect(retry(store) == (0, [line(1)]))
        #expect(try everything(store.package.root) == before)
    }

    @Test func aPathTheFileSystemReadsAsARowsOriginalIsProtected() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let root = store.package.root
        let first = try await picture(store, dir, seed: 1)
        let second = try await picture(store, dir, seed: 2)
        let one = ItemID.generate().rawValue
        let two = ItemID.generate().rawValue
        // Damaged rows: each living item names a file in the shape of another, gone, item.
        let named = [
            "originals/2026/05/odd--\(one).png", "originals/2026/05/caf\u{E9}--\(two).png",
        ]
        for path in named { try put(root, path) }
        try await store.pool.write { db in
            for (id, path) in zip([first, second], named) {
                try db.execute(
                    sql: "UPDATE items SET original_path = ? WHERE id = ?",
                    arguments: [path, id.rawValue])
            }
        }
        let before = try everything(root)
        // The same files as APFS finds them by default: letter case and composition ignored.
        try await queue(store, "originals/2026/05/ODD--\(one).png")
        try await queue(store, "originals/2026/05/CAFE\u{301}--\(two).png")
        #expect(retry(store) == (0, [line(2)]))
        #expect(try everything(root) == before)
    }

    @Test func theOrdinaryCaseStillRemovesTheOriginalAndTheDerivedFolder() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir, seed: 1)
        let other = try await picture(store, dir, seed: 2)
        let original = try #require(try await store.originalFileURL(for: id))
        let otherOriginal = try #require(try await store.originalFileURL(for: other))
        let derived = try derivedFolder(store, id)
        try await store.trash([id])
        #expect(try await store.deleteForever([id]).deleted == 1)
        #expect(!files.fileExists(atPath: original.path))
        #expect(!files.fileExists(atPath: derived.path))
        #expect(files.fileExists(atPath: otherOriginal.path))
        // The emptied shard folder stays; so does the month folder, with the other original.
        #expect(files.fileExists(atPath: derived.deletingLastPathComponent().path))
        #expect(try await waiting(store) == 0)
    }

    @Test func anEmptiedMonthFolderStays() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir, seed: 1)
        let original = try #require(try await store.originalFileURL(for: id))
        try await store.trash([id])
        #expect(try await store.deleteForever([id]).deleted == 1)
        #expect(!files.fileExists(atPath: original.path))
        let month = original.deletingLastPathComponent().path
        #expect(try files.contentsOfDirectory(atPath: month).isEmpty)
    }

    @Test func aLinkAtTheOriginalsPlaceIsRemovedAndItsTargetStays() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir, seed: 1)
        let original = try #require(try await store.originalFileURL(for: id))
        let target = dir.url.appending(path: "target.png")
        try Data("keep".utf8).write(to: target)
        try files.removeItem(at: original)
        try files.createSymbolicLink(at: original, withDestinationURL: target)
        try await store.trash([id])
        #expect(try await store.deleteForever([id]).deleted == 1)
        #expect((try? files.destinationOfSymbolicLink(atPath: original.path)) == nil)
        #expect(try Data(contentsOf: target) == Data("keep".utf8))
    }

    @Test func aFileThatCannotBeRemovedWaitsAndIsNotCountedAsRefused() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let id = try await picture(store, dir, seed: 1)
        let original = try #require(try await store.originalFileURL(for: id))
        let folder = original.deletingLastPathComponent()
        try await store.trash([id])
        try files.setAttributes([.posixPermissions: 0o555], ofItemAtPath: folder.path)
        defer { try? files.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder.path) }
        #expect(try await store.deleteForever([id]).deleted == 1)
        let (left, lines) = retry(store)
        #expect(left == 1)
        #expect(lines.isEmpty)
        #expect(files.fileExists(atPath: original.path))
        // The daily rules report what still waits; a refused path is forgotten, not counted.
        try await queue(store, "squurl.db")
        #expect(try store.expire().pendingRemovals == 1)
        #expect(try await waiting(store) == 1)
    }

    @Test func whenTheItemsCannotBeReadNothingIsRemoved() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let root = store.package.root
        let gone = ItemID.generate().rawValue
        let paths = ["originals/2026/05/g--\(gone).png", LibraryStore.derivedFolder(of: gone)]
        try put(root, paths[0])
        try put(root, paths[1], folder: true)
        for path in paths + ["squurl.db"] { try await queue(store, path) }
        let before = try everything(root)
        try await store.pool.write { db in try db.execute(sql: "ALTER TABLE items RENAME TO away") }
        #expect(retry(store) == (-1, []))
        #expect(try everything(root) == before)
        #expect(try await waiting(store) == 3)
        try await store.pool.write { db in try db.execute(sql: "ALTER TABLE away RENAME TO items") }
        #expect(retry(store) == (0, [line(1)]))
        #expect(!files.fileExists(atPath: root.appending(path: paths[0]).path))
        #expect(!files.fileExists(atPath: root.appending(path: paths[1]).path))
    }

    @Test func hostileValuesRemoveNothingElseAndTheRestOfThePassGoes() async throws {
        let dir = try TempDir()
        let store = try makeStore(dir)
        let root = store.package.root
        let living = try await picture(store, dir, seed: 1)
        let livingOriginal = try #require(try await store.originalFileURL(for: living))
        let livingPath =
            "originals/" + livingOriginal.pathComponents.suffix(3).joined(separator: "/")
        let (gone, own, link, file) = (
            ItemID.generate().rawValue, ItemID.generate().rawValue, ItemID.generate().rawValue,
            ItemID.generate().rawValue
        )
        let month = "originals/2026/05/"
        // A gone item's own files, removed in the same pass.
        try put(root, month + "real--\(own).png")
        try put(root, LibraryStore.derivedFolder(of: own), folder: true)
        // What the file system would find for each hostile value below, which must stay.
        for path in [
            month + "x/\u{301}y--\(gone).png", month + "x/x/\u{301}y--\(gone).png",
            month + "w--\(gone).png", month + "v\u{2010}-\(gone).png",
            month + "v-\u{200B}-\(gone).png",
            month + "stray--\(ItemID.generate().rawValue).png",
        ] { try put(root, path) }
        try put(root, LibraryStore.derivedFolder(of: gone), folder: true)
        try put(root, LibraryStore.derivedFolder(of: file))
        let linkPath = root.appending(path: LibraryStore.derivedFolder(of: link))
        try files.createDirectory(
            at: linkPath.deletingLastPathComponent(), withIntermediateDirectories: true)
        try files.createSymbolicLink(
            at: linkPath, withDestinationURL: root.appending(path: "originals"))
        let before = try everything(root)
        let refused = [
            livingPath + "\0--\(gone).png",  // C reads a path only up to a NUL
            month + "x/\u{301}y--\(gone).png",  // a slash and a mark make one character
            month + "../05/w--\(gone).png", "originals//2026/05/w--\(gone).png",
            month + "w--\(gone).png/", "/" + month + "w--\(gone).png",
            month + "v\u{2010}-\(gone).png", month + "v-\u{200B}-\(gone).png",
            "originals/2026/05\u{202E}/w--\(gone).png",
            "originals/\u{662}\u{660}\u{662}\u{666}/05/w--\(gone).png",
            LibraryStore.derivedFolder(of: gone) + "\n", "derived//\(gone.suffix(2))/\(gone)",
            LibraryStore.derivedFolder(of: link), LibraryStore.derivedFolder(of: file),
            String(repeating: "a/", count: 600), "",
        ]
        let waits = month + String(repeating: "a", count: 300) + "--\(gone).png"
        for path in refused + [
            waits, month + "real--\(own).png", LibraryStore.derivedFolder(of: own),
            month + "missing--\(ItemID.generate().rawValue).png",
        ] { try await queue(store, path) }
        // Values that are not text: bytes that are not UTF-8, stored as text and as a blob.
        let bad = Data(month.utf8) + Data([0xFF, 0xFE]) + Data("--\(gone).png".utf8)
        try await store.pool.write { db in
            try db.execute(
                sql:
                    "INSERT INTO pending_removals (path, since) VALUES (CAST(? AS TEXT), 0), (?, 0)",
                arguments: [bad, bad])
        }
        let (left, lines) = retry(store)
        #expect(left == 1)
        #expect(lines == [line(refused.count + 2)])
        #expect(try everything(root) == before.filter { !$0.key.contains(own) })
        #expect(try await store.originalFileURL(for: living) != nil)
    }

    @Test func theShapesAreExactlyTwo() {
        let id = "itm_" + String(repeating: "0", count: 26)
        let tail = String(id.suffix(2))
        let month = "originals/2026/05/"
        #expect(LibraryStore.ownFile(month + "a--\(id).png") == .original(id: id))
        #expect(LibraryStore.ownFile(month + "a--\(id)") == .original(id: id))
        #expect(LibraryStore.ownFile(month + "--\(id).PNG") == .original(id: id))
        #expect(LibraryStore.ownFile(month + "\u{301}a--\(id).png") == .original(id: id))
        #expect(LibraryStore.ownFile("derived/\(tail)/\(id)") == .derived(id: id))
        let k = "itm_" + String(repeating: "0", count: 25) + "K"
        let refused = [
            month + "a--\(id).", month + "a--\(id)x.png", month + "a--\(id).png.exe",
            month + "x.y--\(id)",
            "originals/26/05/a--\(id).png", "originals/02026/05/a--\(id).png",
            "originals/2026/5/a--\(id).png", "originals/2026/005/a--\(id).png",
            "originals/\u{662}\u{660}\u{662}\u{666}/05/a--\(id).png",
            "originals/\u{FF12}\u{FF10}\u{FF12}\u{FF16}/05/a--\(id).png",
            "originals/2026/\u{660}5/a--\(id).png", "originals/2026/a--\(id).png",
            month + "sub/a--\(id).png", month + "x/\u{301}a--\(id).png",
            "originals/../05/a--\(id).png",
            "originals/2026/../a--\(id).png", "originals/2026/./a--\(id).png",
            month + "../a--\(id).png", "originals//2026/05/a--\(id).png",
            month + "/a--\(id).png", month + "a--\(id).png/", "/" + month + "a--\(id).png",
            "./" + month + "a--\(id).png", "Originals/2026/05/a--\(id).png",
            "\u{43E}riginals/2026/05/a--\(id).png",
            month + "a--itm_" + String(repeating: "0", count: 25) + ".png",
            month + "a--itm_" + String(repeating: "0", count: 25) + "U.png",
            month + "a--itm_" + String(repeating: "0", count: 25) + "a.png",
            month + "a--itm_8" + String(repeating: "0", count: 25) + ".png",
            month + "a--ITM_" + String(repeating: "0", count: 26) + ".png",
            month + "a\u{2010}-\(id).png", month + "a-\u{2011}\(id).png",
            month + "a\u{2212}-\(id).png", month + "a\u{FF0D}-\(id).png",
            month + "a-\u{200B}-\(id).png", month + "a-\u{2060}-\(id).png",
            month + "a-\u{FEFF}-\(id).png", month + "a--\u{200B}\(id).png",
            month + "a--\(id)\u{200B}.png", month + "a--\(id)\0.png", month + "a--\(id).png\0",
            "originals/2026/05\0/a--\(id).png", "originals/2026/05\u{202E}/a--\(id).png",
            "derived/zz/\(id)", "derived/\(tail)/\(id)/thumb.heic", "derived/\(tail)/\(id)/",
            "derived//\(tail)/\(id)", "/derived/\(tail)/\(id)", "derived/\(tail)/../\(tail)/\(id)",
            "derived/\(tail)/\(id)\0", "derived/\(tail)/\(id)\n", "Derived/\(tail)/\(id)",
            "derived/0k/" + k.lowercased(), "derived/0\u{212A}/\(k)", "derived/\(tail)",
            "derived/\(tail)/\u{301}\(id)", "", "/", ".", "..", "originals", "derived",
        ]
        for path in refused {
            #expect(LibraryStore.ownFile(path) == nil, "\(path.debugDescription)")
        }
        #expect(LibraryStore.ownFile("derived/0K/\(k)") == .derived(id: k))
        // A row names a file whatever the spelling the file system reads as the same.
        #expect(
            LibraryStore.comparable("originals//2026/./06/../05/CAFE\u{301}--A.png/")
                == LibraryStore.comparable("originals/2026/05/caf\u{E9}--a.png"))
        #expect(
            LibraryStore.comparable("originals/2026/05/a--A.png")
                != LibraryStore.comparable("originals/2026/05/a-A.png"))
    }

    @Test func theIdIsReadByTheContractsRule() throws {
        // packages/api/src/primitives.ts: "itm_" and a ULID body, [0-7][0-9A-HJKMNP-TV-Z]{25}.
        let rule = try Regex("itm_[0-7][0-9A-HJKMNP-TV-Z]{25}").matchingSemantics(.unicodeScalar)
        let body = "01JD3R5V8Q2W6Y9Z0A1B2C3D4E"
        let samples = [
            "itm_" + body, "itm_7" + String(repeating: "Z", count: 25), "itm_8\(body.dropFirst())",
            "itm_\(body.dropLast())I", "itm_\(body.dropLast())L",
            "itm_\(body.dropLast())O", "itm_\(body.dropLast())U",
            "itm_" + body.lowercased(), "itm_\(body.dropLast())", "itm_" + body + "0",
            "itm_" + body + "\n", " itm_" + body, "ITM_" + body, "itm-" + body, "itm__" + body,
            "itm_\(body.dropLast())\u{212A}", "itm_\(body.dropLast())\u{FF21}",
            "itm_\(body.dropLast())\u{662}", "itm_" + body + "\u{301}", "itm_" + body + "\0",
            "col_" + body, "",
        ]
        for sample in samples {
            let contract = try rule.wholeMatch(in: sample) != nil
            #expect((ItemID(sample) != nil) == contract, "\(sample.debugDescription)")
        }
    }
}
