import CoreGraphics
import Foundation
import SquurlModels
import SquurlStore

/// The steps every file goes through, each its own persistent job so the interface sees
/// results as they land:
///
/// 1. `ingest.probe`: type, size, duration. Cheap; queued first for the whole batch.
/// 2. `ingest.small`: poster (video), 256-pixel thumbnail, placeholder colour and palette. In a
///    move the 768 one as well, which is what a card shows: the large step comes only after the
///    small one of all it brings, which can be minutes. So for what was just added.
/// 3. `ingest.large`: the 768 and 1536 thumbnails (and a static poster for animated images).
/// 4. `ingest.pdf`, for a PDF, in the place of 2 and 3: its pages counted, its pictures in every
///    size and the words of its first pages, in one go. To start the helper that reads it is most of
///    what a small one costs. After every picture's first thumbnail, since PDFs are read one at a
///    time.
/// 5. `ingest.drawing`, for an SVG, in the place of 2 and 3: its size, its colors and its pictures.
///    SVGs have workers of their own (`IngestWorker`), so nothing else ever waits for one.
/// 6. `ingest.pages`: the words of its other pages, `pagesAtOnce` at a time, each time from the back
///    of the queue, so a catalog of a thousand pages holds nothing up.
///
/// A step finishes by queueing the next in the same transaction, so a crash never loses the
/// chain.
struct IngestPipeline: Sendable {
    enum Step: String, Sendable {
        case probe = "ingest.probe"
        case small = "ingest.small"
        case large = "ingest.large"
        case pdf = "ingest.pdf"
        case pages = "ingest.pages"
        case drawing = "ingest.drawing"

        var priority: Int {
            switch self {
            case .probe: 30
            case .small: 20
            case .pdf: 15
            case .large, .drawing: 10
            case .pages: 5
            }
        }

        /// In a move: each picture's first thumbnail before the large ones of any.
        func priority(behind group: Int) -> Int {
            switch self {
            case .small: -2 * group - 1
            case .probe: -2 * group - 2
            case .drawing, .pdf, .large: -100_000 - group
            case .pages: -200_000 - group
            }
        }

        /// Of what somebody waits for, to its first thumbnails: what a person just added, the first
        /// screenful of a move, and with `isProgram` what programs add, a little at a time (`Share`).
        /// Whoever has just pasted a picture or pressed Bring In is looking at the place where it will
        /// be, so workers of its own make it (`IngestWorker`), which do not wait for a busy Mac as all
        /// others do. PDFs and SVGs are the next in the line for their helper.
        func awaitedPriority(isProgram: Bool) -> Int? {
            switch self {
            case .small: (isProgram ? Self.firstScreen : Self.person) + 1
            case .probe: isProgram ? Self.firstScreen : Self.person
            case .pdf, .drawing: isProgram ? Self.personHelped - 3 : Self.personHelped
            case .large, .pages: nil
            }
        }
        /// Every step that has no worker of its own lies below.
        static let firstScreen = 100
        /// What a person waits for, from here on: it does not stand still while the Mac is spared.
        static let person = 110
        /// The same of what takes a helper. One that a person opened, which can be a book, comes behind.
        static let personHelped = 41

        /// Of a PDF or an SVG that has one try in this run: after all that is saved in it, and among
        /// themselves in the same order (`LibraryStore.tryWaitingOnce`).
        var waitingPriority: Int { self == .pdf ? 2 : 1 }
        /// Of what had no time and is tried again: after everything else, also what moves bring.
        static let later = -300_000
    }

    /// Carried from step to step in the job payload.
    struct Payload: Codable, Sendable {
        /// Rebuild files even if they exist.
        var force = false
        /// `image`, `animated` or `video`, set by the probe.
        var media: String?
        var duration: Double?
        /// Taken up because it was there before pages were read: only while it is quiet.
        var calm: Bool?
        /// Pages of a PDF whose words could not be read and are to be asked for once more; nil while
        /// there are others left.
        var unread: [Int]?
        /// The seconds that the words of a PDF took beyond what so many pages may (`mayGoOn`).
        var beyond: Double?
        /// How often other content had taken the original's place when the step that queued this one
        /// ran: what it handed on is of that content.
        var turn: Int?
        /// An SVG that was not drawn at its first, short try: this time a fresh helper judges it.
        var again: Bool?
        /// It has this one try in this run: a PDF or an SVG that was there before, or whatever the person
        /// who opened it had tried again. One that is saved in this run has `maxAttempts`.
        var once: Bool?
        /// It had no time before and is tried again (`LaterTries`), with more of it.
        var later: Bool?
        /// In how many runs it was left alone because others had time and it had not.
        var runs: Int?
        /// Which group of a move brought it in, from 0. The first is the top of the grid, so its
        /// pictures come first; all of them come after what a person adds by hand.
        var behind: Int?
        /// Somebody waits for it: it is in the first screenful of its move, or was just added.
        var isFirst: Bool?
        /// A program added it.
        var isProgram: Bool?
        /// The small step made the 768 thumbnail as well, of the content `turn` names.
        var hasCard: Bool?
        /// How often Squurl was ended while the step was at work (`LibraryStore.recoverRunningJobs`).
        /// Each step's own, but where all of them have one try together.
        var stops: Int?
    }

    /// How many pages' words are read in one go, and how long one that waits for quiet waits.
    static let pagesAtOnce = 50
    static let quietWait: TimeInterval = 30
    /// How long the first try to draw an SVG may take.
    static let firstDrawingLimit: Duration = .seconds(4)
    /// Another decode of what the item holds is out.
    static let stillOut = IngestError.notNow("an earlier try has not come to its end")
    /// How many times as long a decode may take when it is tried again.
    static let laterLimit = 4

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
    /// The longest any question to a helper may take.
    let limit: Duration
    /// The longest any one decode may take.
    private var decodeLimit: Duration
    let decodes: DecodeBook
    /// Those of the looks at older pictures, which wait for no step of the same item, nor it for them.
    let looks: DecodeBook
    let isQuiet: @Sendable () -> Bool
    let reader: PDFReader
    let drawings: SVGReader
    /// The longest an SVG may take to be drawn.
    let drawingLimit: Duration
    let heic: HEICEncoder?

    init(
        store: LibraryStore, reader: PDFReader, drawings: SVGReader,
        drawingLimit: Duration = .seconds(10), limit: Duration = IngestExecutor.defaultLimit,
        decodeBegins: (@Sendable (ItemID) -> Void)? = nil,
        heic: HEICEncoder? = .standard,
        isQuiet: @escaping @Sendable () -> Bool = { true }
    ) {
        self.isQuiet = isQuiet
        self.reader = reader
        self.drawings = drawings
        self.drawingLimit = drawingLimit
        self.heic = heic
        self.store = store
        self.layout = DerivedLayout(package: store.package)
        (self.limit, self.decodeLimit) = (limit, limit)
        // One that has a processor to itself reaches the limit and never quite the time.
        self.decodes = DecodeBook(most: limit * 9 / 10, begins: decodeBegins)
        self.looks = DecodeBook(most: limit * 9 / 10, begins: decodeBegins)
    }

    static func spec(_ step: Step, _ id: ItemID, payload: Payload = Payload()) -> JobSpec {
        let priority =
            switch (payload.again, payload.once) {
            case _ where payload.later == true: Step.later
            case _
            where payload.isFirst == true && payload.again != true
                && (payload.behind == nil || step == .probe || step == .small)
                && step.awaitedPriority(isProgram: false) != nil:
                step.awaitedPriority(isProgram: payload.isProgram == true) ?? 0
            case _ where payload.behind != nil: step.priority(behind: payload.behind ?? 0)
            case (true, _): 0
            case (_, true): step.waitingPriority
            default: step.priority
            }
        var payload = payload
        if payload.once != true { payload.stops = nil }
        return JobSpec(
            kind: step.rawValue, itemID: id, dedupeKey: "\(step.rawValue):\(id.rawValue)",
            payload: String(
                decoding: (try? JSONEncoder().encode(payload)) ?? Data(), as: UTF8.self),
            priority: priority)
    }

    static func payload(_ job: JobRecord) -> Payload {
        job.payload.flatMap { try? JSONDecoder().decode(Payload.self, from: Data($0.utf8)) }
            ?? Payload()
    }

    func run(_ job: JobRecord) async throws -> Outcome {
        guard let step = Step(rawValue: job.kind), let id = job.itemID else { return Outcome() }
        var payload = Self.payload(job)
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
        let decodes = decodes.of(id, target)
        defer { decodes.leave() }
        var patient = self
        if payload.later == true { patient.decodeLimit = limit * Self.laterLimit }
        do {
            // Another would take another thread, and wait as this one does.
            if decodes.isOut {
                throw decodes.verdict(Self.stillOut)
            }
            let outcome = try await IngestExecutor.$decodes.withValue(decodes) {
                [patient, payload] in
                try await patient.take(step, id, target, url, payload)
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

    /// Nil when the item no longer names the file the step worked on.
    private func take(
        _ step: Step, _ id: ItemID, _ target: IngestTarget, _ url: URL, _ payload: Payload
    ) async throws -> Outcome? {
        switch step {
        case .probe: try await probe(id, target, url, payload)
        // Queued by a build that took a PDF through all of them.
        case .small where payload.media == "pdf", .large where payload.media == "pdf":
            try await pdf(id, target, url, payload)
        case .small: try await small(id, target, url, payload)
        case .large: try await large(id, target, url, payload)
        case .pdf: try await pdf(id, target, url, payload)
        case .pages: try await pages(id, target, url, payload)
        case .drawing: try await drawing(id, target, url, payload)
        }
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

    private func probe(_ id: ItemID, _ target: IngestTarget, _ url: URL, _ payload: Payload)
        async throws -> Outcome?
    {
        // A link's picture is never a PDF.
        if target.kind != .url, target.kind != .post, MediaProbe.mayBePDF(url) {
            return Outcome(next: [Self.spec(.pdf, id, payload: payload)])
        }
        return try await measure(id, target, url, payload)
    }

    /// What a file that is no PDF is, and how large.
    private func measure(_ id: ItemID, _ target: IngestTarget, _ url: URL, _ payload: Payload)
        async throws -> Outcome?
    {
        let result = try await MediaProbe.probe(url, limit: decodeLimit)
        if result.mediaClass == .other, MediaProbe.isSVG(url) {
            return Outcome(next: [Self.spec(.drawing, id, payload: payload)])
        }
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

    // MARK: SVGs

    /// An SVG drawn by the helper, which says its size as well. The first try is short, so that some that
    /// come to no end do not hold up the others: an ordinary one takes a tenth of a second, and three on
    /// a Mac with ten times too much to do. One that is not drawn is tried again after all others that
    /// wait, by a fresh helper and with all the time there is. What that one says is remembered as of any
    /// file that cannot be read: by the job that failed, for as long as the file holds the same.
    private func drawing(_ id: ItemID, _ target: IngestTarget, _ url: URL, _ payload: Payload)
        async throws -> Outcome?
    {
        let variants = Self.wholeVariants
        // Brought back by an undo with its pictures and colors intact.
        if !payload.force, variants.allSatisfy({ layout.existing(id, $0) != nil }),
            try await !store.palette(of: id).isEmpty
        {
            guard try await store.setIngestState(id, .ready, turn: target.turn) else { return nil }
            return Outcome(events: [.appearance(id)])
        }
        let isLast = payload.again == true
        let look: SVGLook
        do {
            look = try await drawings.ask(
                .look(longEdge: 1536), of: url,
                limit: isLast ? drawingLimit : min(drawingLimit, Self.firstDrawingLimit),
                by: isLast ? .fresh : .either)
        } catch  where error is PDFTrouble || error is IngestError {
            guard isLast else {
                var later = payload
                later.again = true
                return Outcome(next: [Self.spec(.drawing, id, payload: later)])
            }
            if (error as? PDFTrouble)?.passing != nil { throw error }
            throw error is IngestError
                ? error : IngestError.unreadable("this SVG brings the program down that draws them")
        }
        let facts = MediaFacts(
            mime: "image/svg+xml",
            byteSize: Int64(try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0),
            width: look.width, height: look.height, duration: nil)
        guard
            try await store.recordMediaFacts(id, facts, of: target.originalPath, turn: target.turn),
            try await keep(look.image, id, target, instead: payload.force)
        else { return nil }
        return Outcome(
            events: [.metadata(id)] + variants.map { .variant(id, $0) } + [.appearance(id)])
    }

    // MARK: PDFs

    /// One that brings its helper down, or keeps it for ever, is set aside, so that it does it once
    /// and not at every start: then only a person has it read again.
    private func facts(_ id: ItemID, _ target: IngestTarget, _ pdf: PDFReader.Held) async throws
        -> PDFFacts
    {
        let known = try await store.pdfPages(id)?.pages
        if let known, !known.mayOpen {
            throw IngestError.unreadable("this PDF brought the program down that reads PDFs")
        }
        do { return try await pdf.facts() } catch let trouble as PDFTrouble {
            if trouble.passing != nil { throw trouble }
            // Counted already for a person who opened it: then it is this Mac that is slow.
            if trouble == .tooSlow, known?.state == .ready { throw trouble }
            if let path = target.originalPath {
                try await store.setPDFAside(id, of: path, turn: target.turn)
            }
            throw IngestError.unreadable("this PDF brings the program down that reads PDFs")
        }
    }

    /// Nil for trouble that is the PDF's own, and would come back. Without a helper it is tried again.
    private func unlessTrouble<T>(_ body: () async throws -> T) async throws -> T? {
        do { return try await body() } catch let trouble as PDFTrouble {
            if trouble.passing != nil { throw trouble }
            return nil
        } catch is IngestError {
            // Not to be had of this PDF. What else is known of it is kept.
            return nil
        }
    }

    /// What one helper said of a PDF.
    private struct Reading {
        var facts: PDFFacts
        /// Its first page; nil when it cannot be drawn.
        var first: CGImage?
        /// The words of its first pages; nil when they were not asked for.
        var words: PDFHeard?
        /// What kept the helper from drawing it, for now. What it had said before that stands.
        var trouble: PDFTrouble?
    }

    private func read(_ id: ItemID, _ target: IngestTarget, _ url: URL, picture: Bool)
        async throws -> Reading
    {
        try await reader.holding(url, limit: limit) { pdf in
            var reading = Reading(facts: try await facts(id, target, pdf))
            guard case .ready(let count, _) = reading.facts else { return reading }
            do {
                if picture {
                    reading.first = try await unlessTrouble {
                        do {
                            return try await pdf.sure(.firstPage(longEdge: 1536))
                        } catch PDFTrouble
                            .ended(memory: true)
                        {
                            return try await pdf.sure(.firstPage(longEdge: 768))
                        }
                    }
                }
                reading.words = try await pdf.words(1...min(count, Self.pagesAtOnce))
            } catch let trouble as PDFTrouble { reading.trouble = trouble }
            return reading
        }
    }

    private func pdf(_ id: ItemID, _ target: IngestTarget, _ url: URL, _ payload: Payload)
        async throws -> Outcome?
    {
        // Brought back by an undo with its pictures and colors intact.
        let layout = self.layout
        let hasColors = try await !store.palette(of: id).isEmpty
        let isPictured =
            hasColors && !payload.force
            && Self.wholeVariants.allSatisfy { layout.existing(id, $0) != nil }
        let reading = try await read(id, target, url, picture: !isPictured)
        // Something else that merely begins like one goes on as what it is.
        guard reading.facts != .unreadable || MediaProbe.isPDFByNameAlone(url) else {
            return try await measure(id, target, url, payload)
        }
        guard
            try await store.recordPDF(
                id, reading.facts, of: target.originalPath, turn: target.turn)
        else { return nil }
        var media = MediaFacts(
            mime: "application/pdf",
            byteSize: Int64(try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0),
            width: 0, height: 0, duration: nil)
        guard case .ready(_, let sizes) = reading.facts, let size = sizes.first else {
            guard reading.facts == .locked else { throw IngestError.unreadable("not a valid PDF") }
            // Whole, but closed to us: kept as a file is that has no preview.
            guard
                try await store.recordMediaFacts(
                    id, media, state: .noPreview, of: target.originalPath, turn: target.turn)
            else { return nil }
            if target.turn > 0 { layout.remove(id) }
            return Outcome(events: [.metadata(id), .noPreview(id)])
        }
        (media.width, media.height) = (Int(size.width.rounded()), Int(size.height.rounded()))
        guard
            try await store.recordMediaFacts(
                id, media, of: target.originalPath, turn: target.turn)
        else { return nil }
        var outcome = Outcome(events: [.metadata(id)])
        if isPictured {
            guard try await store.setIngestState(id, .ready, turn: target.turn) else { return nil }
            outcome.events.append(.appearance(id))
        } else if let first = reading.first {
            guard try await keep(first, id, target, instead: payload.force) else { return nil }
            outcome.events += Self.wholeVariants.map { .variant(id, $0) } + [.appearance(id)]
        } else if let trouble = reading.trouble {
            // Its pages can be looked at; the whole is tried again.
            throw trouble
        } else {
            // A plain card; its other pages can be looked at, and its words are read.
            guard try await store.setIngestState(id, .failed, turn: target.turn) else {
                return nil
            }
            _ = await dropPreviews(ofUnreadable: id)
            outcome.events.append(.failed(id, reason: "its first page cannot be drawn"))
        }
        // Words that were not to be had at the time are read by the step that reads the others.
        let next = Payload(once: payload.once, later: payload.later)
        var left: Payload? = next
        if let words = reading.words {
            left = try await keep(words, from: 1, id, target, next)
        }
        outcome.next = left.map { [Self.spec(.pages, id, payload: $0)] } ?? []
        if left == nil { outcome.events.append(.pages(id)) }
        guard try await store.ingestTarget(id)?.isStill(target) == true else { return nil }
        return outcome
    }

    /// Of what comes as one picture: a PDF's first page, an SVG.
    private static let wholeVariants: [MediaVariant] = [.thumb256, .thumb768, .thumb1536]

    /// The first page or the SVG in every size, and its colors. False when the item names another file by now,
    /// or other content lies there. `instead`: of what may have been something else.
    private func keep(
        _ first: CGImage, _ id: ItemID, _ target: IngestTarget, instead: Bool
    ) async throws -> Bool {
        let layout = self.layout
        let appearance = try await IngestExecutor.run(limit: decodeLimit) { awaited in
            let thumb = try Rendering.scaled(first, longEdge: 256)
            try write(thumb, id, .thumb256, layout, quality: 0.7, awaited)
            let medium = try Rendering.scaled(first, longEdge: 768)
            try write(medium, id, .thumb768, layout, quality: 0.78, awaited)
            try write(first, id, .thumb1536, layout, quality: 0.78, awaited)
            // Of a video or an animation that lay there before.
            if instead { try awaited.leave { layout.remove(id, .poster) } }
            return AppearanceExtractor.extract(from: thumb)
        }
        return try await store.recordAppearance(
            id, placeholder: appearance.placeholder, palette: appearance.palette,
            of: target.originalPath, turn: target.turn)
    }

    /// Keeps the words of some pages. Answers how the next are to be asked for; nil when there are no
    /// more to read.
    ///
    /// A page that brings its helper down, or keeps it for too long, costs its own words and no
    /// others: it is passed over, and asked for once more when all the rest were read.
    private func keep(
        _ heard: PDFHeard, from first: Int, _ id: ItemID, _ target: IngestTarget, _ payload: Payload
    ) async throws -> Payload? {
        var words: [PageWords?] = heard.words
        switch heard.trouble {
        case .ended, .tooSlow: words.append(nil)
        case .noHelper, .notNow, nil: break
        }
        if !words.isEmpty {
            guard
                try await store.recordPageTexts(
                    id, from: first, words, of: target.originalPath, turn: target.turn)
            else { return nil }
        }
        var payload = payload
        if mayGoOn(&payload, heard) { return payload }
        try await store.endPageTexts(id, turn: target.turn)
        return nil
    }

    /// Whether more words are to be read of a PDF. The time its pages took beyond what so many may
    /// take is counted for the whole of it, and there is `limit` of that. One question more can go
    /// past it, so whatever its pages do, they keep a helper for no more than two that get no answer,
    /// and bring down no more than eleven.
    private func mayGoOn(_ payload: inout Payload, _ heard: PDFHeard) -> Bool {
        let beyond = (payload.beyond ?? 0) + heard.beyond / .seconds(1)
        payload.beyond = beyond
        return !heard.isClosed && beyond <= limit / .seconds(1)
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
            let read: PDFFacts = try await reader.holding(url, limit: limit) { pdf in
                try await self.facts(id, target, pdf)
            }
            guard try await store.recordPDF(id, read, of: target.originalPath, turn: target.turn)
            else { return nil }
            guard case .ready = read else { return Outcome(events: [.pages(id)]) }
            return Outcome(events: [.pages(id)], next: [again])
        }
        guard pages.state == .ready, !pages.textDone else { return Outcome() }
        let first = pages.textPages + 1
        let left: Payload?
        if first <= pages.count {
            let last = min(pages.count, pages.textPages + Self.pagesAtOnce)
            let heard = try await reader.holding(url, limit: limit) {
                try await $0.words(first...last)
            }
            // What was heard before a helper was gone or this Mac too busy is kept, and the rest is
            // asked for as if it had not been yet. With nothing heard it is tried again later.
            if heard.words.isEmpty, let trouble = heard.trouble, trouble.passing != nil {
                throw trouble
            }
            left = try await keep(heard, from: first, id, target, payload)
        } else {
            left = try await onceMore(id, target, url, payload)
        }
        guard try await store.ingestTarget(id)?.isStill(target) == true else { return nil }
        guard let left else { return Outcome(events: [.pages(id)]) }
        return Outcome(next: [Self.spec(.pages, id, payload: left)])
    }

    /// Asks a fresh helper for the words of the next page that could not be read. What that one cannot
    /// say either is the page's own fault. Nil after the last.
    private func onceMore(_ id: ItemID, _ target: IngestTarget, _ url: URL, _ payload: Payload)
        async throws -> Payload?
    {
        var payload = payload
        var unread: [Int] = []
        if let known = payload.unread {
            unread = known
        } else {
            unread = try await store.unreadPages(id)
        }
        if let page = unread.first {
            let heard = try await reader.holding(url, limit: limit) {
                try await $0.wordsOnceMore(page)
            }
            if let trouble = heard.trouble, trouble.passing != nil { throw trouble }
            if let words = heard.words.first {
                try await store.recordPageText(
                    id, page, words, of: target.originalPath, turn: target.turn)
            }
            unread.removeFirst()
            payload.unread = unread
            if !unread.isEmpty, mayGoOn(&payload, heard) { return payload }
        }
        try await store.endPageTexts(id, turn: target.turn)
        return nil
    }

    // MARK: Small: poster, 256, colours

    private func small(_ id: ItemID, _ target: IngestTarget, _ url: URL, _ payload: Payload)
        async throws -> Outcome?
    {
        var events: [IngestEvent] = []
        let layout = self.layout
        let media = payload.media ?? "image"
        var next = payload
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
            let frame = try await IngestExecutor.deadline(limit: decodeLimit) {
                try await Rendering.videoFrame(of: url, duration: duration, maxPixel: 1536)
            }
            try await IngestExecutor.run(limit: decodeLimit) { awaited in
                try write(frame, id, .poster, layout, quality: 0.78, awaited)
            }
            events.append(.variant(id, .poster))
            thumb = try await IngestExecutor.run(limit: decodeLimit) {
                try Rendering.scaled(frame, longEdge: 256)
            }
        } else {
            // Somebody watches it come in: its card, which shows the 768, has a picture from the first
            // look on.
            let isWatched = payload.behind != nil || payload.isFirst == true
            thumb =
                try await IngestExecutor.run(limit: decodeLimit) { awaited in
                    guard isWatched else {
                        return try Rendering.thumbnail(of: url, maxPixel: 256)
                    }
                    let medium = try Rendering.thumbnail(of: url, maxPixel: 768)
                    try write(medium, id, .thumb768, layout, quality: 0.78, awaited)
                    return try Rendering.scaled(medium, longEdge: 256)
                }
            if isWatched {
                events.append(.variant(id, .thumb768))
                next.hasCard = true
            }
        }
        let appearance = try await IngestExecutor.run(limit: decodeLimit) { awaited in
            try write(thumb, id, .thumb256, layout, quality: 0.7, awaited)
            // Of a video or an animation that lay there before.
            if payload.force, media == "image" {
                try awaited.leave { layout.remove(id, .poster) }
            }
            return AppearanceExtractor.extract(from: thumb)
        }
        events.append(.variant(id, .thumb256))
        guard
            try await store.recordAppearance(
                id, placeholder: appearance.placeholder, palette: appearance.palette,
                of: target.originalPath, turn: target.turn)
        else { return nil }
        events.append(.appearance(id))
        return Outcome(events: events, next: [Self.spec(.large, id, payload: next)])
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
                big = try await IngestExecutor.run(limit: decodeLimit) {
                    try Rendering.thumbnail(of: poster, maxPixel: 1536)
                }
            } else {
                let duration = payload.duration
                big = try await IngestExecutor.deadline(limit: decodeLimit) {
                    try await Rendering.videoFrame(of: url, duration: duration, maxPixel: 1536)
                }
            }
        } else {
            big =
                try await IngestExecutor.run(limit: decodeLimit) {
                    try Rendering.thumbnail(of: url, maxPixel: 1536)
                }
        }
        var events: [IngestEvent] = []
        let animated = media == "animated"
        let hasMedium = payload.hasCard == true && layout.existing(id, .thumb768) != nil
        try await IngestExecutor.run(limit: decodeLimit) { awaited in
            let medium = try Rendering.scaled(big, longEdge: 768)
            if !hasMedium {
                try write(medium, id, .thumb768, layout, quality: 0.78, awaited)
            }
            try write(big, id, .thumb1536, layout, quality: 0.78, awaited)
            // A still frame for animated images, so a poster can be asked for any item.
            if animated { try write(medium, id, .poster, layout, quality: 0.78, awaited) }
        }
        guard try await store.ingestTarget(id)?.isStill(target) == true else { return nil }
        if !hasMedium { events.append(.variant(id, .thumb768)) }
        events.append(.variant(id, .thumb1536))
        if animated { events.append(.variant(id, .poster)) }
        return Outcome(events: events)
    }

    private func write(
        _ image: CGImage, _ id: ItemID, _ variant: MediaVariant, _ layout: DerivedLayout,
        quality: Double, _ awaited: Awaited
    ) throws {
        let ext = try DerivedEncoder.write(
            image, layout: layout, id: id, variant: variant, quality: quality, heic: heic,
            awaited: awaited)
        try awaited.leave { layout.removeStale(id, variant, keeping: ext) }
    }
}

extension SquurlIngest {
    /// Whether the previews of such a file are drawn at their size, however small it says it is: a page,
    /// an SVG. Those of every other picture are never larger than it.
    public static func isDrawn(mime: String?) -> Bool {
        mime == "application/pdf" || mime == "image/svg+xml"
    }
}
