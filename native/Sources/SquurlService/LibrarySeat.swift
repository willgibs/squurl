import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlStore
import Synchronization

/// A library that is open, with the one `Core` over it.
public protocol OpenedLibrary: AnyObject, Sendable {
    var url: URL { get }
    var core: Core { get }
    /// Ends what the core does and closes the files. Twice is fine.
    func close() async
}

/// How a library is opened.
public struct LibraryOpening: Sendable {
    /// Makes one there first.
    public var makes: Bool
    /// For the store. A library that a person chose at another place than it is noted at has a
    /// `firstLook`. That its id is known here says whose it was, and not what is in it by now: every copy
    /// that was ever given away has the same one.
    public var options = LibraryStore.OpenOptions()

    public init(makes: Bool = false, look: LibraryStore.FirstLook? = nil) {
        self.makes = makes
        options.firstLook = look
    }
}

/// Who serves the library to others, and has to know when it goes and when one comes.
public protocol LibraryServing: Sendable {
    /// Returns once whoever connects is let in to `core`. Nobody hears that the library is open before
    /// that, so what can take longer belongs in `attached`.
    func attach(_ core: Core) async
    /// It has been said that the library is open.
    func attached() async
    /// Returns once nothing more is brought in; the library is closed after that.
    func detach(_ why: LibraryMissing) async
    /// None is open still, for another reason.
    func missing(_ why: LibraryMissing?)
}

/// The place of the one library in the running app: it opens it, says why none is open, lets it go
/// with its disk and takes it back when the disk comes, and opens another when a person says so.
///
/// Which library it is stands in `library-place.json` (`LibraryPlaceFile`). Squurl makes a library
/// by itself only at its first start on this Mac. In every other case where none is found it says
/// so and waits, since a new, empty one would look like a loss of everything.
///
/// Every change of the library happens in `turn`, one after the other.
public final class LibrarySeat<Library: OpenedLibrary>: Sendable {
    public enum Stand: Sendable {
        case opening
        case open(Library)
        case missing(LibraryMissing, found: API.PlaceFound?)
        /// It is there and did not open.
        case failed(any Error)
        /// Squurl is quitting.
        case closed
    }

    public struct Configuration: Sendable {
        /// The library to open when none is noted.
        public var usual: URL
        /// Where it is noted. Nil for one that was named for this run only: nothing is noted then,
        /// and it is made when it is not there.
        public var notes: LibraryPlaceFile?
        public var volumes: any Volumes
        public var home: URL
        /// Why a library that a person opened did not open, for them: what threw, and what it is called.
        public var sentence: @Sendable (any Error, String) -> String
        public var log: @Sendable (String) -> Void
        /// How long a disk that somebody wants to eject is left alone. It may stay, when another
        /// app does not let go of it, and nothing tells that.
        var leftAlone: Duration = .seconds(20)
        /// How long the closing of a library is waited for before its disk may go. macOS asks the
        /// person after ten seconds.
        var closes: DispatchTimeInterval = .seconds(8)
        /// How long a disk may take to say whether a library is still on it.
        var answers: Duration = .seconds(2)
        /// How much of that what a person is typing may take to be saved.
        var saves: Duration = .seconds(3)
        /// How long a library that comes back with its disk is tried again while somebody else has it.
        var heldFor: Duration = .seconds(5)

        public init(
            usual: URL, notes: LibraryPlaceFile?, volumes: any Volumes = SystemVolumes(),
            home: URL = FileManager.default.homeDirectoryForCurrentUser,
            sentence: @escaping @Sendable (any Error, String) -> String = { error, _ in "\(error)"
            },
            log: @escaping @Sendable (String) -> Void = { _ in }
        ) {
            self.usual = usual
            self.notes = notes
            self.volumes = volumes
            self.home = home
            self.sentence = sentence
            self.log = log
        }
    }

    /// Opens the library at a place, and makes one there first only when that is asked.
    public typealias Opening = @Sendable (URL, LibraryOpening) async throws -> Library

    private struct State {
        var stand = Stand.opening
        /// The library Squurl knows of: the one that is open, or that is missing.
        var record: LibraryRecord?
        /// Those that were left for another, the last first.
        var earlier: [EarlierRecord] = []
        /// Those of them that were found the last time they were looked for.
        var there: Set<API.EarlierID> = []
        /// One of the person's own that they chose, and that is damaged. What was the library is still
        /// that.
        var damaged: (url: URL, chosen: EarlierRecord?, isLookedAt: Bool)?
        /// They are being looked for, and once more after that.
        var seeking = false
        var seekAgain = false
        var serving: (any LibraryServing)?
        var changed: (@Sendable (API.Event) -> Void)?
        var save: (@Sendable (Duration) async -> Void)?
        /// What was said last.
        var told: API.PlaceGetResult?
        var waiting: [CheckedContinuation<Void, Never>] = []
        var followers: [UUID: AsyncStream<Stand>.Continuation] = [:]
        /// The disks are being looked at, and once more after that.
        var looking = false
        var again = false
        /// Somebody waits to close it for good.
        var isQuitting = false
        /// The top of a disk that is about to go, and until when it is left alone.
        var going: (top: String, until: ContinuousClock.Instant)?
        var watch: (any Sendable)?
    }

    private let state = Mutex(State())
    private let turn = AsyncGate()
    private let configuration: Configuration
    private let whereabouts: LibraryWhereabouts
    private let opening: Opening
    /// Read before this run has written anything.
    private let wasHereBefore: Bool

    /// Begins to open the library at once.
    public init(_ configuration: Configuration, opening: @escaping Opening) {
        self.configuration = configuration
        self.opening = opening
        whereabouts = LibraryWhereabouts(volumes: configuration.volumes)
        wasHereBefore = configuration.notes?.wasHereBefore() ?? false
        Task { await start() }
    }

    // MARK: The library

    public var stand: Stand { state.withLock { $0.stand } }

    /// The one that is open; nil while none is.
    public var now: Library? {
        guard case .open(let library) = stand else { return nil }
        return library
    }

    /// The library, once it is known whether it opens. Throws why none is open: `LibraryMissing`, or
    /// what its opening threw.
    public func library() async throws -> Library {
        await settled()
        switch stand {
        case .open(let library): return library
        case .missing(let why, _): throw why
        case .failed(let error): throw error
        case .opening, .closed: throw StoreError.closed
        }
    }

    /// Where the library is, or was last.
    public var lastPlace: URL? {
        state.withLock { $0.record }.map { URL(filePath: $0.path, directoryHint: .isDirectory) }
    }

    /// The library is, or was last, on another disk than the person's home folder.
    public var isOnOtherDisk: Bool {
        state.withLock { $0.record?.disk }.map { !$0.own } ?? false
    }

    /// Returns once it is known whether the library opens.
    public func settled() async {
        await withCheckedContinuation { waiting in
            let known = state.withLock { s in
                guard case .opening = s.stand else { return true }
                s.waiting.append(waiting)
                return false
            }
            if known { waiting.resume() }
        }
    }

    /// What is so now, once that is known, and every change of it.
    public func stands() -> AsyncStream<Stand> {
        let (stream, follower) = AsyncStream.makeStream(of: Stand.self)
        let key = UUID()
        follower.onTermination = { [weak self] _ in
            self?.state.withLock { _ = $0.followers.removeValue(forKey: key) }
        }
        let isOver = state.withLock { s in
            if case .closed = s.stand { return true }
            s.followers[key] = follower
            if case .opening = s.stand { return false }
            follower.yield(s.stand)
            return false
        }
        if isOver { follower.finish() }
        return stream
    }

    /// Waits until the library has opened or not, and lets `make` build what serves it: from then on
    /// that hears of each change, and none falls between the two.
    public func serve<Serving: LibraryServing>(
        _ make: @Sendable (Stand) async throws -> Serving
    ) async throws -> Serving {
        await settled()
        return try await inTurn {
            let serving = try await make(stand)
            state.withLock { $0.serving = serving }
            return serving
        }
    }

    /// Hears `place.changed` from now on.
    public func onChange(_ tell: @escaping @Sendable (API.Event) -> Void) {
        state.withLock { $0.changed = tell }
    }

    /// Before an open library is let go of while it can still be written to, `save` saves what a
    /// person has not finished typing. It is told how long it has, and is waited for no longer.
    public func beforeLettingGo(_ save: @escaping @Sendable (Duration) async -> Void) {
        state.withLock { $0.save = save }
    }

    /// Closes the library for good, for a quit.
    public func close() async {
        state.withLock { $0.isQuitting = true }
        await inTurn {
            let library = now
            become(.closed)
            await library?.close()
        }
    }

    // MARK: The start

    private func start() async {
        await inTurn {
            // A quit can come before this has begun.
            guard case .opening = stand else { return }
            let watch = configuration.volumes.watch(self)
            state.withLock { $0.watch = watch }
            await seek(first: true)
        }
    }

    /// Finds the library and opens it, or says why not. Makes one only when `first`.
    private func seek(first: Bool = false) async {
        let usual = configuration.usual
        let path = trimmed(usual.path(percentEncoded: false))
        let isThere = LibraryWhereabouts.isThere(path)
        guard let notes = configuration.notes else {
            if let record = state.withLock({ $0.record }) {
                return await take(record, isBack: !first)
            }
            if isThere || first { await open(at: usual, making: !isThere) }
            return
        }
        switch notes.load() {
        case .library(let record, let earlier):
            state.withLock { $0.earlier = earlier }
            await take(record, isBack: !first)
        case .newer(let record?):
            await take(record, isBack: !first)
        case .making where first && !isThere:
            await makeFirst()
        case .unusable:
            // What lies at the usual place may be the one that was left when the library was moved.
            state.withLock { $0.record = LibraryRecord(id: nil, path: path, disk: nil) }
            let another = isThere && LibraryStore.isLibrary(at: usual)
            become(.missing(.notThere, found: another ? .anotherLibrary : .nothing))
        case .nothing, .making, .newer(nil):
            if isThere, LibraryStore.isLibrary(at: usual) { return await open(at: usual) }
            if first, !wasHereBefore, notes.load() == .nothing,
                !LibraryWhereabouts.isTaken(path)
            {
                return await makeFirst()
            }
            let disk = LibraryWhereabouts.awayDisk(behind: path)
            state.withLock {
                $0.record = LibraryRecord(
                    id: nil, path: path,
                    disk: disk.map {
                        LibraryRecord.Disk(uuid: nil, name: $0, own: false, below: "")
                    })
            }
            become(
                disk == nil
                    ? .missing(.notThere, found: .nothing) : .missing(.diskAway, found: nil))
        }
    }

    /// The first start on this Mac. That is noted before anything is made: a start that ended in the
    /// middle of it has left its traces, and yet nothing is missing.
    private func makeFirst() async {
        do {
            try configuration.notes?.save(
                .making(trimmed(configuration.usual.path(percentEncoded: false))))
        } catch { configuration.log("the first library was not announced: \(error)") }
        await open(at: configuration.usual, making: true)
    }

    /// Opens the library that is noted, where it is now, or says that it is missing. `isBack`: it was,
    /// until now.
    private func take(_ record: LibraryRecord, isBack: Bool) async {
        state.withLock { $0.record = record }
        switch whereabouts.find(record, usual: configuration.usual) {
        case .here(let url):
            guard !isGoing(url) else { return become(.missing(.diskAway, found: nil)) }
            await open(at: url, as: record, isBack: isBack)
        case .away:
            // It has gone. When it comes, somebody has connected it again.
            state.withLock { $0.going = nil }
            become(.missing(.diskAway, found: nil))
        case .gone(let found): become(.missing(.notThere, found: found))
        }
    }

    private func open(
        at url: URL, as record: LibraryRecord? = nil, making: Bool = false, isBack: Bool = false
    ) async {
        let library: Library
        do {
            library =
                try await isBack
                ? onceItIsFree(url) : opening(url, LibraryOpening(makes: making))
        } catch {
            guard !isGoing(url) else { return become(.missing(.diskAway, found: nil)) }
            // Its disk may have gone in this moment.
            if let record {
                switch whereabouts.find(record, usual: configuration.usual) {
                case .away: return become(.missing(.diskAway, found: nil))
                case .gone(let found): return become(.missing(.notThere, found: found))
                case .here: break
                }
            } else {
                state.withLock { $0.record = whereabouts.record(nil, at: url) }
            }
            return become(.failed(error))
        }
        let id = library.core.store.manifest.id
        if let wanted = record?.id, wanted != id {
            await library.close()
            return become(.missing(.notThere, found: .anotherLibrary))
        }
        let here = whereabouts.record(id, at: url)
        note(here)
        await seat(library, as: here)
    }

    /// Opens a library that has just come back. Whoever else saw its disk come can have it in that
    /// moment, and a person would have to open again what opens by itself: so it is tried again, and is
    /// missing still until then.
    private func onceItIsFree(_ url: URL) async throws -> Library {
        let end = ContinuousClock.now + configuration.heldFor
        while true {
            do { return try await opening(url, LibraryOpening()) } catch StoreError.libraryLocked {
                guard .now < end, !isGoing(url), !state.withLock({ $0.isQuitting }) else {
                    throw StoreError.libraryLocked
                }
                try await Task.sleep(for: .milliseconds(200))
            }
        }
    }

    /// Notes the library that is open, when anything about it is new. Without the note the next start
    /// goes by the last one, which was good enough for this one.
    private func note(_ record: LibraryRecord) {
        guard let notes = configuration.notes else { return }
        let content = LibraryPlaceFile.Content.library(
            record, earlier: state.withLock { $0.earlier })
        let old = notes.load()
        if case .newer = old { return }
        guard old != content else { return }
        do { try notes.save(content) } catch {
            configuration.log("where the library is was not noted: \(error)")
        }
    }

    private func seat(_ library: Library, as record: LibraryRecord) async {
        state.withLock { $0.record = record }
        // Whoever hears that it is open may connect at once.
        let serving = state.withLock { $0.serving }
        await serving?.attach(library.core)
        become(.open(library))
        await serving?.attached()
        // An opening can put off the look through the whole database.
        Task { [weak self] in
            switch await library.core.lookedThrough() {
            case .damaged(let problems): await self?.isDamaged(library, problems)
            case .leftToOpening: await self?.opensAgain(library)
            case .passed, .stopped: break
            }
        }
    }

    /// The library that is open turned out to be damaged: it is closed, and the window says so as it
    /// does for one that did not open.
    private func isDamaged(_ library: Library, _ problems: [String]) async {
        await inTurn {
            guard now === library else { return }
            configuration.log("the library was found damaged after it had opened")
            await saveFirst()
            await leave(.moving)
            become(.failed(StoreError.integrityCheckFailed(problems)))
        }
    }

    /// What is wrong with the library that is open is mended by opening it. The window has the same
    /// library again after that, as with a disk that got another name.
    private func opensAgain(_ library: Library) async {
        await inTurn {
            guard now === library, let record = state.withLock({ $0.record }) else { return }
            configuration.log("the library is opened again, which mends what it found")
            await saveFirst()
            await leave(.moving)
            await open(at: library.core.store.package.root, as: record)
        }
    }

    private func saveFirst() async {
        guard now != nil, let save = state.withLock({ $0.save }) else { return }
        let limit = configuration.saves
        if await !endsWithin(limit, { await save(limit) }) {
            configuration.log("what was being typed was not saved in time")
        }
    }

    /// Lets the open library go. Nothing new reaches it once this begins, and no other opens before
    /// it is closed, however long that takes: the same one could not, and what serves it would hear of
    /// the two in the wrong order.
    private func leave(_ why: LibraryMissing, found: API.PlaceFound? = nil) async {
        guard let library = now else { return }
        become(.missing(why, found: found))
        await state.withLock { $0.serving }?.detach(why)
        await library.close()
    }

    private func become(_ stand: Stand) {
        let (waiting, followers, serving, wasOpen) = state.withLock { s in
            let wasOpen = if case .open = s.stand { true } else { false }
            s.stand = stand
            // Another matter is shown now than what became of a choice.
            if case .missing = stand {} else { s.damaged = nil }
            var waiting: [CheckedContinuation<Void, Never>] = []
            swap(&waiting, &s.waiting)
            let followers = Array(s.followers.values)
            if case .closed = stand { s.followers = [:] }
            return (waiting, followers, s.serving, wasOpen)
        }
        switch stand {
        case .open, .opening, .closed: break
        // With an open one `leave` tells whoever serves it, which takes a while.
        case .missing(let why, _): if !wasOpen { serving?.missing(why) }
        case .failed: serving?.missing(nil)
        }
        // Before the library is handed out: whoever has it then hears nothing older after it.
        tell()
        for one in waiting { one.resume() }
        for follower in followers { follower.yield(stand) }
        lookForEarlier()
        if case .closed = stand { for follower in followers { follower.finish() } }
    }

    /// Says where the library is, when that is not what was said last. A quit is not told, since the
    /// window would begin anew for it.
    private func tell() {
        if case .closed = stand { return }
        let now = API.PlaceGetResult(place: place(), earlier: earlier())
        let changed = state.withLock { s in
            defer { s.told = now }
            return s.told == now ? nil : s.changed
        }
        changed?(
            .placeChanged(
                API.PlaceChangedEvent(at: Date(), place: now.place, earlier: now.earlier)))
    }

    private func inTurn<Result: Sendable>(
        _ work: @Sendable () async throws -> Result
    ) async rethrows -> Result {
        await turn.acquire()
        defer { turn.release() }
        return try await work()
    }

    // MARK: Its disk

    /// Whether `url` is on a disk that somebody is ejecting.
    private func isGoing(_ url: URL) -> Bool {
        guard let going = state.withLock({ $0.going }) else { return false }
        guard ContinuousClock.now < going.until,
            configuration.volumes.volume(of: url.path(percentEncoded: false))?.top == going.top
        else {
            state.withLock { $0.going = nil }
            return false
        }
        return true
    }

    /// What the disks say is held against what is open.
    private func look() async {
        switch stand {
        case .opening, .closed: return
        case .missing: await seek()
        case .open(let library):
            guard let record = state.withLock({ $0.record }) else { return }
            switch whereabouts.find(record) {
            case .away: await leave(.diskAway)
            // The disk has got another name, and with it every path on it; or it went and came
            // before anybody looked, and what is open is of the disk that went.
            case .here(let url)
            where trimmed(url.path(percentEncoded: false)) != record.path
                || !library.core.store.isInPlace:
                await saveFirst()
                await leave(.moving)
                await open(at: url, as: record)
            case .here: return
            // Its folder was moved. It knows its pictures by their path, so nothing works any more.
            case .gone(let found):
                guard !library.core.store.isInPlace else { return }
                // What is open of it can still be written to, wherever it lies now.
                await saveFirst()
                await leave(.notThere, found: found)
            }
        case .failed:
            guard let record = state.withLock({ $0.record }), record.disk?.own == false,
                whereabouts.find(record) == .away
            else { return }
            become(.missing(.diskAway, found: nil))
        }
    }
}

extension LibrarySeat: VolumeWatcher {
    /// The person comes back to Squurl: whether a library that is missing is back, and one that is
    /// open still where it was. No disk tells of a folder that was moved.
    public func lookAgain() {
        switch stand {
        case .missing, .open: volumesChanged()
        case .opening, .failed, .closed: return
        }
    }

    public func volumesChanged() {
        let begins = state.withLock { s in
            guard !s.looking else {
                s.again = true
                return false
            }
            s.looking = true
            return true
        }
        guard begins else { return }
        Task {
            var more = true
            while more {
                await inTurn {
                    await look()
                    tell()
                }
                // The one that was missing earlier may have come or gone.
                lookForEarlier()
                more = state.withLock { s in
                    if !s.again { s.looking = false }
                    defer { s.again = false }
                    return s.again
                }
            }
        }
    }

    public func letGo(of top: String) {
        // Also when none is open: it may be about to open, which `turn` waits for, and is not to
        // open under the hands of whoever ejects its disk.
        let path: String? = state.withLock { s in
            switch s.stand {
            case .open(let library): library.url.path(percentEncoded: false)
            case .opening, .missing, .failed: s.record?.path
            case .closed: nil
            }
        }
        guard let path, let volume = configuration.volumes.volume(of: path), !volume.own,
            volume.top == top
        else { return }
        let alone = configuration.leftAlone
        state.withLock { $0.going = (top, .now + alone) }
        let done = DispatchSemaphore(value: 0)
        Task {
            await inTurn {
                await saveFirst()
                await leave(.diskAway)
            }
            done.signal()
            // When it is still there by then, somebody else has kept it.
            try? await Task.sleep(for: alone)
            volumesChanged()
        }
        if done.wait(timeout: .now() + configuration.closes) == .timedOut {
            configuration.log("the library was not closed in time for its disk to go")
        }
    }
}

// MARK: What the app asks

extension LibrarySeat: PlaceCommands {
    public func get() async -> API.PlaceGetResult {
        API.PlaceGetResult(place: place(), earlier: earlier())
    }

    public func about(_ params: API.PlaceAboutParams) async throws -> API.PlaceAboutResult {
        await settled()
        await lookWhereItIs()
        let url = try ChosenLibrary.url(at: params.path, open: now?.url)
        let id: LibraryID
        do { id = try LibraryStore.manifest(at: url).id } catch { throw notOpened(error, url) }
        let (record, stand) = state.withLock { ($0.record, $0.stand) }
        let chosen = whereabouts.record(id, at: url)
        var remembered = false
        if let record { remembered = await isAnother(record, than: chosen) }
        var current: Date?
        switch stand {
        case .open(let library):
            current = try await library.core.store.lastChanged()
            if remembered { remembered = try await !library.core.store.isEmpty() }
        case .failed: current = lastPlace.flatMap(LibraryStore.lastChanged)
        case .opening, .missing, .closed: break
        }
        return API.PlaceAboutResult(
            displayPath: display(chosen.path),
            disk: chosen.disk.map { API.PlaceDisk(name: $0.name, own: $0.own) },
            changedAt: LibraryStore.lastChanged(libraryAt: url), copy: id == record?.id,
            currentChangedAt: current, currentRemembered: remembered)
    }

    public func open(_ params: API.PlaceOpenParams) async throws -> API.PlaceResult {
        await lookWhereItIs()
        return try await inTurn {
            forgetChoice()
            if case .closed = stand { throw StoreError.closed }
            try await replace(
                with: ChosenLibrary.url(at: params.path, open: now?.url), making: false)
            return API.PlaceResult(place: place())
        }
    }

    /// Whoever moves the open library in Finder and opens it there can be faster than the look at where
    /// it is, and it would stand in its own way.
    private func lookWhereItIs() async {
        guard let library = now, !library.core.store.isInPlace else { return }
        await inTurn {
            await look()
            tell()
        }
    }

    public func openNew() async throws -> API.PlaceResult {
        try await inTurn {
            forgetChoice()
            try refuseWhileOpen()
            try await replace(with: freePlace(), making: true)
            return API.PlaceResult(place: place())
        }
    }

    public func openEarlier(_ params: API.PlaceOpenEarlierParams) async throws -> API.PlaceResult {
        try await inTurn {
            forgetChoice()
            guard let earlier = state.withLock({ $0.earlier }).first(where: { $0.id == params.id })
            else {
                throw ServiceError.notFound(
                    "no earlier library \(params.id)", id: params.id.rawValue)
            }
            switch whereabouts.find(earlier.library) {
            case .away: throw refused(.diskAway)
            case .gone: throw refused(.notThere)
            case .here(let url): try await replace(with: url, making: false, by: earlier)
            }
            return API.PlaceResult(place: place())
        }
    }

    /// The library that a person chose last, while it is known to be damaged and to be their own. None
    /// was closed for it, and nothing is noted of it.
    public var damagedChoice: (url: URL, isLookedAt: Bool)? {
        state.withLock { s in s.damaged.map { ($0.url, $0.isLookedAt) } }
    }

    /// Opens that one, once it was mended, as if it was chosen again.
    public func openMendedChoice() async throws {
        try await inTurn {
            if case .closed = stand { throw StoreError.closed }
            guard let (url, chosen, _) = state.withLock({ $0.damaged }) else {
                throw StoreError.notFound("no library that was chosen is damaged")
            }
            forgetChoice()
            try await replace(with: url, making: false, by: chosen)
        }
    }

    /// Another is chosen now, and whatever that is refused for is no word about the one before.
    private func forgetChoice() { state.withLock { $0.damaged = nil } }

    public func forgetEarlier(_ params: API.PlaceForgetEarlierParams) async throws {
        try await inTurn {
            let (record, before) = state.withLock { ($0.record, $0.earlier) }
            let left = before.filter { $0.id != params.id }
            guard left != before else { return }
            if let record, record.id != nil, let notes = configuration.notes {
                do { try notes.save(.library(record, earlier: left)) } catch {
                    throw ServiceError(.internal, "That could not be noted.", retryable: true)
                }
            }
            state.withLock { $0.earlier = left }
            tell()
        }
    }

    /// The one before cannot be opened. That is no word about the one that is open.
    private func refused(_ why: LibraryMissing) -> ServiceError {
        ServiceError(
            .conflict,
            why == .diskAway
                ? "That library is on a disk that is not connected."
                : "That library is not where it was.",
            details: ["reason": .string(why.rawValue)])
    }

    private func refuseWhileOpen() throws {
        switch stand {
        case .open:
            throw ServiceError(
                .conflict, "A library is open.", details: ["reason": .string("library_open")])
        case .closed: throw StoreError.closed
        case .opening, .missing, .failed: return
        }
    }

    /// Opens another library, notes it, and only then lets go of the one that is open. Whatever
    /// fails before the note, everything is as it was; what stopped after it goes on with the new one.
    private func replace(
        with url: URL, making: Bool, by chosen: EarlierRecord? = nil
    ) async throws {
        let look = making ? nil : self.look(inChosen: url)
        let library: Library
        do {
            library = try await opening(url, LibraryOpening(makes: making, look: look))
        } catch {
            if look != .stranger, case StoreError.integrityCheckFailed = error {
                state.withLock { $0.damaged = (url, chosen, look != nil) }
            }
            throw notOpened(error, url)
        }
        let record = whereabouts.record(library.core.store.manifest.id, at: url)
        var earlier = await remembered(beside: record, without: chosen)
        do {
            if let wanted = chosen?.library.id, wanted != record.id {
                throw LibraryMissing.notThere
            }
            try configuration.notes?.save(.library(record, earlier: earlier))
        } catch {
            await library.close()
            // Nothing leads to it: it would lie there, empty, and where nothing is noted the next
            // start would take it for the person's own.
            if making { removeNew(url, record.id) }
            if let missing = error as? LibraryMissing { throw refused(missing) }
            throw ServiceError(
                .conflict,
                error is LibraryPlaceFile.WrittenByNewer
                    ? "A newer version of Squurl was used on this Mac. Update Squurl first."
                    : "Squurl could not note where that library is, so it did not open it.",
                details: ["reason": .string("not_opened")])
        }
        let left = now
        // It is the one it was typed into, until the other is there.
        await saveFirst()
        await leave(.moving)
        // Nothing leads back to one with nothing in it. Asked once it is closed: until then something
        // can still be saved into it.
        if let left, LibraryStore.isEmpty(closedLibraryAt: left.url) {
            let empty = whereabouts.record(left.core.store.manifest.id, at: left.url)
            earlier.removeAll { LibraryWhereabouts.isSamePlace($0.library, empty) }
        }
        state.withLock {
            $0.earlier = earlier
            $0.there.formIntersection(earlier.map(\.id))
        }
        note(record)
        await seat(library, as: record)
    }

    private func notOpened(_ error: any Error, _ url: URL) -> ServiceError {
        ServiceError(
            .conflict, configuration.sentence(error, url.deletingPathExtension().lastPathComponent),
            details: ["reason": .string("not_opened")])
    }

    /// What the library at `url`, which a person chose, has to be looked through for. No disk is asked but
    /// the one it lies on: another that does not answer may be the very reason to choose this one.
    private func look(inChosen url: URL) -> LibraryStore.FirstLook? {
        guard let id = LibraryStore.id(ofLibraryAt: url) else { return .stranger }
        let known = state.withLock { s in
            ([s.record].compactMap(\.self) + s.earlier.map(\.library)).filter { $0.id == id }
        }
        guard !known.isEmpty else { return .stranger }
        let here = whereabouts.record(id, at: url)
        return known.contains { LibraryWhereabouts.isSamePlace($0, here) } ? nil : .own
    }

    /// What there is to go back to once `new` is open: the library that is left for it, and all that
    /// were before. None is forgotten for another. One that was moved, or whose disk has another name, is
    /// here once, and never while it is the open one.
    private func remembered(
        beside new: LibraryRecord, without chosen: EarlierRecord?
    ) async -> [EarlierRecord] {
        let (record, before) = state.withLock { ($0.record, $0.earlier) }
        var left: LibraryRecord?
        if let record, await isAnother(record, than: new) { left = record }
        var earlier: [EarlierRecord] = []
        for one in before where one.id != chosen?.id {
            guard await isAnother(one.library, than: new) else { continue }
            if let left, await !isAnother(one.library, than: left) { continue }
            earlier.append(one)
        }
        return (left.map { [EarlierRecord(library: $0)] } ?? []) + earlier
    }

    /// Removes the library that was made at `url` just now, which nobody but this has seen. Only that
    /// one: it still has the id it was made with.
    private func removeNew(_ url: URL, _ id: LibraryID?) {
        guard let id, LibraryStore.id(ofLibraryAt: url) == id else { return }
        do { try FileManager.default.removeItem(at: url) } catch {
            configuration.log("a new library that was not noted stays: \(error)")
        }
    }

    /// Whether there is a library to go back to by the older note, beside the one of the newer note. Not
    /// at a place of which nothing is known, and where nothing lies.
    private func isAnother(_ old: LibraryRecord, than new: LibraryRecord) async -> Bool {
        guard let id = old.id else {
            return old.path != new.path
                && (old.disk != nil || LibraryWhereabouts.isThere(old.path))
        }
        guard id == new.id else { return true }
        guard !LibraryWhereabouts.isSamePlace(old, new) else { return false }
        // A copy has the id of the library it was made from. The two are one, which was moved, only when
        // nothing of it is left where it was. A disk that is away, or does not answer, cannot tell.
        guard case .gone? = await find(old) else { return true }
        return false
    }

    /// Where the library of a note is, or nil when its disk does not say so in time.
    private func find(_ record: LibraryRecord) async -> LibraryWhereabouts.Answer? {
        let (answers, answer) = AsyncStream.makeStream(of: LibraryWhereabouts.Answer?.self)
        // Not on the shared threads, which it could hold.
        DispatchQueue.global(qos: .userInitiated).async { [whereabouts] in
            answer.yield(whereabouts.find(record))
        }
        let limit = configuration.answers
        let clock = Task {
            try? await Task.sleep(for: limit)
            answer.yield(nil)
        }
        defer { clock.cancel() }
        for await first in answers { return first }
        return nil
    }

    /// The usual place, or one beside it when anything is there, a link that leads nowhere too.
    private func freePlace() -> URL {
        let usual = configuration.usual
        let name = usual.deletingPathExtension().lastPathComponent
        let folder = usual.deletingLastPathComponent()
        var (url, number) = (usual, 1)
        while true {
            let path = trimmed(url.path(percentEncoded: false))
            if !LibraryWhereabouts.isTaken(path) { return url }
            number += 1
            url = folder.appending(
                path: "\(name) \(number).\(usual.pathExtension)", directoryHint: .isDirectory)
        }
    }

    private func place() -> API.LibraryPlace {
        let (stand, record) = state.withLock { ($0.stand, $0.record) }
        let (now, found): (API.PlaceState, API.PlaceFound?) =
            switch stand {
            case .opening, .closed: (.opening, nil)
            case .open: (.open, nil)
            case .missing(.diskAway, _): (.diskAway, nil)
            case .missing(.moving, _): (.opening, nil)
            case .missing(.notThere, let found): (.notThere, found ?? .nothing)
            case .failed: (.failed, nil)
            }
        let shown =
            record?.path ?? trimmed(configuration.usual.path(percentEncoded: false))
        return API.LibraryPlace(
            state: now, displayPath: display(shown),
            disk: record?.disk.map { API.PlaceDisk(name: $0.name, own: $0.own) }, found: found)
    }

    private func earlier() -> [API.EarlierLibrary]? {
        let (earlier, there) = state.withLock { ($0.earlier, $0.there) }
        guard !earlier.isEmpty else { return nil }
        return earlier.map { one in
            API.EarlierLibrary(
                id: one.id, displayPath: display(one.library.path),
                disk: one.library.disk.map { API.PlaceDisk(name: $0.name, own: $0.own) },
                there: there.contains(one.id))
        }
    }

    /// Whether those before are there is looked for beside everything else, and told when it is
    /// known: that asks every disk there is, and one that does not answer would keep the person from
    /// the library that is open.
    private func lookForEarlier() {
        let begins = state.withLock { s in
            guard !s.earlier.isEmpty else {
                s.there = []
                return false
            }
            s.seekAgain = s.seeking
            defer { s.seeking = true }
            return !s.seeking
        }
        guard begins else { return }
        // Not on the shared threads, which it could hold.
        DispatchQueue.global(qos: .utility).async { [self] in
            var more = true
            while more {
                // Each is told by itself, those on this Mac first: a disk that does not answer keeps
                // back only what comes after it.
                let earlier = state.withLock { $0.earlier }
                let mine = earlier.filter { $0.library.disk?.own == true }
                for one in mine + earlier.filter({ $0.library.disk?.own != true }) {
                    let (place, isThere) = lastPlace(one.library)
                    let isNews = state.withLock { s in
                        guard let index = s.earlier.firstIndex(of: one),
                            s.there.contains(one.id) != isThere || place != one.library
                        else { return false }
                        if isThere { s.there.insert(one.id) } else { s.there.remove(one.id) }
                        s.earlier[index].library = place
                        return true
                    }
                    if isNews { Task { await inTurn { tell() } } }
                }
                more = state.withLock { s in
                    s.seeking = s.seekAgain
                    defer { s.seekAgain = false }
                    return s.seekAgain
                }
            }
        }
    }

    /// Where it is now, when it is there, which can be on a disk that got another name; else where it
    /// was last.
    private func lastPlace(_ library: LibraryRecord) -> (LibraryRecord, isThere: Bool) {
        guard case .here(let url) = whereabouts.find(library) else { return (library, false) }
        return (library.id.map { whereabouts.record($0, at: url) } ?? library, true)
    }

    private func display(_ path: String) -> String {
        displayPath(of: URL(filePath: path), home: configuration.home)
    }
}
