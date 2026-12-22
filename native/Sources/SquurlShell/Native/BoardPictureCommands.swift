import AppKit
import ImageIO
import SquurlCore
import SquurlModels
import UniformTypeIdentifiers

/// Has the core draw a board and says where the file is; the file is then the caller's
/// (`Core.pictureForApp`).
public typealias BoardPictureMaker =
    @Sendable (API.BoardsPictureParams) async throws -> (drawn: DrawnBoard, file: URL)

extension ShellPayload {
    /// The picture of a board the page asks for (BRIDGE.md, "A board's picture").
    struct BoardPicture: Decodable, Equatable {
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

    struct BoardPictureDrag: Decodable {
        var picture: BoardPicture
        var grab: DragOut.Grab?
    }
}

/// The picture of the board whose panel is open, made once and used for everything done with it:
/// drawing takes from a quarter of a second to a few, and a drag has to begin while the button is
/// down. The page asks for it as the pointer comes near (`ready`); what else is asked for then has it.
///
/// The files are this process's, under the board's name, and go at quit with the other files handed
/// out: the clipboard or another app may still read one long after the panel has closed.
@MainActor
final class BoardPictureDesk {
    struct Made: Sendable {
        var file: URL
        var width: Int
        var height: Int
    }
    private final class Job {
        let picture: ShellPayload.BoardPicture
        let task: Task<Made, any Error>
        /// Someone does something with it: it is finished and kept, whatever is asked for next.
        var needed = false

        init(picture: ShellPayload.BoardPicture, task: Task<Made, any Error>) {
            self.picture = picture
            self.task = task
        }
    }

    let root: URL
    var make: BoardPictureMaker?
    private var job: Job?

    init(root: URL) { self.root = root }

    /// The picture, from the desk or drawn now. `keep`: its file is going to be handed out.
    func picture(_ wanted: ShellPayload.BoardPicture, keep: Bool) async throws -> Made {
        let job = try job(for: wanted)
        if keep { job.needed = true }
        do { return try await job.task.value } catch {
            // The next to ask tries again.
            if self.job === job { self.job = nil }
            throw Self.bridgeError(error)
        }
    }

    /// The panel has closed: nothing more is made for it, and what nobody took goes.
    func clear() {
        guard let job else { return }
        self.job = nil
        guard !job.needed else { return }
        job.task.cancel()
        Task {
            guard let made = try? await job.task.value, !job.needed else { return }
            try? FileManager.default.removeItem(at: made.file.deletingLastPathComponent())
        }
    }

    private func job(for wanted: ShellPayload.BoardPicture) throws -> Job {
        if let job, job.picture == wanted { return job }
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
                return Made(file: named, width: drawn.width, height: drawn.height)
            } catch {
                try? FileManager.default.removeItem(at: file)
                try? FileManager.default.removeItem(at: folder)
                throw error
            }
        }
        let job = Job(picture: wanted, task: task)
        self.job = job
        return job
    }

    /// The board's name, which is the person's text, as a file's name: "Board" when nothing of it can
    /// be seen there. A letter under a heap of accents counts as one with them, and is cut as one.
    static func fileName(_ name: String) -> String {
        var base = DragOutFiles.clean(InvisibleText.removeInvisible(name)) ?? ""
        while base.utf8.count > 251 { base.removeLast() }
        base = base.trimmingCharacters(in: .whitespaces)
        return (base.unicodeScalars.contains(where: isSeen) ? base : "Board") + ".png"
    }

    /// The character shows something by itself: no space, no mark that belongs on another.
    private static func isSeen(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .nonspacingMark, .spacingMark, .enclosingMark, .control, .format, .spaceSeparator,
            .lineSeparator, .paragraphSeparator, .unassigned, .surrogate:
            false
        default: true
        }
    }

    private static func bridgeError(_ error: any Error) -> BridgeError {
        switch error {
        case let error as BridgeError: return error
        case let error as BoardPictureError:
            return error.error.code == .libraryLocked
                ? .busy(error.error.message) : .failed(error.error.message)
        case is CancellationError: return .busy("another picture was asked for")
        default: return .failed("the picture could not be made")
        }
    }
}

/// Where the person wants the picture: the system's save panel, as a sheet of the window. Tests put a
/// stand-in in its place, so none opens a panel.
@MainActor
enum BoardPictureSheet {
    static func ask(_ name: String, _ window: NSWindow?) async throws -> URL? {
        guard let window else { throw BridgeError.unavailable("the interface has no window") }
        guard window.attachedSheet == nil else { throw BridgeError.busy("a panel is already open") }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.png]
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
        let made = try await boardPictures.picture(wanted, keep: false)
        return ShellPayload.encode(["width": made.width, "height": made.height])
    }

    // MARK: shell.saveBoardPicture

    /// Asks where, and puts the picture there; it is drawn while the person decides.
    func saveBoardPicture(_ payload: String) async throws -> String {
        let wanted = try ShellPayload.decode(ShellPayload.BoardPicture.self, payload)
        _ = try wanted.params()
        async let drawn = boardPictures.picture(wanted, keep: true)
        guard
            let place = try await askWhere(
                BoardPictureDesk.fileName(wanted.name), boardPictureWindow)
        else {
            _ = try? await drawn
            return ShellPayload.encode(["saved": false])
        }
        try await Self.put(drawn.file, at: place)
        return ShellPayload.encode(["saved": true])
    }

    /// A copy beside its place first, so that a file already there is whole until the new one is.
    @concurrent private static func put(_ file: URL, at place: URL) async throws {
        let files = FileManager.default
        do {
            let beside = try files.url(
                for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: place,
                create: true)
            defer { try? files.removeItem(at: beside) }
            let copy = beside.appending(path: place.lastPathComponent)
            try files.copyItem(at: file, to: copy)
            _ = try files.replaceItemAt(place, withItemAt: copy)
        } catch { throw BridgeError.failed("the picture could not be written there") }
    }

    // MARK: shell.copyBoardPicture

    /// The picture's file and its data on the general pasteboard, as `shell.copyPicture` does it.
    func copyBoardPicture(_ payload: String) async throws -> String {
        let wanted = try ShellPayload.decode(ShellPayload.BoardPicture.self, payload)
        let made = try await boardPictures.picture(wanted, keep: true)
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
            let made = try await boardPictures.picture(request.picture, keep: true)
            return Dragged(
                writers: { [made.file as NSURL] },
                pieces: [DragPicture.Piece(thumbnail: Self.small(made.file))],
                count: 1, grab: request.grab)
        }
    }

    /// The picture as large as it is held, not as large as it is.
    private static func small(_ file: URL) -> NSImage? {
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
