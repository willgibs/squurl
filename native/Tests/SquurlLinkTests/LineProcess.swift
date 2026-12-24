import Foundation
import Synchronization
import Testing

/// A child process spoken to one line at a time over its stdin and stdout, as an MCP client or
/// the app speaks to `squurl`. Every byte of stdout is kept, so a test can check the stream
/// whole; a test waits for a line, never for a length of time (the deadline only ends a wait
/// that would otherwise hang).
///
/// Partial lines wait for their newline; stderr is drained as it comes (its tail is kept for
/// messages), so a chatty child never blocks on a full pipe; writing to a child that has died
/// is a no-op, not a SIGPIPE that would end the test runner.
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
        /// stdout reached its end: no line can come any more.
        var closed = false
        /// stderr did too: its last words can arrive after the process has exited.
        var errorsClosed = false
        var ended: Bool { exited && closed && errorsClosed }
        var exited = false
        var endWaiters: [CheckedContinuation<Void, Never>] = []
    }

    /// The most stderr kept for messages.
    private static let stderrTail = 64 * 1024

    private let process = Process()
    private let input = Pipe()
    private let output = Pipe()
    private let errors = Pipe()
    private let state = Mutex(State())
    private let errorBytes = Mutex(Data())

    init(
        _ executable: String, _ arguments: [String], environment: [String: String],
        folder: String? = nil
    ) throws {
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = arguments
        process.environment = environment
        if let folder { process.currentDirectoryURL = URL(fileURLWithPath: folder) }
        process.standardInput = input
        process.standardOutput = output
        process.standardError = errors
        _ = fcntl(input.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1)
        // The handlers run one at a time per handle, in order; an empty chunk is the end.
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            if chunk.isEmpty { handle.readabilityHandler = nil }
            self?.received(chunk)
        }
        errors.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            if chunk.isEmpty { handle.readabilityHandler = nil }
            self?.errorBytes.withLock {
                $0.append(chunk)
                if $0.count > Self.stderrTail { $0.removeFirst($0.count - Self.stderrTail) }
            }
            if chunk.isEmpty { self?.update { $0.errorsClosed = true } }
        }
        process.terminationHandler = { [weak self] _ in
            self?.update { $0.exited = true }
        }
        try process.run()
    }

    /// The programs it has started that still run.
    var children: [pid_t] {
        var all = [pid_t](repeating: 0, count: 64)
        let count = proc_listchildpids(
            process.processIdentifier, &all, Int32(all.count * MemoryLayout<pid_t>.stride))
        return Array(all.prefix(Int(max(0, count))))
    }

    /// Everything the process wrote to stdout so far.
    var stdout: Data { state.withLock { $0.bytes } }
    var stderr: String { errorBytes.withLock { String(decoding: $0, as: UTF8.self) } }
    var lines: [String] { state.withLock { $0.lines } }

    /// The memory the kernel counts against the process, as Activity Monitor shows it, in MB; 0 when
    /// it cannot be read.
    var megabytes: Int {
        var info = rusage_info_v4()
        let status = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
                proc_pid_rusage(process.processIdentifier, RUSAGE_INFO_V4, $0)
            }
        }
        return status == 0 ? Int(info.ri_phys_footprint >> 20) : 0
    }

    func send(_ line: String) {
        try? input.fileHandleForWriting.write(contentsOf: Data((line + "\n").utf8))
    }

    /// The first line, already read or still to come, that `matches`. Throws when stdout ends,
    /// `limit` passes or the task is cancelled first.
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
                    } else if state.closed || state.givenUp.remove(id) != nil {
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
            let closed = state.withLock { $0.closed }
            throw TimedOut(
                description:
                    "no matching line (\(closed ? "stdout ended" : "no answer within \(limit)")); stdout: \(lines.suffix(5)) stderr: \(stderr.suffix(800))"
            )
        }
        return found
    }

    /// Closes stdin and waits until the process has exited and its output is read to the end;
    /// terminates it after `limit`, and kills it if that is not enough. The exit status.
    @discardableResult
    func finish(within limit: Duration = .seconds(30)) async -> Int32 {
        try? input.fileHandleForWriting.close()
        let timer = Task { [weak self, process] in
            try await Task.sleep(for: limit)
            if process.isRunning { process.terminate() }
            try await Task.sleep(for: .seconds(5))
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
            // A grandchild holding stdout open must not keep this wait alive either.
            try await Task.sleep(for: .seconds(5))
            if self?.state.withLock({ $0.closed }) == false { self?.received(Data()) }
            self?.update { $0.errorsClosed = true }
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
        if process.isRunning { kill(process.processIdentifier, SIGKILL) }
    }

    private func received(_ chunk: Data) {
        let resumed: [(CheckedContinuation<String?, Never>, String?)] = state.withLock { state in
            var resumed: [(CheckedContinuation<String?, Never>, String?)] = []
            state.bytes.append(chunk)
            state.pending.append(chunk)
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
            if chunk.isEmpty {
                // The end: a last line with no newline is still a line; then nobody waits.
                if !state.pending.isEmpty {
                    let line = String(decoding: state.pending, as: UTF8.self)
                    state.pending = Data()
                    state.lines.append(line)
                    state.waiters.removeAll { waiter in
                        guard waiter.matches(line) else { return false }
                        resumed.append((waiter.continuation, line))
                        return true
                    }
                }
                state.closed = true
                resumed += state.waiters.map { ($0.continuation, nil) }
                state.waiters = []
            }
            return resumed
        }
        for (continuation, line) in resumed { continuation.resume(returning: line) }
        if chunk.isEmpty { update { _ in } }
    }

    /// Changes the state, then wakes `finish` once the process has exited and its output ended.
    private func update(_ change: (inout State) -> Void) {
        let endWaiters: [CheckedContinuation<Void, Never>] = state.withLock { state in
            change(&state)
            guard state.ended else { return [] }
            defer { state.endWaiters = [] }
            return state.endWaiters
        }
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
