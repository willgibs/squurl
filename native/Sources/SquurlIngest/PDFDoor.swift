import Foundation
import SquurlModels
import SquurlStore
import Synchronization

/// The only way to a saved PDF. It is a file from a stranger, so each is opened with a note that
/// outlives the process (`OpeningNotes`), one at a time so that a process brought down leaves the
/// name of the one that did it, on a thread that may be given up on, and for a limited time.
///
/// Pictures a person waits for and the work in the background each have a door of their own, so
/// neither waits for the other.
struct PDFDoor: Sendable {
    private let notes: OpeningNotes
    private let turn = Turn()

    init(_ notes: OpeningNotes) { self.notes = notes }

    /// Runs `body`, which opens the item's PDF, and returns what it made. The next one is let in,
    /// and the note goes, when `body` has really ended, also when nobody waits for it any more (the
    /// page was scrolled past). One that is given up on after `limit` lets the next one in and keeps
    /// its note for as long as it hangs; until then the same work is not begun again, and counts as
    /// timed out at once.
    func open<T: Sendable>(
        _ id: ItemID, _ work: OpeningNotes.Work, limit: Duration, qos: DispatchQoS = .utility,
        _ body: @escaping @Sendable () throws -> T
    ) async throws -> T {
        await turn.take()
        let opening: Opening
        do {
            try Task.checkCancellation()
            guard !notes.hangs(id, work) else { throw IngestError.timedOut(limit) }
            opening = try Opening(notes, turn, id, work)
        } catch {
            turn.give()
            throw error
        }
        do {
            return try await IngestExecutor.run(limit: limit, qos: qos) {
                guard opening.enter() else { throw CancellationError() }
                defer { opening.end() }
                return try body()
            }
        } catch IngestError.timedOut(let limit) {
            opening.giveUp()
            throw IngestError.timedOut(limit)
        } catch let error as CancellationError {
            opening.leave(after: limit)
            throw error
        }
    }
}

/// One opening: its note and its turn, each given back once.
private final class Opening: Sendable {
    private enum State { case waiting, working, hanging, ended }
    private let state = Mutex(State.waiting)
    private let notes: OpeningNotes
    private let turn: Turn
    private let id: ItemID
    private let work: OpeningNotes.Work
    private let ended = Wakeup()

    init(_ notes: OpeningNotes, _ turn: Turn, _ id: ItemID, _ work: OpeningNotes.Work) throws {
        (self.notes, self.turn, self.id, self.work) = (notes, turn, id, work)
        try notes.begin(id)
    }

    /// False when it was given up on before it began.
    func enter() -> Bool {
        state.withLock { state in
            guard state == .waiting else { return false }
            state = .working
            return true
        }
    }

    /// The work has ended.
    func end() {
        let hung = state.withLock { state in
            defer { state = .ended }
            return state == .hanging
        }
        notes.end(id, work, hung: hung)
        if !hung { turn.give() }
        ended.wake()
    }

    /// Its time is up.
    func giveUp() {
        guard !endedWaiting() else { return }
        let working = state.withLock { state in
            guard state == .working else { return false }
            // Said while its end cannot come in between.
            notes.gaveUp(id, work)
            state = .hanging
            return true
        }
        if working { turn.give() }
    }

    /// Nobody waits for it any more. What is at work has the time it would have had.
    func leave(after limit: Duration) {
        guard !endedWaiting() else { return }
        Task {
            await ended.wait(after: 0, atMost: limit)
            giveUp()
        }
    }

    /// Whether it had not begun, and now never will.
    private func endedWaiting() -> Bool {
        let waiting = state.withLock { state in
            guard state == .waiting else { return false }
            state = .ended
            return true
        }
        guard waiting else { return false }
        notes.end(id, work, hung: false)
        turn.give()
        return true
    }
}

/// Lets one in at a time, in the order they came.
final class Turn: Sendable {
    private struct State {
        var taken = false
        var waiting: [CheckedContinuation<Void, Never>] = []
    }
    private let state = Mutex(State())

    func take() async {
        await withCheckedContinuation { next in
            let free = state.withLock { state in
                if state.taken {
                    state.waiting.append(next)
                    return false
                }
                state.taken = true
                return true
            }
            if free { next.resume() }
        }
    }

    func give() {
        let next = state.withLock { state -> CheckedContinuation<Void, Never>? in
            guard !state.waiting.isEmpty else {
                state.taken = false
                return nil
            }
            return state.waiting.removeFirst()
        }
        next?.resume()
    }
}
