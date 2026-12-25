import Darwin
import SquurlModels
import SquurlStore
import Synchronization

/// The decodes that are at work on what one item holds. One cannot be stopped: given up on, it keeps
/// its thread until it comes back, and until then no other is begun on the same file.
///
/// It also tells whose fault it is when there was no answer in time. A decode may have so much of a
/// processor (`most`); one that had it is the file's fault, and one that had less was kept from its
/// work by a Mac with too much to do, however long that took.
final class Decodes: Sendable {
    private struct State {
        /// The threads at work, with the processor time each had had when it began.
        var threads: [thread_act_t: Duration] = [:]
        /// The work of AVFoundation's, which has no thread of ours.
        var others = 0
    }
    private let state = Mutex(State())
    private let most: Duration
    /// Called on the thread of each decode before it begins. Tests hold it back there.
    private let begins: (@Sendable () -> Void)?

    init(most: Duration, begins: (@Sendable () -> Void)? = nil) {
        (self.most, self.begins) = (most, begins)
    }

    var isOut: Bool { state.withLock { !$0.threads.isEmpty || $0.others > 0 } }

    /// Whether one that is out has had all the processor time a decode may have.
    var isSpent: Bool {
        state.withLock { state in
            // A thread in here is at work, so its port is still its own.
            state.threads.contains { Self.processorTime($0.key) - $0.value >= most }
        }
    }

    func doing<T>(_ work: () throws -> T) rethrows -> T {
        let thread = pthread_mach_thread_np(pthread_self())
        state.withLock { $0.threads[thread] = Self.processorTime(thread) }
        defer { state.withLock { $0.threads[thread] = nil } }
        begins?()
        return try work()
    }

    func waiting<T>(_ work: () async throws -> T) async rethrows -> T {
        state.withLock { $0.others += 1 }
        defer { state.withLock { $0.others -= 1 } }
        return try await work()
    }

    /// Why there was no answer in time.
    func verdict(_ otherwise: IngestError) -> IngestError {
        isSpent ? .unreadable("it keeps its decoder without end") : otherwise
    }

    private static func processorTime(_ thread: thread_act_t) -> Duration {
        var info = thread_basic_info()
        var count = mach_msg_type_number_t(
            MemoryLayout<thread_basic_info>.size / MemoryLayout<integer_t>.size)
        let got = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                thread_info(thread, thread_flavor_t(THREAD_BASIC_INFO), $0, &count)
            }
        }
        guard got == KERN_SUCCESS else { return .zero }
        return .seconds(Int64(info.user_time.seconds) + Int64(info.system_time.seconds))
            + .microseconds(
                Int64(info.user_time.microseconds) + Int64(info.system_time.microseconds))
    }
}

/// The `Decodes` of every item that has some.
final class DecodeBook: Sendable {
    /// What an item holds: another file, or other content in its place, is not to wait for the
    /// decode of the one before.
    private struct Content: Hashable {
        var id: ItemID
        var path: String?
        var turn: Int
    }
    private let all = Mutex<[Content: Decodes]>([:])
    private let most: Duration
    private let begins: (@Sendable (ItemID) -> Void)?

    init(most: Duration, begins: (@Sendable (ItemID) -> Void)? = nil) {
        (self.most, self.begins) = (most, begins)
    }

    func of(_ id: ItemID, _ target: IngestTarget) -> Decodes {
        let content = Content(id: id, path: target.originalPath, turn: target.turn)
        return all.withLock { all in
            all = all.filter { $0.value.isOut }
            if let known = all[content] { return known }
            var hold: (@Sendable () -> Void)?
            if let begins { hold = { begins(id) } }
            let new = Decodes(most: most, begins: hold)
            all[content] = new
            return new
        }
    }
}
