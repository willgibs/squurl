import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// The API's media variants on ingest's files. `thumbnail` is at most 512 px on the long edge
/// and `large` at most 1568 px (`MediaVariant` in the contract); ingest's 256 and 1536 px
/// thumbnails are the largest that fit.
enum MediaVariants {
    static func ingest(_ variant: API.MediaVariant) -> MediaVariant {
        switch variant {
        case .thumbnail: .thumb256
        case .large: .thumb1536
        case .original: .original
        }
    }

    static func api(_ variant: MediaVariant) -> API.MediaVariant? {
        switch variant {
        case .thumb256: .thumbnail
        case .thumb1536: .large
        case .original: .original
        case .thumb768, .poster: nil
        }
    }

    static func mime(ofDerived url: URL) -> String {
        switch url.pathExtension.lowercased() {
        case "heic": "image/heic"
        case "png": "image/png"
        default: "image/jpeg"
        }
    }
}

extension Handlers {
    /// Describes one variant per item. Paths go only to agent and cli sessions, host-side
    /// programs that read the file themselves (the MCP shim, the CLI); every path comes from
    /// `MediaLocator`, so it is a regular file inside the library package with links resolved.
    static func itemsMedia(_ call: Call, _ params: API.ItemsMediaParams) async throws
        -> API.ItemsMediaResult
    {
        let locator = MediaLocator(store: call.store)
        let withPath = call.caller.kind == .agent || call.caller.kind == .cli
        let records = Dictionary(
            try await call.store.items(params.ids).map { ($0.id, $0) },
            uniquingKeysWith: { first, _ in first })
        let wanted = MediaVariants.ingest(params.variant)
        var media: [API.MediaFile] = []
        var missing: [ItemID] = []
        var pending: [ItemID] = []
        for id in params.ids {
            guard let record = records[id], let target = try await call.store.ingestTarget(id),
                target.originalURL != nil
            else {
                missing.append(id)
                continue
            }
            guard let url = await locator.locate(id, wanted) else {
                // Not made yet: the first thumbnail comes with `pending`, the large one after
                // `ready`. Nothing will come for a file with no preview or one that failed.
                let coming =
                    wanted != .original
                    && (target.state == .pending || (target.state == .ready && wanted != .thumb256))
                if coming { pending.append(id) } else { missing.append(id) }
                continue
            }
            let size =
                (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?
                .intValue ?? 0
            let width: Int
            let height: Int
            let mime: String
            if wanted == .original {
                (width, height) = (record.width, record.height)
                mime = record.mimeType ?? "application/octet-stream"
            } else {
                let measured = await call.core.measure(url)
                (width, height) = (measured?.width ?? 0, measured?.height ?? 0)
                mime = MediaVariants.mime(ofDerived: url)
            }
            media.append(
                API.MediaFile(
                    id: id, variant: params.variant, path: withPath ? url.path : nil, mime: mime,
                    width: max(0, width), height: max(0, height), byteSize: max(0, size)))
        }
        return API.ItemsMediaResult(media: media, missing: missing, pending: pending)
    }
}

/// Turns ingest's events into `media.ready`: item ids whose derived media (thumbnails, colour,
/// pixel size) became available and the variants among them, coalesced until the worker goes
/// idle or pauses, 1000 items gather, or 250 ms have passed when the next event comes. Ingest
/// sends its events only after the job's files are written and its rows committed, so an item
/// is never named before its media is there. Fed synchronously by `IngestWorker.observe`, so
/// nothing is buffered or dropped, and `Core.stop()` sends what is left. Events are hints;
/// clients refetch on reconnect.
final class MediaAnnouncer: Sendable {
    private struct Gathered {
        var ids: [ItemID] = []
        var seen = Set<ItemID>()
        var variants = Set<API.MediaVariant>()
        var since: ContinuousClock.Instant?

        mutating func take() -> API.MediaReadyEvent? {
            defer { self = Gathered() }
            guard !ids.isEmpty else { return nil }
            return API.MediaReadyEvent(
                at: Date(), itemIds: Array(ids.prefix(1000)), truncated: ids.count > 1000,
                variants: API.MediaVariant.allCases.filter(variants.contains))
        }
    }

    private let gathered = Mutex(Gathered())

    /// Notes one ingest event; returns an event to send when it is time to.
    func note(_ event: IngestEvent) -> API.MediaReadyEvent? {
        gathered.withLock { g in
            func add(_ id: ItemID) {
                if g.seen.insert(id).inserted { g.ids.append(id) }
                if g.since == nil { g.since = .now }
            }
            switch event {
            case .variant(let id, let variant):
                add(id)
                if let api = MediaVariants.api(variant) { g.variants.insert(api) }
            case .metadata(let id), .appearance(let id):
                add(id)
            case .idle, .paused:
                return g.take()
            default:
                break
            }
            if let since = g.since,
                g.ids.count >= 1000 || ContinuousClock.now - since > .milliseconds(250)
            {
                return g.take()
            }
            return nil
        }
    }

    /// Saves whose original an add put back: gathered with the rest and sent now, since no
    /// ingest event may follow to send them.
    func restored(_ ids: [ItemID]) -> API.MediaReadyEvent? {
        gathered.withLock { g in
            guard !ids.isEmpty else { return nil }
            for id in ids where g.seen.insert(id).inserted { g.ids.append(id) }
            g.variants.insert(.original)
            return g.take()
        }
    }

    /// Saves whose original left the library folder outside Squurl (`OriginalsWatcher`), sent
    /// now: what had gathered first, then these alone, with no variant. Clients that show the
    /// file ask `items.media` again and find it missing. Kept apart because an event that also
    /// lists previews made reads as previews only, and clients then ask about none of these.
    func left(_ ids: [ItemID]) -> [API.MediaReadyEvent] {
        gathered.withLock { g in
            guard !ids.isEmpty else { return [] }
            var events = g.take().map { [$0] } ?? []
            var seen = Set<ItemID>()
            for id in ids where seen.insert(id).inserted { g.ids.append(id) }
            if let event = g.take() { events.append(event) }
            return events
        }
    }

    /// Whatever has gathered, now (when the worker stops).
    func flush() -> API.MediaReadyEvent? { gathered.withLock { $0.take() } }
}
