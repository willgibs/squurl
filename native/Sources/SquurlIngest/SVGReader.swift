import Foundation
import Synchronization

/// The only way from a saved SVG to a picture. An SVG is a program for a drawing: one of two
/// kilobytes can keep WebKit busy for hours or have it take all memory. So none is drawn in this
/// process, nor by a web view of the app's, whose views all share one process for the graphics card
/// (docs/adr/0016). A helper draws it, with processes of WebKit's that are its own and go with it.
///
/// A reader has one helper at most and asks one question at a time. A helper draws one SVG after
/// another; the first trouble ends it, and the next SVG gets a fresh one.
final class SVGReader: Sendable {
    /// How much memory a helper and WebKit's processes may have together. A hundred ordinary logos
    /// take 120 MB.
    static let megabytes = 1024

    private let tool: PDFTool
    private let calm: Bool
    private let megabytes: Int
    private let rest: Duration
    private let log: @Sendable (String) -> Void
    private let turn = Turn()
    private let queue: DispatchQueue

    private struct State {
        var child: PDFChild?
        var asked = 0
        var working = false
        var said: String?
    }
    private let state = Mutex(State())

    init(
        _ tool: PDFTool, calm: Bool, limit megabytes: Int = SVGReader.megabytes, rest: Duration,
        log: @escaping @Sendable (String) -> Void = { _ in }
    ) {
        (self.tool, self.calm, self.megabytes) = (tool, calm, megabytes)
        (self.rest, self.log) = (rest, log)
        self.queue = DispatchQueue(label: "squurl.svg", qos: calm ? .utility : .userInitiated)
    }

    /// The helper there is now, for the tests and the smoke run.
    var helper: PDFChild? { state.withLock { $0.child } }

    /// Asks about the SVG at `url`. Throws `IngestError` for what the file is and `PDFTrouble` when
    /// there was no answer.
    func ask<Answer>(
        _ question: SVGQuestion<Answer>, of url: URL, limit: Duration,
        by: By = .eitherThenFresh
    ) async throws -> Answer {
        await turn.take()
        // Behind the question nobody may be waiting for any more.
        defer { queue.async { [turn] in turn.give() } }
        try Task.checkCancellation()
        let once = Once<Answer>()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                guard once.arm(continuation) else { return }
                queue.async {
                    guard !once.isDone else { return }
                    once.resume(
                        with: Result {
                            try self.answer(question, url, limit, by) { !once.isDone }
                        })
                }
            }
        } onCancel: {
            once.resume(with: .failure(CancellationError()))
        }
    }

    /// Which helper is asked. One that had drawn others before is never the one to judge a file.
    enum By {
        /// The one there is, or a new one. What goes wrong is no verdict yet.
        case either
        /// A new one.
        case fresh
        /// A new one after the one there was, when that could not.
        case eitherThenFresh
    }

    /// Ends the helper, also one at work. The next question starts another.
    func close() {
        let child = state.withLock { state in
            defer { state.child = nil }
            return state.child
        }
        // Waited for by whoever lets go of it last, so never under the lock.
        child?.end()
    }

    // MARK: On its queue, one at a time

    private func answer<Answer>(
        _ question: SVGQuestion<Answer>, _ url: URL, _ limit: Duration, _ by: By,
        isWanted: () -> Bool
    ) throws -> Answer {
        let file = try Self.bytes(url)
        let mine = state.withLock { state in
            state.asked += 1
            state.working = true
            return state.asked
        }
        defer { goesAfterRest(mine) }
        if by == .fresh { close() }
        let isFresh = helper == nil
        do { return try once(question, file, limit) } catch {
            guard isWanted() else { throw CancellationError() }
            guard by == .eitherThenFresh, !isFresh else { throw error }
        }
        close()
        return try once(question, file, limit)
    }

    private func once<Answer>(_ question: SVGQuestion<Answer>, _ file: Data, _ limit: Duration)
        throws -> Answer
    {
        do {
            let child = try helper ?? started()
            let (status, bytes) = try child.answer(
                question.ask.bytes(file: file.count, limit: limit) + file, most: question.most,
                // It ends itself at the limit, and knows whether the file was to blame.
                limit: limit + .seconds(5))
            guard status == PDFWire.Status.answered else {
                throw IngestError.unreadable("not an SVG that can be drawn")
            }
            do { return try question.read(bytes) } catch { throw PDFTrouble.ended(memory: false) }
        } catch let trouble as PDFTrouble {
            close()
            if case .noHelper(let why) = trouble { say(why) }
            throw trouble
        }
    }

    /// The whole file, read once: what is drawn is what was read, whatever becomes of the file.
    private static func bytes(_ url: URL) throws -> Data {
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size <= SVGWire.fileMax else { throw IngestError.unreadable("too large to draw") }
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        let file = try handle.read(upToCount: SVGWire.fileMax + 1) ?? Data()
        guard file.count <= SVGWire.fileMax else {
            throw IngestError.unreadable("too large to draw")
        }
        return file
    }

    private func started() throws(PDFTrouble) -> PDFChild {
        let child: PDFChild
        do {
            child = try PDFChild(
                tool, walled: false, as: calm ? .calm : .awaited, limit: megabytes,
                reading: nil)
        } catch .tooSlow {
            throw .noHelper("the program that draws SVGs did not start in time")
        }
        state.withLock { $0.child = child }
        return child
    }

    private func goesAfterRest(_ mine: Int) {
        state.withLock { $0.working = false }
        let (seconds, attoseconds) = rest.components
        queue.asyncAfter(deadline: .now() + Double(seconds) + Double(attoseconds) / 1e18) {
            [weak self] in
            guard let self, state.withLock({ $0.asked == mine && !$0.working }) else { return }
            close()
        }
    }

    private func say(_ why: String) {
        let new = state.withLock { state -> Bool in
            defer { state.said = why }
            return state.said != why
        }
        if new { log("An SVG was not drawn: \(why).") }
    }
}
