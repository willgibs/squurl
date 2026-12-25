import Foundation
import SquurlModels
import Testing

@testable import SquurlIPC

/// `library-place.json`: replaced whole or not at all, and never taken for something it is not.
@Suite struct LibraryPlaceFileTests {
    static func support() throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "sqplace-\(UUID().uuidString.prefix(8))", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }
    static func notes(_ folder: URL) -> LibraryPlaceFile {
        LibraryPlaceFile(support: folder.path(percentEncoded: false))
    }
    let old = LibraryRecord(
        id: .generate(), path: "/old", disk: .init(uuid: "U", name: "T7", own: false, below: "x"))
    let new = LibraryRecord(id: .generate(), path: "/new", disk: nil)

    /// Whenever the Mac goes dark, the old note is there or the new one, and the next is written over
    /// whatever was left behind.
    @Test(arguments: FileStep.allCases)
    func aWriteThatWasCutShortIsTheOldOrTheNew(_ step: FileStep) throws {
        let folder = try Self.support()
        defer { try? FileManager.default.removeItem(at: folder) }
        let notes = Self.notes(folder)
        try notes.save(.library(old, earlier: nil))
        var failing = notes
        failing.fault = { _, at in if at == step { throw SimulatedCrash() } }
        try? failing.save(.library(new, earlier: old))
        let found = notes.load()
        #expect(
            found == .library(old, earlier: nil) || found == .library(new, earlier: old),
            "\(found)")
        try notes.save(.library(new, earlier: nil))
        #expect(notes.load() == .library(new, earlier: nil))
    }

    @Test(arguments: [
        "", "{", "[]", "null", #"{"v":1}"#, #"{"v":0,"library":{"path":"/x"}}"#,
        #"{"v":1,"library":{"path":"not/whole"}}"#, #"{"v":1,"making":"x"}"#,
        #"{"v":1,"library":{"id":"itm_1","path":"/x"}}"#, #"{"library":{"path":"/x"}}"#,
    ])
    func whatIsNoNoteIsUnusableAndMovedAside(_ text: String) throws {
        let folder = try Self.support()
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appending(path: LibraryPlaceFile.name)
        try Data(text.utf8).write(to: file)
        chmod(file.path(percentEncoded: false), 0o600)
        let notes = Self.notes(folder)
        #expect(notes.load() == .unusable)
        #expect(try Data(contentsOf: file) == Data(text.utf8), "reading changed it")
        try notes.save(.library(new, earlier: nil))
        #expect(notes.load() == .library(new, earlier: nil))
        let aside = folder.appending(path: LibraryPlaceFile.name + ".unreadable")
        #expect(try Data(contentsOf: aside) == Data(text.utf8))
    }

    @Test func aNewerOneIsNeverWritten() throws {
        let folder = try Self.support()
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appending(path: LibraryPlaceFile.name)
        let text = Data(#"{"v":7,"library":{"where":"else"}}"#.utf8)
        try text.write(to: file)
        chmod(file.path(percentEncoded: false), 0o600)
        let notes = Self.notes(folder)
        #expect(notes.load() == .newer(nil))
        #expect(throws: LibraryPlaceFile.WrittenByNewer.self) {
            try notes.save(.library(new, earlier: nil))
        }
        #expect(try Data(contentsOf: file) == text)
    }

    /// A file somebody planted in its place is not followed, and another user cannot say where the
    /// library is.
    @Test func aLinkOrAFileOthersCanWriteIsNotBelieved() throws {
        let folder = try Self.support()
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appending(path: LibraryPlaceFile.name)
        let elsewhere = folder.appending(path: "elsewhere.json")
        let notes = Self.notes(folder)
        try notes.save(.library(old, earlier: nil))
        try FileManager.default.moveItem(at: file, to: elsewhere)
        try FileManager.default.createSymbolicLink(at: file, withDestinationURL: elsewhere)
        #expect(notes.load() == .unusable)
        try FileManager.default.removeItem(at: file)
        try FileManager.default.moveItem(at: elsewhere, to: file)
        chmod(file.path(percentEncoded: false), 0o622)
        #expect(notes.load() == .unusable)
    }

    /// Looking makes nothing: whether the folder is there says whether Squurl was here before.
    @Test func lookingMakesNoFolder() throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "sqplace-none-\(UUID().uuidString.prefix(8))", directoryHint: .isDirectory)
        let notes = Self.notes(folder)
        #expect(notes.load() == .nothing && !notes.wasHereBefore())
        #expect(!FileManager.default.fileExists(atPath: folder.path(percentEncoded: false)))
    }
}
