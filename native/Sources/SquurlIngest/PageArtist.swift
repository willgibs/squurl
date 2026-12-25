import Foundation
import SquurlModels
import SquurlStore

/// A picture of a PDF's page as the interface asks for it: the media address's last part.
/// `page.<n>.w<px>` is page n, whole and that wide. `page.<n>.z<scale>.<x>.<y>.<w>.<h>` is what
/// stands in a window of w by h pixels at x, y of that page, drawn `scale` thousandths of a pixel
/// to the point: what is on screen of a page looked at closely, at the screen's own pixels.
public struct PageAsk: Hashable, Sendable {
    package enum Shape: Hashable, Sendable {
        case whole(width: Int)
        case part(scale: Int, x: Int, y: Int, width: Int, height: Int)

        /// The same at half the size, for a page that takes too much memory at the whole.
        var smaller: Shape {
            switch self {
            case .whole(let width): .whole(width: max(1, width / 2))
            case .part(let scale, let x, let y, let width, let height):
                .part(
                    scale: max(1, scale / 2), x: x / 2, y: y / 2, width: max(1, width / 2),
                    height: max(1, height / 2))
            }
        }
    }

    let id: ItemID
    let page: Int
    let shape: Shape

    /// The longest side and the most pixels of one picture. A page that would be more is drawn
    /// smaller; a part that would be is refused.
    package static let sideMax = 8192
    package static let pixelsMax = 24_000_000

    /// From the page's own request, so from outside: nil for anything but the two forms above.
    public init?(item: String, variant: String) {
        guard let id = ItemID(item) else { return nil }
        let parts = variant.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        guard parts.count >= 3, parts[0] == "page",
            let page = Self.number(parts[1], 1...LibraryStore.pdfPagesMax)
        else { return nil }
        (self.id, self.page) = (id, page)
        if parts.count == 3, parts[2].first == "w",
            let width = Self.number(String(parts[2].dropFirst()), 1...Self.sideMax)
        {
            shape = .whole(width: width)
        } else if parts.count == 7, parts[2].first == "z",
            let scale = Self.number(String(parts[2].dropFirst()), 1...64_000),
            let x = Self.number(parts[3], 0...100_000_000),
            let y = Self.number(parts[4], 0...100_000_000),
            let width = Self.number(parts[5], 1...Self.sideMax),
            let height = Self.number(parts[6], 1...Self.sideMax),
            width * height <= Self.pixelsMax
        {
            shape = .part(scale: scale, x: x, y: y, width: width, height: height)
        } else {
            return nil
        }
    }

    private static func number(_ text: String, _ range: ClosedRange<Int>) -> Int? {
        guard text.utf8.allSatisfy({ (48...57).contains($0) }), let number = Int(text) else {
            return nil
        }
        return range.contains(number) ? number : nil
    }
}

/// What there is to show of a page.
public enum PagePicture: Sendable, Equatable {
    /// A whole JPEG; of an SVG a PNG, since it can be clear.
    case drawn(Data)
    /// There is none: no such page, a PDF that is locked, unreadable or set aside, or a page that
    /// cannot be drawn.
    case missing
    /// Not this time: the helper did not start or was too slow, the library did not answer, the file
    /// is just being replaced. Asked again, it can come.
    case notNow
}

/// Counts and draws the pages of saved PDFs when they are looked at, and SVGs, which are one page here. Nothing is written to the disk:
/// finished pictures are kept in memory up to `room`, and the helper that drew the last one stays
/// for a moment, since the next page is most likely of the same PDF.
public actor PageArtist {
    private let store: LibraryStore
    private let reader: PDFReader
    private let drawings: SVGReader
    private let limit: Duration
    private let room: Int
    private let rest: Duration
    private var kept: [Key: (data: Data, used: Int)] = [:]
    private var bytes = 0
    private var uses = 0
    /// Pages that were not drawn, so that looking at one again costs nothing.
    private var failed: [Page: Failure] = [:]
    private var closing: Task<Void, Never>?
    /// To count the pages may take as long as it may in the background (`IngestConfiguration`).
    static let countPatience = 3

    private struct Key: Hashable {
        let ask: PageAsk
        let file: PDFIdentity
    }

    private struct Page: Hashable {
        let number: Int
        let file: PDFIdentity
    }

    private enum Failure {
        /// It brought its helper down, or macOS cannot draw it.
        case forGood
        /// It took too long, which a busy Mac can make it: tried once more when it is asked for,
        /// and after the second time not until nobody has looked for a while.
        case slow(times: Int)

        var isOver: Bool {
            if case .slow(let times) = self { times > 1 } else { true }
        }
    }

    public init(
        store: LibraryStore, tool: PDFTool = .standard, drawing: PDFTool = .drawing,
        limit: Duration = .seconds(20),
        room: Int = 64_000_000, log: @escaping @Sendable (String) -> Void = { _ in }
    ) {
        self.init(
            store: store,
            reader: PDFReader(tool, calm: false, rest: .seconds(30), log: log),
            drawings: SVGReader(drawing, calm: false, rest: .seconds(30), log: log), limit: limit,
            room: room)
    }

    init(
        store: LibraryStore, reader: PDFReader,
        drawings: SVGReader = SVGReader(.drawing, calm: false, rest: .seconds(30)),
        limit: Duration = .seconds(20),
        room: Int = 64_000_000, rest: Duration = .seconds(30)
    ) {
        self.store = store
        self.reader = reader
        self.drawings = drawings
        self.limit = limit
        self.room = room
        self.rest = rest
    }

    /// The picture of a page or a part of it.
    public func picture(_ ask: PageAsk) async -> PagePicture {
        do { return try await found(ask) } catch { return .notNow }
    }

    /// Throws what passes: it says nothing of the page.
    private func found(_ ask: PageAsk) async throws -> PagePicture {
        guard let known = try await store.pdfPages(ask.id) else { return .missing }
        if known.isPDF {
            guard let pages = known.pages, pages.state != .again else { return .notNow }
            guard pages.state == .ready, ask.page <= pages.count else { return .missing }
        } else {
            // One that did not get its pictures is not tried here.
            guard ask.page == 1, let target = try await store.ingestTarget(ask.id),
                target.state == .ready, let url = target.originalURL, MediaProbe.isSVG(url)
            else { return .missing }
        }
        guard let original = try await store.originalFileURL(for: ask.id),
            let url = DerivedLayout.resolvedInside(original, root: store.package.originalsURL)
        else { return .missing }
        guard let file = PDFIdentity(url) else { return .notNow }
        let key = Key(ask: ask, file: file)
        uses += 1
        defer { closeSoon() }
        if let data = kept[key]?.data {
            kept[key]?.used = uses
            return .drawn(data)
        }
        let page = Page(number: ask.page, file: file)
        if failed[page]?.isOver == true { return .missing }
        do {
            let data = try await known.isPDF ? drawn(ask, url) : drawnSVG(ask, url)
            keep(data, key)
            failed[page] = nil
            return .drawn(data)
        } catch PDFTrouble.tooSlow {
            if case .slow(let times) = failed[page] {
                failed[page] = .slow(times: times + 1)
                return .missing
            }
            failed[page] = .slow(times: 1)
            return .notNow
        } catch PDFTrouble.ended {
            failed[page] = .forGood
            return .missing
        } catch is IngestError {
            failed[page] = .forGood
            return .missing
        }
    }

    /// Drawn as asked for or, when that takes more memory than a helper may have, half as large.
    private func drawn(_ ask: PageAsk, _ url: URL) async throws -> Data {
        do {
            return try await reader.ask(.page(ask.page, ask.shape), of: url, limit: limit)
        } catch PDFTrouble.ended(memory: true) {
            return try await reader.ask(.page(ask.page, ask.shape.smaller), of: url, limit: limit)
        }
    }

    /// Nothing comes in the place of one that is too much: its picture is there, from farther away.
    private func drawnSVG(_ ask: PageAsk, _ url: URL) async throws -> Data {
        try await drawings.ask(.page(ask.shape), of: url, limit: min(limit, .seconds(10)))
    }

    /// Counts the pages of a PDF nothing is known of yet, for the person who opened it: at once, and
    /// also while the queue stands still (Low Power Mode, heat). Its words wait for the queue.
    /// Without a helper to ask, nothing is known of it still.
    public func count(_ id: ItemID) async throws {
        guard let target = try await store.ingestTarget(id), let path = target.originalPath,
            let original = try await store.originalFileURL(for: id),
            let url = DerivedLayout.resolvedInside(original, root: store.package.originalsURL)
        else { return }
        do {
            // What a page may take is too short for a verdict on the whole PDF, which this can come to.
            let facts = try await reader.facts(of: url, limit: limit * Self.countPatience)
            try await store.recordPDF(
                id, facts, of: path, unlessKnown: true, turn: target.turn)
        } catch let trouble as PDFTrouble {
            if trouble.passing != nil { return }
            try await store.setPDFAside(id, of: path, turn: target.turn)
        }
    }

    /// The helper that has a PDF in hand now, for the smoke run: its process, and whether it stands
    /// behind its wall.
    public var helper: (pid: pid_t, walled: Bool)? { reader.helper.map { ($0.pid, $0.walled) } }

    /// The one that has an SVG in hand.
    public var drawingHelper: pid_t? { drawings.helper?.pid }

    /// Lets go of everything, the helpers too, for a library that closes.
    public func close() {
        closing?.cancel()
        letGo()
        reader.close()
        drawings.close()
    }

    private func keep(_ data: Data, _ key: Key) {
        guard kept.updateValue((data, uses), forKey: key) == nil else { return }
        bytes += data.count
        while bytes > room, let oldest = kept.min(by: { $0.value.used < $1.value.used }) {
            bytes -= oldest.value.data.count
            kept[oldest.key] = nil
        }
    }

    private func closeSoon() {
        closing?.cancel()
        closing = Task { [weak self, rest] in
            try? await Task.sleep(for: rest)
            if !Task.isCancelled { await self?.letGo() }
        }
    }

    /// Lets go of every picture: nobody has looked at a page for a while.
    private func letGo() {
        kept = [:]
        bytes = 0
        failed = failed.filter { if case .forGood = $0.value { true } else { false } }
    }
}
