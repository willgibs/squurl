import Foundation
import Testing

@testable import SquurlModels

/// Reading a file that others can change: only a plain one, only inside its folder, never without end.
@Suite struct PlainFileTests {
    @Test func onlyAPlainFileInsideTheFolder() throws {
        let files = FileManager.default
        let dir = files.temporaryDirectory.appending(path: "squurl-plain-\(UUID().uuidString)")
        defer { try? files.removeItem(at: dir) }
        let root = dir.appending(path: "library")
        try files.createDirectory(
            at: root.appending(path: "folder"), withIntermediateDirectories: true)
        let bytes = Data("twelve bytes".utf8)
        for file in [
            root.appending(path: "good"), dir.appending(path: "outside"),
            dir.appending(path: "library-beside"),
        ] { try bytes.write(to: file) }
        try files.createSymbolicLink(
            at: root.appending(path: "inner"), withDestinationURL: root.appending(path: "good"))
        try files.createSymbolicLink(
            at: root.appending(path: "link"), withDestinationURL: dir.appending(path: "outside"))
        try files.createSymbolicLink(at: root.appending(path: "up"), withDestinationURL: dir)
        #expect(mkfifo(root.appending(path: "pipe").path, 0o600) == 0)
        func read(_ name: String, _ limit: Int = 100) -> PlainFile.Bytes {
            PlainFile.read(root.appending(path: name).path, inside: root.path, limit: limit)
        }
        #expect(read("good") == .data(bytes) && read("good", 12) == .data(bytes))
        #expect(read("inner") == .data(bytes), "a link that stays inside")
        #expect(read("good", 11) == .tooLarge)
        for bad in [
            "gone", "folder", "pipe", "link", "up/outside", "../outside", "../library-beside", "",
        ] {
            #expect(read(bad) == .unreadable, "\(bad)")
        }
    }
}
