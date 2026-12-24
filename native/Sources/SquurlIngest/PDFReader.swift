import Foundation
import SquurlStore
import Synchronization

/// The only way to a saved PDF. It is a file from a stranger, and macOS can be made to fall over
/// one, to take memory without end or never to finish; so none is opened in this process, but in a
/// helper (`PDFTool`, `PDFChild`) that gets that one file, stands behind a wall, and is ended when
/// it takes too much memory or time. Squurl goes on, whatever becomes of it.
///
/// A reader has one helper at most, and answers one question at a time, in the order they came.
/// There are two readers in all, for the pages a person waits for and for the work in the
/// background, so neither waits for the other. A helper stays for the next question about the same
/// file, and goes `rest` after the last.
final class PDFReader: Sendable {
    /// How much memory a helper may have. The heaviest sound page tried (a scan of 60 million
    /// pixels, drawn at 24 million) took 340 MB.
    static let megabytes = 1024

    private let tool: PDFTool
    private let calm: Bool
    private let megabytes: Int
    private let rest: Duration
    private let log: @Sendable (String) -> Void
    private let turn = Turn()
    fileprivate let queue: DispatchQueue

    private struct State {
        /// The helper, at rest or at work.
        var child: (process: PDFChild, file: PDFIdentity)?
        /// How many questions there have been.
        var asked = 0
        var working = false
        /// The file the last one was about.
        var file: PDFIdentity?
        /// What was last said of a helper that did not start.
        var said: String?
    }
    private let state = Mutex(State())

    /// `calm`: for the background, at a low priority.
    init(
        _ tool: PDFTool, calm: Bool, limit megabytes: Int = PDFReader.megabytes, rest: Duration,
        log: @escaping @Sendable (String) -> Void = { _ in }
    ) {
        (self.tool, self.calm, self.megabytes) = (tool, calm, megabytes)
        (self.rest, self.log) = (rest, log)
        self.queue = DispatchQueue(
            label: "squurl.pdf", qos: calm ? .utility : .userInitiated)
    }

    /// The helper there is now, for the tests and the smoke run.
    var helper: PDFChild? { state.withLock { $0.child?.process } }

    /// How many questions there have been, for the tests.
    var asked: Int { state.withLock { $0.asked } }

    /// The reader, held for some questions about one PDF.
    struct Held: Sendable {
        fileprivate let reader: PDFReader
        let url: URL
        let limit: Duration

        /// Asks about the PDF. Throws `IngestError` for what the PDF is, and `PDFTrouble` when it
        /// gave no answer. Whoever stops waiting is let go at once; the question is then answered to
        /// nobody, or not asked at all when it had not been yet.
        func ask<Answer>(_ question: PDFQuestion<Answer>) async throws -> Answer {
            let once = Once<Answer>()
            return try await withTaskCancellationHandler {
                try await withCheckedThrowingContinuation { continuation in
                    guard once.arm(continuation) else { return }
                    reader.queue.async {
                        guard !once.isDone else { return }
                        once.resume(
                            with: Result {
                                try reader.answer(question, of: url, limit: limit) { !once.isDone }
                            })
                    }
                }
            } onCancel: {
                once.resume(with: .failure(CancellationError()))
            }
        }

        /// Asks what is written down, so that it has to be the PDF's own fault when there is no
        /// answer: only what a second, fresh helper could not say either counts, with the file
        /// known to be readable in between. Memory is no guess; the helper has measured it.
        func sure<Answer>(_ question: PDFQuestion<Answer>) async throws -> Answer {
            do { return try await ask(question) } catch let trouble as PDFTrouble {
                switch trouble {
                case .noHelper, .ended(memory: true): throw trouble
                case .ended, .tooSlow: break
                }
            } catch is IngestError {}
            return try await again(question)
        }

        /// Whether the PDF opens, how many pages it has and how large each is.
        func facts() async throws -> PDFFacts {
            do {
                let facts = try await sure(.facts)
                return facts == .unreadable ? try await again(.facts) : facts
            } catch is IngestError {
                // That a PDF cannot be read is an answer. No helper has none, unless it was taken over.
                throw PDFTrouble.ended(memory: false)
            }
        }

        private func again<Answer>(_ question: PDFQuestion<Answer>) async throws -> Answer {
            try await withCheckedThrowingContinuation { continuation in
                reader.queue.async {
                    continuation.resume(with: Result { try reader.startOver(url, limit) })
                }
            }
            return try await ask(question)
        }
    }

    /// Holds the reader for `body`, when its turn has come. All that is to be asked about one PDF is
    /// best asked in one go: between two, another PDF could have the helper replaced.
    func holding<T: Sendable>(
        _ url: URL, limit: Duration, _ body: @Sendable (Held) async throws -> T
    ) async throws -> T {
        await turn.take()
        // Behind the question nobody may be waiting for any more.
        defer { queue.async { [turn] in turn.give() } }
        try Task.checkCancellation()
        return try await body(Held(reader: self, url: url, limit: limit))
    }

    func ask<Answer>(_ question: PDFQuestion<Answer>, of url: URL, limit: Duration) async throws
        -> Answer
    {
        try await holding(url, limit: limit) { try await $0.ask(question) }
    }

    func facts(of url: URL, limit: Duration) async throws -> PDFFacts {
        try await holding(url, limit: limit) { try await $0.facts() }
    }

    /// Ends the helper, also one at work. The next question starts another.
    func close() { letGo()?.end() }

    /// Its end is waited for by whoever lets go of it last, so never under the lock.
    private func letGo() -> PDFChild? {
        state.withLock { state in
            defer { state.child = nil }
            return state.child?.process
        }
    }

    // MARK: On its queue, one at a time

    fileprivate func answer<Answer>(
        _ question: PDFQuestion<Answer>, of url: URL, limit: Duration, isWanted: () -> Bool
    ) throws -> Answer {
        guard let file = PDFIdentity(url) else { throw CocoaError(.fileReadUnknown) }
        let (mine, isOther) = state.withLock { state -> (Int, Bool) in
            state.asked += 1
            state.working = true
            state.file = file
            return (state.asked, state.child.map { $0.file != file } ?? false)
        }
        defer { goesAfterRest(mine) }
        // One helper reads one file.
        if isOther { close() }
        while true {
            let old = helper
            do {
                let child = try old ?? started(file)
                // Closed as it started, by a library that closes.
                guard isWanted() else { throw CancellationError() }
                let (status, bytes) = try child.answer(
                    question.ask, most: question.most, limit: limit)
                guard status == PDFWire.Status.answered else {
                    throw IngestError.unreadable("not a valid PDF, or no such page")
                }
                do { return try question.read(bytes) } catch {
                    // Not an answer to this: nothing it says is worth hearing.
                    throw PDFTrouble.ended(memory: false)
                }
            } catch let trouble as PDFTrouble {
                close()
                guard isWanted() else { throw CancellationError() }
                // What it had kept of earlier pages may have been the most of it.
                if trouble == .ended(memory: true), old != nil { continue }
                if case .noHelper(let why) = trouble { say(why) }
                throw trouble
            }
        }
    }

    /// Lets go of the helper, and throws when the file it had cannot be read, or is another by now:
    /// that is no fault of the PDF.
    fileprivate func startOver(_ url: URL, _ limit: Duration) throws {
        close()
        let had = state.withLock { $0.file }
        guard let file = PDFIdentity(url), file == had, file.isReadable(within: limit) else {
            let trouble = "its file cannot be read now"
            say(trouble)
            throw PDFTrouble.noHelper(trouble)
        }
    }

    private func started(_ file: PDFIdentity) throws(PDFTrouble) -> PDFChild {
        let walled = try tool.stands(log: log)
        let child: PDFChild
        do {
            child = try PDFChild(
                tool, walled: walled, as: calm ? .calm : .awaited, limit: megabytes,
                reading: file.path)
        } catch .tooSlow {
            // It has not looked at the PDF yet, so that is not to blame.
            throw .noHelper(PDFTool.late)
        }
        guard child.walled || !walled else { throw .noHelper("it started without its sandbox") }
        state.withLock { $0.child = (child, file) }
        return child
    }

    private func goesAfterRest(_ mine: Int) {
        state.withLock { $0.working = false }
        let (seconds, attoseconds) = rest.components
        let delay = Double(seconds) + Double(attoseconds) / 1e18
        queue.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, state.withLock({ $0.asked == mine && !$0.working }) else { return }
            close()
        }
    }

    /// Once for each reason: a library full of PDFs would say it for each.
    private func say(_ why: String) {
        let new = state.withLock { state -> Bool in
            defer { state.said = why }
            return state.said != why
        }
        if new { log("A PDF was not read: \(why).") }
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
