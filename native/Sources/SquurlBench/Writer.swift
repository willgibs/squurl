import Foundation
import SquurlIngest
import SquurlIntelligence
import SquurlModels
import SquurlStore

/// Fills a library with the bench's pictures without Vision: each picture is added and given its
/// thumbnails by the real ingest worker, then its analysis row (the words it "reads" and a fixed
/// vector, under the real methods, so the app has nothing left to analyse) is written straight
/// through the store. Never used by the app; a library it makes lives in a temporary folder.
///
/// No measured figure reads an item's original or its 1536 px thumbnail (the grid draws the 768
/// px one, the searches read the database), so once its thumbnails are made each of those two
/// files becomes a hard link to the item's own 768 px thumbnail: still a picture the app can
/// open, and no bytes of its own. The 768 and 256 px thumbnails stay what the real ingest made.
public enum BenchWriter {
    /// Adds pictures `existing..<count` to the library at `url`, creating it if needed. Returns
    /// how many were added. The first `large` are 2,400 px wide and keep all of their files: a board
    /// draws the 1536 px ones.
    public static func fill(
        library url: URL, count: Int, large: Int = 0, seed: UInt64 = 1, scratch: URL,
        progress: @Sendable (Int) -> Void = { _ in }
    ) async throws -> Int {
        let store =
            FileManager.default.fileExists(atPath: url.path(percentEncoded: false))
            ? try LibraryStore.open(at: url) : try LibraryStore.create(at: url, name: "Bench")
        let added: Result<Int, any Error>
        do {
            added = .success(
                try await fill(
                    store, count: count, large: large, seed: seed, scratch: scratch,
                    progress: progress))
        } catch { added = .failure(error) }
        try? await store.close()
        return try added.get()
    }

    private static func fill(
        _ store: LibraryStore, count: Int, large: Int, seed: UInt64, scratch: URL,
        progress: @Sendable (Int) -> Void
    ) async throws -> Int {
        let worker = IngestWorker(store: store)
        let locator = MediaLocator(store: store)
        try await worker.start()
        try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
        let start = try await store.queryLayout().total
        var batch: [(ItemID, Int)] = []
        func settle() async throws {
            _ = await worker.waitUntilIdle(timeout: .seconds(600))
            for (id, index) in batch {
                _ = try await store.recordAnalysis(id, analysis(index, seed: seed))
                if index >= large { try await slim(id, locator: locator) }
            }
            batch.removeAll()
        }
        for index in start..<max(start, count) {
            let spec = BenchArt.spec(
                index, seed: seed, width: index < large ? 2400 : BenchArt.width)
            guard let data = BenchArt.jpeg(spec) else {
                throw StoreError.invalid("picture \(index)")
            }
            let file = scratch.appending(path: "\(index).jpg")
            try data.write(to: file)
            let id = try await Self.add(
                file, title: BenchArt.text(index, seed: seed).title, to: store, worker)
            try? FileManager.default.removeItem(at: file)
            if let id { batch.append((id, index)) }
            if batch.count == 250 {
                try await settle()
                progress(index + 1)
            }
        }
        try await settle()
        await worker.stop()
        return max(0, count - start)
    }

    /// Adds a file as the app does, and queues what is done with it; nil for one that is there already.
    static func add(
        _ file: URL, title: String? = nil, to store: LibraryStore, _ worker: IngestWorker
    ) async throws -> ItemID? {
        let item = NewItem(.file(file), details: ItemDetails(title: title))
        let outcome = try await store.addItems([item], measure: worker.measure).outcomes[0]
        if case .failed(let error) = outcome { throw error }
        guard case .added(let id) = outcome else { return nil }
        try await worker.enqueue([id])
        return id
    }

    /// Makes the item's original and 1536 px thumbnail hard links to its 768 px thumbnail.
    static func slim(_ id: ItemID, locator: MediaLocator) async throws {
        guard let medium = await locator.locate(id, .thumb768) else { return }
        for variant in [MediaVariant.thumb1536, .original] {
            guard let file = await locator.locate(id, variant) else { continue }
            try FileManager.default.removeItem(at: file)
            try FileManager.default.linkItem(at: medium, to: file)
        }
    }

    /// The analysis row of picture `index`: its words, and a fixed unit vector.
    static func analysis(_ index: Int, seed: UInt64) -> AnalysisResult {
        var random = BenchArt.Random(seed: seed &+ 11 &+ UInt64(index) &* 17)
        let values = (0..<768).map { _ in Float(random.next() - 0.5) }
        let vector = ImageVector(method: VisionFeaturePrinter.method, values: values)
        return AnalysisResult(
            text: BenchArt.text(index, seed: seed).read, textMethod: VisionTextRecognizer.method,
            vector: vector?.bytes, vectorMethod: vector?.method,
            vectorDimensions: vector?.dimension ?? 0)
    }
}
