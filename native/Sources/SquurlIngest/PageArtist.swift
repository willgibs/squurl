import Foundation
import ImageIO
import PDFKit
import SquurlModels
import SquurlStore
import Synchronization
import UniformTypeIdentifiers

/// A picture of a PDF's page as the interface asks for it: the media address's last part.
/// `page.<n>.w<px>` is page n, whole and that wide. `page.<n>.z<scale>.<x>.<y>.<w>.<h>` is what
/// stands in a window of w by h pixels at x, y of that page, drawn `scale` thousandths of a pixel
/// to the point: what is on screen of a page looked at closely, at the screen's own pixels.
public struct PageAsk: Hashable, Sendable {
    enum Shape: Hashable, Sendable {
        case whole(width: Int)
        case part(scale: Int, x: Int, y: Int, width: Int, height: Int)
    }

    let id: ItemID
    let page: Int
    let shape: Shape

    /// The longest side and the most pixels of one picture. A page that would be more is drawn
    /// smaller; a part that would be is refused.
    static let sideMax = 8192
    static let pixelsMax = 24_000_000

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

/// Counts and draws the pages of saved PDFs when they are looked at. Nothing is written to the disk: finished
/// pictures are kept in memory up to `room`, and the PDF drawn last stays open for a moment, since
/// the next page is most likely one of its own.
public actor PageArtist {
    private let store: LibraryStore
    private let door: PDFDoor
    private let limit: Duration
    private let room: Int
    private var kept: [Key: (data: Data, used: Int)] = [:]
    private var bytes = 0
    private var uses = 0
    private let last = LastPDF()
    private var closing: Task<Void, Never>?

    private struct Key: Hashable {
        let ask: PageAsk
        let file: LastPDF.File
    }

    public init(store: LibraryStore, limit: Duration = .seconds(20), room: Int = 64_000_000) {
        self.store = store
        self.door = PDFDoor(store.openings)
        self.limit = limit
        self.room = room
    }

    /// The picture as a JPEG; nil when there is none to give: no such page, a PDF that is locked,
    /// unreadable or set aside, or one that took too long.
    public func picture(_ ask: PageAsk) async -> Data? {
        guard let known = try? await store.pdfPages(ask.id), known.isPDF, let pages = known.pages,
            pages.state == .ready, ask.page <= pages.count,
            let original = try? await store.originalFileURL(for: ask.id),
            let url = DerivedLayout.resolvedInside(original, root: store.package.originalsURL),
            let file = LastPDF.File(url)
        else { return nil }
        let key = Key(ask: ask, file: file)
        uses += 1
        defer { closeSoon() }
        if let data = kept[key]?.data {
            kept[key]?.used = uses
            return data
        }
        let last = self.last
        do {
            let data = try await door.open(
                ask.id, .page(ask.page), limit: limit, qos: .userInitiated
            ) {
                try last.draw(ask, in: file)
            }
            keep(data, key)
            return data
        } catch {
            return nil
        }
    }

    /// Counts the pages of a PDF nothing is known of yet, for the person who opened it: at once, and
    /// also while the queue stands still (Low Power Mode, heat). Its words wait for the queue.
    public func count(_ id: ItemID) async throws {
        guard let target = try await store.ingestTarget(id), let path = target.originalPath,
            let original = try await store.originalFileURL(for: id),
            let url = DerivedLayout.resolvedInside(original, root: store.package.originalsURL)
        else { return }
        let facts: PDFFacts
        do {
            facts = try await door.open(id, .facts, limit: limit, qos: .userInitiated) {
                PDFFile.facts(of: url)
            }
        } catch IngestError.timedOut {
            facts = .unreadable
        }
        try await store.recordPDF(id, facts, of: path, unlessKnown: true)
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
        closing = Task { [weak self] in
            try? await Task.sleep(for: .seconds(30))
            if !Task.isCancelled { await self?.letGo() }
        }
    }

    /// Lets go of the open PDF and of every picture: nobody has looked at a page for a while.
    private func letGo() {
        last.close()
        kept = [:]
        bytes = 0
    }
}

/// The PDF drawn last. A drawing takes it out and puts it back when it has ended, so no two ever
/// have it in hand: what hangs keeps it, and the next opens the PDF anew.
private final class LastPDF: Sendable {
    private final class Opened: @unchecked Sendable {
        let file: File
        let document: PDFDocument

        init?(_ file: File) {
            guard let document = PDFDocument(url: file.url) else { return nil }
            (self.file, self.document) = (file, document)
        }
    }

    /// Which file, and which writing of it: one replaced outside Squurl is another.
    struct File: Hashable, Sendable {
        let url: URL
        let size: Int
        let changed: Date

        init?(_ url: URL) {
            guard
                let values = try? url.resourceValues(forKeys: [
                    .fileSizeKey, .contentModificationDateKey,
                ]), let size = values.fileSize, let changed = values.contentModificationDate
            else { return nil }
            (self.url, self.size, self.changed) = (url, size, changed)
        }
    }

    private let opened = Mutex<Opened?>(nil)

    func close() { opened.withLock { $0 = nil } }

    func draw(_ ask: PageAsk, in file: File) throws -> Data {
        let taken = opened.withLock { opened in
            defer { opened = nil }
            return opened
        }
        guard let pdf = taken.flatMap({ $0.file == file ? $0 : nil }) ?? Opened(file) else {
            throw IngestError.unreadable("not a valid PDF")
        }
        defer { opened.withLock { $0 = pdf } }
        return try Self.draw(ask, of: pdf.document)
    }

    private static func draw(_ ask: PageAsk, of document: PDFDocument) throws -> Data {
        guard !document.isLocked, let page = document.page(at: ask.page - 1),
            let size = page.pageRef.map(PDFFile.size(of:))
        else { throw IngestError.unreadable("no such page") }
        let scale: Double
        let part: CGRect
        switch ask.shape {
        case .whole(let width):
            // Not more pixels than one picture may have, however long the page is.
            let full = Double(width) / size.width
            let most = min(
                Double(PageAsk.sideMax) / max(size.width, size.height),
                (Double(PageAsk.pixelsMax) / (size.width * size.height)).squareRoot())
            scale = min(full, most)
            part = CGRect(
                x: 0, y: 0, width: max(1, (size.width * scale).rounded()),
                height: max(1, (size.height * scale).rounded()))
        case .part(let thousandths, let x, let y, let width, let height):
            scale = Double(thousandths) / 1000
            part = CGRect(x: x, y: y, width: width, height: height)
        }
        let image = try PDFFile.draw(page, size, scale: scale, part: part)
        let data = NSMutableData()
        guard
            let jpeg = CGImageDestinationCreateWithData(
                data, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw IngestError.encodeFailed("no jpeg encoder") }
        CGImageDestinationAddImage(
            jpeg, image, [kCGImageDestinationLossyCompressionQuality: 0.95] as CFDictionary)
        guard CGImageDestinationFinalize(jpeg) else {
            throw IngestError.encodeFailed("jpeg encoding failed")
        }
        return data as Data
    }
}
