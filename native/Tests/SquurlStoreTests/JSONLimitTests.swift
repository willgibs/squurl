import Foundation
import SquurlModels
import Testing

@testable import SquurlStore

/// `depth` arrays (or objects) around a 0.
private func nested(_ depth: Int, objects: Bool) -> String {
    String(repeating: objects ? #"{"a":"# : "[", count: depth) + "0"
        + String(repeating: objects ? "}" : "]", count: depth)
}

/// A library package someone else made, and `libraries.json`, are bounded and counted before
/// they are decoded.
@Suite struct StoreJSONLimitTests {
    @Test(arguments: [100, 500, 5_000, 100_000], [false, true])
    func aManifestNestedTooDeepIsNotALibrary(depth: Int, objects: Bool) throws {
        let dir = try TempDir()
        let url = dir.url.appending(path: "Deep.squurllibrary")
        _ = try LibraryStore.create(at: url, name: "Deep")
        let package = LibraryPackage(root: url)
        _ = try package.readManifest()
        // The app's own manifest with one more member: only the nesting is wrong.
        var text = String(decoding: try Data(contentsOf: package.manifestURL), as: UTF8.self)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        text.removeLast()
        text += #","x":\#(nested(depth, objects: objects))}"#
        try Data(text.utf8).write(to: package.manifestURL)
        #expect(throws: StoreError.self) { try package.readManifest() }
    }

    @Test func anOversizedManifestIsNotReadWhole() throws {
        let dir = try TempDir()
        let url = dir.url.appending(path: "Big.squurllibrary")
        _ = try LibraryStore.create(at: url, name: "Big")
        let package = LibraryPackage(root: url)
        let padding = String(repeating: " ", count: LibraryPackage.manifestMaxBytes)
        let manifest = String(decoding: try Data(contentsOf: package.manifestURL), as: UTF8.self)
        try Data((padding + manifest).utf8).write(to: package.manifestURL)
        #expect(throws: StoreError.self) { try package.readManifest() }
    }

    @Test(arguments: [100, 500, 5_000, 100_000], [false, true])
    func aRegistryFileNestedTooDeepIsRefused(depth: Int, objects: Bool) throws {
        let dir = try TempDir()
        let registry = LibraryRegistry(fileURL: dir.url.appending(path: "libraries.json"))
        try Data(#"{"libraries":[],"x":\#(nested(depth, objects: objects))}"#.utf8)
            .write(to: registry.fileURL)
        #expect(throws: (any Error).self) { try registry.entries() }
    }
}
