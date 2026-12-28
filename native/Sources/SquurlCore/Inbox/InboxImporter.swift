import Darwin
import Dispatch
import Foundation
import SquurlModels
import SquurlSpool
import Synchronization

/// The client an Inbox source imports as, from the host's registry (`inbox-spool.md`,
/// "Clients"). These sessions are opened in process, so they need no token.
public struct InboxClient: Sendable, Hashable {
    public var id: ClientID
    public var name: String
    public var kind: API.ClientKind
    public var scopes: [API.Scope]

    public init(id: ClientID, name: String, kind: API.ClientKind, scopes: [API.Scope]) {
        self.id = id
        self.name = name
        self.kind = kind
        self.scopes = scopes
    }
}

/// Imports spool entries into the open library (`docs/protocols/inbox-spool.md`, "Importing").
/// It scans at `start()` and when `new/` changes (a kqueue watch, no AppKit: an entry arrives whole,
/// renamed in), and again in a minute only while something is left to do; once a day it clears
/// away what is too old. It runs at most `concurrency` entries at once. Each entry runs as its source's client in its
/// own session, allowed only the entry's command and only files inside the entry's folder.
/// An entry goes once the library has it, so none is touched before the library was looked through
/// (`LibraryStore.isLookedThrough`): should it be damaged, they wait for the one that takes its place.
/// `Core.stop()` stops it; an entry interrupted by a stop stays in `processing/` and runs again
/// at the next start (adds de-duplicate by content and upserts by external id).
public final class InboxImporter: Sendable {
    public struct Configuration: Sendable {
        /// Entries imported at once.
        public var concurrency = 2
        /// How long until the next scan while an entry is left, or `new/` cannot be watched.
        public var rescanInterval: Duration = .seconds(60)
        /// Waits before running an entry again after LIBRARY_LOCKED (the last repeats).
        public var retryDelays: [TimeInterval] = [60, 120, 300, 600]
        /// After this long, a locked entry fails with LIBRARY_LOCKED.
        public var retryWindow: TimeInterval = 3600
        /// Watch `new/` for arrivals while the app is open.
        public var watch = true
        public var now: @Sendable () -> Date = { Date() }
        /// For tests: runs before each entry's command is sent.
        var beforeCommand: (@Sendable (String) async -> Void)?

        public init() {}
    }

    public let spool: Spool
    let core: Core
    let configuration: Configuration
    /// The client a source imports as, or nil when it is not set up or was revoked.
    let clients: @Sendable (API.InboxSource) async -> InboxClient?
    let log: @Sendable (String) -> Void
    private let state = Mutex(State())
    /// One scan at a time.
    private let gate = AsyncGate()

    private struct State {
        var started = false
        var stopped = false
        var inFlight = Set<String>()
        var retries: [String: Retry] = [:]
        /// Entries for a newer Squurl, left in `new/` and reported once.
        var deferred = Set<String>()
        var loop: Task<Void, Never>?
        /// The next scan, when nothing arrives before it.
        var next: Task<Void, Never>?
        var watcher: (any DispatchSourceFileSystemObject)?
        /// The `new/` folder the watcher listens to (device, inode): when `new/` is removed and
        /// made again, the next scan moves the watch to the new folder.
        var watched: [UInt64] = []
        var kick: AsyncStream<Void>.Continuation?
        var service: UUID?
    }

    private struct Retry {
        var first: Date
        var attempts: Int
        var next: Date
    }

    public init(
        core: Core, spool: Spool, configuration: Configuration = Configuration(),
        clients: @escaping @Sendable (API.InboxSource) async -> InboxClient?,
        log: @escaping @Sendable (String) -> Void = { _ in }
    ) {
        self.core = core
        self.spool = spool
        self.configuration = configuration
        self.clients = clients
        self.log = log
    }

    /// Creates the spool's folders, then imports what is waiting (everything left in
    /// `processing/` first) and keeps importing until `stop()` or `Core.stop()`.
    public func start() async throws {
        try spool.prepare()
        let (stream, kick) = AsyncStream.makeStream(
            of: Void.self, bufferingPolicy: .bufferingNewest(1))
        let begin = state.withLock { state -> Bool in
            guard !state.started, !state.stopped else { return false }
            state.started = true
            state.kick = kick
            return true
        }
        guard begin else { return }
        let token = core.services.add { [weak self] in await self?.stop() }
        let loop = Task { [weak self] in
            for await _ in stream {
                guard let self else { return }
                await self.scan()
            }
        }
        state.withLock { state in
            state.service = token
            state.loop = loop
        }
        rearmWatch()
        core.onceLookedThrough { kick.yield() }
    }

    /// Stops scanning and waits for the scan in progress. Entries not yet claimed stay in
    /// `new/`; one whose command had not been sent stays in `processing/`.
    public func stop() async {
        let (loop, next, watcher, kick, service) = state.withLock { state in
            state.stopped = true
            defer { (state.loop, state.next, state.watcher, state.kick) = (nil, nil, nil, nil) }
            return (state.loop, state.next, state.watcher, state.kick, state.service)
        }
        if let service { core.services.remove(service) }
        kick?.finish()
        next?.cancel()
        watcher?.cancel()
        await loop?.value
        // A scan started by a caller rather than the loop.
        await gate.acquire()
        gate.release()
    }

    deinit {
        state.withLock { state in
            state.kick?.finish()
            state.next?.cancel()
            state.watcher?.cancel()
        }
    }

    private var isStopped: Bool { state.withLock { $0.stopped } }
    var isStoppedForTests: Bool { isStopped }

    /// Asks for a scan soon (after a retry, say). Does nothing before `start()`.
    func wake() { _ = state.withLock { $0.kick }?.yield() }

    /// Watches `new/` with kqueue (an entry renamed in is a write to the folder), or moves the
    /// watch when `new/` is no longer the folder being watched (it was removed and made again).
    /// Without a watch, a scan every `rescanInterval` still finds everything.
    private func rearmWatch() {
        guard configuration.watch else { return }
        let path = spool.root.appending(path: "new").path
        var info = Darwin.stat()
        guard lstat(path, &info) == 0 else { return }
        let node = [UInt64(UInt32(bitPattern: info.st_dev)), UInt64(info.st_ino)]
        let (current, kick) = state.withLock { ($0.watched, $0.kick) }
        guard let kick, current != node else { return }
        let fd = Darwin.open(path, O_EVTONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else {
            log(
                "inbox: cannot watch new/ (\(errno)); scanning every \(configuration.rescanInterval)"
            )
            return
        }
        var opened = Darwin.stat()
        fstat(fd, &opened)
        let source = DispatchSource.makeFileSystemObjectSource(
            fileDescriptor: fd, eventMask: [.write, .link, .rename, .delete],
            queue: DispatchQueue(label: "squurl.inbox.watch"))
        source.setEventHandler { kick.yield() }
        source.setCancelHandler { Darwin.close(fd) }
        source.activate()
        let replaced = state.withLock { state -> (any DispatchSourceFileSystemObject)? in
            // Stopped meanwhile: this watch is not kept.
            guard !state.stopped, state.kick != nil else { return source }
            defer {
                state.watcher = source
                state.watched = [UInt64(UInt32(bitPattern: opened.st_dev)), UInt64(opened.st_ino)]
            }
            return state.watcher
        }
        replaced?.cancel()
    }

    // MARK: Scanning

    /// Imports what is waiting, before the client it runs as goes. False when something is that has to
    /// wait for the look through the library.
    public func importWaiting() async -> Bool {
        if !core.store.isLookedThrough {
            return (try? spool.waiting().isEmpty && spool.inProcessing().isEmpty) ?? false
        }
        await scan()
        return true
    }

    private enum Work {
        case recover(String)
        case claim(String)
    }

    /// One pass: housekeeping, then every entry in `processing/` that is due, then every entry
    /// in `new/`, at most `concurrency` at a time. Returns when they have all finished.
    public func scan() async {
        await gate.acquire()
        defer { gate.release() }
        // `start()` sees to it that one follows the look.
        guard !isStopped, core.store.isLookedThrough else { return }
        await pass()
        let wait = untilNextScan()
        state.withLock { state in
            state.next?.cancel()
            state.next = nil
            guard let kick = state.kick, !state.stopped else { return }
            state.next = Task {
                try? await Task.sleep(for: wait)
                if !Task.isCancelled { kick.yield() }
            }
        }
    }

    /// Failed entries and half-written ones are kept for days, and cleared away when it is time.
    private static let housekeeping: Duration = .seconds(86_400)

    /// How long until a scan is due that no arrival asks for: when an entry the library could not
    /// take may be tried again; soon while any other is left where it was, or arrivals go unseen;
    /// else a day.
    private func untilNextScan() -> Duration {
        let (retries, deferred, watching) = state.withLock {
            ($0.retries, $0.deferred, $0.watcher != nil)
        }
        guard watching, let waiting = try? spool.waiting(),
            let unfinished = try? spool.inProcessing(),
            waiting.allSatisfy(deferred.contains), unfinished.allSatisfy({ retries[$0] != nil })
        else { return configuration.rescanInterval }
        guard let next = unfinished.compactMap({ retries[$0]?.next }).min() else {
            return Self.housekeeping
        }
        return .seconds(max(1, next.timeIntervalSince(configuration.now())))
    }

    private func pass() async {
        let countsDays = (try? core.store.countsDays()) ?? false
        do { try spool.cleanUp(countingDays: countsDays) } catch {
            log("inbox: clean-up failed: \(error)")
        }
        // After the clean-up, which makes `new/` again if it was removed.
        rearmWatch()
        let now = configuration.now()
        var work: [Work] = []
        do {
            let (busy, retries, deferred) = state.withLock {
                ($0.inFlight, $0.retries, $0.deferred)
            }
            for id in try spool.inProcessing() where !busy.contains(id) {
                if let retry = retries[id], retry.next > now { continue }
                work.append(.recover(id))
            }
            for id in try spool.waiting() where !deferred.contains(id) { work.append(.claim(id)) }
        } catch {
            log("inbox: cannot read the spool: \(error)")
            return
        }
        let limit = max(1, configuration.concurrency)
        await withTaskGroup(of: Void.self) { group in
            var running = 0
            for item in work {
                if isStopped { break }
                if running == limit {
                    await group.next()
                    running -= 1
                }
                group.addTask { await self.process(item) }
                running += 1
            }
        }
    }

    private func process(_ work: Work) async {
        let id: String
        switch work {
        case .recover(let recovered):
            id = recovered
            do {
                if try spool.dropIfImported(id) { return }
            } catch {
                log("inbox: \(id): \(error)")
                return
            }
        case .claim(let waiting):
            guard !isStopped else { return }
            id = waiting
            do {
                switch try spool.claim(id) {
                case .claimed: break
                case .duplicate:
                    log("inbox: \(id): duplicate_entry, already imported; deleted")
                    return
                case .gone, .busy: return
                }
            } catch {
                log("inbox: \(id): cannot claim: \(error)")
                return
            }
        }
        guard state.withLock({ $0.inFlight.insert(id).inserted }) else { return }
        defer { _ = state.withLock { $0.inFlight.remove(id) } }
        await run(id)
    }

    // MARK: Running one entry

    enum Outcome {
        case imported
        /// Tried again for a while, and then this.
        case retry(SpoolFailure)
        case failed(SpoolFailure)

        /// The same with the failed inputs named by their places in the entry, of whose inputs only those
        /// at `places` were sent.
        fileprivate func inEntry(_ places: [Int]?, of total: Int) -> Outcome {
            guard let places else { return self }
            func named(_ failure: SpoolFailure) -> SpoolFailure {
                guard !failure.inputs.isEmpty else { return failure }
                return SpoolFailure(
                    failure.reason, "\(failure.inputs.count) of \(total) inputs failed",
                    inputs: failure.inputs.compactMap {
                        places.indices.contains($0.index)
                            ? API.InboxFailedInput(index: places[$0.index], error: $0.error) : nil
                    })
            }
            return switch self {
            case .imported: self
            case .retry(let failure): .retry(named(failure))
            case .failed(let failure): .failed(named(failure))
            }
        }
    }

    private func run(_ id: String) async {
        let claimed: ClaimedEntry
        switch spool.load(id) {
        case .failure(let failure) where failure.reason == SpoolFailure.newerFormat:
            do { try spool.unclaim(id) } catch { log("inbox: \(id): \(error)") }
            let first = state.withLock { $0.deferred.insert(id).inserted }
            if first { log("inbox: \(id) needs a newer Squurl; left in new/") }
            return
        case .failure(let failure):
            return finish(id, .failed(failure), entry: nil)
        case .success(let entry):
            claimed = entry
        }
        guard let client = await clients(claimed.entry.source) else {
            return finish(
                id,
                .failed(
                    SpoolFailure(
                        SpoolFailure.notPaired, "Turn on the browser extension in Squurl Settings.")
                ),
                entry: claimed.entry)
        }
        await configuration.beforeCommand?(id)
        var params = claimed.commandParams
        var lostPlace = false
        if case .string(let raw)? = params["collectionId"], let collection = CollectionID(raw),
            (try? await core.store.collectionInfos([collection]))?.isEmpty == true
        {
            params["collectionId"] = nil
            lostPlace = true
            log("inbox: \(id): collection \(raw) is not in this library; added without it")
        }
        // Not sent: it stays in processing/ and runs at the next start.
        guard !isStopped else { return }
        let outcome = await send(
            claimed.entry.command, params, id: id, as: client, root: claimed.folder,
            lostPlace: lostPlace
        ).inEntry(claimed.left, of: claimed.entry.inputCount)
        // Noted at once, also when Squurl is about to close: the others are in the library.
        if case .retry(let failure) = outcome, !failure.inputs.isEmpty {
            do { try spool.keep(id, for: failure) } catch { log("inbox: \(id): \(error)") }
        }
        if isStopped, case .retry = outcome { return }
        // Its library was moved, or went with its disk. That is no fault of the entry's: it stays in
        // processing/ for the one that opens next.
        if case .failed = outcome, !core.store.isInPlace { return }
        finish(id, outcome, entry: claimed.entry)
    }

    private func send(
        _ command: SpoolCommand, _ params: [String: API.JSONValue], id: String,
        as client: InboxClient, root: URL, lostPlace: Bool
    ) async -> Outcome {
        let session: Session
        do {
            session = try await core.openSession(
                id: client.id, name: client.name, kind: client.kind, scopes: client.scopes,
                options: SessionOptions(
                    allowedCommands: [command.rawValue], fileRoots: [root],
                    savesGoByDefault: !lostPlace))
        } catch {
            // A locked library, or a host setup problem: kept in processing/ and retried, and
            // failed with the code once the retry window has passed.
            let error = core.apiError(error, command: command.rawValue)
            return .retry(SpoolFailure(error.code.rawValue, error.message))
        }
        defer { session.close() }
        guard let body = try? JSONEncoder().encode(API.JSONValue.object(params)) else {
            return .failed(
                SpoolFailure(API.ErrorCode.invalid.rawValue, "The entry’s params do not encode."))
        }
        var request = Data(
            #"{"v":1,"id":"inbox-\#(id.prefix(58))","command":"\#(command.rawValue)","params":"#
                .utf8)
        request.append(body)
        request.append(Data("}".utf8))
        let response = await session.handle(request)
        return Self.outcome(of: response, command)
    }

    /// Reads the response: an error is retried when retryable (LIBRARY_LOCKED), else the
    /// entry fails with the code; inputs that failed fail the entry with `inputs_failed`, at once
    /// unless all of them may work later, as a download that took too long. Only those are sent then.
    /// `duplicate`, `unchanged` and `conflict` outcomes count as imported.
    static func outcome(of response: Data, _ command: SpoolCommand) -> Outcome {
        let decoder = APICoders.decoder()
        let failed: [API.InboxFailedInput]
        let total: Int
        switch command {
        case .itemsAdd:
            switch try? decoder.decode(
                API.ResponseEnvelope<API.ItemsAddResult>.self, from: response)
            {
            case .ok(let ok)?:
                total = ok.result.outcomes.count
                failed = ok.result.outcomes.compactMap {
                    if case .failed(let f) = $0 {
                        API.InboxFailedInput(index: f.index, error: f.error)
                    } else {
                        nil
                    }
                }
            case .error(let error)?: return outcome(of: error.error)
            case nil: return unreadable
            }
        case .syncUpsert:
            switch try? decoder.decode(
                API.ResponseEnvelope<API.SyncUpsertResult>.self, from: response)
            {
            case .ok(let ok)?:
                total = ok.result.outcomes.count
                failed = ok.result.outcomes.compactMap {
                    if case .failed(let f) = $0 {
                        API.InboxFailedInput(index: f.index, error: f.error)
                    } else {
                        nil
                    }
                }
            case .error(let error)?: return outcome(of: error.error)
            case nil: return unreadable
            }
        }
        guard !failed.isEmpty else { return .imported }
        let failure = SpoolFailure(
            SpoolFailure.inputsFailed, "\(failed.count) of \(total) inputs failed", inputs: failed)
        return failed.allSatisfy { $0.error.retryable == true } ? .retry(failure) : .failed(failure)
    }

    private static let unreadable = Outcome.failed(
        SpoolFailure(API.ErrorCode.internal.rawValue, "The core’s answer could not be read."))

    private static func outcome(of error: API.ApiError) -> Outcome {
        let failure = SpoolFailure(error.code.rawValue, error.message)
        return error.code == .libraryLocked || error.retryable == true
            ? .retry(failure) : .failed(failure)
    }

    private func finish(_ id: String, _ outcome: Outcome, entry: SpoolEntry?) {
        do {
            switch outcome {
            case .imported:
                try spool.complete(id)
                _ = state.withLock { $0.retries.removeValue(forKey: id) }
            case .failed(let failure):
                try spool.fail(id, failure, entry: entry)
                _ = state.withLock { $0.retries.removeValue(forKey: id) }
                log("inbox: \(id) failed: \(failure.reason)")
            case .retry(let failure):
                let now = configuration.now()
                let delays = configuration.retryDelays.isEmpty ? [60] : configuration.retryDelays
                let giveUp = state.withLock { state -> Bool in
                    var retry = state.retries[id] ?? Retry(first: now, attempts: 0, next: now)
                    if now.timeIntervalSince(retry.first) >= configuration.retryWindow {
                        state.retries[id] = nil
                        return true
                    }
                    retry.next = now + delays[min(retry.attempts, delays.count - 1)]
                    retry.attempts += 1
                    state.retries[id] = retry
                    return false
                }
                if giveUp { try spool.fail(id, failure, entry: entry) }
            }
        } catch {
            // Left where it is; the next scan (or start) runs it again.
            log("inbox: \(id): \(error)")
        }
    }
}
