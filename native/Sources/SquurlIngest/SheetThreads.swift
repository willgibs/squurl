import Foundation
import Synchronization

/// The threads that work for contact sheets has out. A decode cannot be stopped: one that does not come
/// back keeps its thread for as long as it takes, and macOS gives a process only so many. With all of
/// them gone nothing that is being saved gets one either, so an agent that asks again and again must
/// not be able to use them up: what is still held past its time is not begun a second time, and once
/// a few are held no sheet begins anything more until one comes back.
final class SheetThreads: Sendable {
    static let shared = SheetThreads()
    /// So many held past their time, by all sheets together, and no more is begun: so many previews, and
    /// so many drawings, which go on while previews do not.
    static let lostMax = 8

    /// So long one may be out before it is taken for one that never comes back: on a busy Mac most do.
    private let patience: Duration

    init(patience: Duration = .seconds(60)) { self.patience = patience }

    enum Refusal: Error {
        /// This very file still holds a thread from before, and will for good.
        case stillHeld
        /// It holds one, and may yet come back.
        case heldForNow
        case tooManyLost
    }

    private struct Held {
        var file: URL?
        var until: ContinuousClock.Instant
    }
    private let held = Mutex<[UUID: Held]>([:])

    /// Does blocking work on a thread of its own and gives it up after `limit`. `file`: the preview it
    /// reads; nil when it draws.
    func run<T: Sendable>(
        _ file: URL?, limit: Duration, _ body: @escaping @Sendable () throws -> T
    ) async throws -> T {
        let now = ContinuousClock.now
        let until = now + limit
        let lost = held.withLock { $0.values.filter { $0.until < now } }
        if let file, let since = lost.filter({ $0.file == file }).map(\.until).min() {
            throw now - since > patience ? Refusal.stillHeld : Refusal.heldForNow
        }
        guard lost.count(where: { ($0.file == nil) == (file == nil) }) < Self.lostMax
        else { throw Refusal.tooManyLost }
        return try await IngestExecutor.run(limit: limit, qos: .userInitiated) { [self] in
            // Written down once it has its thread: what waits for one holds none.
            let ticket = UUID()
            held.withLock { $0[ticket] = Held(file: file, until: until) }
            defer { held.withLock { $0[ticket] = nil } }
            return try body()
        }
    }

    /// How many are held past their time.
    var lost: Int {
        let now = ContinuousClock.now
        return held.withLock { $0.values.count { $0.until < now } }
    }
}
