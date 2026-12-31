import AppKit
import ImageIO
import SquurlCore
import SquurlModels
import UniformTypeIdentifiers

/// Has the core draw a board and says where the file is; the file is then the caller's
/// (`Core.pictureForApp`).
public typealias BoardPictureMaker =
    @Sendable (API.BoardsPictureParams) async throws -> (drawn: DrawnBoard, file: URL)

/// The same for a board as a PDF (`Core.pdfForApp`), which says how far it is.
public typealias BoardPDFMaker =
    @Sendable (API.BoardsPdfParams, @escaping @Sendable (PagesDrawn) -> Void) async throws -> (
        drawn: DrawnPages, file: URL
    )

/// The same for a board as a movie (`Core.movieForApp`).
public typealias BoardMovieMaker =
    @Sendable (API.BoardsMovieParams, @escaping @Sendable (MovieDrawn) -> Void) async throws -> (
        drawn: DrawnMovie, file: URL
    )

/// A file made of a board, or out of a picture, as the page asks for it.
protocol OutgoingFileWanted: Decodable, Equatable, Sendable {
    associatedtype Params: Sendable
    associatedtype Drawn: Sendable
    /// The ending of its name, which says what it is.
    static var ending: String { get }
    /// What it is called when nothing of its name can be seen.
    static var unnamed: String { get }
    var name: String { get }
    /// What the core is asked. Throws for what no page of ours sends.
    func params() throws -> Params
}

extension OutgoingFileWanted {
    static var unnamed: String { "Board" }
}

extension ShellPayload {
    /// The picture of a board the page asks for (BRIDGE.md, "A board's picture").
    struct BoardPicture: OutgoingFileWanted {
        typealias Drawn = DrawnBoard
        static let ending = "png"
        var id: String
        var frameId: String?
        var scale: Double
        var background: String
        /// What the file is called, without its extension.
        var name: String
        /// Another one for every change of the board: a picture made for an earlier one is not used.
        var version: String

        func params() throws -> API.BoardsPictureParams {
            guard let id = BoardID(id), let background = API.BoardBackground(rawValue: background),
                scale.isFinite, (0.05...3).contains(scale)
            else { throw BridgeError.badRequest("not a picture of a board") }
            var frame: NodeID?
            if let frameId {
                frame = NodeID(frameId)
                guard frame != nil else { throw BridgeError.badRequest("not a frame") }
            }
            return API.BoardsPictureParams(
                id: id, frameId: frame, scale: scale, background: background)
        }
    }

    /// The PDF of a board the page asks for (BRIDGE.md, "A board's PDF").
    struct BoardPDF: OutgoingFileWanted {
        typealias Drawn = DrawnPages
        static let ending = "pdf"
        var id: String
        var background: String
        var credits: Bool
        var name: String
        var version: String

        func params() throws -> API.BoardsPdfParams {
            guard let id = BoardID(id),
                let background = API.BoardPageBackground(rawValue: background)
            else { throw BridgeError.badRequest("not a PDF of a board") }
            return API.BoardsPdfParams(id: id, background: background, credits: credits)
        }
    }

    /// The movie of a board the page asks for (BRIDGE.md, "A board's movie").
    struct BoardMovie: OutgoingFileWanted {
        typealias Drawn = DrawnMovie
        static let ending = "mp4"
        var id: String
        var background: String
        var shape: String
        var pace: String
        var name: String
        var version: String

        func params() throws -> API.BoardsMovieParams {
            guard let id = BoardID(id),
                let background = API.BoardPageBackground(rawValue: background),
                let shape = API.BoardMovieShape(rawValue: shape),
                let pace = API.BoardMoviePace(rawValue: pace)
            else { throw BridgeError.badRequest("not a movie of a board") }
            return API.BoardsMovieParams(id: id, background: background, shape: shape, pace: pace)
        }
    }

    struct BoardPictureDrag: Decodable {
        var picture: BoardPicture
        var grab: DragOut.Grab?
    }
}

/// The picture, the PDF or the movie of the board whose panel is open, or what is lifted out of a picture, made once and used for everything done with
/// it: drawing takes from a quarter of a second to a few, and a drag has to begin while the button is
/// down. The page asks for it as the pointer comes near (`ready`); what else is asked for then has it.
///
/// The files are this process's, under the board's or the picture's name, and go at quit with the other files handed
/// out: the clipboard or another app may still read one long after the panel has closed.
@MainActor
final class OutgoingDesk<Wanted: OutgoingFileWanted> {
    typealias Maker = @Sendable (Wanted.Params) async throws -> (drawn: Wanted.Drawn, file: URL)
    struct Made: Sendable {
        var file: URL
        var drawn: Wanted.Drawn
    }
    final class Job {
        let wanted: Wanted
        let task: Task<Made, any Error>
        /// So many do something with it: then it is finished and kept, whatever is asked for next.
        fileprivate(set) var uses = 0

        init(wanted: Wanted, task: Task<Made, any Error>) {
            self.wanted = wanted
            self.task = task
        }
    }

    let root: URL
    var make: Maker?
    private var job: Job?

    init(root: URL) { self.root = root }

    /// The file, from the desk or made now. `keep`: it is going to be handed out.
    func file(_ wanted: Wanted, keep: Bool) async throws -> Made {
        try await made(by: begin(wanted, keep: keep))
    }

    /// The same without waiting for it: `made` does.
    func begin(_ wanted: Wanted, keep: Bool) throws -> Job {
        let job = try job(for: wanted)
        if keep { job.uses += 1 }
        return job
    }

    func made(by job: Job) async throws -> Made {
        do { return try await job.task.value } catch {
            // The next to ask tries again.
            if self.job === job { self.job = nil }
            throw Self.bridgeError(error)
        }
    }

    /// The panel has closed: nothing more is made for it, and what nobody took goes. With `all` also
    /// what someone waits for, who is told that it will not come.
    func clear(all: Bool = false) {
        guard let job, all || job.uses == 0 else {
            job = nil
            return
        }
        self.job = nil
        job.uses = 0
        job.task.cancel()
        Task {
            guard let made = try? await job.task.value, job.uses == 0 else { return }
            try? FileManager.default.removeItem(at: made.file.deletingLastPathComponent())
        }
    }

    /// Nothing was done with it after all.
    func unneeded(_ job: Job) { job.uses = max(0, job.uses - 1) }

    private func job(for wanted: Wanted) throws -> Job {
        if let job, job.wanted == wanted { return job }
        guard let make else { throw BridgeError.unavailable("no library to draw from") }
        let params = try wanted.params()
        clear()
        let folder = root.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        let name = Self.fileName(wanted.name)
        let task = Task {
            let (drawn, file) = try await make(params)
            do {
                try Task.checkCancellation()
                try FileManager.default.createDirectory(
                    at: folder, withIntermediateDirectories: true,
                    attributes: [.posixPermissions: 0o700])
                let named = folder.appending(path: name, directoryHint: .notDirectory)
                try FileManager.default.moveItem(at: file, to: named)
                return Made(file: named, drawn: drawn)
            } catch {
                try? FileManager.default.removeItem(at: file)
                try? FileManager.default.removeItem(at: folder)
                throw error
            }
        }
        let job = Job(wanted: wanted, task: task)
        self.job = job
        return job
    }

    /// The name, which is the person's text, as a file's name: `unnamed` when nothing of it can
    /// be seen there. A letter under a heap of accents counts as one with them, and is cut as one.
    static func fileName(_ name: String) -> String {
        OutgoingName(name, else: Wanted.unnamed, ext: Wanted.ending).text()
    }

    private static func bridgeError(_ error: any Error) -> BridgeError {
        switch error {
        case let error as BridgeError: return error
        case let error as BoardPictureError:
            return error.error.code == .libraryLocked
                ? .busy(error.error.message) : .failed(error.error.message)
        case is CancellationError: return .busy("something else was asked for")
        default: return .failed("the \(Wanted.ending) could not be made")
        }
    }
}

typealias BoardPictureDesk = OutgoingDesk<ShellPayload.BoardPicture>
typealias BoardPDFDesk = OutgoingDesk<ShellPayload.BoardPDF>
typealias BoardMovieDesk = OutgoingDesk<ShellPayload.BoardMovie>

/// Where the person wants the file: the system's save panel, as a sheet of the window. Tests put a
/// stand-in in its place, so none opens a panel.
@MainActor
enum BoardPictureSheet {
    static func ask(_ name: String, _ window: NSWindow?) async throws -> URL? {
        guard let window else { throw BridgeError.unavailable("the interface has no window") }
        guard window.attachedSheet == nil else { throw BridgeError.busy("a panel is already open") }
        let panel = NSSavePanel()
        let ending = (name as NSString).pathExtension
        panel.allowedContentTypes = [UTType(filenameExtension: ending) ?? .data]
        panel.canCreateDirectories = true
        panel.nameFieldStringValue = name
        return await panel.beginSheetModal(for: window) == .OK ? panel.url : nil
    }
}

extension NativeCommands {
    func registerBoardPicture(on bridge: ShellBridge) {
        bridge.register("shell.readyBoardPicture") { [weak self] in
            try await self?.readyBoardPicture($0) ?? "null"
        }
        bridge.register("shell.saveBoardPicture") { [weak self] in
            try await self?.saveBoardPicture($0) ?? "null"
        }
        bridge.register("shell.copyBoardPicture") { [weak self] in
            try await self?.copyBoardPicture($0) ?? "null"
        }
        bridge.register("shell.dragBoardPicture") { [weak self] in
            try await self?.dragBoardPicture($0) ?? "null"
        }
        bridge.register("shell.readyBoardPDF") { [weak self] in
            try await self?.readyBoardPDF($0) ?? "null"
        }
        bridge.register("shell.saveBoardPDF") { [weak self] in
            try await self?.saveBoardPDF($0) ?? "null"
        }
        bridge.register("shell.stopBoardPDF") { [weak self] _ in
            self?.boardPDFs.clear(all: true)
            return "null"
        }
        bridge.register("shell.readyBoardMovie") { [weak self] in
            try await self?.readyBoardMovie($0) ?? "null"
        }
        bridge.register("shell.saveBoardMovie") { [weak self] in
            try await self?.saveBoardMovie($0) ?? "null"
        }
        bridge.register("shell.stopBoardMovie") { [weak self] _ in
            self?.boardMovies.clear(all: true)
            return "null"
        }
    }

    // MARK: shell.readyBoardPicture

    /// Makes the picture now, for whatever comes next; `null` lets go of it (the panel has closed).
    func readyBoardPicture(_ payload: String) async throws -> String {
        guard
            let wanted = try ShellPayload.decode(ShellPayload.BoardPicture?.self, payload)
        else {
            boardPictures.clear()
            return "null"
        }
        let made = try await boardPictures.file(wanted, keep: false)
        return ShellPayload.encode(["width": made.drawn.width, "height": made.drawn.height])
    }

    // MARK: shell.saveBoardPicture

    /// Asks where, and puts the picture there; it is drawn while the person decides.
    func saveBoardPicture(_ payload: String) async throws -> String {
        let wanted = try ShellPayload.decode(ShellPayload.BoardPicture.self, payload)
        return ShellPayload.encode(["saved": try await save(wanted, from: boardPictures)])
    }

    /// False when the person decided against it.
    private func save<Wanted>(_ wanted: Wanted, from desk: OutgoingDesk<Wanted>) async throws
        -> Bool
    {
        let job = try desk.begin(wanted, keep: true)
        let name = OutgoingDesk<Wanted>.fileName(wanted.name)
        guard let place = try await askWhere(name, boardPictureWindow) else {
            // It stays for as long as the panel does: they may want it after all.
            desk.unneeded(job)
            return false
        }
        try await Self.put(desk.made(by: job).file, at: place)
        return true
    }

    /// A copy beside its place first, so that a file already there is whole until the new one is.
    @concurrent static func put(_ file: URL, at place: URL) async throws {
        let files = FileManager.default
        do {
            let beside = try files.url(
                for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: place,
                create: true)
            defer { try? files.removeItem(at: beside) }
            let copy = beside.appending(path: place.lastPathComponent)
            try files.copyItem(at: file, to: copy)
            _ = try files.replaceItemAt(place, withItemAt: copy)
        } catch { throw BridgeError.failed("the file could not be written there") }
    }

    // MARK: shell.copyBoardPicture

    /// The picture's file and its data on the general pasteboard, as `shell.copyPicture` does it.
    func copyBoardPicture(_ payload: String) async throws -> String {
        let wanted = try ShellPayload.decode(ShellPayload.BoardPicture.self, payload)
        let made = try await boardPictures.file(wanted, keep: true)
        guard effects.copy(files: [made.file]) else {
            throw BridgeError.failed("nothing was copied")
        }
        return ShellPayload.encode(["copied": true])
    }

    // MARK: shell.dragBoardPicture

    /// Lets the picture be dragged out, from the press the page took it with. The button has to be
    /// still down once it is made; `none` when it came up.
    func dragBoardPicture(_ payload: String) async throws -> String {
        let request = try ShellPayload.decode(ShellPayload.BoardPictureDrag.self, payload)
        return try await dragOut {
            let made = try await boardPictures.file(request.picture, keep: true)
            return Dragged(
                writers: { [made.file as NSURL] },
                pieces: [DragPicture.Piece(thumbnail: Self.small(made.file))],
                count: 1, grab: request.grab)
        }
    }

    // MARK: shell.readyBoardPDF, shell.saveBoardPDF

    /// Makes the PDF now and says how many pages it has and how large it is; `null` lets go of it.
    func readyBoardPDF(_ payload: String) async throws -> String {
        guard let wanted = try ShellPayload.decode(ShellPayload.BoardPDF?.self, payload) else {
            boardPDFs.clear()
            return "null"
        }
        let made = try await boardPDFs.file(wanted, keep: false)
        return ShellPayload.encode(["pages": made.drawn.pages, "bytes": made.drawn.bytes])
    }

    func saveBoardPDF(_ payload: String) async throws -> String {
        let wanted = try ShellPayload.decode(ShellPayload.BoardPDF.self, payload)
        return ShellPayload.encode(["saved": try await save(wanted, from: boardPDFs)])
    }

    // MARK: shell.readyBoardMovie, shell.saveBoardMovie

    /// Makes the movie now and says how large it is; `null` lets go of it.
    func readyBoardMovie(_ payload: String) async throws -> String {
        guard let wanted = try ShellPayload.decode(ShellPayload.BoardMovie?.self, payload) else {
            boardMovies.clear()
            return "null"
        }
        let drawn = try await boardMovies.file(wanted, keep: false).drawn
        return ShellPayload.encode(["bytes": drawn.bytes, "stands": drawn.stands.count])
    }

    func saveBoardMovie(_ payload: String) async throws -> String {
        let wanted = try ShellPayload.decode(ShellPayload.BoardMovie.self, payload)
        return ShellPayload.encode(["saved": try await save(wanted, from: boardMovies)])
    }

    /// The picture as large as it is held, not as large as it is.
    static func small(_ file: URL) -> NSImage? {
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
            let image = CGImageSourceCreateThumbnailAtIndex(
                source, 0,
                [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceThumbnailMaxPixelSize: 1024,
                ] as CFDictionary)
        else { return nil }
        return NSImage(cgImage: image, size: NSSize(width: image.width, height: image.height))
    }
}
