import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// Contact sheets (contract 1.1.0; packages/api/README.md, "Contact sheets"): which items stand on
/// one, what stands in each place, and whose turn it is. `SheetArtist` draws them.
extension Handlers {
    static func itemsSheet(_ call: Call, _ params: API.ItemsSheetParams) async throws
        -> API.ItemsSheetResult
    {
        if RecordedReads.kinds.contains(call.caller.kind) {
            try await call.store.checkReadBatch(call.context)
        }
        return try await call.core.sheetTurns.turn(call.caller.id) {
            let found = try await sheetItems(call, params)
            // Before the previews are looked for (`pictureVersions`).
            let versions = try await call.store.pictureVersions(of: found.records.map(\.id))
            let locator = MediaLocator(store: call.store)
            var places: [SheetPlace] = []
            var marks: [String?] = []
            for (index, record) in found.records.enumerated() {
                let hasLarge = await locator.locate(record.id, .thumb1536) != nil
                marks.append(versions[record.id]?.text(hasLarge: hasLarge))
                places.append(
                    try await place(record, number: found.reached + index + 1, call.store))
            }
            let (shows, picture) = try await call.core.drawSheet(
                places, side: params.maxSide ?? API.Limits.sheetSideDefault,
                numbers: params.numbers ?? true,
                forReader: call.caller.kind == .agent || call.caller.kind == .cli)
            return API.ItemsSheetResult(
                total: found.total,
                entries: found.records.indices.map { index in
                    let (record, place) = (found.records[index], places[index])
                    return API.SheetEntry(
                        number: place.number, id: record.id,
                        kind: API.ItemKind(rawValue: record.kind.rawValue) ?? .file,
                        name: place.name.isEmpty
                            ? nil : ItemNames.short(place.name, units: API.Limits.sheetNameMax),
                        plays: place.plays, shows: shows[index],
                        pictureVersion: shows[index] == .picture ? marks[index] : nil)
                },
                missing: found.missing, picture: picture, cursor: found.cursor)
        }
    }

    private struct SheetItems {
        var records: [ItemRecord]
        var missing: [ItemID] = []
        var total: Int
        /// The number the sheet before ended with.
        var reached = 0
        var cursor: String?
    }

    /// The items asked for by id, or a page of what `items.query` finds. That command answers the
    /// second, so a sheet never shows an item it would not.
    private static func sheetItems(_ call: Call, _ params: API.ItemsSheetParams) async throws
        -> SheetItems
    {
        if let ids = params.ids {
            let beside = [
                ("filter", params.filter != nil), ("sort", params.sort != nil),
                ("limit", params.limit != nil), ("cursor", params.cursor != nil),
            ]
            let issues = beside.filter(\.1).map {
                API.ValidationIssue(path: "$.params.\($0.0)", message: "not together with ids")
            }
            guard issues.isEmpty else {
                throw CoreError.invalid("\(call.command): invalid request", issues: issues)
            }
            var seen = Set<ItemID>()
            let wanted = ids.filter { seen.insert($0).inserted }
            let records = try await call.store.items(wanted)
            let found = Set(records.map(\.id))
            return SheetItems(
                records: records, missing: wanted.filter { !found.contains($0) },
                total: records.count)
        }
        var reached = 0
        var cursor: String?
        if let given = params.cursor {
            guard let known = SheetCursor(given) else {
                throw CoreError(.cursorExpired, "this cursor can no longer be used; query again")
            }
            (reached, cursor) = (known.reached, known.query)
        }
        let page = try await itemsQuery(
            call,
            API.ItemsQueryParams(
                filter: params.filter, sort: params.sort,
                limit: params.limit ?? API.Limits.sheetItemsMax, cursor: cursor))
        let records = try await call.store.items(page.rows.map(\.id))
        return SheetItems(
            records: records, total: page.total, reached: reached,
            cursor: page.cursor.map {
                SheetCursor(reached: reached + records.count, query: $0).text
            })
    }

    /// What an item has to show, before any picture is opened.
    private static func place(_ record: ItemRecord, number: Int, _ store: LibraryStore) async throws
        -> SheetPlace
    {
        let name = ItemNames.name(
            ItemNames.Facts(
                kind: record.kind.rawValue, title: record.title, sourceTitle: record.sourceTitle,
                fileName: record.originalName, url: record.url, note: record.note))
        let kind =
            switch record.kind {
            case .image: "Picture"
            case .gif: "GIF"
            case .video: "Video"
            case .url: "Link"
            case .post: "Post"
            case .note: "Note"
            case .file: "File"
            }
        return SheetPlace(
            number: number, name: name, kind: kind,
            plays: record.kind == .video || record.kind == .gif || (record.duration ?? 0) > 0,
            content: try await content(record, store))
    }

    private static func content(_ record: ItemRecord, _ store: LibraryStore) async throws
        -> SheetPlace.Content
    {
        if record.kind == .note { return .note(noteWords(record)) }
        guard let target = try await store.ingestTarget(record.id), target.originalPath != nil
        else {
            return .named
        }
        let locator = MediaLocator(store: store)
        var previews: [URL] = []
        for variant in MediaVariant.thumbnails {
            if let file = await locator.locate(record.id, variant) { previews.append(file) }
        }
        if !previews.isEmpty { return .picture(previews) }
        if target.state == .pending { return .pending }
        // Without a picture these are still known by what they are called.
        return [.url, .post, .file].contains(record.kind) ? .named : .unavailable
    }

    /// As much of a note as a place could ever show.
    private static let noteLetters = 1200

    /// A note's title and words, its lines kept, each as clean as a name.
    private static func noteWords(_ record: ItemRecord) -> String {
        [record.title, record.note].compactMap(\.self).flatMap { text in
            // By scalars: a single letter can be as long as the whole note.
            String(String.UnicodeScalarView(text.unicodeScalars.prefix(noteLetters)))
                .split(whereSeparator: \.isNewline)
        }
        .map { ItemNames.clean(String($0), max: noteLetters) }
        .filter { !$0.isEmpty }
        .joined(separator: "\n")
    }
}

/// `items.sheet`'s cursor: `items.query`'s own behind the number reached, `s<number>.<cursor>`.
struct SheetCursor: Equatable {
    var reached: Int
    var query: String

    init(reached: Int, query: String) {
        (self.reached, self.query) = (reached, query)
    }

    init?(_ text: String) {
        let parts = text.split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2, parts[0].first == "s", !parts[1].isEmpty,
            parts[0].count <= 10, parts[0].dropFirst().utf8.allSatisfy({ (48...57).contains($0) }),
            let reached = Int(parts[0].dropFirst())
        else { return nil }
        self.init(reached: reached, query: String(parts[1]))
    }

    var text: String { "s\(reached).\(query)" }
}

/// One sheet at a time for each client. The next wait in line, and more than a few are refused, so no
/// program can have the Mac draw without end.
final class SheetTurns: Sendable {
    static let waitingMax = 8

    private struct Line {
        var count = 0
        var end: Task<Void, Never>?
    }
    private let lines = Mutex<[ClientID: Line]>([:])

    /// How many stand behind the one that is being drawn.
    func waiting(_ client: ClientID) -> Int {
        lines.withLock { max(0, ($0[client]?.count ?? 0) - 1) }
    }

    func turn<T: Sendable>(
        _ client: ClientID, _ work: @escaping @Sendable () async throws -> T
    ) async throws -> T {
        let task: Task<T, any Error>? = lines.withLock { lines in
            var line = lines[client] ?? Line()
            guard line.count <= Self.waitingMax else { return nil }
            let before = line.end
            let task = Task<T, any Error> {
                await before?.value
                try Task.checkCancellation()
                return try await work()
            }
            line.count += 1
            line.end = Task { _ = await task.result }
            lines[client] = line
            return task
        }
        guard let task else {
            throw CoreError(
                .libraryLocked, "other contact sheets are being drawn; try again shortly",
                details: ["reason": .string("busy")], retryable: true)
        }
        defer {
            lines.withLock { lines in
                lines[client]?.count -= 1
                if lines[client]?.count == 0 { lines[client] = nil }
            }
        }
        return try await withTaskCancellationHandler {
            try await task.value
        } onCancel: {
            task.cancel()
        }
    }
}

extension Core {
    /// Draws the places. `forReader`: the caller reads files itself, so the picture is left for it
    /// (`BoardPictureFiles`); for anyone else there is nothing to keep it for.
    func drawSheet(_ places: [SheetPlace], side: Int, numbers: Bool, forReader: Bool) async throws
        -> (shows: [API.SheetShows], picture: API.SheetPicture?)
    {
        guard !places.isEmpty else { return ([], nil) }
        let artist = SheetArtist(previewsIn: store.package.derivedURL)
        do {
            let sheet = try await whileAllowed {
                try await artist.draw(places, side: side, numbers: numbers)
            }
            var path: String?
            if forReader {
                let file = try pictures.place("jpg")
                do { try sheet.jpeg.write(to: file, options: .withoutOverwriting) } catch {
                    pictures.remove(file)
                    throw error
                }
                guard pictures.keep(file) else { throw CancellationError() }
                path = file.path(percentEncoded: false)
            }
            return (
                sheet.shows,
                API.SheetPicture(
                    width: sheet.width, height: sheet.height, mime: "image/jpeg",
                    byteSize: sheet.jpeg.count, path: path)
            )
        } catch {
            log("items.sheet: not drawn: \(String(reflecting: error))")
            throw CoreError(
                .internal, "the contact sheet could not be drawn", retryable: true)
        }
    }
}
