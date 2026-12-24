import CoreGraphics
import Foundation
import SquurlModels
import SquurlStore

/// The steps every file goes through, each its own persistent job so the interface sees
/// results as they land:
///
/// 1. `ingest.probe`: type, size, duration. Cheap; queued first for the whole batch.
/// 2. `ingest.small`: poster (video), 256-pixel thumbnail, placeholder colour and palette. This
///    is what the grid needs.
/// 3. `ingest.large`: the 768 and 1536 thumbnails (and a static poster for animated images).
/// 4. `ingest.pages`, for a PDF: the words of its pages, `pagesAtOnce` at a time, each time from
///    the back of the queue, so a catalog of a thousand pages holds nothing up.
///
/// A step finishes by queueing the next in the same transaction, so a crash never loses the
/// chain.
struct IngestPipeline: Sendable {
    enum Step: String, Sendable {
        case probe = "ingest.probe"
        case small = "ingest.small"
        case large = "ingest.large"
        case pages = "ingest.pages"

        var priority: Int {
            switch self {
            case .probe: 30
            case .small: 20
            case .large: 10
            case .pages: 5
            }
        }
    }

    /// Carried from step to step in the job payload.
    struct Payload: Codable, Sendable {
        /// Rebuild files even if they exist.
        var force = false
        /// `image`, `animated`, `video` or `pdf`, set by the probe.
        var media: String?
        var duration: Double?
        /// Taken up because it was there before pages were read: only while it is quiet.
        var calm: Bool?
        /// How often other content had taken the original's place when the step that queued this one
        /// ran: what it handed on is of that content.
        var turn: Int?
    }

    /// How many pages' words are read in one go, and how long one that waits for quiet waits.
    static let pagesAtOnce = 50
    static let quietWait: TimeInterval = 30

    struct Outcome: Sendable {
        var events: [IngestEvent] = []
        var next: [JobSpec] = []
    }

    /// A step failed with what its item's original held at `turn`.
    struct Failure: Error {
        var error: any Error
        var turn: Int
    }

    let store: LibraryStore
    let layout: DerivedLayout
    /// The longest any one decode may take.
    let limit: Duration
    let isQuiet: @Sendable () -> Bool
    let door: PDFDoor

    init(
        store: LibraryStore, limit: Duration = IngestExecutor.defaultLimit,
        isQuiet: @escaping @Sendable () -> Bool = { true }
    ) {
        self.isQuiet = isQuiet
        self.door = PDFDoor(store.openings)
        self.store = store
        self.layout = DerivedLayout(package: store.package)
        self.limit = limit
    }

    static func spec(_ step: Step, _ id: ItemID, payload: Payload = Payload()) -> JobSpec {
        JobSpec(
            kind: step.rawValue, itemID: id, dedupeKey: "\(step.rawValue):\(id.rawValue)",
            payload: String(
                decoding: (try? JSONEncoder().encode(payload)) ?? Data(), as: UTF8.self),
            priority: step.priority)
    }

    func run(_ job: JobRecord) async throws -> Outcome {
        guard let step = Step(rawValue: job.kind), let id = job.itemID else { return Outcome() }
        var payload =
            job.payload.flatMap { try? JSONDecoder().decode(Payload.self, from: Data($0.utf8)) }
            ?? Payload()
        // The item may have been deleted since the job was queued.
        guard let target = try await store.ingestTarget(id) else { return Outcome() }
        // Taken up at a start after the link's picture was taken away.
        guard target.originalPath != nil else { return try await startAgain(id, nil) }
        // Queued by a step that was at work on what lay there before.
        if let turn = payload.turn, turn != target.turn { return try await startAgain(id, target) }
        payload.turn = target.turn
        if target.mayShowEarlier { payload.force = true }
        // The row names a file, but not one inside the library: failing marks the item, so
        // the reconciler does not queue it again every few seconds.
        guard let url = target.originalURL else {
            throw IngestError.unreadable("the stored original is outside the library")
        }
        guard FileManager.default.fileExists(atPath: url.path) else {
            throw IngestError.unreadable("the stored original is missing")
        }
        guard DerivedLayout.resolvedInside(url, root: store.package.originalsURL) != nil else {
            throw IngestError.unreadable("the stored original is not a file")
        }
        do {
            let outcome =
                switch step {
                case .probe: try await probe(id, target, url, payload)
                case .small: try await small(id, target, url, payload)
                case .large: try await large(id, target, url, payload)
                case .pages: try await pages(id, target, url, payload)
                }
            if let outcome { return outcome }
        } catch {
            // A failure with a picture the link no longer carries says nothing about the link, nor one
            // with content that others have taken the place of about the item.
            guard let now = try await store.ingestTarget(id), !now.isStill(target) else {
                throw Failure(error: error, turn: target.turn)
            }
        }
        return try await startAgain(id, target)
    }

    /// The item names another file than the one just worked on, or none: a link's picture was taken
    /// away or given meanwhile. What was written of the old one goes, and the new one is made
    /// ready. When it is the same file with other content, the new previews replace the old ones.
    private func startAgain(_ id: ItemID, _ old: IngestTarget?) async throws -> Outcome {
        let path = try await store.ingestTarget(id)?.originalPath
        if path == nil || path != old?.originalPath { layout.remove(id) }
        guard path != nil else { return Outcome() }
        return Outcome(next: [Self.spec(.probe, id, payload: Payload(force: true))])
    }

    /// Whether the previews of an item went, since they show what its file held before and nobody can
    /// tell what it holds now. A file that only cannot be read keeps them.
    func dropPreviews(ofUnreadable id: ItemID) async -> Bool {
        guard let target = try? await store.ingestTarget(id), target.turn > 0,
            let url = target.originalURL, access(url.path, R_OK) == 0
        else { return false }
        layout.remove(id)
        try? await store.forgetColors(id)
        return true
    }

    /// The large previews could not be made. Those of an earlier picture go: what they show is wrong.
    func dropLargePreviews(ofReplaced id: ItemID) async {
        guard let target = try? await store.ingestTarget(id), target.turn > 0 else { return }
        for variant in [MediaVariant.thumb768, .thumb1536] { layout.remove(id, variant) }
    }

    // MARK: Probe

    /// Every step answers nil when the item no longer names the file it worked on.
    private func probe(_ id: ItemID, _ target: IngestTarget, _ url: URL, _ payload: Payload)
        async throws -> Outcome?
    {
        // A link's picture is never a PDF.
        if target.kind != .url, target.kind != .post, MediaProbe.mayBePDF(url) {
            let facts = try await facts(id, url)
            // Something else that merely begins like one goes on as what it is.
            if facts != .unreadable || MediaProbe.isNamedPDF(url) {
                return try await record(facts, id, target, url, payload)
            }
        }
        let result = try await MediaProbe.probe(url, limit: limit, asPDF: false)
        var next = payload
        var kind: ItemKind?
        var preview = true
        switch result.mediaClass {
        case .image(let animated):
            next.media = animated ? "animated" : "image"
            // In place of something else it is no longer that.
            if animated {
                kind = .gif
            } else if target.kind == .file || target.turn > 0 {
                kind = .image
            }
        case .video:
            next.media = "video"
            kind = .video
        case .pdf: next.media = "pdf"
        case .other: preview = false
        }
        next.duration = result.duration
        // A link stays one, whatever lies in its picture's place; and previews that are there can
        // be of a picture it had before.
        if target.kind == .url || target.kind == .post {
            kind = nil
            next.force = true
        }
        let facts = MediaFacts(
            kind: kind, mime: result.mime, byteSize: result.byteSize, width: result.width,
            height: result.height, duration: result.duration)
        guard
            try await store.recordMediaFacts(
                id, facts, state: preview ? nil : .noPreview, of: target.originalPath,
                turn: target.turn)
        else { return nil }
        guard preview else {
            if target.turn > 0 { layout.remove(id) }
            return Outcome(events: [.metadata(id), .noPreview(id)])
        }
        return Outcome(events: [.metadata(id)], next: [Self.spec(.small, id, payload: next)])
    }

    // MARK: PDFs

    /// Opens the item's PDF through the door, unless it was set aside.
    private func open<T: Sendable>(
        _ id: ItemID, _ work: OpeningNotes.Work, _ body: @escaping @Sendable () throws -> T
    ) async throws -> T {
        if let known = try await store.pdfPages(id)?.pages, !known.mayOpen {
            throw IngestError.unreadable("Squurl ended while this PDF was open")
        }
        return try await door.open(id, work, limit: limit, body)
    }

    private func facts(_ id: ItemID, _ url: URL) async throws -> PDFFacts {
        do { return try await open(id, .facts) { PDFFile.facts(of: url) } } catch IngestError
            .timedOut
        {
            // It would hang the next time too.
            return .unreadable
        }
    }

    private func record(
        _ facts: PDFFacts, _ id: ItemID, _ target: IngestTarget, _ url: URL, _ payload: Payload
    ) async throws -> Outcome? {
        guard try await store.recordPDF(id, facts, of: target.originalPath, turn: target.turn)
        else { return nil }
        var media = MediaFacts(
            mime: "application/pdf",
            byteSize: Int64(try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0),
            width: 0, height: 0, duration: nil)
        guard case .ready(_, let sizes) = facts, let first = sizes.first else {
            guard facts == .locked else { throw IngestError.unreadable("not a valid PDF") }
            // Whole, but closed to us: kept as a file is that has no preview.
            guard
                try await store.recordMediaFacts(
                    id, media, state: .noPreview, of: target.originalPath, turn: target.turn)
            else { return nil }
            if target.turn > 0 { layout.remove(id) }
            return Outcome(events: [.metadata(id), .noPreview(id)])
        }
        (media.width, media.height) = (Int(first.width.rounded()), Int(first.height.rounded()))
        guard
            try await store.recordMediaFacts(
                id, media, of: target.originalPath, turn: target.turn)
        else { return nil }
        var next = payload
        next.media = "pdf"
        next.duration = nil
        return Outcome(
            events: [.metadata(id)],
            next: [Self.spec(.small, id, payload: next), Self.spec(.pages, id)])
    }

    /// Counts the pages of a PDF nothing is known of, then reads the next words.
    private func pages(_ id: ItemID, _ target: IngestTarget, _ url: URL, _ payload: Payload)
        async throws -> Outcome?
    {
        var again = Self.spec(.pages, id, payload: payload)
        if payload.calm == true, !isQuiet() {
            again.delay = Self.quietWait
            return Outcome(next: [again])
        }
        guard let known = try await store.pdfPages(id), known.isPDF else { return Outcome() }
        guard let pages = known.pages else {
            let facts = try await facts(id, url)
            guard try await store.recordPDF(id, facts, of: target.originalPath, turn: target.turn)
            else { return nil }
            guard case .ready = facts else { return Outcome(events: [.pages(id)]) }
            return Outcome(events: [.pages(id)], next: [again])
        }
        guard pages.state == .ready, !pages.textDone else { return Outcome() }
        let first = pages.textPages + 1
        let last = min(pages.count, pages.textPages + Self.pagesAtOnce)
        var words: [PageWords] = []
        if first <= last {
            do {
                words = try await open(id, .words) {
                    try PDFFile.words(of: url, pages: first...last)
                }
            } catch IngestError.timedOut {
                try await store.endPageTexts(id, turn: target.turn)
                return Outcome(events: [.pages(id)])
            }
        }
        let more = try await store.recordPageTexts(
            id, from: first, words, of: target.originalPath, turn: target.turn)
        return more ? Outcome(next: [again]) : Outcome(events: [.pages(id)])
    }

    // MARK: Small: poster, 256, colours

    private func small(_ id: ItemID, _ target: IngestTarget, _ url: URL, _ payload: Payload)
        async throws -> Outcome?
    {
        var events: [IngestEvent] = []
        let layout = self.layout
        let media = payload.media ?? "image"
        // Brought back by an undo with its first thumbnail and colours intact: on to the large
        // sizes, which the undo's removal may have dropped.
        if !payload.force, layout.existing(id, .thumb256) != nil,
            media != "video" || layout.existing(id, .poster) != nil,
            try await !store.palette(of: id).isEmpty
        {
            guard try await store.setIngestState(id, .ready, turn: target.turn) else { return nil }
            return Outcome(
                events: [.appearance(id)], next: [Self.spec(.large, id, payload: payload)])
        }
        let thumb: CGImage
        if media == "video" {
            let duration = payload.duration
            let frame = try await IngestExecutor.deadline(limit: limit) {
                try await Rendering.videoFrame(of: url, duration: duration, maxPixel: 1536)
            }
            try await IngestExecutor.run(limit: limit) {
                try Self.write(frame, id, .poster, layout: layout, quality: 0.78)
            }
            events.append(.variant(id, .poster))
            thumb = try await IngestExecutor.run(limit: limit) {
                try Rendering.scaled(frame, longEdge: 256)
            }
        } else {
            thumb =
                media == "pdf"
                ? try await open(id, .page(1)) { try PDFFile.firstPage(of: url, longEdge: 256) }
                : try await IngestExecutor.run(limit: limit) {
                    try Rendering.thumbnail(of: url, maxPixel: 256)
                }
        }
        let appearance = try await IngestExecutor.run(limit: limit) {
            try Self.write(thumb, id, .thumb256, layout: layout, quality: 0.7)
            // Of a video or an animation that lay there before.
            if payload.force, media == "image" || media == "pdf" { layout.remove(id, .poster) }
            return AppearanceExtractor.extract(from: thumb)
        }
        events.append(.variant(id, .thumb256))
        guard
            try await store.recordAppearance(
                id, placeholder: appearance.placeholder, palette: appearance.palette,
                of: target.originalPath, turn: target.turn)
        else { return nil }
        events.append(.appearance(id))
        return Outcome(events: events, next: [Self.spec(.large, id, payload: payload)])
    }

    // MARK: Large: 768 and 1536

    private func large(_ id: ItemID, _ target: IngestTarget, _ url: URL, _ payload: Payload)
        async throws -> Outcome?
    {
        let layout = self.layout
        let media = payload.media ?? "image"
        if !payload.force, layout.existing(id, .thumb768) != nil,
            layout.existing(id, .thumb1536) != nil
        {
            return Outcome()
        }
        let big: CGImage
        if media == "video" {
            if let poster = layout.existing(id, .poster) {
                big = try await IngestExecutor.run(limit: limit) {
                    try Rendering.thumbnail(of: poster, maxPixel: 1536)
                }
            } else {
                let duration = payload.duration
                big = try await IngestExecutor.deadline(limit: limit) {
                    try await Rendering.videoFrame(of: url, duration: duration, maxPixel: 1536)
                }
            }
        } else {
            big =
                media == "pdf"
                ? try await open(id, .page(1)) { try PDFFile.firstPage(of: url, longEdge: 1536) }
                : try await IngestExecutor.run(limit: limit) {
                    try Rendering.thumbnail(of: url, maxPixel: 1536)
                }
        }
        var events: [IngestEvent] = []
        let animated = media == "animated"
        try await IngestExecutor.run(limit: limit) {
            let medium = try Rendering.scaled(big, longEdge: 768)
            try Self.write(medium, id, .thumb768, layout: layout, quality: 0.78)
            try Self.write(big, id, .thumb1536, layout: layout, quality: 0.78)
            // A still frame for animated images, so a poster can be asked for any item.
            if animated { try Self.write(medium, id, .poster, layout: layout, quality: 0.78) }
        }
        guard try await store.ingestTarget(id)?.isStill(target) == true else { return nil }
        events.append(.variant(id, .thumb768))
        events.append(.variant(id, .thumb1536))
        if animated { events.append(.variant(id, .poster)) }
        return Outcome(events: events)
    }

    private static func write(
        _ image: CGImage, _ id: ItemID, _ variant: MediaVariant, layout: DerivedLayout,
        quality: Double
    ) throws {
        let ext = try DerivedEncoder.write(
            image, layout: layout, id: id, variant: variant, quality: quality)
        layout.removeStale(id, variant, keeping: ext)
    }
}
