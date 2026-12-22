import CoreGraphics
import Foundation
import GRDB
import ImageIO
import SquurlModels
import Synchronization
import UniformTypeIdentifiers

@testable import SquurlStore

/// A temporary folder removed when the value is released.
final class TempDir: Sendable {
    let url: URL

    init() throws {
        url = FileManager.default.temporaryDirectory
            .appending(path: "squurl-tests-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    deinit { try? FileManager.default.removeItem(at: url) }

    var libraryURL: URL { url.appending(path: "Test.squurllibrary", directoryHint: .isDirectory) }

    /// A small PNG whose bytes depend on `seed`.
    func png(_ name: String, width: Int = 30, height: Int = 20, seed: UInt8 = 1) throws -> URL {
        let url = url.appending(path: name)
        var pixels = [UInt8](repeating: seed, count: width * height * 4)
        for index in stride(from: 3, to: pixels.count, by: 4) { pixels[index] = 255 }
        let image = try pixels.withUnsafeMutableBytes { buffer -> CGImage in
            let context = CGContext(
                data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            guard let image = context?.makeImage() else { throw StoreError.invalid("png") }
            return image
        }
        guard
            let destination = CGImageDestinationCreateWithURL(
                url as CFURL, UTType.png.identifier as CFString, 1, nil)
        else { throw StoreError.invalid("png") }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { throw StoreError.invalid("png") }
        return url
    }
}

/// A clock tests can move.
final class TestClock: Sendable {
    private let state: Mutex<Date>
    init(_ date: Date = Date(timeIntervalSince1970: 1_794_000_000)) { state = Mutex(date) }
    var now: Date { state.withLock { $0 } }
    func advance(_ seconds: TimeInterval) { state.withLock { $0 += seconds } }
    var options: LibraryStore.OpenOptions {
        LibraryStore.OpenOptions(dailySnapshot: false, clock: { [self] in now })
    }
}

func makeStore(_ dir: TempDir, clock: TestClock = TestClock()) throws -> LibraryStore {
    try LibraryStore.create(at: dir.libraryURL, name: "Test", options: clock.options)
}

extension LibraryStore {
    /// Inserts synthetic items straight into the table (no feed or activity), for scale tests.
    func seedSyntheticItems(count: Int, start: Date, taggedEvery: Int, tag: TagID) throws {
        try pool.write { db in
            try db.execute(
                sql: "INSERT INTO tags (id, name, created_at, rev) VALUES (?, 'every', 0, 0)",
                arguments: [tag.rawValue])
            let insert = try db.makeStatement(
                sql: """
                    INSERT INTO items (id, kind, title, width, height, added_at, updated_at,
                                       view_count, rev)
                    VALUES (?, 'image', ?, ?, ?, ?, ?, ?, 0)
                    """)
            let link = try db.makeStatement(
                sql: """
                    INSERT INTO item_tags (item_id, tag_id, origin, added_at, rev)
                    VALUES (?, ?, 'auto', 0, 0)
                    """)
            for index in 0..<count {
                let added = start.addingTimeInterval(Double(index))
                let id = ItemID.generate(at: added)
                let title = index % 100 == 0 ? "poster \(index)" : "frame \(index)"
                try insert.execute(arguments: [
                    id.rawValue, title, 100 + index % 400, 100 + index % 300, added.millis,
                    added.millis, index % 50,
                ])
                if index % taggedEvery == 0 {
                    try link.execute(arguments: [id.rawValue, tag.rawValue])
                }
            }
        }
    }
}

extension LibraryStore {
    /// The items whose pictures wait for `need`, in the order the queue takes them.
    func waiting(for need: AnalysisBacklog.Need) async throws -> [ItemID] {
        var backlog = try await analysisBacklog()
        var found: [ItemID] = []
        while let next = backlog.next {
            backlog.remove(next.row, next.need)
            guard next.need == need else { continue }
            if let item = try await analysisCandidate(next.row, need) { found.append(item.id) }
        }
        return found
    }
}
