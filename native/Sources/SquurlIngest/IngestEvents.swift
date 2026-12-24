import Foundation
import SquurlModels
import Synchronization

/// Why the worker is not working.
public enum IngestPauseReason: String, Sendable, Hashable {
    case thermalPressure, lowPower
}

/// Progress, in a form the core can map onto its own events later.
public enum IngestEvent: Sendable, Hashable {
    /// Size, type and duration are now on the item.
    case metadata(ItemID)
    /// A derived file now exists and can be requested.
    case variant(ItemID, MediaVariant)
    /// Placeholder colour and palette are stored; the item is ready to show.
    case appearance(ItemID)
    /// A picture that had been read has got a better palette.
    case palette(ItemID)
    /// A PDF's pages were counted, or the last of their words read.
    case pages(ItemID)
    /// The file cannot be previewed; it is stored as is.
    case noPreview(ItemID)
    /// The file could not be read. It is kept and marked failed.
    case failed(ItemID, reason: String)
    /// A job failed and will run again.
    case retrying(ItemID, attempt: Int)
    case paused(IngestPauseReason)
    case resumed
    /// The queue ran empty.
    case idle
}

/// Counts for a progress bar.
public struct IngestStatus: Sendable, Hashable {
    public var queued: Int
    public var running: Int
    public var failed: Int
    public var pause: IngestPauseReason?
}

/// Fans events out to any number of `AsyncStream` subscribers. A slow subscriber never blocks
/// the worker: its buffer is bounded and drops the oldest events.
final class IngestEventHub: Sendable {
    private let continuations = Mutex<[UUID: AsyncStream<IngestEvent>.Continuation]>([:])
    private let observers = Mutex<[@Sendable (IngestEvent) -> Void]>([])

    /// Calls `handler` with every event, synchronously on the sending worker, before stream
    /// subscribers see it. It must be quick and must not block.
    func observe(_ handler: @escaping @Sendable (IngestEvent) -> Void) {
        observers.withLock { $0.append(handler) }
    }

    func stream() -> AsyncStream<IngestEvent> {
        let id = UUID()
        let (stream, continuation) = AsyncStream<IngestEvent>.makeStream(
            bufferingPolicy: .bufferingNewest(4096))
        continuations.withLock { $0[id] = continuation }
        continuation.onTermination = { [weak self] _ in
            _ = self?.continuations.withLock { $0.removeValue(forKey: id) }
        }
        return stream
    }

    func send(_ event: IngestEvent) {
        for observer in observers.withLock({ $0 }) { observer(event) }
        let targets = continuations.withLock { Array($0.values) }
        for continuation in targets { continuation.yield(event) }
    }

    func finish() {
        let targets = continuations.withLock { state in
            defer { state.removeAll() }
            return Array(state.values)
        }
        for continuation in targets { continuation.finish() }
    }
}
