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
        /// The steps that hold it, whether one of their decodes is at work or not yet.
        var steps = 0

        var isOut: Bool { !threads.isEmpty || others > 0 }
    }
    private let state = Mutex(State())
    private let most: Duration
    /// Called on the thread of each decode before it begins. Tests hold it back there.
    private let begins: (@Sendable () -> Void)?

    init(most: Duration, begins: (@Sendable () -> Void)? = nil) {
        (self.most, self.begins) = (most, begins)
    }

    var isOut: Bool { state.withLock { $0.isOut } }

    /// Whether nobody would miss it.
    fileprivate var isDone: Bool { state.withLock { $0.steps == 0 && !$0.isOut } }

    fileprivate func enter() { state.withLock { $0.steps += 1 } }

    /// The step that got it from `DecodeBook.of` has come to its end.
    func leave() { state.withLock { $0.steps -= 1 } }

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

    /// Whether the Mac has time: whether a thread that decodes, in the background, gets a processor for at
    /// least half of the time it wants one. It wants a tenth of a second.
    static func macHasTime() async -> Bool {
        let (wanted, from) = (Duration.milliseconds(100), ContinuousClock.now)
        let had: Void? = try? await IngestExecutor.run(limit: .seconds(2)) {
            let thread = pthread_mach_thread_np(pthread_self())
            let before = processorTime(thread)
            while processorTime(thread) - before < wanted {}
        }
        return had != nil && .now - from <= wanted * 2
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

    /// For one step, which says when it is through (`Decodes.leave`): between two of its decodes, or
    /// before the first has got its thread, nothing else tells that there will be one to know of.
    func of(_ id: ItemID, _ target: IngestTarget) -> Decodes {
        let content = Content(id: id, path: target.originalPath, turn: target.turn)
        return all.withLock { all in
            all = all.filter { !$0.value.isDone }
            var hold: (@Sendable () -> Void)?
            if let begins { hold = { begins(id) } }
            let decodes = all[content] ?? Decodes(most: most, begins: hold)
            decodes.enter()
            all[content] = decodes
            return decodes
        }
    }

    /// Whether a decode of what the item held at `turn` is out.
    func isOut(_ id: ItemID, _ turn: Int) -> Bool {
        all.withLock { all in
            all.contains { $0.key.id == id && $0.key.turn == turn && $0.value.isOut }
        }
    }
}
