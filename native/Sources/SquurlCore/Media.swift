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

    /// How large a preview is by what is known of the item, for one that was not measured in time.
    static func size(_ variant: MediaVariant, of record: ItemRecord) -> (width: Int, height: Int) {
        let (width, height) = (Double(record.width), Double(record.height))
        let edge: Double = variant == .thumb256 ? 256 : 1536
        guard width > 0, height > 0 else { return (0, 0) }
        let scale = edge / max(width, height)
        let used = SquurlIngest.isDrawn(mime: record.mimeType) ? scale : min(1, scale)
        return (max(1, Int((width * used).rounded())), max(1, Int((height * used).rounded())))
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
        // Before the files are looked for (`pictureVersions`).
        let versions = try await call.store.pictureVersions(of: params.ids)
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
                let known = MediaVariants.size(wanted, of: record)
                (width, height) =
                    await call.core.measure(url).map { ($0.width, $0.height) } ?? known
                mime = MediaVariants.mime(ofDerived: url)
            }
            let version: String?
            if wanted == .original {
                version = versions[id]?.ofOriginal
            } else {
                let hasLarge = await locator.locate(id, .thumb1536) != nil
                version = versions[id]?.text(hasLarge: hasLarge)
            }
            media.append(
                API.MediaFile(
                    id: id, variant: params.variant, path: withPath ? url.path : nil, mime: mime,
                    width: max(0, width), height: max(0, height), byteSize: max(0, size),
                    pictureVersion: version))
        }
        return API.ItemsMediaResult(media: media, missing: missing, pending: pending)
    }
}

/// Turns ingest's events into `media.ready`: item ids whose derived media (thumbnails, colour,
/// pixel size) became available and the variants among them, gathered (`Gathering`) until the
/// worker goes idle or pauses at the latest. Ingest sends its events only after the job's files are
/// written and its rows committed, so an item is never named before its media is there. Fed
/// synchronously by `IngestWorker.observe`, so nothing is buffered or dropped, and `Core.stop()`
/// sends what is left. Events are hints; clients refetch on reconnect.
final class MediaAnnouncer: Sendable {
    private let gathering: Gathering<API.MediaVariant>

    /// `time` is how long the first item of an event may wait for others.
    init(
        time: Duration = .milliseconds(250),
        send: @escaping @Sendable (API.MediaReadyEvent) -> Void
    ) {
        gathering = Gathering(time: time) { ids, variants in
            send(
                API.MediaReadyEvent(
                    at: Date(), itemIds: Array(ids.prefix(1000)), truncated: ids.count > 1000,
                    variants: API.MediaVariant.allCases.filter(variants.contains)))
        }
    }

    func note(_ event: IngestEvent) {
        switch event {
        case .variant(let id, let variant): gathering.note(id, MediaVariants.api(variant))
        case .metadata(let id), .appearance(let id): gathering.note(id)
        case .idle, .paused: gathering.sendNow()
        default: break
        }
    }

    /// Saves whose original an add put back: sent now, with what has gathered.
    func restored(_ ids: [ItemID]) {
        guard !ids.isEmpty else { return }
        gathering.sendNow(with: ids, .original)
    }

    /// Saves whose original left the library folder outside Squurl (`OriginalsWatcher`), sent
    /// now: what had gathered first, then these alone, with no variant. Clients that show the
    /// file ask `items.media` again and find it missing. Kept apart because an event that also
    /// lists previews made reads as previews only, and clients then ask about none of these.
    func left(_ ids: [ItemID]) {
        guard !ids.isEmpty else { return }
        gathering.sendNow(apart: ids)
    }

    /// Whatever has gathered, now (when the worker stops).
    func flush() { gathering.sendNow() }
}
