import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// A board as it is handed to whoever draws it: everything that is on it and how it is to look. The
/// page that draws it (`packages/app/src/boards/still.ts`) reads it as JSON and asks for nothing else
/// but the items' files.
public struct BoardSheet: Encodable, Sendable {
    public var nodes: [API.BoardNode]
    public var items: [API.BoardItem]
    /// The records of the items on it.
    public var records: [API.Item]
    /// Items whose file is not in the library.
    public var missing: [ItemID]
    public var frameId: NodeID?
    public var scale: Double
    public var maxSide: Int
    public var background: API.BoardBackground
    /// Only of a PDF: whether pages that say who made what follow the board's own.
    public var credits = false
    /// Only of a movie: its pixels, how long a stop stays, and how many seconds each item takes that
    /// plays. The others stand.
    public var size: Size?
    public var pace: API.BoardMoviePace?
    public var loops: [String: Double]?

    public struct Size: Encodable, Sendable, Equatable {
        public var w: Int
        public var h: Int

        public init(w: Int, h: Int) {
            self.w = w
            self.h = h
        }
    }

    public init(
        nodes: [API.BoardNode], items: [API.BoardItem], records: [API.Item], missing: [ItemID] = [],
        frameId: NodeID? = nil, scale: Double = 1, maxSide: Int = API.Limits.boardPictureMaxSide,
        background: API.BoardBackground = .light
    ) {
        self.nodes = nodes
        self.items = items
        self.records = records
        self.missing = missing
        self.frameId = frameId
        self.scale = scale
        self.maxSide = maxSide
        self.background = background
    }
}

/// A board as it was drawn.
public struct DrawnBoard: Sendable, Equatable {
    public var width: Int
    public var height: Int
    /// Pixels for one of the board's: less than asked for when a side would have been too long.
    public var scale: Double

    public init(width: Int, height: Int, scale: Double) {
        self.width = width
        self.height = height
        self.scale = scale
    }
}

/// A board as a PDF.
public struct DrawnPages: Sendable, Equatable {
    public var pages: Int
    public var bytes: Int

    public init(pages: Int, bytes: Int) {
        self.pages = pages
        self.bytes = bytes
    }
}

/// A board as a movie.
public struct DrawnMovie: Sendable, Equatable {
    public var width: Int
    public var height: Int
    public var seconds: Double
    public var bytes: Int
    /// What was to play and could not: it stands as its picture.
    public var stands: [ItemID]

    public init(width: Int, height: Int, seconds: Double, bytes: Int, stands: [ItemID] = []) {
        self.width = width
        self.height = height
        self.seconds = seconds
        self.bytes = bytes
        self.stands = stands
    }
}

/// How far a movie is: so many of its seconds are made.
public struct MovieDrawn: Sendable, Equatable {
    public var done: Double
    public var of: Double

    public init(done: Double, of: Double) {
        self.done = done
        self.of = of
    }
}

/// How far a PDF is: so many of its pages are drawn.
public struct PagesDrawn: Sendable, Equatable {
    public var done: Int
    public var of: Int

    public init(done: Int, of: Int) {
        self.done = done
        self.of = of
    }
}

/// Draws boards. Only the app can: the interface's own code draws them, and the core has none of it.
public protocol BoardArtist: Sendable {
    /// Draws the board as a PNG at `file`. Never waits without end; what it leaves at `file` when it
    /// throws is the caller's to remove. `person`: someone at the Mac waits for it, so it comes before
    /// what programs asked for.
    func draw(_ sheet: BoardSheet, to file: URL, person: Bool) async throws -> DrawnBoard
    /// Draws the board as a PDF at `file`, a page for each frame in the order Present shows them, under
    /// `title`. Only a person asks for one. `drawn` hears of every page.
    func drawPages(
        _ sheet: BoardSheet, title: String, to file: URL,
        drawn: @escaping @Sendable (PagesDrawn) -> Void
    ) async throws -> DrawnPages
    /// Makes a movie of the board at `file`, the way Present goes, with what `loops` names playing. Only
    /// a person asks for one. `drawn` hears how far it is.
    func drawMovie(
        _ sheet: BoardSheet, to file: URL, drawn: @escaping @Sendable (MovieDrawn) -> Void
    ) async throws -> DrawnMovie
}

/// Why a board was not drawn.
public enum BoardArtistError: Error, Equatable, Sendable {
    /// Enough others wait already.
    case busy
    case tookTooLong
    /// It would have so many pages, more than a PDF may have.
    case tooManyPages(Int)
    /// It would take so many seconds, more than a movie may.
    case tooLong(Double)
    /// Nothing on it can be shown: it has frames with nothing in them.
    case nothing
    /// The disk is full.
    case noRoom
    /// What went wrong, for the log alone.
    case failed(String)
}

/// The pictures of boards, and contact sheets, in the library's package: `tmp/pictures`, which nobody but this user
/// reads, no backup takes and no more than a few files are ever in. A picture is there for its
/// reader to fetch, not to be kept.
final class BoardPictureFiles: Sendable {
    /// How long a picture stays for the program it was drawn for.
    static let kept: Duration = .seconds(600)
    /// At most this many at once; a new one takes the place of the oldest.
    static let most = 8

    let folder: URL
    private let package: LibraryPackage
    private let kept: Duration
    /// What is there, the oldest first, each with the task that takes it away.
    private let there = Mutex<[(file: URL, end: Task<Void, Never>)]>([])
    /// The library is closing: no new picture is begun, and none that is still drawn stays.
    private let closed = Mutex(false)

    init(package: LibraryPackage, kept: Duration = BoardPictureFiles.kept) {
        self.package = package
        folder = package.root.appending(path: "tmp/pictures", directoryHint: .isDirectory)
        self.kept = kept
    }

    /// The library is open, and what is drawn stays until its reader has it.
    var isOpen: Bool { !closed.withLock { $0 } }

    /// A place for a new picture. The name is ours and no one can guess it.
    func place(_ type: String = "png") throws -> URL {
        if closed.withLock({ $0 }) { throw CancellationError() }
        // `tmp` itself may not be a link either: the picture has to lie in the package.
        try Self.makePrivate(folder)
        return folder.appending(path: "\(UUID().uuidString).\(type)")
    }

    /// Makes a folder of `tmp`, and that itself, for this user alone and for no backup.
    static func makePrivate(_ folder: URL) throws {
        for url in [folder.deletingLastPathComponent(), folder] { try makeOwn(url) }
        var folder = folder
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? folder.setResourceValues(values)
    }

    private static func makeOwn(_ url: URL) throws {
        let path = url.path(percentEncoded: false)
        let plain = path.hasSuffix("/") ? String(path.dropLast()) : path
        if mkdir(plain, 0o700) != 0, errno != EEXIST { throw CocoaError(.fileWriteUnknown) }
        var info = stat()
        guard lstat(plain, &info) == 0, info.st_mode & S_IFMT == S_IFDIR, info.st_uid == getuid()
        else { throw CocoaError(.fileWriteUnknown) }
        if info.st_mode & 0o777 != 0o700, chmod(plain, 0o700) != 0 {
            throw CocoaError(.fileWriteNoPermission)
        }
    }

    /// Leaves the picture for its reader, for a while. False when the library has closed: it goes.
    func keep(_ file: URL) -> Bool {
        let end = Task { [weak self, kept] in
            try? await Task.sleep(for: kept)
            guard !Task.isCancelled else { return }
            self?.remove(file)
        }
        let old = there.withLock { there -> [(file: URL, end: Task<Void, Never>)] in
            there.append((file, end))
            let over = there.prefix(max(0, there.count - Self.most))
            there.removeFirst(over.count)
            return Array(over)
        }
        for (file, end) in old {
            end.cancel()
            Self.delete(file)
        }
        // Looked at last, so that a closing that has just gone by leaves none behind either.
        guard closed.withLock({ $0 }) else { return true }
        remove(file)
        return false
    }

    func remove(_ file: URL) {
        let end = there.withLock { there -> Task<Void, Never>? in
            there.firstIndex { $0.file == file }.map { there.remove(at: $0).end }
        }
        end?.cancel()
        Self.delete(file)
    }

    /// Everything goes: when the library opens (what a crash left) and when it closes.
    func removeAll(closing: Bool) {
        closed.withLock { $0 = closing }
        let all = there.withLock { there -> [(file: URL, end: Task<Void, Never>)] in
            defer { there = [] }
            return there
        }
        for one in all { one.end.cancel() }
        package.removeTemporary("pictures")
    }

    private static func delete(_ url: URL) { try? FileManager.default.removeItem(at: url) }
}

extension Core {
    /// A board, or one frame of it, drawn into a file of the library's own. The caller owns the
    /// file: `pictures.keep` or `remove`.
    /// `seer`: for an agent an item out of sight is drawn as one that is gone.
    func drawBoard(
        _ params: API.BoardsPictureParams, person: Bool, for seer: Seer = .person
    ) async throws -> (drawn: DrawnBoard, file: URL) {
        guard let found = try await store.board(params.id) else {
            throw CoreError.notFound("board", params.id.rawValue)
        }
        var nodes = found.nodes
        if let id = params.frameId {
            guard let frame = nodes.first(where: { $0.id == id }) else {
                throw CoreError.notFound("frame", id.rawValue)
            }
            guard frame.frame != nil else {
                throw BoardOps.invalid(
                    "$.params.frameId", "\(id.rawValue) is not a frame", "boards.picture")
            }
            nodes = nodes.filter { $0.id == id || $0.frameId == id }
        }
        var sheet = try await sheet(nodes, found.items, for: "boards.picture", seer)
        sheet.frameId = params.frameId
        sheet.scale = params.scale ?? 1
        sheet.maxSide = params.maxSide ?? API.Limits.boardPictureMaxSide
        sheet.background = params.background ?? .light
        return try await drawn("boards.picture", "png") { [sheet] artist, file in
            try await artist.draw(sheet, to: file, person: person)
        }
    }

    /// The whole board as a PDF, into a file of the library's own, as `drawBoard` does it.
    func drawBoardPages(
        _ params: API.BoardsPdfParams, drawn: @escaping @Sendable (PagesDrawn) -> Void
    ) async throws -> (drawn: DrawnPages, file: URL) {
        guard let found = try await store.board(params.id) else {
            throw CoreError.notFound("board", params.id.rawValue)
        }
        var sheet = try await sheet(found.nodes, found.items, for: "boards.pdf", .person)
        sheet.background = params.background == .dark ? .dark : .light
        sheet.credits = params.credits == true
        return try await self.drawn("boards.pdf", "pdf") { [sheet] artist, file in
            try await artist.drawPages(sheet, title: found.board.name, to: file, drawn: drawn)
        }
    }

    /// A movie of the board, into a file of the library's own. What the person has hidden is in it, as it
    /// is on the board they see.
    func drawBoardMovie(
        _ params: API.BoardsMovieParams, drawn: @escaping @Sendable (MovieDrawn) -> Void
    ) async throws -> (drawn: DrawnMovie, file: URL) {
        guard let found = try await store.board(params.id) else {
            throw CoreError.notFound("board", params.id.rawValue)
        }
        var sheet = try await sheet(found.nodes, found.items, for: "boards.movie", .person)
        let (loops, stands) = await loops(sheet)
        sheet.background = params.background == .dark ? .dark : .light
        sheet.pace = params.pace ?? .calm
        sheet.loops = loops
        sheet.size =
            switch params.shape ?? .wide {
            case .wide: BoardSheet.Size(w: 1920, h: 1080)
            case .square: BoardSheet.Size(w: 1080, h: 1080)
            case .tall: BoardSheet.Size(w: 1080, h: 1920)
            }
        var made = try await self.drawn("boards.movie", "mp4") { [sheet] artist, file in
            try await artist.drawMovie(sheet, to: file, drawn: drawn)
        }
        made.drawn.stands = Array(Set(made.drawn.stands).union(stands)).sorted {
            $0.rawValue < $1.rawValue
        }
        return made
    }

    /// What plays on a board's movie, and what should and cannot.
    func boardLoops(_ id: BoardID) async throws -> (loops: [String: Double], stands: [ItemID]) {
        guard let found = try await store.board(id) else {
            throw CoreError.notFound("board", id.rawValue)
        }
        guard !found.nodes.isEmpty else { return ([:], []) }
        return await loops(try await sheet(found.nodes, found.items, for: "boards.loops", .person))
    }

    /// The items on a board's movie. With frames only what lies on one is, as the page has it (`looseOn`
    /// in packages/canvas): all else is for whoever made the board.
    private static func inMovie(_ nodes: [API.BoardNode]) -> Set<ItemID> {
        let frames = nodes.filter { $0.frame != nil }
        let known = Set(frames.map(\.id))
        let things = nodes.filter { $0.frame == nil }
        let framed = things.filter { thing in
            if let id = thing.frameId, known.contains(id) { return true }
            let (x, y) = (thing.x + thing.w / 2, thing.y + thing.h / 2)
            return frames.contains {
                x >= $0.x && x <= $0.x + $0.w && y >= $0.y && y <= $0.y + $0.h
            }
        }
        return Set((framed.isEmpty ? things : framed).compactMap { $0.item?.itemId })
    }

    private func loops(_ sheet: BoardSheet) async -> (loops: [String: Double], stands: [ItemID]) {
        let locator = MediaLocator(store: store)
        let gone = Set(sheet.missing)
        // A thing that is lifted out of its picture stands still.
        let shown = Self.inMovie(sheet.nodes.filter { $0.item?.lift == nil })
        let moving = sheet.items.filter {
            ($0.kind == .video || $0.kind == .gif) && shown.contains($0.id)
        }.map(\.id)
        var loops: [String: Double] = [:]
        var stands: [ItemID] = []
        await withTaskGroup(of: (ItemID, Double?).self) { group in
            var rest = moving[...]
            func next() {
                guard let id = rest.popFirst() else { return }
                group.addTask {
                    guard !gone.contains(id), let file = await locator.locate(id, .original)
                    else { return (id, nil) }
                    return (id, await MediaLoop.seconds(of: file))
                }
            }
            for _ in 0..<Self.looksAtOnce { next() }
            for await (id, seconds) in group {
                if let seconds { loops[id.rawValue] = seconds } else { stands.append(id) }
                next()
            }
        }
        return (loops, stands.sorted { $0.rawValue < $1.rawValue })
    }
    /// So many files are looked into at once for how long they play.
    private static let looksAtOnce = 8

    /// What `draw` made, in a new file; none is left when it failed.
    private func drawn<Drawn: Sendable>(
        _ command: String, _ type: String,
        _ draw: @escaping @Sendable (any BoardArtist, URL) async throws -> Drawn
    ) async throws -> (drawn: Drawn, file: URL) {
        guard let artist = artist.withLock({ $0 }) else {
            throw CoreError(.internal, "boards are drawn by the app, which is not here")
        }
        let file = try pictures.place(type)
        do {
            let made = try await whileAllowed { try await draw(artist, file) }
            // What the closing took away is handed to nobody as if it were there.
            guard pictures.isOpen else { throw CancellationError() }
            return (made, file)
        } catch {
            pictures.remove(file)
            throw notDrawn(error, command)
        }
    }

    /// These things of a board, with all that is needed to draw them.
    private func sheet(
        _ nodes: [API.BoardNode], _ items: [API.BoardItem], for command: String, _ seer: Seer
    ) async throws -> BoardSheet {
        var nodes = nodes
        guard !nodes.isEmpty else {
            throw CoreError(
                .conflict, "nothing on this board to draw",
                details: ["reason": .string("board_empty")])
        }
        if seer == .agent {
            let ids = nodes.compactMap { $0.item?.itemId?.rawValue }
            let out = try await store.outOfSight(among: Set(ids))
            for at in nodes.indices
            where nodes[at].item?.itemId.map(\.rawValue).map(out.contains) == true {
                nodes[at].item?.itemId = nil
            }
        }
        let shown = Set(nodes.compactMap { $0.item?.itemId })
        let records = try await store.items(Array(shown))
        guard Self.letters(nodes, records) <= Self.mostLetters else {
            throw notDrawn(BoardArtistError.tookTooLong, command)
        }
        let locator = MediaLocator(store: store)
        var missing: [ItemID] = []
        // A link is there without a file: with its picture gone it shows its words.
        for record in records
        where record.originalPath != nil && record.kind != .url && record.kind != .post {
            if await locator.locate(record.id, .original) == nil { missing.append(record.id) }
        }
        return BoardSheet(
            nodes: nodes, items: items.filter { shown.contains($0.id) },
            records: records.map(API.Item.init), missing: missing)
    }
}

extension Core {
    /// With more letters than this a board is not begun: WebKit paints about a million in twenty
    /// seconds, and goes on with one that was given up until it is done.
    static let mostLetters = 2_000_000

    /// About how many letters there are to paint. Of a note a card shows what it has room for: a letter
    /// takes some 100 square units, and past 4,000 the card has no more of it.
    private static func letters(_ nodes: [API.BoardNode], _ records: [ItemRecord]) -> Int {
        let notes = Dictionary(
            records.map { ($0.id, min(4000, $0.note?.utf16.count ?? 0)) }, uniquingKeysWith: max)
        return nodes.reduce(0) { sum, node -> Int in
            if let text = node.text { return sum + text.text.utf16.count }
            guard let id = node.item?.itemId, let note = notes[id] else { return sum }
            return sum + min(note, Int(node.w * node.h / 100))
        }
    }

    /// Does `work`, and gives it up once whoever asked for it may no longer be answered: paused or
    /// refused in the middle. Drawing takes up to half a minute, and longer in line.
    func whileAllowed<T: Sendable>(_ work: @escaping @Sendable () async throws -> T)
        async throws -> T
    {
        guard let allowed = Asking.stillAllowed else { return try await work() }
        return try await withThrowingTaskGroup(of: T?.self) { group in
            defer { group.cancelAll() }
            group.addTask { try await work() }
            group.addTask {
                while allowed() { try await Task.sleep(for: .milliseconds(250)) }
                return nil
            }
            guard let first = try await group.next(), let done = first, allowed() else {
                throw CancellationError()
            }
            return done
        }
    }

    /// What a client is told of a board that was not drawn; what happened is for the log.
    private func notDrawn(_ error: any Error, _ command: String) -> CoreError {
        switch error as? BoardArtistError {
        case .busy?:
            return CoreError(
                .libraryLocked, "other boards are being drawn; try again shortly",
                details: ["reason": .string("busy")], retryable: true)
        case .tookTooLong?:
            log("\(command): gave up on a board that took too long to draw")
            return CoreError(
                .internal,
                "the board took too long to draw; ask for a smaller picture, or for one frame",
                retryable: true)
        case .tooManyPages(let pages)?:
            let most = API.Limits.boardPdfPagesMax
            return CoreError(
                .conflict, "a PDF has \(most) pages at most, and this board would have \(pages)",
                details: [
                    "reason": .string("board_too_large"), "pages": .number(Double(pages)),
                    "most": .number(Double(most)),
                ])
        case .tooLong(let seconds)?:
            let most = API.Limits.boardMovieSecondsMax
            return CoreError(
                .conflict,
                "a movie is \(most) seconds at most, and this board’s would be \(Int(seconds.rounded(.up)))",
                details: [
                    "reason": .string("board_too_large"), "seconds": .number(seconds.rounded(.up)),
                    "most": .number(Double(most)),
                ])
        case .nothing?:
            return CoreError(
                .conflict, "nothing on this board to show",
                details: ["reason": .string("board_empty")])
        case .noRoom?:
            return CoreError(
                .conflict, "the disk has not enough room",
                details: ["reason": .string("no_room")])
        case .failed(let reason)?: log("\(command): not drawn: \(reason)")
        case nil: log("\(command): not drawn: \(String(reflecting: error))")
        }
        return CoreError(.internal, "the board could not be drawn", retryable: true)
    }
}

/// Why the app has no picture of a board to save or copy.
public struct BoardPictureError: Error, Sendable {
    public let error: API.ApiError
    public init(error: API.ApiError) { self.error = error }
}

extension Core {
    /// `boards.picture` for the app's own hands, which save it, copy it or let it be dragged out: the
    /// same picture by the same rules, with the file it is in. The caller moves the file or removes it.
    public func pictureForApp(_ params: API.BoardsPictureParams) async throws(BoardPictureError)
        -> (drawn: DrawnBoard, file: URL)
    {
        do { return try await drawBoard(params, person: true) } catch {
            throw BoardPictureError(error: apiError(error, command: "boards.picture"))
        }
    }

    /// `boards.pdf` for the app's own hands, which put it where the person says. `drawn` hears how
    /// far it is.
    public func pdfForApp(
        _ params: API.BoardsPdfParams, drawn: @escaping @Sendable (PagesDrawn) -> Void
    ) async throws(BoardPictureError) -> (drawn: DrawnPages, file: URL) {
        do { return try await drawBoardPages(params, drawn: drawn) } catch {
            throw BoardPictureError(error: apiError(error, command: "boards.pdf"))
        }
    }
}

extension Core {
    /// `boards.movie` for the app's own hands, as `pdfForApp` is.
    public func movieForApp(
        _ params: API.BoardsMovieParams, drawn: @escaping @Sendable (MovieDrawn) -> Void
    ) async throws(BoardPictureError) -> (drawn: DrawnMovie, file: URL) {
        do { return try await drawBoardMovie(params, drawn: drawn) } catch {
            throw BoardPictureError(error: apiError(error, command: "boards.movie"))
        }
    }
}

extension BoardHandlers {
    static func movie(_ call: Call, _ params: API.BoardsMovieParams) async throws
        -> API.BoardsMovieResult
    {
        try onlyApp(call, "makes a movie of a board")
        let (drawn, file) = try await call.core.drawBoardMovie(params) { _ in }
        call.core.pictures.remove(file)
        return API.BoardsMovieResult(
            width: drawn.width, height: drawn.height, seconds: drawn.seconds, bytes: drawn.bytes,
            stands: drawn.stands)
    }

    static func loops(_ call: Call, _ params: API.BoardsLoopsParams) async throws
        -> API.BoardsLoopsResult
    {
        try onlyApp(call, "makes a movie of a board")
        let (loops, stands) = try await call.core.boardLoops(params.id)
        return API.BoardsLoopsResult(
            loops: loops.sorted { $0.key < $1.key }.compactMap { id, seconds in
                ItemID(id).map { API.BoardLoop(itemId: $0, seconds: seconds) }
            }, stands: stands)
    }

    private static func onlyApp(_ call: Call, _ does: String) throws {
        guard call.caller.kind == .app else {
            throw CoreError.scopeDenied("only the app \(does)", reason: "app_only")
        }
    }

    static func pdf(_ call: Call, _ params: API.BoardsPdfParams) async throws
        -> API.BoardsPdfResult
    {
        try onlyApp(call, "makes a PDF of a board")
        let (drawn, file) = try await call.core.drawBoardPages(params) { _ in }
        call.core.pictures.remove(file)
        return API.BoardsPdfResult(pages: drawn.pages, bytes: drawn.bytes)
    }

    /// The path goes only to agent and cli sessions, programs on this Mac that read the file
    /// themselves, as in `items.media`; for anyone else there is nothing to keep it for.
    static func picture(_ call: Call, _ params: API.BoardsPictureParams) async throws
        -> API.BoardsPictureResult
    {
        if RecordedReads.kinds.contains(call.caller.kind) {
            try await call.store.checkReadBatch(call.context)
        }
        let (drawn, file) = try await call.core.drawBoard(
            params, person: call.caller.kind == .app, for: call.seer)
        let bytes = (try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard bytes > 0 else {
            call.core.pictures.remove(file)
            throw CoreError(.internal, "the picture could not be written")
        }
        let withPath = call.caller.kind == .agent || call.caller.kind == .cli
        if !withPath {
            call.core.pictures.remove(file)
        } else if !call.core.pictures.keep(file) {
            throw CoreError(.internal, "the library is closing", retryable: true)
        }
        return API.BoardsPictureResult(
            width: drawn.width, height: drawn.height, scale: drawn.scale, bytes: bytes,
            path: withPath ? file.path(percentEncoded: false) : nil)
    }
}
