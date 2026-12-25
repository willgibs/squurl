import Foundation
import Testing

@testable import SquurlStore

/// A library whose `snapshots`, `originals` or `derived` entry is a symbolic link is refused at
/// open, before anything is written, and the link's target is never touched.
@Suite struct LinkedFolderTests {
    /// A closed library whose `name` folder is a link to a folder outside it, holding bait: a
    /// daily snapshot from 2020 (the pruning rules would delete it), its `-wal`, and a plain file.
    static func linkedLibrary(_ name: String) throws -> (TempDir, outside: URL) {
        let dir = try TempDir()
        try makeStore(dir, clock: TestClock(Date())).close()
        let outside = dir.url.appending(path: "outside", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
        try Data("BAIT".utf8).write(to: outside.appending(path: "squurl-20200101-000000-daily.db"))
        try Data("BAITWAL".utf8).write(
            to: outside.appending(path: "squurl-20200101-000000-daily.db-wal"))
        try Data("keep".utf8).write(to: outside.appending(path: "keep.txt"))
        let entry = dir.libraryURL.appending(path: name, directoryHint: .notDirectory)
        try FileManager.default.removeItem(at: entry)
        try FileManager.default.createSymbolicLink(at: entry, withDestinationURL: outside)
        return (dir, outside)
    }

    /// Every file in `folder` (not following links), name to bytes.
    static func files(_ folder: URL) throws -> [String: Data] {
        var result: [String: Data] = [:]
        for name in try FileManager.default.contentsOfDirectory(atPath: folder.path) {
            result[name] = try Data(contentsOf: folder.appending(path: name))
        }
        return result
    }

    /// Everything under `folder`, not following links: a file's bytes, a link's destination, a
    /// folder's own entries (relative path to a description).
    static func tree(_ folder: URL, _ prefix: String = "") throws -> [String: String] {
        var result: [String: String] = [:]
        for name in try FileManager.default.contentsOfDirectory(atPath: folder.path) {
            let url = folder.appending(path: name, directoryHint: .notDirectory)
            let key = prefix + name
            var info = stat()
            guard lstat(url.path(percentEncoded: false), &info) == 0 else { continue }
            switch info.st_mode & S_IFMT {
            case S_IFLNK:
                result[key] =
                    "link "
                    + (try FileManager.default.destinationOfSymbolicLink(atPath: url.path))
            case S_IFDIR:
                result[key] = "folder"
                result.merge(try tree(url, key + "/")) { a, _ in a }
            default:
                result[key] = "file " + (try Data(contentsOf: url)).base64EncodedString()
            }
        }
        return result
    }

    /// The step that failed before the refusal: listing the snapshots through the link (reached
    /// from `snapshotIfDue`) is refused by the file system with ENOTDIR.
    @Test func listingSnapshotsThroughALinkFailsWithNotADirectory() throws {
        let (dir, _) = try Self.linkedLibrary("snapshots")
        let package = LibraryPackage(root: dir.libraryURL)
        try package.ensureFolders()  // passes: it follows the link to an existing folder
        do {
            _ = try Snapshots.list(in: package)
            Issue.record("listing through the link succeeded")
        } catch let error as NSError {
            let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError
            #expect(underlying?.domain == NSPOSIXErrorDomain)
            #expect(underlying?.code == Int(ENOTDIR))
        }
    }

    /// The open is refused with the folder's name, and the reason reads as a sentence.
    @Test(arguments: ["snapshots", "originals", "derived"])
    func aLinkedFolderIsRefusedAtOpen(_ name: String) throws {
        let (dir, _) = try Self.linkedLibrary(name)
        #expect(throws: StoreError.unsafeFolder(name)) {
            try LibraryStore.open(
                at: dir.libraryURL, options: LibraryStore.OpenOptions(dailySnapshot: true))
        }
        #expect("\(StoreError.unsafeFolder(name))" == "the \(name) folder is a symbolic link")
    }

    /// Nothing outside the library is written, moved or deleted, and nothing inside it either:
    /// the database, the clean-close marker and the snapshots are as they were.
    @Test(arguments: ["snapshots", "originals", "derived"])
    func aRefusedOpenTouchesNeitherTheTargetNorTheLibrary(_ name: String) throws {
        let (dir, outside) = try Self.linkedLibrary(name)
        let package = LibraryPackage(root: dir.libraryURL)
        let snapshots = name == "snapshots" ? nil : try Self.files(package.snapshotsURL)
        let outsideBefore = try Self.files(outside)
        let database = try Data(contentsOf: package.databaseURL)
        let everything = try Self.tree(dir.url)
        #expect(FileManager.default.fileExists(atPath: package.cleanCloseURL.path))

        #expect(throws: StoreError.unsafeFolder(name)) {
            try LibraryStore.open(
                at: dir.libraryURL, options: LibraryStore.OpenOptions(dailySnapshot: true))
        }
        #expect(try Self.files(outside) == outsideBefore)
        #expect(outsideBefore.count == 3)
        #expect(try Data(contentsOf: package.databaseURL) == database)
        #expect(FileManager.default.fileExists(atPath: package.cleanCloseURL.path))
        if let snapshots { #expect(try Self.files(package.snapshotsURL) == snapshots) }
        #expect(try Self.tree(dir.url) == everything)
    }

    /// A link to the library itself, to its parent, to a folder inside it, or to nothing is
    /// refused too, and nothing anywhere in the temporary folder changes (a dangling link's
    /// target is not created).
    @Test(arguments: ["itself", "parent", "inside", "dangling"])
    func anyLinkIsRefusedWhereverItPoints(_ target: String) throws {
        let dir = try TempDir()
        try makeStore(dir, clock: TestClock(Date())).close()
        let destination =
            switch target {
            case "itself": dir.libraryURL
            case "parent": dir.url
            case "inside": LibraryPackage(root: dir.libraryURL).originalsURL
            default: dir.url.appending(path: "nowhere", directoryHint: .isDirectory)
            }
        let entry = dir.libraryURL.appending(path: "snapshots", directoryHint: .notDirectory)
        try FileManager.default.removeItem(at: entry)
        try FileManager.default.createSymbolicLink(at: entry, withDestinationURL: destination)
        let before = try Self.tree(dir.url)
        #expect(throws: StoreError.unsafeFolder("snapshots")) {
            try LibraryStore.open(
                at: dir.libraryURL, options: LibraryStore.OpenOptions(dailySnapshot: true))
        }
        #expect(try Self.tree(dir.url) == before)
    }

    /// A library path with spaces, non-ASCII letters and a long name: a linked folder is refused
    /// and a real one opens.
    @Test func anUnusualLibraryPathIsJudgedTheSame() throws {
        let dir = try TempDir()
        let name = "A library \u{E9}t\u{E9} \u{540D}\u{524D} " + String(repeating: "x", count: 180)
        let url = dir.url.appending(path: name + ".squurllibrary", directoryHint: .isDirectory)
        try LibraryStore.create(at: url, name: "Test", options: TestClock(Date()).options).close()
        let entry = url.appending(path: "derived", directoryHint: .notDirectory)
        try FileManager.default.removeItem(at: entry)
        try FileManager.default.createSymbolicLink(at: entry, withDestinationURL: dir.url)
        let before = try Self.tree(dir.url)
        #expect(throws: StoreError.unsafeFolder("derived")) {
            try LibraryStore.open(at: url, options: TestClock().options)
        }
        #expect(try Self.tree(dir.url) == before)
        try FileManager.default.removeItem(at: entry)
        try LibraryStore.open(at: url, options: TestClock().options).close()
    }

    /// A `snapshots` that is a plain file is not refused with a reason of its own (none is
    /// decided), but the open still fails before anything is written.
    @Test func aSnapshotsFileFailsTheOpenWithoutWriting() throws {
        let dir = try TempDir()
        try makeStore(dir, clock: TestClock(Date())).close()
        let entry = dir.libraryURL.appending(path: "snapshots", directoryHint: .notDirectory)
        try FileManager.default.removeItem(at: entry)
        try Data("file".utf8).write(to: entry)
        let before = try Self.tree(dir.url)
        #expect(throws: (any Error).self) {
            try LibraryStore.open(
                at: dir.libraryURL, options: LibraryStore.OpenOptions(dailySnapshot: true))
        }
        #expect(try Self.tree(dir.url) == before)
    }

    /// A real folder opens as before; a missing one is made; a refused open leaves no lock.
    @Test func realAndMissingFoldersOpenAsBefore() throws {
        let (dir, _) = try Self.linkedLibrary("snapshots")
        let package = LibraryPackage(root: dir.libraryURL)
        #expect(throws: StoreError.unsafeFolder("snapshots")) {
            try LibraryStore.open(at: dir.libraryURL, options: TestClock().options)
        }
        try FileManager.default.removeItem(
            at: dir.libraryURL.appending(path: "snapshots", directoryHint: .notDirectory))
        try FileManager.default.removeItem(at: package.derivedURL)
        let store = try LibraryStore.open(
            at: dir.libraryURL, options: LibraryStore.OpenOptions(dailySnapshot: true))
        #expect(try store.snapshotIfDue() != nil)
        try store.close()
        for url in [package.snapshotsURL, package.derivedURL, package.originalsURL] {
            var isFolder: ObjCBool = false
            #expect(FileManager.default.fileExists(atPath: url.path, isDirectory: &isFolder))
            #expect(isFolder.boolValue)
        }
    }

    /// Every other store error still reads as Swift prints an enum case.
    @Test func otherErrorsReadAsBefore() {
        #expect("\(StoreError.libraryLocked)" == "libraryLocked")
        // What a person called something is not for the log.
        #expect("\(StoreError.notALibrary("Interiors 2026"))" == "notALibrary")
        #expect("\(StoreError.alreadyExists("Interiors 2026"))" == "alreadyExists")
        #expect(
            String(reflecting: StoreError.outsideFileRoots("Interiors 2026")) == "outsideFileRoots")
        #expect(
            "\(StoreError.newerFormat(found: 2, supported: 1))"
                == "newerFormat(found: 2, supported: 1)")
        #expect("\(StoreError.integrityCheckFailed(["a"]))" == #"integrityCheckFailed(["a"])"#)
        #expect(
            "\(StoreError.cannotUndo(activity: "a", reason: "b"))"
                == #"cannotUndo(activity: "a", reason: "b")"#)
    }

    // MARK: A file where a folder should be, and a folder that cannot be used

    /// A closed library whose `name` entry is replaced by `make`.
    static func library(replacing name: String, _ make: (URL) throws -> Void) throws -> TempDir {
        let dir = try TempDir()
        try makeStore(dir, clock: TestClock(Date())).close()
        let entry = dir.libraryURL.appending(path: name, directoryHint: .notDirectory)
        try FileManager.default.removeItem(at: entry)
        try make(entry)
        return dir
    }

    /// (a) A plain file where the folder should be: refused before any write.
    @Test(arguments: ["snapshots", "originals", "derived"])
    func aFileWhereAFolderShouldBeIsRefused(_ name: String) throws {
        let dir = try Self.library(replacing: name) { try Data("plain".utf8).write(to: $0) }
        let everything = try Self.tree(dir.url)
        #expect(throws: StoreError.folderIsAFile(name)) {
            try LibraryStore.open(
                at: dir.libraryURL, options: LibraryStore.OpenOptions(dailySnapshot: true))
        }
        #expect(
            "\(StoreError.folderIsAFile(name))"
                == "there is a file where the \(name) folder should be")
        #expect(try Self.tree(dir.url) == everything)
    }

    /// (b) A folder that can be neither read nor written: refused before any write.
    @Test(arguments: ["snapshots", "originals", "derived"])
    func aFolderThatCannotBeUsedIsRefused(_ name: String) throws {
        let dir = try Self.library(replacing: name) {
            try FileManager.default.createDirectory(at: $0, withIntermediateDirectories: true)
            try FileManager.default.setAttributes(
                [.posixPermissions: 0o500], ofItemAtPath: $0.path)
        }
        let entry = dir.libraryURL.appending(path: name, directoryHint: .isDirectory)
        defer {
            try? FileManager.default.setAttributes(
                [.posixPermissions: 0o755], ofItemAtPath: entry.path)
        }
        guard access(entry.path, W_OK) != 0 else { return }  // running as root: nothing is refused
        let everything = try Self.tree(dir.url)
        #expect(throws: StoreError.folderNotUsable(name)) {
            try LibraryStore.open(
                at: dir.libraryURL, options: LibraryStore.OpenOptions(dailySnapshot: true))
        }
        #expect(
            "\(StoreError.folderNotUsable(name))"
                == "Squurl cannot read and write the \(name) folder")
        #expect(try Self.tree(dir.url) == everything)
    }

    /// (b) A folder that can be written but not read is refused too.
    @Test func aFolderThatCannotBeReadIsRefused() throws {
        let dir = try Self.library(replacing: "derived") {
            try FileManager.default.createDirectory(at: $0, withIntermediateDirectories: true)
        }
        let entry = dir.libraryURL.appending(path: "derived", directoryHint: .isDirectory)
        func mode(_ bits: Int) throws {
            try FileManager.default.setAttributes(
                [.posixPermissions: bits], ofItemAtPath: entry.path)
        }
        defer { try? mode(0o755) }
        let everything = try Self.tree(dir.url)  // read while it can be read
        try mode(0o300)
        guard access(entry.path, R_OK) != 0 else { return }  // running as root
        #expect(throws: StoreError.folderNotUsable("derived")) {
            try LibraryStore.open(at: dir.libraryURL)
        }
        try mode(0o755)
        #expect(try Self.tree(dir.url) == everything)
    }

    /// A library whose path has spaces, letters outside ASCII and a long name is judged the same.
    @Test func aFileIsRefusedWhateverTheLibraryIsCalled() throws {
        let dir = try TempDir()
        let folder = dir.url.appending(
            path: "Mes inspirations \u{00E9}t\u{00E9} \u{1F43F}\u{FE0F} "
                + String(repeating: "x", count: 150),
            directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appending(
            path: "Caf\u{00E9} library.squurllibrary", directoryHint: .isDirectory)
        try LibraryStore.create(at: url, name: "Test", options: TestClock(Date()).options).close()
        let entry = url.appending(path: "originals", directoryHint: .notDirectory)
        try FileManager.default.removeItem(at: entry)
        try Data("plain".utf8).write(to: entry)
        let everything = try Self.tree(dir.url)
        #expect(throws: StoreError.folderIsAFile("originals")) { try LibraryStore.open(at: url) }
        #expect(try Self.tree(dir.url) == everything)
        try FileManager.default.removeItem(at: entry)
        try LibraryStore.open(at: url).close()  // a missing folder is made, as before
        #expect(FileManager.default.fileExists(atPath: entry.path))
    }

    /// (c) Ownership alone is not a reason: a folder that is not this user's but can be read and
    /// written (here, a library of this user with its entries opened to everyone) still opens.
    /// A test cannot make another user's folder without root, so it pins the rule on what the
    /// check reads: the access this user has, never the owner.
    @Test func aUsableFolderOpensWhoeverOwnsIt() throws {
        let dir = try TempDir()
        try makeStore(dir, clock: TestClock(Date())).close()
        let package = LibraryPackage(root: dir.libraryURL)
        for url in [package.originalsURL, package.derivedURL, package.snapshotsURL] {
            try FileManager.default.setAttributes(
                [.posixPermissions: 0o777], ofItemAtPath: url.path)
        }
        try package.checkFolders()
        try LibraryStore.open(at: dir.libraryURL).close()
    }
}
