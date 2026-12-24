import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// How the core goes about originals that other programs change. Tests shrink the times.
public struct OriginalsPace: Sendable {
    /// How long a file must not have been written to before it is read, so that one half written is
    /// left alone.
    public var still: Duration = .seconds(2)
    /// How long after a save was read anew it is read again at the earliest: an editor that saves
    /// every few seconds costs a few readings a minute.
    public var apart: Duration = .seconds(15)
    /// How long after the core started every original is looked at: well after the first screen.
    public var launchDelay: Duration = .seconds(15)
    /// How many are looked at in one step, and the pause between two.
    public var step = 500
    public var stepPause: Duration = .milliseconds(50)
    /// Of the files that look changed at a start, so many are read at once and the rest only while
    /// nobody works in the app; none while the Mac saves power or is hot.
    public var atOnce = 50
    /// How long until that is asked again.
    public var quietPoll: Duration = .seconds(15)

    public init() {}
}

/// Holds originals that were written to until they have been still for a while, and hands them over
/// one at a time.
final class SettlingOriginals: Sendable {
    private struct State {
        /// When each may be read, unless it is written to again.
        var due: [ItemID: ContinuousClock.Instant] = [:]
        /// When each was last read anew.
        var read: [ItemID: ContinuousClock.Instant] = [:]
        var task: Task<Void, Never>?
    }

    private let pace: OriginalsPace
    private let state = Mutex(State())
    private let wakeup = Wakeup()

    init(_ pace: OriginalsPace) { self.pace = pace }

    /// `handle` reads one and answers when it was read anew, or that it has to wait again.
    func start(_ handle: @escaping @Sendable (ItemID) async -> OriginalCheck) {
        state.withLock { state in
            guard state.task == nil else { return }
            state.task = Task(priority: .utility) { [weak self] in
                while !Task.isCancelled, let self { await self.next(handle) }
            }
        }
    }

    /// Whatever still waits is found by the look at the next start.
    func stop() async {
        let task = state.withLock { state in
            defer { state = State() }
            return state.task
        }
        task?.cancel()
        await task?.value
    }

    /// `id` was written to just now. `isBroken`: what it held could not be read, so it need not wait
    /// for `apart`.
    func note(_ id: ItemID, isBroken: Bool = false) {
        let now = ContinuousClock.now
        state.withLock { state in
            state.read = state.read.filter { $0.value + pace.apart > now }
            let earliest = isBroken ? nil : state.read[id].map { $0 + pace.apart }
            state.due[id] = max(now + pace.still, earliest ?? now)
        }
        wakeup.wake()
    }

    private func next(_ handle: @Sendable (ItemID) async -> OriginalCheck) async {
        let seen = wakeup.count
        guard let (id, due) = state.withLock({ $0.due.min { $0.value < $1.value } }) else {
            await wakeup.wait(after: seen)
            return
        }
        let left = due - .now
        guard left <= .zero else {
            await wakeup.wait(after: seen, atMost: left)
            return
        }
        // Written to again while it is read: noted anew, and that stays.
        state.withLock { _ = $0.due.removeValue(forKey: id) }
        switch await handle(id) {
        case .replaced:
            let now = ContinuousClock.now
            state.withLock { state in
                state.read[id] = now
                // Written to again before this was known: that has to wait for `apart` too.
                if let due = state.due[id] { state.due[id] = max(due, now + pace.apart) }
            }
        case .changing: note(id)
        case .same, .doubted, .missing, .away, .unreadable: break
        }
    }
}

extension Core {
    /// Reads an original that was written to, or came back, while the core runs. What came of it is
    /// said by ingest, and by the reading of its picture, as of a new save. One that ingest gave up on
    /// may have been away or closed to us then: it is tried again, though it holds what it held.
    func readChanged(_ id: ItemID) async -> OriginalCheck {
        let check = await check(id, .whileOpen)
        if check == .replaced { await remakePreviews(ofReplaced: [id]) }
        if check == .same, (try? await store.ingestTarget(id))??.state == .failed {
            await remakePreviews(ofReplaced: [id])
        }
        return check
    }

    private func check(_ id: ItemID, _ asked: OriginalAsked) async -> OriginalCheck {
        do { return try await store.checkOriginal(id, asked) } catch {
            if !Task.isCancelled { log("comparing an original failed: \(error)") }
            return .unreadable
        }
    }

    /// Finds the originals that were edited or replaced while Squurl was closed. Every one's size and
    /// date is asked, in small steps, and only those that differ are read, one at a time. A file that
    /// holds what it held keeps everything; else what is known of it is read anew. Those that an
    /// earlier session could not finish with are tried once more.
    func lookForChangedOriginals() async {
        try? await Task.sleep(for: pace.launchDelay)
        guard !Task.isCancelled else { return }
        await remakePreviews(ofReplaced: (try? await store.failedSinceReplaced()) ?? [])
        var changed: [ItemID] = []
        var later: [ItemID] = []
        var unknown = 0
        var after: ItemID?
        repeat {
            guard !Task.isCancelled else { return }
            do {
                let found = try await store.lookAtOriginals(after: after, limit: pace.step)
                changed.insert(contentsOf: found.resized, at: 0)
                changed += found.redated
                later += found.laterThanWords
                unknown += found.unknown
                after = found.last
            } catch {
                log("looking at the originals failed: \(error)")
                return
            }
            try? await Task.sleep(for: pace.stepPause)
        } while after != nil
        // Where a good part of a library is dated later than its words, nobody edited all of that: it
        // was copied, and the dates are the copy's.
        let isCopy = later.count > max(20, unknown / 5)
        let doubted = Set(isCopy ? [] : later)
        for (number, id) in (changed + later).enumerated() {
            while isSparing() || (number >= pace.atOnce && !isQuiet()) {
                try? await Task.sleep(for: pace.quietPoll)
                if Task.isCancelled { return }
            }
            guard !Task.isCancelled else { return }
            switch await check(id, .afterStart(doubtsWords: doubted.contains(id))) {
            case .replaced: await remakePreviews(ofReplaced: [id])
            case .doubted: analysis.arrived([id])
            case .same, .missing, .away, .changing, .unreadable: break
            }
        }
    }
}
