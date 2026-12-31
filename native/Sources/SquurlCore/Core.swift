import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// The command bus: Core API version 0 over one open library. Hosts (the app's bridge, the
/// socket, `squurl rpc`) open a `Session` per connected client and hand it request envelopes.
///
/// The core trusts its host for who a client is; pairing and tokens belong to the host.
///
/// The core owns the library's ingest worker: `start()` when the library opens, `stop()`
/// before it closes. Adds of bytes and files queue ingest after the store add and never wait
/// for it.
public final class Core: Sendable {
    public let store: LibraryStore
    /// Thumbnails, palettes and media facts for added files.
    let ingest: IngestWorker
    /// Draws the pages of saved PDFs for whoever looks at them.
    public let pages: PageArtist
    /// Where the core reports internal errors (never sent to clients). Hosts send it to stderr
    /// or the unified log.
    let log: @Sendable (String) -> Void
    let queries = QueryCursors()
    /// The order of the pictures by how they look.
    let likeness = LikenessWalk()
    /// What `items.amendSave` may change.
    let latestSaves = LatestSaves()
    /// What is open and selected in the window.
    let view = WindowView()
    /// Whether the window is open: the app's host, once it is there.
    let hasWindow = Mutex<(@Sendable () async -> Bool)?>(nil)
    /// Sends `changes` and `agent.activity` events in commit order.
    let announcer: Announcer
    /// Gathers ingest's events into `media.ready`, sent through `announcer`.
    let mediaAnnouncer: MediaAnnouncer
    /// Reads every saved picture: its text, vector and suggested tags.
    let analysis: AnalysisWorker
    /// What reads the pictures of the library, for one that is asked about and not saved.
    let analyzer: any PictureAnalyzing
    /// Takes things out of their pictures, for boards and for whoever asks.
    public let cutouts: CutOutDesk
    /// Gathers finished analyses into `analysis.ready`, sent through `announcer`.
    let analysisAnnouncer: Gathering<Never>
    /// Notices originals removed, put back or replaced outside Squurl while the core runs.
    let originals = OriginalsWatcher()
    /// Those that were written to, until they are still.
    let settling: SettlingOriginals
    let pace: OriginalsPace
    /// Whether nobody works in the app, and whether the Mac is to be spared (Low Power Mode, heat).
    let isQuiet: @Sendable () -> Bool
    let isSparing: @Sendable () -> Bool
    /// The look at every original that follows a start; cancelled by `stop()`.
    private let originalsTask = Mutex<Task<Void, Never>?>(nil)
    /// Who draws boards (`boards.picture`): the app's host, once it is there.
    let artist = Mutex<(any BoardArtist)?>(nil)
    /// The pictures drawn, each until its reader has had time to read it.
    let pictures: BoardPictureFiles
    /// The folders a person brings in.
    let moves: FolderMoves
    /// How the pictures are made, here and in a collection file that is looked around in.
    let pictureMaking: IngestConfiguration
    /// What happens in such a file, for the app.
    let openedEvents = EventHub<(id: String, event: Data)>(limit: 1024)
    /// Whose contact sheet is drawn next (`items.sheet`).
    let sheetTurns = SheetTurns()
    /// Services stopped first by `stop()` (the Inbox importer).
    let services = CoreServices()
    private let subscribers = Mutex<[UUID: Subscriber]>([:])
    private struct Subscriber {
        var events: AsyncStream<Data>.Continuation
        var kind: API.ClientKind
    }
    /// Who hears an event.
    enum Hearers: Sendable {
        case all
        /// The app's own sessions alone hear what is on a board (`board.changed`).
        case app
        /// They and the command line's hear of the folders being brought in (`move.changed`).
        case person
    }
    /// Each session's note of a dropped event (its stream is bounded).
    private let eventDrops = Mutex<[UUID: EventDrops]>([:])
    /// How many events a session's stream keeps for a consumer that has not taken them. Lowered
    /// only by tests.
    let sessionEventBuffer = Mutex(1024)

    /// Downloads url inputs that expect media.
    let fetcher: MediaFetcher
    /// Visits the pages of links for their pictures, when the person asks, and keeps count of it.
    let visitor: LinkVisitor
    let visits = Visits()
    /// How often the thirty-day rules run while the library is open (a day; tests pass less).
    let expiryInterval: Duration
    /// The task that runs them; cancelled by `stop()`.
    private let expiryTask = Mutex<Task<Void, Never>?>(nil)
    /// A test host's injected clock (`squurl rpc --stdio --fake-clock`): the rules then also run
    /// before a request once a day of that clock has passed since they last ran, as the mock's do.
    private let expiryClock: (@Sendable () -> Date)?
    private let lastExpiry: Mutex<Date?>
    /// The longest between two looks at whether the daily snapshot is due.
    private let copyCheckInterval: Duration
    private let lastCopyCheck: Mutex<Date?>
    /// Since when a due snapshot has been put off by a burst of writes.
    private let copyPutOffSince = Mutex<Date?>(nil)
    private let copyTask = Mutex<Task<Void, Never>?>(nil)
    /// The look through the database that the opening put off.
    private let lookTask = Mutex<Task<LookOutcome, Never>?>(nil)
    /// How long after a look that the disk did not let through the next one begins.
    private let lookAgainAfter = Duration.seconds(60)
    /// How long a change by an agent or the command line waits for that look. Lowered only by tests.
    let waitsForLook = Mutex(Duration.seconds(10))
    /// Downloads in flight by session, so closing a session or stopping the core cancels them.
    private let downloads = Mutex<Downloads>(Downloads())
    struct Downloads {
        var running: [UUID: [UUID: Task<[Int: Result<FetchedMedia, FetchFailure>], Never>]] = [:]
        var closed: Set<UUID> = []
        var stopped = false
    }
    /// The places in `download` a test looks at.
    enum DownloadStep: Sendable {
        /// It is about to ask whether its session is open and the core runs.
        case asks
        /// Its task has just been made.
        case begun
    }
    /// Test seam: run at each of them.
    let atDownload = Mutex<(@Sendable (DownloadStep) -> Void)?>(nil)

    public init(
        store: LibraryStore, ingest configuration: IngestConfiguration = IngestConfiguration(),
        analysis: AnalysisConfiguration = AnalysisConfiguration(),
        fetcher: MediaFetcher = MediaFetcher(), visitor: LinkVisitor? = nil,
        originals pace: OriginalsPace = OriginalsPace(),
        expiryInterval: Duration = .seconds(86_400),
        copyCheckInterval: Duration = .seconds(3_600),
        log: @escaping @Sendable (String) -> Void = { _ in },
        expiryClock: (@Sendable () -> Date)? = nil
    ) {
        self.store = store
        self.pace = pace
        self.settling = SettlingOriginals(pace)
        self.isQuiet = configuration.isQuiet
        self.isSparing = { configuration.pauseReason() != nil }
        self.expiryInterval = expiryInterval
        self.expiryClock = expiryClock
        self.lastExpiry = Mutex(expiryClock?())
        self.copyCheckInterval = copyCheckInterval
        self.lastCopyCheck = Mutex(expiryClock?())
        var configuration = configuration
        configuration.log = log
        self.pictureMaking = configuration
        self.ingest = IngestWorker(store: store, configuration: configuration)
        self.pages = PageArtist(
            store: store, tool: configuration.pdfs, drawing: configuration.drawings, log: log)
        self.fetcher = fetcher
        self.visitor = visitor ?? LinkVisitor(transport: fetcher.transport)
        self.pictures = BoardPictureFiles(package: store.package)
        self.moves = FolderMoves(store: store)
        self.log = log
        let announcer = Announcer()
        let analysisAnnouncer = Gathering<Never> { ids, _ in
            announcer.analysisReady(
                API.AnalysisReadyEvent(at: Date(), itemIds: ids, truncated: false))
        }
        self.announcer = announcer
        self.mediaAnnouncer = MediaAnnouncer { announcer.mediaReady($0) }
        self.analysisAnnouncer = analysisAnnouncer
        self.analyzer = analysis.analyzer
        self.cutouts = CutOutDesk(store: store, finder: analysis.subjects)
        self.analysis = AnalysisWorker(store: store, configuration: analysis, log: log) { id in
            if let id { analysisAnnouncer.note(id) } else { analysisAnnouncer.sendNow() }
        }
        announcer.start(core: self)
        let moves = moves
        moves.core.withLock { $0 = WeakCore(self) }
        _ = services.add { await moves.close() }
        if let opened = store.takeOpeningExpiry() { logRefusedRemovals(opened.refusedRemovals) }
        // Observed before the worker starts, so no ingest event is missed.
        ingest.observe { [weak self] event in
            guard let self else { return }
            switch event {
            // Some are read only once all of their previews are there, which the last says.
            case .appearance(let id), .failed(let id, _), .variant(let id, .thumb1536):
                self.analysis.arrived([id])
            case .pages(let id), .palette(let id): self.analysisAnnouncer.note(id)
            default: break
            }
            self.mediaAnnouncer.note(event)
        }
    }

    /// A person has this one open, and something of it is still to come: its preview, its colors, its
    /// words, what is like it. That comes before the rest.
    func opened(_ id: ItemID) async {
        analysis.look(at: id)
        await ingest.look(at: id)
    }

    /// Starts background work (the ingest worker). Call once the library is open.
    public func start() async throws {
        // First, since the rest can fail: a library whose ingest did not start is copied too.
        let isLookedThrough = store.isLookedThrough
        if isLookedThrough { startTidying() } else { startLook() }
        // A move that was being taken back goes on by itself.
        Task(priority: .utility) { [moves] in try? await moves.load() }
        // Downloads left by a session that died are never used.
        store.package.removeTemporary("fetch")
        // Nor what was taken out of a collection file that nobody added: it is there still.
        store.package.removeTemporary(FolderMoves.openedFolder)
        pictures.removeAll(closing: false)
        try await ingest.start()
        if isLookedThrough { analysis.start() }
        settling.start { [weak self] id in await self?.readChanged(id) ?? .missing }
        originals.start(store.package.originalsURL) { [weak self] batch, root in
            await self?.originalsChanged(batch, root: root)
        }
        let look = Task(priority: .utility) { [weak self] () -> Void in
            await self?.lookForChangedOriginals()
        }
        originalsTask.withLock { $0 = look }
        // Opening the library ran the thirty-day rules once; from now on, once a day.
        let interval = expiryInterval
        let task = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: interval)
                guard !Task.isCancelled, let self else { return }
                await self.runExpiry()
            }
        }
        expiryTask.withLock { $0 = task }
    }

    /// What goes by itself and copies the library or takes something away. It waits until the
    /// database was looked through: a copy of a damaged one could push out a good one, and what a
    /// damaged one does not name may be needed.
    private func startTidying() {
        startCopies()
        Task(priority: .utility) { [store, log] in
            let count = await store.removeUnfinishedAdds()
            if count > 0 { log("Removed \(count) files that adds cut short had left.") }
            _ = try? await store.giveBackUndoneMoves()
            if !store.searchIndexesMadeAgain.isEmpty {
                log(
                    "What search goes by did not agree with the library, and was made again from it."
                )
            }
            if let mended = try? await store.mended() {
                log(
                    """
                    Values in the library could not be read. \(mended.read) were read as what they \
                    should be, \(mended.reset) were set anew, \(mended.removed) rows were taken out \
                    and \(mended.again) are made again. The library as it was is kept among its copies.
                    """)
                // Nothing the person would miss.
                if mended.lost == 0 { try? await store.forgetMended() }
            }
            // How many and of which kind, never what they are called.
            if let strange = try? await store.countStrangeObjects(), !strange.isEmpty {
                let kinds = strange.sorted { $0.key < $1.key }.map { "\($0.key) \($0.value)" }
                log(
                    "The library’s database holds what Squurl did not make: \(kinds.joined(separator: ", ")). It is open all the same."
                )
            }
        }
    }

    /// Looks through the database behind everything else, on a thread of its own, and then begins
    /// what waited for that, the reading of pictures too.
    private func startLook() {
        let task = Task(priority: .utility) { [weak self, store, isQuiet, lookAgainAfter] in
            var outcome = LookOutcome.stopped
            var wait = lookAgainAfter
            while true {
                outcome = await withCheckedContinuation { done in
                    DispatchQueue.global(qos: .utility).async {
                        done.resume(returning: store.lookThrough(givesWay: { !isQuiet() }))
                    }
                }
                guard outcome == .stopped, !Task.isCancelled else { break }
                // The disk did not answer, say, or is full. The longer that lasts, the more rarely
                // the whole database is read for nothing.
                try? await Task.sleep(for: wait)
                guard !Task.isCancelled else { break }
                wait = min(wait * 2, .seconds(3600))
            }
            guard outcome == .passed, !Task.isCancelled, let self else { return outcome }
            await runExpiry()
            guard !Task.isCancelled else { return outcome }
            startTidying()
            analysis.start()
            return outcome
        }
        lookTask.withLock { $0 = task }
    }

    /// Returns once the database was looked through, or found damaged, or the core has stopped before
    /// that. Whoever opened the library closes it when it is damaged.
    public func lookedThrough() async -> LookOutcome {
        await lookTask.withLock { $0 }?.value ?? .passed
    }

    /// Runs `then` once the database was looked through, at once when it was. Never when it is damaged,
    /// or closes before that. For a core that has started.
    public func onceLookedThrough(_ then: @escaping @Sendable () -> Void) {
        guard !store.isLookedThrough else { return then() }
        Task(priority: .utility) { [weak self] in
            if await self?.lookedThrough() == .passed { then() }
        }
    }

    /// Looks after the daily snapshot for as long as the core runs, behind everything else: at
    /// once when the host asked for that, then whenever the last look said to look again. Nothing
    /// waits for it. The first look needs no quiet minute: little was written since the library
    /// opened, and who opens Squurl for half a minute at a time would never have a copy.
    private func startCopies() {
        let atOnce = store.dailySnapshotAtStart
        let later = copyCheckInterval
        let task = Task(priority: .utility) { [weak self] in
            var wait = atOnce ? await self?.lookForCopy(atStart: true) : later
            while let next = wait {
                try? await Task.sleep(for: next)
                guard !Task.isCancelled else { return }
                wait = await self?.lookForCopy()
            }
        }
        copyTask.withLock { $0 = task }
    }

    /// `copyIfDue` on a thread of its own: a copy holds its thread until it is done, and Swift's
    /// cooperative pool has only one per core.
    private func lookForCopy(atStart: Bool = false) async -> Duration {
        await withCheckedContinuation { done in
            DispatchQueue.global(qos: .utility).async {
                done.resume(returning: self.copyIfDue(now: Date(), atStart: atStart))
            }
        }
    }

    /// With an injected clock: runs the thirty-day rules when a day of it has passed since they
    /// last ran. Without one, nothing (the daily task runs them).
    func expireIfDue() async {
        guard let expiryClock else { return }
        let now = expiryClock()
        let due = lastExpiry.withLock { last in
            guard let previous = last, now.timeIntervalSince(previous) < 86_400 else {
                last = now
                return true
            }
            return false
        }
        if due { await runExpiry() }
        let check = Double(copyCheckInterval.components.seconds)
        let copyDue = lastCopyCheck.withLock { last in
            guard let previous = last, now.timeIntervalSince(previous) < check else {
                last = now
                return true
            }
            return false
        }
        if copyDue { copyIfDue(now: now) }
    }

    /// A write this recent puts the daily snapshot off, so it does not catch a burst halfway...
    static let copyQuietPeriod: TimeInterval = 60
    /// ...for at most this long.
    static let copyLongestPutOff: TimeInterval = 6 * 3600

    /// Takes the daily snapshot when 24 hours have passed since the last good one, unless a write
    /// happened in the last minute (then once a minute has passed without one, put off for at
    /// most six hours). A failure is logged and tried again at the next look. Returns how long
    /// until that: an hour, or less when the snapshot falls due, or can be quiet, sooner.
    @discardableResult
    func copyIfDue(now: Date, atStart: Bool = false) -> Duration {
        func within(_ seconds: TimeInterval) -> Duration {
            min(copyCheckInterval, .seconds(max(1, seconds)))
        }
        do {
            if let wait = try store.untilDailySnapshot(at: now) {
                store.noteBackup(at: now)
                return within(wait)
            }
            let sinceWrite = atStart ? nil : store.lastWriteAt.map { now.timeIntervalSince($0) }
            let putOff = copyPutOffSince.withLock { since in
                // A write of a time still to come was made before the clock was set back.
                guard let sinceWrite, (0..<Self.copyQuietPeriod).contains(sinceWrite) else {
                    since = nil
                    return false
                }
                let start = since ?? now
                since = start
                guard now.timeIntervalSince(start) < Self.copyLongestPutOff else {
                    since = nil
                    return false
                }
                return true
            }
            if putOff, let sinceWrite { return within(Self.copyQuietPeriod - sinceWrite) }
            try store.snapshotIfDue(at: now) { [log] count in
                log("Left \(count) old copies of the library in place: they could not be deleted.")
            }
            store.noteBackup(at: now)
        } catch is CancellationError {
            // The library is closing; the next launch takes it.
        } catch {
            store.noteBackup(failed: error, at: now)
            // Without the error's own words where they may hold a path: hosts log this in public.
            let error = error as NSError
            log(
                "daily snapshot failed: \((error as? StoreError)?.description ?? "\(error.domain) \(error.code)")"
            )
        }
        return copyCheckInterval
    }

    /// How long daily copies must have failed, with none that worked, before anybody is told.
    static let backupsFailedFor: Duration = .seconds(3 * 86_400)

    /// How the daily copies are doing, for the app. A first failure says nothing: the next look is
    /// an hour later, and most clear themselves.
    func backupState() -> API.BackupState {
        let record = store.backupRecord
        let failing = record.failure.flatMap { failure -> API.BackupFailure? in
            guard .milliseconds(failure.lasted) >= Self.backupsFailedFor else { return nil }
            return API.BackupFailure(
                since: Date(timeIntervalSince1970: Double(failure.since) / 1000),
                reason: API.BackupFailureReason(rawValue: failure.reason.rawValue) ?? .failed,
                bytesNeeded: failure.bytesNeeded.map(Int.init))
        }
        return API.BackupState(lastAt: record.lastAt, failing: failing)
    }

    /// The one line about queued paths a pass left in place (the store has no logger).
    func logRefusedRemovals(_ count: Int) {
        if count > 0 { log("Left \(count) queued paths in place: not an item’s own files.") }
    }

    /// Runs the thirty-day rules now and tells subscribers what changed.
    func runExpiry() async {
        guard store.isLookedThrough else { return }
        do {
            let outcome = try await store.runThirtyDayRules()
            _ = try? await store.giveBackUndoneMoves()
            logRefusedRemovals(outcome.refusedRemovals)
            if outcome.deleted > 0 || outcome.deletedBoards > 0 { announcer.requestFinished(nil) }
        } catch {
            log("thirty-day rules failed: \(error)")
            // They delete in parts, and some may have been made.
            announcer.requestFinished(nil)
        }
    }

    /// Who draws boards from here on; nil for a host that cannot.
    public func draws(with artist: (any BoardArtist)?) {
        self.artist.withLock { $0 = artist }
    }

    /// Says how to learn whether the window is open. A closed one keeps its page, and with that what
    /// is selected there, for when it is shown again: until then `view.get` has no window.
    public func looksForWindow(_ isOpen: @escaping @Sendable () async -> Bool) {
        hasWindow.withLock { $0 = isOpen }
    }

    /// The library's own temporary area for downloads (`tmp/fetch` in the package), 0700.
    var fetchDirectory: URL { store.package.root.appending(path: "tmp/fetch") }

    /// Downloads every url input that expects media, concurrently (the fetcher bounds how many
    /// run at once, overall and for this session). Keyed by input index; the caller removes
    /// the files of successes. Cancelled when the session closes or the core stops; a session
    /// already closed downloads nothing.
    func download(_ inputs: [API.AddInput], guarded: Bool, session: UUID) async -> [Int:
        Result<FetchedMedia, FetchFailure>]
    {
        let wanted = inputs.enumerated().compactMap { index, input -> (Int, String)? in
            if case .url(let v) = input, v.expect == .media, v.picture == nil {
                (index, v.url)
            } else {
                nil
            }
        }
        guard !wanted.isEmpty else { return [:] }
        let directory = fetchDirectory
        let fetcher = fetcher
        let work: @Sendable () async -> [Int: Result<FetchedMedia, FetchFailure>] = {
            await withTaskGroup(of: (Int, Result<FetchedMedia, FetchFailure>).self) { group in
                for (index, url) in wanted {
                    group.addTask {
                        let result = await fetcher.fetch(
                            url, guarded: guarded, into: directory, session: session)
                        return (index, result)
                    }
                }
                var results: [Int: Result<FetchedMedia, FetchFailure>] = [:]
                for await (index, result) in group { results[index] = result }
                return results
            }
        }
        let id = UUID()
        let atStep = atDownload.withLock { $0 }
        atStep?(.asks)
        // Asked, begun and entered under the one lock that closing takes: a task that was begun
        // first and cancelled then may have gone to the address by that time, and one that is
        // entered later would be missed by a closing in between.
        let started = downloads.withLock {
            d -> Task<[Int: Result<FetchedMedia, FetchFailure>], Never>? in
            guard !d.stopped, !d.closed.contains(session) else { return nil }
            let task = Task(operation: work)
            atStep?(.begun)
            d.running[session, default: [:]][id] = task
            return task
        }
        guard let task = started else {
            // What a download that is cancelled answers.
            return Dictionary(uniqueKeysWithValues: wanted.map { ($0.0, .failure(.timedOut)) })
        }
        let results = await withTaskCancellationHandler {
            await task.value
        } onCancel: {
            task.cancel()
        }
        downloads.withLock { d in
            d.running[session]?[id] = nil
            if d.running[session]?.isEmpty == true { d.running[session] = nil }
        }
        return results
    }

    /// Cancels a closed session's downloads and visits; it starts no more.
    func closeDownloads(session: UUID) {
        let tasks = downloads.withLock { d in
            d.closed.insert(session)
            return d.running.removeValue(forKey: session).map { Array($0.values) } ?? []
        }
        for task in tasks { task.cancel() }
        visits.close(session: session)
        fetcher.forget(session: session)
    }

    /// Whether somebody is asking or changing what runs just now, for tests.
    var downloadsHeld: Bool { downloads.withLockIfAvailable { _ in true } == nil }

    /// Downloads in flight, for tests.
    var downloadsRunning: Int {
        downloads.withLock { $0.running.values.reduce(0) { $0 + $1.count } }
    }

    /// Stops background work and waits for jobs in flight; call before closing the library.
    /// Sends the `media.ready` still gathered and every event queued before it, then ends
    /// every session's event stream.
    public func stop() async {
        // The importer first, so it starts no new adds; then downloads in flight. The originals
        // watcher before ingest, which it may give work.
        await services.stopAll()
        await originals.stop()
        await settling.stop()
        let look = originalsTask.withLock { $0 }
        look?.cancel()
        await look?.value
        let tasks = downloads.withLock { d in
            d.stopped = true
            defer { d.running.removeAll() }
            return d.running.values.flatMap(\.values)
        }
        for task in tasks { task.cancel() }
        visits.stopAll()
        // It starts the copies and the reading of pictures, so it ends before they do.
        store.endLook()
        let through = lookTask.withLock { $0 }
        through?.cancel()
        _ = await through?.value
        expiryTask.withLock { $0?.cancel() }
        copyTask.withLock { $0?.cancel() }
        await analysis.stop()
        await ingest.stop()
        await pages.close()
        mediaAnnouncer.flush()
        analysisAnnouncer.sendNow()
        await announcer.drain()
        let all = subscribers.withLock { subscribers in
            defer { subscribers.removeAll() }
            return Array(subscribers.values)
        }
        for subscriber in all { subscriber.events.finish() }
        openedEvents.finish()
        pictures.removeAll(closing: true)
    }

    /// Ingest progress (metadata, derived files, colours) for the shell. On the wire it is
    /// coalesced into `media.ready` events (`MediaAnnouncer`).
    public func ingestEvents() -> AsyncStream<IngestEvent> { ingest.events() }

    /// Waits until ingest has nothing queued or running; false on timeout. For hosts and tests
    /// that must observe finished thumbnails and colours deterministically.
    public func waitUntilIngestIdle(timeout: Duration = .seconds(60)) async -> Bool {
        await ingest.waitUntilIdle(timeout: timeout)
    }

    /// Queues ingest for newly added items with files. Only the job rows are written (one
    /// small write, before the response, so a host waiting for idle never misses them); the
    /// caller never waits for the work itself.
    func queueIngest(
        _ ids: [ItemID], behind: Int? = nil, after: Int = 0, by asker: IngestWorker.Asker? = nil
    ) async {
        guard !ids.isEmpty else { return }
        do { try await ingest.enqueue(ids, behind: behind, after: after, by: asker) } catch {
            // The worker's reconciler finds items left without jobs and queues them later.
            log("queueing ingest failed: \(error)")
        }
    }

    // Deleting for good (emptying the Trash, `items.deleteForever`) removes an item's files in the
    // store, after the delete commits and only the item's own (LibraryStore+Trash.swift); never
    // call `ingest.removeDerived(ids)` for it.

    /// Reads the pixel size from an image header at add time, so the grid can lay an item out
    /// before the worker has looked at it, and sizes derived files for `items.media` (within
    /// the ingest configuration's `headerProbeLimit`).
    var measure: MediaMeasure { ingest.measure }

    /// Opens a session for a client the host has identified. `id` comes from the host's
    /// registry; the library records the client under it (a system write, not undoable) and
    /// refuses scopes its kind may never hold: only the app may hold settings or destroy.
    public func openSession(
        id: ClientID, name: String, kind: API.ClientKind, scopes: [API.Scope],
        options: SessionOptions = SessionOptions()
    ) async throws -> Session {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...120).contains(name.unicodeScalars.count) else {
            throw SessionError.invalidName
        }
        if kind != .app, let scope = scopes.first(where: { $0 == .settings || $0 == .destroy }) {
            throw SessionError.scopeNotAllowed(scope, kind)
        }
        var seen = Set<API.Scope>()
        let scopes = scopes.filter { seen.insert($0).inserted }
        let storeKind = SquurlStore.ClientKind(rawValue: kind.rawValue) ?? .agent
        try await store.registerClient(
            id: id, name: name, kind: storeKind, scopes: scopes.map(\.rawValue))
        // Events cover what is committed from here on.
        announcer.begin(at: try await store.feedCursor())
        let caller = API.CallerInfo(id: id, name: name, kind: kind, scopes: scopes)
        let (stream, continuation) = AsyncStream.makeStream(
            of: Data.self, bufferingPolicy: .bufferingNewest(sessionEventBuffer.withLock { $0 }))
        let token = UUID()
        eventDrops.withLock { $0[token] = EventDrops() }
        subscribers.withLock {
            $0[token] = Subscriber(events: continuation, kind: kind)
        }
        return Session(
            core: self, caller: caller, options: options, events: stream, token: token)
    }

    func unsubscribe(_ token: UUID) {
        let subscriber = subscribers.withLock { $0.removeValue(forKey: token) }
        subscriber?.events.finish()
        eventDrops.withLock { _ = $0.removeValue(forKey: token) }
        view.closed(token)
    }

    /// Whether the session's stream dropped an event since the last ask.
    func takeDroppedEvents(_ token: UUID) -> Bool {
        eventDrops.withLock { $0[token] }?.take() ?? false
    }

    /// Sends an event envelope to every open session, or to some alone. Agents hear it after the events
    /// queued before it, since the library is asked first what of it they may know.
    func broadcast(_ event: API.Event, to hearers: Hearers = .all) {
        if let data = try? encoded(event, for: .person, of: hearers) {
            send(data, to: hearers, .person)
        }
        if !hearing(hearers, .agent).isEmpty { announcer.agentsHear(event, hearers) }
    }

    /// The same, for whoever sends events in their order and waits for each.
    func tell(_ event: API.Event, to hearers: Hearers = .all) async {
        if let data = try? encoded(event, for: .person, of: hearers) {
            send(data, to: hearers, .person)
        }
        await tellAgents(event, hearers)
    }

    func tellAgents(_ event: API.Event, _ hearers: Hearers) async {
        guard !hearing(hearers, .agent).isEmpty else { return }
        do {
            guard let data = try await AgentSight.heard(event, store) else { return }
            send(data, to: hearers, .agent)
        } catch { log("an event was not told to agents: \(error)") }
    }

    private func encoded(_ event: API.Event, for seer: Seer, of hearers: Hearers) throws -> Data? {
        hearing(hearers, seer).isEmpty ? nil : try APICoders.encoder().encode(event)
    }

    private func hearing(_ hearers: Hearers, _ seer: Seer) -> [UUID: Subscriber] {
        subscribers.withLock {
            $0.filter {
                guard Seer($0.value.kind) == seer else { return false }
                return switch hearers {
                case .all: true
                case .app: $0.value.kind == .app
                case .person: $0.value.kind == .app || $0.value.kind == .cli
                }
            }
        }
    }

    private func send(_ data: Data, to hearers: Hearers, _ seer: Seer) {
        let all = hearing(hearers, seer)
        let drops = eventDrops.withLock { $0 }
        for (token, subscriber) in all { drops[token]?.note(subscriber.events.yield(data)) }
    }
}

extension Session {
    /// True once after this session's event stream dropped events its consumer had not taken
    /// (the consumer stalled): the consumer then tells its client to read again.
    public func takeDroppedEvents() -> Bool { core.takeDroppedEvents(token) }
}

/// The note a bounded event stream's producer keeps when `yield` dropped an event, so its
/// consumer can say so before it passes on the next one.
public final class EventDrops: Sendable {
    private let dropped = Mutex(false)

    public init() {}

    /// Notes a loss that somebody else has seen.
    func note() { dropped.withLock { $0 = true } }

    /// Notes `yield`'s answer.
    public func note<Element>(_ result: AsyncStream<Element>.Continuation.YieldResult) {
        if case .dropped = result { dropped.withLock { $0 = true } }
    }

    /// True once after a drop.
    public func take() -> Bool {
        dropped.withLock { dropped in
            defer { dropped = false }
            return dropped
        }
    }
}

/// What only the host can set for a session; no client can set these over the wire.
public struct SessionOptions: Sendable, Hashable {
    /// When set, a command outside this set fails with SCOPE_DENIED whatever the scopes.
    public var allowedCommands: Set<String>?
    /// Folders a session may add files from even when its kind is not app or CLI (after
    /// resolving symbolic links, and only regular files). Without roots, file inputs stay
    /// reserved to the app and the CLI.
    public var fileRoots: [URL]?
    /// False for a client the person allowed before the words they agreed to named boards: it
    /// neither reads nor changes one, whatever its scopes.
    public var boards: Bool

    /// An `items.add` that names no collection goes to the one that takes new saves. False sends it
    /// to the Inbox: the place it named is gone, and it must not turn into another.
    public var savesGoByDefault: Bool
    /// Such an add puts what is in the library already there too. False where no person saved it
    /// again: a file that a watched folder shows anew may only have another name.
    public var filesWhatIsThere: Bool

    public init(
        allowedCommands: Set<String>? = nil, fileRoots: [URL]? = nil, boards: Bool = true,
        savesGoByDefault: Bool = true, filesWhatIsThere: Bool = true
    ) {
        self.allowedCommands = allowedCommands
        self.fileRoots = fileRoots
        self.boards = boards
        self.savesGoByDefault = savesGoByDefault
        self.filesWhatIsThere = filesWhatIsThere
    }
}

/// Why a session could not open.
public enum SessionError: Error, Hashable, Sendable, CustomStringConvertible {
    case invalidName
    /// Only the app may hold settings or destroy.
    case scopeNotAllowed(API.Scope, API.ClientKind)

    public var description: String {
        switch self {
        case .invalidName: "a client name is 1 to 120 characters"
        case .scopeNotAllowed(let scope, let kind):
            "a client of kind \(kind.rawValue) may not hold the \(scope.rawValue) scope"
        }
    }
}
