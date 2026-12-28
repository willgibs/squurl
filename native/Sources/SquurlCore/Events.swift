import Foundation
import SquurlModels
import SquurlStore
import Synchronization

/// Sends events in commit order. Each request that wrote something (or came from an agent)
/// queues one job, as does each coalesced `media.ready`; a single consumer handles jobs one at
/// a time, so events are never reordered by task scheduling. A job first announces every
/// activity the feed holds past the last one announced (whoever committed it), in feed order
/// and each with the cursor right after it, then its own event. So a `media.ready` always
/// follows the `changes` event of the add that made its items.
final class Announcer: Sendable {
    struct AgentCall: Sendable {
        var caller: API.CallerInfo
        var command: String
        var activities: [ActivityID]
        var batch: BatchID
        /// What the newest of `activities` touched.
        var touched: API.ActivityTouched?
    }

    enum Job: Sendable {
        case request(AgentCall?)
        case media(API.MediaReadyEvent)
        case analysis(API.AnalysisReadyEvent)
        /// For agents alone: the others have heard it.
        case agents(API.Event, Core.Hearers)
        /// Resumed once every job queued before it has been sent.
        case barrier(CheckedContinuation<Void, Never>)
    }

    private let jobs: AsyncStream<Job>.Continuation
    private let stream: AsyncStream<Job>
    /// The feed position announced so far (epoch and seq); nil until the first session opens.
    private let position = Mutex<FeedCursor?>(nil)

    init() {
        (stream, jobs) = AsyncStream.makeStream(of: Job.self)
    }

    /// Starts the consumer. It holds the core weakly and ends with the stream.
    func start(core: Core) {
        let stream = stream
        Task { [weak core] in
            for await job in stream {
                guard let core else {
                    if case .barrier(let waiter) = job { waiter.resume() }
                    continue
                }
                await core.announcer.flush(core)
                switch job {
                case .request(let agent):
                    if let agent { await core.broadcastAgentActivity(agent) }
                case .media(let event):
                    await core.tell(.mediaReady(event))
                case .analysis(let event):
                    await core.tell(.analysisReady(event))
                case .agents(let event, let hearers):
                    await core.tellAgents(event, hearers)
                case .barrier(let waiter):
                    waiter.resume()
                }
            }
        }
    }

    deinit { jobs.finish() }

    /// Starts announcing from the current end of the feed (once; later calls do nothing).
    func begin(at cursor: FeedCursor) {
        position.withLock { if $0 == nil { $0 = cursor } }
    }

    /// Queues the events for one finished request.
    func requestFinished(_ agent: AgentCall?) { jobs.yield(.request(agent)) }

    /// Queues a `media.ready` event, sent after the changes committed before it.
    func mediaReady(_ event: API.MediaReadyEvent) { jobs.yield(.media(event)) }

    /// Queues an `analysis.ready` event, sent after the changes committed before it.
    func analysisReady(_ event: API.AnalysisReadyEvent) { jobs.yield(.analysis(event)) }

    /// Queues an event that only agents have still to hear.
    func agentsHear(_ event: API.Event, _ hearers: Core.Hearers) {
        jobs.yield(.agents(event, hearers))
    }

    /// Waits until every job queued so far has been sent.
    func drain() async {
        await withCheckedContinuation { (waiter: CheckedContinuation<Void, Never>) in
            if case .terminated = jobs.yield(.barrier(waiter)) { waiter.resume() }
        }
    }

    func finish() { jobs.finish() }

    private func flush(_ core: Core) async {
        while let from = position.withLock({ $0 }) {
            let page: (epoch: String, activities: [FeedActivity])
            do {
                page = try await core.store.feedActivities(after: from.seq, limit: 100)
            } catch {
                core.log("reading the change feed for events failed: \(error)")
                return
            }
            if page.epoch != from.epoch {
                // Restored: old cursors expire, so start again from the new end.
                if let end = try? await core.store.feedCursor() {
                    position.withLock { $0 = end }
                }
                return
            }
            guard let last = page.activities.last else { return }
            for activity in page.activities {
                await core.broadcastChanges(activity)
                if activity.tables.contains("boards") { await core.broadcastBoards(activity) }
            }
            position.withLock { $0 = last.cursor }
            if page.activities.count < 100 { return }
        }
    }
}

/// When a command that commits in parts tells what it has done so far, while it runs.
final class AsItGoes: Sendable {
    /// One that is done sooner tells it once, at its end, as every command does.
    static let first = Duration.milliseconds(500)
    /// Each time, whoever shows the library reads again what the change touches.
    static let gap = Duration.seconds(1)

    private let next: Mutex<ContinuousClock.Instant>

    init(from start: ContinuousClock.Instant = .now) { next = Mutex(start + Self.first) }

    /// Whether it is time, asked after each part.
    func isDue(at now: ContinuousClock.Instant = .now) -> Bool {
        next.withLock { next in
            guard now >= next else { return false }
            next = now + Self.gap
            return true
        }
    }
}

extension Core {
    /// For a command that commits in parts, to call after each: what is gone or changed by then
    /// is announced when it is time (`AsItGoes`).
    func tellAsItGoes() -> @Sendable () -> Void {
        let turns = AsItGoes()
        return { [announcer] in
            if turns.isDue() { announcer.requestFinished(nil) }
        }
    }

    func broadcastChanges(_ activity: FeedActivity) async {
        var entities: [API.ChangeEntity] = []
        for table in activity.tables.sorted() {
            if let entity = Entities.told(ofTable: table), !entities.contains(entity) {
                entities.append(entity)
            }
        }
        // Bookkeeping only (such as an activity's undone mark): nothing a client syncs.
        guard !entities.isEmpty else { return }
        await tell(
            .changes(
                API.ChangesEvent(
                    at: Date(),
                    cursor: API.SyncCursor(
                        epoch: activity.cursor.epoch, seq: Int(activity.cursor.seq)),
                    entities: entities, itemIds: Array(activity.itemIDs.prefix(1000)),
                    truncated: activity.itemIDs.count > 1000, clientId: activity.client,
                    activityId: activity.activity)))
    }

    /// One `board.changed` for each board an activity changed, as the board stood right after it.
    func broadcastBoards(_ activity: FeedActivity) async {
        var changes = store.takeBoardChanges(of: activity.activity, upTo: activity.cursor.seq)
        if changes == nil {
            do { changes = try await store.boardsTouched(by: activity.activity) } catch {
                log("reading boards for events failed: \(error)")
            }
        }
        for change in changes ?? [] {
            await tell(
                .boardChanged(
                    API.BoardChangedEvent(
                        at: Date(), boardId: change.id, board: change.board, rev: Int(change.rev),
                        previousRev: Int(change.previousRev), clientId: activity.client,
                        activityId: activity.activity, nodes: change.nodes,
                        removedIds: change.removed, items: change.items,
                        truncated: change.truncated)),
                to: .app)
        }
    }

    func broadcastAgentActivity(_ call: Announcer.AgentCall) async {
        await tell(
            .agentActivity(
                API.AgentActivityEvent(
                    at: Date(), clientId: call.caller.id, clientName: call.caller.name,
                    clientKind: call.caller.kind, command: call.command,
                    activityId: call.activities.last,
                    batchId: call.activities.isEmpty ? nil : call.batch, touched: call.touched)))
    }
}
