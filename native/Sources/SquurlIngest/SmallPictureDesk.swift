import CoreGraphics
import Darwin
import Foundation
import ImageIO
import SquurlModels
import SquurlStore
import Synchronization

/// What the interface asks for a library seen whole: many small pictures in one answer. Those no sheet
/// has yet are made of their previews as they are asked for, or before that while nobody is at work.
public actor SmallPictureDesk {
    /// So many can be asked for at once.
    public static let most = 256
    /// Kept for a library until it was not opened for so long.
    static let unused: TimeInterval = 60 * 24 * 3600
    /// So many previews are read at once.
    private static let atOnce = 4
    /// So many are made before a rest, while nobody is at work.
    private static let some = 64
    /// Whoever asks waits this long for those that have to be made; the rest are not there yet.
    private static let patience = Duration.seconds(10)
    /// Where they could not be kept, a full disk say, none are made for so long.
    private static let refusal = Duration.seconds(60)
    /// With less room than this on the disk none are made ahead: it belongs to what a person saves.
    static let leastRoom: Int64 = 1 << 30

    private let store: LibraryStore
    private let layout: DerivedLayout
    private let sheets: SmallPictures
    /// Of the sheets of every library.
    private let caches: URL
    private let configuration: IngestConfiguration
    /// How much room the disk has. Tests say it themselves.
    private let room: @Sendable (URL) -> Int64
    /// `root`: a folder of the app's caches, which holds one folder for each library.
    public init(store: LibraryStore, root: URL, configuration: IngestConfiguration) {
        self.init(store: store, root: root, configuration: configuration, room: Self.room)
    }
    init(
        store: LibraryStore, root: URL, configuration: IngestConfiguration,
        room: @escaping @Sendable (URL) -> Int64
    ) {
        self.room = room
        caches = root
        self.store = store
        self.configuration = configuration
        layout = DerivedLayout(package: store.package)
        let own = store.manifest.id.rawValue
        sheets = SmallPictures(folder: root.appending(path: own, directoryHint: .isDirectory))
        // Away from whoever opens the library: a disk may take its time to say what is on it.
        Task {
            try? await IngestExecutor.run {
                SmallPictures.clear(
                    in: root, since: Date(timeIntervalSinceNow: -Self.unused), except: own)
            }
        }
        store.onFilesGone { [weak self] ids in
            guard let self else { return }
            Task { await self.sheets.remove(ids) }
        }
    }

    private static let room: @Sendable (URL) -> Int64 = { url in
        // A new address each time: one that was asked before goes on giving its first answer. The second
        // number is 0 on a disk that does not know it.
        let values = try? URL(filePath: url.path(percentEncoded: false)).resourceValues(
            forKeys: [.volumeAvailableCapacityKey, .volumeAvailableCapacityForImportantUsageKey])
        guard let free = values?.volumeAvailableCapacity else { return .max }
        return max(Int64(free), values?.volumeAvailableCapacityForImportantUsage ?? 0)
    }

    // MARK: Answering

    private var opening: Task<Void, Never>?
    /// The first look: what was deleted elsewhere since the last one goes before anything is shown, so
    /// everybody who asks meanwhile waits for it.
    private func open() async {
        let task = opening ?? Task { await begin() }
        opening = task
        await task.value
    }
    private func begin() async {
        let isFirst = await !sheets.isBegun
        await sheets.begin(for: store.package.root)
        // What is not looked at long enough to be made now is made once it is quiet.
        if isFirst { filling = Task(priority: .utility) { await self.fill() } }
        // What is hidden or in the Trash is never seen whole, so it is not kept outside the library.
        if let ids = try? await store.shownItemIDs() { await sheets.keepOnly(Set(ids)) }
    }

    /// One byte for each of `ids`, 1 where its picture is there, and then the pictures, one under the
    /// other, each `side` pixels square and four bytes a pixel. Empty once the library is being closed.
    public func answer(_ ids: [ItemID], side: Int) async -> Data {
        guard !isStopped else { return Data() }
        await open()
        let found = ids.map(preview)
        if refused.map({ .now - $0 > Self.refusal }) ?? true {
            // Somebody looks at their places meanwhile.
            _ = await IngestExecutor.$isWatched.withValue(true) {
                await make(found.compactMap { $0 }, until: .now + Self.patience)
            }
        }
        let wanted = zip(ids, found).map { id, preview in
            (id: id, mark: preview?.mark ?? FileMark(byteSize: -1, modified: -1))
        }
        let (pixels, there) = await sheets.rows(wanted, side: side)
        letGo?.cancel()
        letGo = Task {
            do { try await Task.sleep(for: .seconds(10)) } catch { return }
            await sheets.rest()
        }
        return Data(there.map { $0 ? 1 : 0 }) + pixels
    }

    /// Lets go of the sheets that were read, tens of megabytes, once nothing more is asked for.
    private var letGo: Task<Void, Never>?

    // MARK: Making

    private struct Preview: Sendable {
        var id: ItemID
        var file: URL
        var mark: FileMark
    }

    /// The smallest preview of an item, with its mark; nil when there is none, or iCloud has taken it
    /// off this Mac: reading it would bring it back, and every other after it.
    private func preview(_ id: ItemID) -> Preview? {
        guard let folder = layout.folder(for: id)?.path(percentEncoded: false) else { return nil }
        for ext in DerivedLayout.extensions {
            let path = "\(folder)/\(MediaVariant.thumb256.rawValue).\(ext)"
            var info = stat()
            guard lstat(path, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
                info.st_flags & UInt32(SF_DATALESS) == 0
            else { continue }
            let modified =
                Int64(info.st_mtimespec.tv_sec) * 1000 + Int64(info.st_mtimespec.tv_nsec)
                / 1_000_000
            return Preview(
                id: id, file: URL(filePath: path, directoryHint: .notDirectory),
                mark: FileMark(byteSize: Int64(info.st_size), modified: modified))
        }
        return nil
    }

    private enum Made: Sendable {
        case picture(SmallPicture)
        case clear(ItemID, FileMark)
    }

    /// When some could last not be kept.
    private var refused: ContinuousClock.Instant?

    private var isMaking = false
    private var inLine: [CheckedContinuation<Void, Never>] = []

    /// Makes those of them that no sheet has. False where they could not be kept.
    ///
    /// One after the other: the page asks for several runs at once, and for the same ones again when
    /// something changed before they came. Whoever comes to its turn finds what was made meanwhile, and
    /// the previews of what is being saved are never one among dozens.
    private func make(_ previews: [Preview], until end: ContinuousClock.Instant? = nil) async
        -> Bool
    {
        if isMaking { await withCheckedContinuation { inLine.append($0) } }
        isMaking = true
        defer { if inLine.isEmpty { isMaking = false } else { inLine.removeFirst().resume() } }
        return await makeNow(previews, until: end)
    }

    private func makeNow(_ previews: [Preview], until end: ContinuousClock.Instant?) async -> Bool {
        let missing = Set(await sheets.missing(previews.map { ($0.id, $0.mark) }))
        var seen: Set<ItemID> = []
        let wanted = previews.filter { missing.contains($0.id) && seen.insert($0.id).inserted }
        guard !wanted.isEmpty else { return true }
        let root = layout.root
        let made = await withTaskGroup(of: Made?.self) { group in
            var made: [Made] = []
            var rest = wanted[...]
            func next() {
                if let end, end < .now { return }
                guard !isStopped, !Task.isCancelled, let one = rest.popFirst() else { return }
                group.addTask {
                    try? await IngestExecutor.run(limit: .seconds(5)) { () throws -> Made? in
                        let image = try SheetArtist.preview(one.file, in: root, edge: 256)
                        switch image.alphaInfo {
                        case .none, .noneSkipFirst, .noneSkipLast: break
                        default: return .clear(one.id, one.mark)
                        }
                        return SmallPicture(one.id, one.mark, of: image).map(Made.picture)
                    }
                }
            }
            for _ in 0..<Self.atOnce { next() }
            for await one in group {
                if let one { made.append(one) }
                next()
            }
            return made
        }
        var (pictures, clear) = ([SmallPicture](), [ItemID: FileMark]())
        for one in made {
            switch one {
            case .picture(let picture): pictures.append(picture)
            case .clear(let id, let mark): clear[id] = mark
            }
        }
        await sheets.noteClear(clear)
        do {
            try await sheets.put(pictures)
            if !pictures.isEmpty { refused = nil }
        } catch { refused = .now }
        // What was deleted for good while it was made was told of before it was here to be taken out.
        let gone = wanted.map(\.id).filter { preview($0) == nil }
        if !gone.isEmpty { await sheets.remove(gone) }
        return refused == nil
    }

    private var filling: Task<Void, Never>?

    /// Makes those that are missing, a few at a time and only while nobody is at work, nothing saves the
    /// battery and no picture waits for its previews. Not for a library nobody has looked at whole on
    /// this Mac: that costs nothing.
    public func fill() async {
        guard await sheets.isBegun else { return }
        await open()
        first.withLock { $0 = true }
        defer { first.withLock { $0 = false } }
        do {
            try await Task.sleep(for: configuration.backlogStart / 2)
            var ids = try await store.shownItemIDs()[...]
            while !ids.isEmpty {
                try Task.checkCancellation()
                // Those that wait for quiet wait for this, so this does not wait for them.
                let busy = try await store.hasJobsLeft(
                    prefix: SquurlIngest.jobPrefix, besidesCalm: true)
                guard configuration.pauseReason() == nil, configuration.isQuiet(), !busy else {
                    try await Task.sleep(for: configuration.backlogPoll)
                    continue
                }
                let previews = ids.suffix(Self.some).compactMap(preview)
                ids = ids.dropLast(Self.some)
                let isMissing = await !sheets.missing(previews.map { ($0.id, $0.mark) }).isEmpty
                guard isMissing else { continue }
                // Where there is no room, or nothing can be kept: at the next start.
                guard room(caches) > Self.leastRoom, await make(previews) else { return }
                try await Task.sleep(for: configuration.backlogPause)
            }
        } catch {
            // The app quits: at the next start.
        }
    }

    private var isStopped = false
    /// Nothing more is begun or read of the library, and nobody waits for what was.
    public func stop() {
        isStopped = true
        filling?.cancel()
        letGo?.cancel()
    }

    private nonisolated let first = Mutex(false)
    /// While it goes through a library the other work that waits for quiet, older PDFs say, waits for it.
    public nonisolated var goesFirst: Bool { first.withLock { $0 } }
}
