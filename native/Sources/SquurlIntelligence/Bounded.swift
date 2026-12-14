import Foundation
import Synchronization

/// Why one part of an analysis produced nothing. Each part fails on its own; the others still run.
public struct AnalysisFailure: Error, Sendable, Equatable, CustomStringConvertible {
    public enum Kind: String, Sendable, Codable {
        /// The part ran past its time limit and was abandoned.
        case timedOut
        /// The image could not be read or is larger than the pixel budget.
        case unreadableImage
        /// The system framework refused or failed the request.
        case failed
    }

    public let kind: Kind
    public let message: String

    public init(_ kind: Kind, _ message: String) {
        self.kind = kind
        self.message = message
    }

    public var description: String { "\(kind.rawValue): \(message)" }
}

/// Runs async work with a time limit. A Vision request may not stop when asked, so the caller is
/// resumed once (by the work, the timer or cancellation, whichever comes first) and a stalled
/// request is cancelled and left behind rather than waited on.
public enum Bounded {
    public static func run<T: Sendable>(
        within seconds: Double, _ work: @escaping @Sendable () async throws -> T
    ) async throws -> T {
        try Task.checkCancellation()
        // NaN, zero or a negative limit allows no time; a limit beyond any real wait has no timer.
        guard seconds > 0 else { throw AnalysisFailure(.timedOut, "no time allowed") }
        let limit: Duration? = seconds < 1e9 ? .seconds(seconds) : nil
        let gate = Gate<T>()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                gate.arm(continuation)
                let worker = Task {
                    do { gate.finish(.success(try await work())) } catch {
                        gate.finish(.failure(error))
                    }
                }
                let timer = limit.map { limit in
                    Task {
                        try? await Task.sleep(for: limit)
                        if !Task.isCancelled {
                            gate.finish(
                                .failure(
                                    AnalysisFailure(.timedOut, "no result within \(seconds) s")))
                        }
                    }
                }
                gate.onFinish {
                    worker.cancel()
                    timer?.cancel()
                }
            }
        } onCancel: {
            gate.finish(.failure(CancellationError()))
        }
    }
}

/// Resumes a continuation exactly once, even when the result arrives before the continuation.
private final class Gate<T: Sendable>: Sendable {
    private struct State {
        var continuation: CheckedContinuation<T, any Error>?
        var pending: Result<T, any Error>?
        var done = false
        var cleanup: (@Sendable () -> Void)?
    }

    private let state = Mutex(State())

    func arm(_ continuation: CheckedContinuation<T, any Error>) {
        let early: Result<T, any Error>? = state.withLock { state in
            if let pending = state.pending {
                state.pending = nil
                return pending
            }
            state.continuation = continuation
            return nil
        }
        if let early { continuation.resume(with: early) }
    }

    func onFinish(_ cleanup: @escaping @Sendable () -> Void) {
        let runNow = state.withLock { state in
            if state.done { return true }
            state.cleanup = cleanup
            return false
        }
        if runNow { cleanup() }
    }

    func finish(_ result: Result<T, any Error>) {
        let (continuation, cleanup): (CheckedContinuation<T, any Error>?, (@Sendable () -> Void)?) =
            state.withLock { state in
                if state.done { return (nil, nil) }
                state.done = true
                let cleanup = state.cleanup
                state.cleanup = nil
                guard let continuation = state.continuation else {
                    state.pending = result
                    return (nil, cleanup)
                }
                state.continuation = nil
                return (continuation, cleanup)
            }
        // The work is cancelled before the caller hears, so a request whose caller was told it
        // timed out never starts later (a lane checks for cancellation when its turn comes).
        cleanup?()
        continuation?.resume(with: result)
    }
}
