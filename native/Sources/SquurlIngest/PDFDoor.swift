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

    /// Runs `body`, which opens the item's PDF, and returns what it made. The note goes when `body`
    /// has really ended: one that is given up on after `limit` keeps it for as long as it hangs.
    func open<T: Sendable>(
        _ id: ItemID, limit: Duration, _ body: @escaping @Sendable () throws -> T
    ) async throws -> T {
        await turn.take()
        defer { turn.give() }
        try Task.checkCancellation()
        let note = try OpenNote(notes, id)
        do {
            return try await IngestExecutor.run(limit: limit) {
                guard note.enter() else { throw CancellationError() }
                defer { note.close() }
                return try body()
            }
        } catch IngestError.timedOut(let limit) {
            // At work, it keeps its note until it ends. One that never got to begin has none to keep.
            note.giveUpWaiting()
            throw IngestError.timedOut(limit)
        } catch let error as CancellationError {
            // The app is quitting, or nobody wants the page any more. What is at work gets a moment
            // to end; a PDF is not set aside because of a quit.
            await note.closed(atMost: .seconds(1))
            throw error
        }
    }
}

/// One opening's note, taken back once.
private final class OpenNote: Sendable {
    private enum State { case waiting, entered, closed }
    private let state = Mutex(State.waiting)
    private let notes: OpeningNotes
    private let id: ItemID
    private let ended = Wakeup()

    init(_ notes: OpeningNotes, _ id: ItemID) throws {
        (self.notes, self.id) = (notes, id)
        try notes.begin(id)
    }

    /// False when it was given up on before it began.
    func enter() -> Bool {
        state.withLock { state in
            guard case .waiting = state else { return false }
            state = .entered
            return true
        }
    }

    func giveUpWaiting() {
        let waiting = state.withLock { state in
            if case .waiting = state { return true }
            return false
        }
        if waiting { close() }
    }

    func close() {
        let first = state.withLock { state in
            if case .closed = state { return false }
            state = .closed
            return true
        }
        guard first else { return }
        notes.end(id)
        ended.wake()
    }

    func closed(atMost limit: Duration) async {
        let working = state.withLock { state in
            if case .entered = state { return true }
            return false
        }
        // In a task of its own: this one is cancelled, and would not wait.
        if working { await Task { await ended.wait(after: 0, atMost: limit) }.value }
        close()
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
