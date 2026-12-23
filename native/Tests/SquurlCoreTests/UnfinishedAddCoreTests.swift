import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// What an add left when Squurl ended goes by itself once the library is open again.
@Suite struct UnfinishedAddCoreTests {
    @Test func theCoreRemovesWhatAnEndedAddLeft() async throws {
        let dir = try TempDir()
        let library = dir.url.appending(path: "Test.squurllibrary", directoryHint: .isDirectory)
        let options = LibraryStore.OpenOptions(dailySnapshot: false)
        let store = try LibraryStore.create(at: library, name: "Test", options: options)
        let path = "originals/2026/11/a--\(ItemID.generate(at: Date()).rawValue).png"
        let bytes = Data("left".utf8)
        let placed = try await store.place([
            store.bring(path, sha256: LibraryStore.sha256(bytes), byteSize: Int64(bytes.count)) {
                try bytes.write(to: $0)
            }
        ])
        #expect(placed.isEmpty)
        try await store.close()
        let file = library.appending(path: path)
        #expect(FileManager.default.fileExists(atPath: file.path))

        let core = Core(store: try LibraryStore.open(at: library, options: options))
        try await core.start()
        let end = ContinuousClock.now + .seconds(60)
        while FileManager.default.fileExists(atPath: file.path), ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(!FileManager.default.fileExists(atPath: file.path))
    }
}
