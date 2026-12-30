import Foundation
import SquurlIntelligence
import SquurlStore
import Synchronization

/// The walk through the library's pictures that the order `by_likeness` goes by
/// (packages/api/README.md, "By likeness"), kept while the library does not change.
///
/// It holds still: a new picture is put beside the one most like it, and the walk is written down with
/// the derived files, for one worked out anew would put every picture somewhere else. Without that file
/// it is worked out again, and nothing is lost but the places people had in mind.
actor LikenessWalk {
    /// The walk as it is written down.
    private struct Walk: Codable, Equatable {
        var method: String
        /// The items on it, in its order, and when each one's picture was read.
        var ids: [String] = []
        var readAt: [Int64] = []
        /// How many it had when it was last straightened, and when it was last worked out anew.
        var straightened = 0
        var begun = 0
    }

    /// Straightened once an eighth has come since, and worked out anew once it has twice as many.
    private static let share = 8
    /// Vectors are made smaller so many at a time.
    private static let batch = 256

    private var walk: Walk?
    private var places: [Int64: Int64] = [:]
    /// The last look at the library, which the next one waits for.
    private var looking: Task<[Int64: Int64], any Error>?

    /// The place of each picture by its item's row number. `asKept`: as they were given out last,
    /// for a list that goes on.
    func places(_ store: LibraryStore, asKept: Bool) async throws -> [Int64: Int64] {
        if asKept, walk != nil { return places }
        let before = looking
        let look = Task {
            _ = try? await before?.value
            return try await self.look(store)
        }
        looking = look
        return try await look.value
    }

    private static func file(_ store: LibraryStore) -> URL {
        store.package.derivedURL.appending(path: "likeness.json", directoryHint: .notDirectory)
    }

    private func look(_ store: LibraryStore) async throws -> [Int64: Int64] {
        guard let (method, dimension, pictures) = try await store.picturesWithLook() else {
            (walk, places) = (nil, [:])
            return places
        }
        var known =
            walk
            ?? (try? Data(contentsOf: Self.file(store))).flatMap {
                try? JSONDecoder().decode(Walk.self, from: $0)
            }
        if known?.method != method || known?.ids.count != known?.readAt.count { known = nil }
        let before = known ?? Walk(method: method)
        var next = before
        let at = Dictionary(
            pictures.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { one, _ in one })
        // Those that are still there, with the picture they had.
        let still = zip(before.ids, before.readAt).compactMap { id, readAt in
            at[id].flatMap { pictures[$0].readAt == readAt ? $0 : nil }
        }
        var order = still
        if still.count < pictures.count {
            let (looks, rows) = try await Self.looks(store, pictures, method, dimension)
            // One whose vector has gone has no place.
            var row = [Int?](repeating: nil, count: pictures.count)
            for (k, picture) in rows.enumerated() { row[picture] = k }
            let kept = still.compactMap { row[$0] }
            var walked: [Int]
            if kept.isEmpty || rows.count >= 2 * before.begun {
                walked = Likeness.walk(looks)
                (next.begun, next.straightened) = (rows.count, rows.count)
            } else {
                walked = Likeness.walk(looks, from: kept)
                if rows.count - before.straightened > before.straightened / Self.share {
                    walked = Likeness.straightened(looks, walked)
                    next.straightened = rows.count
                }
            }
            order = walked.map { rows[$0] }
        }
        next.ids = order.map { pictures[$0].id }
        next.readAt = order.map { pictures[$0].readAt }
        // A row's number can be another's once its own item was deleted, so they are not written down.
        places = Dictionary(
            order.enumerated().map { (pictures[$1].rid, Int64($0)) },
            uniquingKeysWith: { one, _ in one })
        walk = next
        // Not written, it is worked out again the next time.
        if next != before, let data = try? JSONEncoder().encode(next) {
            try? data.write(to: Self.file(store), options: .atomic)
        }
        return places
    }

    /// What is compared of the pictures, and which picture each row of that is of. The vectors go
    /// through a few at a time: all of a large library's at once would take a hundred megabytes.
    private static func looks(
        _ store: LibraryStore, _ pictures: [ReadPicture], _ method: String, _ dimension: Int
    ) async throws -> (Likeness.Looks, rows: [Int]) {
        let most = Likeness.Directions.most
        let step = max(1, pictures.count / most)
        let some = Mutex<[Float]>([])
        let sample = stride(from: 0, to: pictures.count, by: step).prefix(most).map { pictures[$0] }
        try await store.eachLook(of: sample, method: method) { _, stored in
            some.withLock {
                _ = ImageVector.add(
                    stored: stored, method: method, dimension: dimension, to: &$0)
            }
        }
        let directions = Likeness.Directions(some.withLock { $0 }, width: dimension)
        struct Read {
            var looks = Likeness.Looks()
            var rows: [Int] = []
            var waiting: [Float] = []
        }
        let read = Mutex(Read())
        try await store.eachLook(of: pictures, method: method) { at, stored in
            read.withLock { read in
                guard
                    ImageVector.add(
                        stored: stored, method: method, dimension: dimension, to: &read.waiting)
                else { return }
                read.rows.append(at)
                if read.waiting.count >= batch * dimension {
                    directions.add(read.waiting, to: &read.looks)
                    read.waiting.removeAll(keepingCapacity: true)
                }
            }
        }
        return read.withLock { read in
            directions.add(read.waiting, to: &read.looks)
            return (read.looks, read.rows)
        }
    }
}
