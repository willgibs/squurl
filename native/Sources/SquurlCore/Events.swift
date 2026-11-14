import Foundation
import SquurlModels
import SquurlStore
import Synchronization

/// Sends events in commit order. Each request that wrote something (or came from an agent)
/// queues one job; a single consumer handles jobs one at a time, so events are never
/// reordered by task scheduling. A job first announces every activity the feed holds past the
/// last one announced (whoever committed it), in feed order and each with the cursor right
/// after it, then the agent's `agent.activity` event.
final class Announcer: Sendable {
    struct AgentCall: Sendable {
        var caller: API.CallerInfo
        var command: String
        var activities: [ActivityID]
        var batch: BatchID
    }

    private let jobs: AsyncStream<AgentCall?>.Continuation
    private let stream: AsyncStream<AgentCall?>
    /// The feed position announced so far (epoch and seq); nil until the first session opens.
    private let position = Mutex<FeedCursor?>(nil)

    init() {
        (stream, jobs) = AsyncStream.makeStream(of: AgentCall?.self)
    }

    /// Starts the consumer. It holds the core weakly and ends with the stream.
    func start(core: Core) {
        let stream = stream
        Task { [weak core] in
            for await job in stream {
                guard let core else { return }
                await core.announcer.flush(core)
                if let job { core.broadcastAgentActivity(job) }
            }
        }
    }

    deinit { jobs.finish() }

    /// Starts announcing from the current end of the feed (once; later calls do nothing).
    func begin(at cursor: FeedCursor) {
        position.withLock { if $0 == nil { $0 = cursor } }
    }

    /// Queues the events for one finished request.
    func requestFinished(_ agent: AgentCall?) { jobs.yield(agent) }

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
            for activity in page.activities { core.broadcastChanges(activity) }
            position.withLock { $0 = last.cursor }
            if page.activities.count < 100 { return }
        }
    }
}

extension Core {
    func broadcastChanges(_ activity: FeedActivity) {
        var entities: [API.ChangeEntity] = []
        for table in activity.tables.sorted() {
            if let entity = Entities.entity(forTable: table), !entities.contains(entity) {
                entities.append(entity)
            }
        }
        // Bookkeeping only (such as an activity's undone mark): nothing a client syncs.
        guard !entities.isEmpty else { return }
        broadcast(
            .changes(
                API.ChangesEvent(
                    at: Date(),
                    cursor: API.SyncCursor(
                        epoch: activity.cursor.epoch, seq: Int(activity.cursor.seq)),
                    entities: entities, itemIds: Array(activity.itemIDs.prefix(1000)),
                    truncated: activity.itemIDs.count > 1000, clientId: activity.client,
                    activityId: activity.activity)))
    }

    func broadcastAgentActivity(_ call: Announcer.AgentCall) {
        broadcast(
            .agentActivity(
                API.AgentActivityEvent(
                    at: Date(), clientId: call.caller.id, clientName: call.caller.name,
                    command: call.command, activityId: call.activities.last,
                    batchId: call.activities.isEmpty ? nil : call.batch)))
    }
}
