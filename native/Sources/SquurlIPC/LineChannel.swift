import Darwin
import Dispatch
import Foundation
import Synchronization

/// One connected socket carrying NDJSON both ways: a reader the owner pulls frames from (on its
/// own thread) and a writer thread that drains an outbox, writing each line whole. Server and
/// client connections both use it.
///
/// Back-pressure: the outbox counts bytes not yet written; producers wait while it is above the
/// high-water mark, so a peer that stops reading stops the producers instead of growing memory.
///
/// The descriptor is closed only after both the reader and the writer are done with it, so a
/// late call can never hit a reused descriptor.
final class LineChannel: @unchecked Sendable {
    enum ReadResult: Equatable {
        case frame(LineFramer.Frame)
        /// The peer closed, the socket failed or the channel was shut down.
        case end
        /// No complete frame within the time asked for.
        case timeout
    }

    struct Limits: Sendable {
        var highWaterBytes: Int
        var lowWaterBytes: Int
    }

    let fd: Int32
    private let condition = NSCondition()
    // Everything below is guarded by `condition`.
    private var queue: [Data] = []
    private var queueHead = 0
    /// Bytes queued or being written.
    private var pendingBytes = 0
    private var maxPendingBytes = 0
    private var accepting = true
    /// The writer drains the queue, then stops.
    private var finishing = false
    /// The writer stops at once; queued lines are dropped.
    private var aborted = false
    private var writerDone = false
    private var capacityWaiters: [CheckedContinuation<Void, Never>] = []
    private var users = 2  // the reader's owner and the writer thread
    private var onWriterDone: [@Sendable () -> Void] = []
    private let limits: Limits
    /// Bytes handed to the kernel so far; the stall watchdog compares it between two looks.
    private let written = Atomic<Int>(0)
    // The reader side: touched only by the one thread that reads.
    private var framer: LineFramer
    private var readBuffer = [UInt8](repeating: 0, count: 64 * 1024)

    init(fd: Int32, framer: LineFramer, limits: Limits) {
        self.fd = fd
        self.framer = framer
        self.limits = limits
        // Non-blocking, and every wait is a bounded `poll` (see `recheckMilliseconds`).
        let flags = fcntl(fd, F_GETFL)
        if flags >= 0 { _ = fcntl(fd, F_SETFL, flags | O_NONBLOCK) }
        let thread = Thread { [self] in self.writeLoop() }
        thread.name = "squurl.socket.writer"
        thread.start()
    }

    // MARK: Reading (one thread only)

    func setReadLimits(maxLine: Int, hardCap: Int) {
        framer.maxLine = maxLine
        framer.hardCap = max(hardCap, maxLine)
    }

    var hasPartialLine: Bool { framer.hasPartialLine }

    /// The longest a reader or writer sleeps before looking at the socket again. macOS can
    /// lose the wake-up of a thread blocked on an AF_UNIX socket when the peer shuts down its
    /// write side (measured on macOS 26.5: a reader blocked in `read` slept through the end of
    /// file for good), so no wait on the socket is unbounded; the next look sees the state.
    static let recheckMilliseconds: Int32 = 1000

    /// The next frame. `deadline` (uptime nanoseconds) bounds the wait; nil waits for ever.
    func read(until deadline: UInt64? = nil) -> ReadResult {
        while true {
            if let frame = framer.next() { return .frame(frame) }
            var wait = Self.recheckMilliseconds
            if let deadline {
                let now = clock_gettime_nsec_np(CLOCK_UPTIME_RAW)
                guard now < deadline else { return .timeout }
                wait = Int32(min((deadline - now) / 1_000_000 + 1, UInt64(wait)))
            }
            let count = readBuffer.withUnsafeMutableBytes {
                Darwin.read(fd, $0.baseAddress!, $0.count)
            }
            if count > 0 {
                readBuffer.withUnsafeBytes {
                    framer.append(UnsafeRawBufferPointer(rebasing: $0[..<count]))
                }
                continue
            }
            if count == 0 { return .end }
            switch errno {
            case EINTR: continue
            case EAGAIN: _ = Posix.waitReadable(fd, milliseconds: wait)
            default: return .end
            }
        }
    }

    /// The reading owner is done with the descriptor.
    func readerFinished() { release() }

    /// Blocks the reading thread while the outbox is over the high-water mark.
    func waitForCapacity() {
        condition.lock()
        defer { condition.unlock() }
        guard pendingBytes > limits.highWaterBytes else { return }
        while pendingBytes > limits.lowWaterBytes && accepting && !aborted { condition.wait() }
    }

    // MARK: Writing (any thread)

    /// Queues one line (without its newline; one is added). Raw newlines in a JSON text can only
    /// be whitespace between tokens, so they become spaces and the line stays one line. False
    /// when the channel no longer accepts lines.
    @discardableResult
    func send(_ line: Data) -> Bool {
        var bytes = line
        if bytes.contains(0x0A) {
            bytes = Data(bytes.map { $0 == 0x0A ? 0x20 : $0 })
        }
        bytes.append(0x0A)
        condition.lock()
        defer { condition.unlock() }
        guard accepting else { return false }
        queue.append(bytes)
        pendingBytes += bytes.count
        maxPendingBytes = max(maxPendingBytes, pendingBytes)
        condition.broadcast()
        return true
    }

    /// Waits (asynchronously) while the outbox is over the high-water mark. Returns false once
    /// the channel no longer accepts lines.
    func waitForCapacity() async -> Bool {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            condition.lock()
            if pendingBytes > limits.highWaterBytes && accepting {
                capacityWaiters.append(continuation)
                condition.unlock()
            } else {
                condition.unlock()
                continuation.resume()
            }
        }
        return condition.withLock { accepting }
    }

    /// Queues `last` (if any), refuses further lines, writes what is queued, then shuts the
    /// socket down.
    func finish(with last: Data? = nil) {
        if let last { send(last) }
        condition.lock()
        accepting = false
        finishing = true
        let waiters = takeWaiters()
        condition.broadcast()
        condition.unlock()
        for waiter in waiters { waiter.resume() }
    }

    /// Drops what is queued and shuts the socket down now.
    func abort() {
        condition.lock()
        accepting = false
        aborted = true
        queue.removeAll()
        queueHead = 0
        let waiters = takeWaiters()
        // Until the writer stops it holds the descriptor open, so this cannot hit a reused one.
        if !writerDone { Posix.shutdownBoth(fd) }
        condition.broadcast()
        condition.unlock()
        for waiter in waiters { waiter.resume() }
    }

    /// Runs `body` once the writer has stopped (at once if it already has).
    func whenWriterDone(_ body: @escaping @Sendable () -> Void) {
        condition.lock()
        if writerDone {
            condition.unlock()
            body()
        } else {
            onWriterDone.append(body)
            condition.unlock()
        }
    }

    /// The most bytes ever queued at once (tests check back-pressure with it).
    var peakPendingBytes: Int {
        condition.lock()
        defer { condition.unlock() }
        return maxPendingBytes
    }

    var isWriterDone: Bool { condition.withLock { writerDone } }

    var isAccepting: Bool {
        condition.lock()
        defer { condition.unlock() }
        return accepting
    }

    // MARK: Internals

    private func takeWaiters() -> [CheckedContinuation<Void, Never>] {
        defer { capacityWaiters.removeAll() }
        return capacityWaiters
    }

    private func writeLoop() {
        var failed = false
        while !failed, let line = nextLine() {
            failed = !writeWhole(line)
            condition.lock()
            pendingBytes -= line.count
            var waiters: [CheckedContinuation<Void, Never>] = []
            if pendingBytes <= limits.lowWaterBytes {
                waiters = takeWaiters()
                condition.broadcast()
            }
            if failed {
                accepting = false
                aborted = true
                queue.removeAll()
                queueHead = 0
                waiters += takeWaiters()
                condition.broadcast()
            }
            condition.unlock()
            for waiter in waiters { waiter.resume() }
        }
        // Wakes a reader blocked on this socket; the peer sees end of file after our last line.
        // After a failed write only the write side is shut: `SHUT_RD` discards what the peer
        // already sent (`sorflush`), such as its `bye`, and the reader still needs it.
        if failed { shutdown(fd, SHUT_WR) } else { Posix.shutdownBoth(fd) }
        condition.lock()
        writerDone = true
        let callbacks = onWriterDone
        onWriterDone.removeAll()
        let waiters = takeWaiters()
        condition.broadcast()
        condition.unlock()
        for waiter in waiters { waiter.resume() }
        for callback in callbacks { callback() }
        release()
    }

    /// Writes one line, counting progress as it goes. False when the socket failed.
    private func writeWhole(_ line: Data) -> Bool {
        line.withUnsafeBytes { raw -> Bool in
            var offset = 0
            while offset < raw.count {
                // In pieces, so a slow reader's progress shows between two watchdog looks.
                let piece = min(raw.count - offset, 64 * 1024)
                let count = Darwin.write(fd, raw.baseAddress! + offset, piece)
                if count < 0 {
                    switch errno {
                    case EINTR: continue
                    case EAGAIN:
                        Posix.waitWritable(fd, milliseconds: Self.recheckMilliseconds)
                        continue
                    default: return false
                    }
                }
                offset += count
                written.add(count, ordering: .relaxed)
            }
            return true
        }
    }

    /// Drops the connection once the writer has had lines to write and made no progress for a
    /// whole `period`: a peer that stopped reading cannot hold a closing connection open. A
    /// slow reader that keeps reading is never cut off.
    func abortWhenStalled(period: Duration) {
        let parts = period.components
        let seconds = Double(parts.seconds) + Double(parts.attoseconds) / 1e18
        // Stalled: lines were waiting at the last look and still are, and no byte moved.
        @Sendable func look(written last: Int, waiting before: Bool) {
            DispatchQueue.global().asyncAfter(deadline: .now() + seconds) { [self] in
                let (done, waiting) = condition.withLock { (writerDone, pendingBytes > 0) }
                if done { return }
                let now = written.load(ordering: .relaxed)
                if before && waiting && now == last {
                    abort()
                } else {
                    look(written: now, waiting: waiting)
                }
            }
        }
        let waiting = condition.withLock { pendingBytes > 0 }
        look(written: written.load(ordering: .relaxed), waiting: waiting)
    }

    private func nextLine() -> Data? {
        condition.lock()
        defer { condition.unlock() }
        while true {
            if aborted { return nil }
            if queueHead < queue.count {
                let line = queue[queueHead]
                queue[queueHead] = Data()
                queueHead += 1
                if queueHead > 64 && queueHead * 2 > queue.count {
                    queue.removeFirst(queueHead)
                    queueHead = 0
                }
                return line
            }
            if finishing { return nil }
            condition.wait()
        }
    }

    private func release() {
        condition.lock()
        users -= 1
        let last = users == 0
        condition.unlock()
        if last { close(fd) }
    }
}
