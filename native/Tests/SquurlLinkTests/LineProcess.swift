import Foundation
import Synchronization
import Testing

/// A child process spoken to one line at a time over its stdin and stdout, as an MCP client or
/// the app speaks to `squurl`. Every byte of stdout is kept, so a test can check the stream
/// whole; a test waits for a line, never for a length of time (the deadline only ends a wait
/// that would otherwise hang).
final class LineProcess: Sendable {
    struct TimedOut: Error, CustomStringConvertible {
        let description: String
    }

    private struct Waiter {
        let id: Int
        let matches: @Sendable (String) -> Bool
        let continuation: CheckedContinuation<String?, Never>
    }

    private struct State {
        var bytes = Data()
        var pending = Data()
        var lines: [String] = []
        var waiters: [Waiter] = []
        var nextWaiter = 0
        var givenUp: Set<Int> = []
        var ended = false
        var endWaiters: [CheckedContinuation<Void, Never>] = []
    }

    let process = Process()
    private let input = Pipe()
    private let output = Pipe()
    private let errors = Pipe()
    private let state = Mutex(State())
    private let errorBytes = Mutex(Data())

    init(_ executable: String, _ arguments: [String], environment: [String: String]) throws {
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = arguments
        process.environment = environment
        process.standardInput = input
        process.standardOutput = output
        process.standardError = errors
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            self?.received(handle.availableData)
        }
        errors.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            self?.errorBytes.withLock { $0.append(chunk) }
        }
        process.terminationHandler = { [weak self] _ in self?.ended() }
        try process.run()
    }

    /// Everything the process wrote to stdout so far.
    var stdout: Data { state.withLock { $0.bytes } }
    var stderr: String { errorBytes.withLock { String(decoding: $0, as: UTF8.self) } }
    var lines: [String] { state.withLock { $0.lines } }

    func send(_ line: String) {
        try? input.fileHandleForWriting.write(contentsOf: Data((line + "\n").utf8))
    }

    /// The first line, already read or still to come, that `matches`. Throws when the process
    /// ends, `limit` passes or the task is cancelled first.
    func line(
        within limit: Duration = .seconds(60), where matches: @escaping @Sendable (String) -> Bool
    ) async throws -> String {
        let id = state.withLock { state in
            defer { state.nextWaiter += 1 }
            return state.nextWaiter
        }
        let deadline = Task { [weak self] in
            try await Task.sleep(for: limit)
            self?.giveUp(id)
        }
        defer { deadline.cancel() }
        let found: String? = await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                state.withLock { state in
                    if let line = state.lines.first(where: matches) {
                        continuation.resume(returning: line)
                    } else if state.ended || state.givenUp.remove(id) != nil {
                        continuation.resume(returning: nil)
                    } else {
                        state.waiters.append(
                            Waiter(id: id, matches: matches, continuation: continuation))
                    }
                }
            }
        } onCancel: {
            giveUp(id)
        }
        guard let found else {
            throw TimedOut(
                description:
                    "no matching line; stdout: \(lines.suffix(5)) stderr: \(stderr.suffix(800))")
        }
        return found
    }

    /// Closes stdin and waits for the process to end; terminates it after `limit`.
    @discardableResult
    func finish(within limit: Duration = .seconds(30)) async -> Int32 {
        try? input.fileHandleForWriting.close()
        let timer = Task { [process] in
            try await Task.sleep(for: limit)
            if process.isRunning { process.terminate() }
        }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            let done = state.withLock { state in
                if state.ended { return true }
                state.endWaiters.append(continuation)
                return false
            }
            if done { continuation.resume() }
        }
        timer.cancel()
        return process.terminationStatus
    }

    /// Ends the process now, whatever a check did; safe to call twice.
    func stop() {
        try? input.fileHandleForWriting.close()
        if process.isRunning { process.terminate() }
    }

    private func received(_ chunk: Data) {
        let resumed: [(CheckedContinuation<String?, Never>, String)] = state.withLock { state in
            state.bytes.append(chunk)
            state.pending.append(chunk)
            var resumed: [(CheckedContinuation<String?, Never>, String)] = []
            while let newline = state.pending.firstIndex(of: 0x0A) {
                let line = String(decoding: state.pending[..<newline], as: UTF8.self)
                state.pending.removeSubrange(...newline)
                state.lines.append(line)
                state.waiters.removeAll { waiter in
                    guard waiter.matches(line) else { return false }
                    resumed.append((waiter.continuation, line))
                    return true
                }
            }
            return resumed
        }
        for (continuation, line) in resumed { continuation.resume(returning: line) }
    }

    private func ended() {
        // Lines still in the pipe arrive before the waiters give up.
        output.fileHandleForReading.readabilityHandler = nil
        received(output.fileHandleForReading.readDataToEndOfFile())
        let (waiters, endWaiters) = state.withLock { state in
            state.ended = true
            defer {
                state.waiters = []
                state.endWaiters = []
            }
            return (state.waiters, state.endWaiters)
        }
        for waiter in waiters { waiter.continuation.resume(returning: nil) }
        for waiter in endWaiters { waiter.resume() }
    }

    private func giveUp(_ id: Int) {
        let waiter: Waiter? = state.withLock { state in
            guard let index = state.waiters.firstIndex(where: { $0.id == id }) else {
                state.givenUp.insert(id)
                return nil
            }
            return state.waiters.remove(at: index)
        }
        waiter?.continuation.resume(returning: nil)
    }
}

/// A JSON line as a dictionary; nil when it is not a JSON object.
func jsonObject(_ line: String) -> [String: Any]? {
    (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any]
}
