import AppKit
import ImageIO
import SquurlCore
import SquurlIngest
import UniformTypeIdentifiers

/// A picture the page has drawn itself: everything in a view at once ("Keep as Picture"). The page
/// sends bytes and nothing else. They are taken for a picture only if they are one, within bounds,
/// and what leaves the app is written anew from its pixels, under a name given here: nothing a page
/// could put in a file or in a name goes with it.
enum KeptPicture {
    /// As long as a payload of the bridge may be, less than a third of which base64 adds.
    static let maxBytes = 20 * 1024 * 1024
    static let maxSide = 8192
    static let maxPixels = 32 * 1024 * 1024
    static let quality = 0.92

    /// "Everything, 25 December 2026".
    static func name(_ date: Date, in zone: TimeZone = .current) -> String {
        let words = DateFormatter()
        words.locale = Locale(identifier: "en_US_POSIX")
        words.timeZone = zone
        words.dateFormat = "d MMMM yyyy"
        let name = "Everything, \(words.string(from: date))"
        return OutgoingName(name, else: "Everything", ext: "jpg").text()
    }

    /// The pixels of one plain JPEG; throws for anything else.
    static func read(_ bytes: Data) throws -> CGImage {
        guard bytes.count <= maxBytes else {
            throw BridgeError.badRequest("the picture is too large")
        }
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard bytes.starts(with: [0xFF, 0xD8, 0xFF]),
            let (source, type) = MediaProbe.imageSource(bytes), type == UTType.jpeg.identifier,
            CGImageSourceGetCount(source) == 1,
            let known = CGImageSourceCopyPropertiesAtIndex(source, 0, options) as? [CFString: Any],
            let width = known[kCGImagePropertyPixelWidth] as? Int,
            let height = known[kCGImagePropertyPixelHeight] as? Int,
            min(width, height) > 0, max(width, height) <= maxSide, width * height <= maxPixels,
            let image = CGImageSourceCreateImageAtIndex(source, 0, options)
        else { throw BridgeError.badRequest("not a picture") }
        return image
    }

    /// Writes the picture's pixels, and nothing else of it, to `file`: in sRGB whatever they were in,
    /// and not turned where a tag asks for it, which the page's canvas never writes.
    static func write(_ image: CGImage, to file: URL) throws {
        guard let colors = CGColorSpace(name: CGColorSpace.sRGB),
            let context = CGContext(
                data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
                bytesPerRow: 0, space: colors,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { throw BridgeError.failed("the picture could not be made") }
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        guard let drawn = context.makeImage(),
            let out = CGImageDestinationCreateWithURL(
                file as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw BridgeError.failed("the picture could not be made") }
        CGImageDestinationAddImage(
            out, drawn, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(out) else {
            throw BridgeError.failed("the picture could not be written")
        }
    }

    typealias Made = (file: URL, width: Int, height: Int)

    /// The file made of what the page sent, in a folder of its own under `root`. All of it away from
    /// the main thread, reading the payload too: the largest takes 70 ms.
    @concurrent static func make(_ payload: String, under root: URL, on date: Date) async throws
        -> Made
    {
        let given = try ShellPayload.decode(ShellPayload.KeptPictureBytes.self, payload)
        guard let bytes = Data(base64Encoded: given.jpeg) else {
            throw BridgeError.badRequest("not a picture")
        }
        let image = try read(bytes)
        let folder = root.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        let file = folder.appending(path: name(date), directoryHint: .notDirectory)
        do {
            try FileManager.default.createDirectory(
                at: folder, withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700])
            try write(image, to: file)
        } catch {
            try? FileManager.default.removeItem(at: folder)
            throw error as? BridgeError ?? .failed("the picture could not be written")
        }
        return (file, image.width, image.height)
    }
}

extension ShellPayload {
    struct KeptPictureBytes: Decodable { var jpeg: String }
    struct KeptPictureDrag: Decodable { var grab: DragOut.Grab? }
    struct KeptPictureShare: Decodable {
        var x: Double
        var y: Double
    }
}

/// The kept picture that waits to go somewhere: the last one the page gave.
@MainActor
final class KeptPictureDesk {
    let root: URL
    var now: () -> Date = { Date() }
    /// Taken by nobody yet, the file goes when the next one comes or the panel closes.
    private var made: (file: URL, taken: Bool)?
    /// Counts what the page gave and took back, so that a picture that is still being written when the
    /// panel closes is not left lying.
    private var turn = 0

    init(root: URL) { self.root = root }

    /// The turn of a picture that is to be written now.
    func begin() -> Int {
        clear()
        return turn
    }

    private var last: Task<Void, Never>?
    /// Tests put one there that can be held.
    var write: @Sendable (String, URL, Date) async throws -> KeptPicture.Made = {
        try await KeptPicture.make($0, under: $1, on: $2)
    }

    /// Makes the file of what the page sent. One at a time, for each holds its pixels twice over, up to
    /// 270 MB: the next waits, and one that was taken back by then is not made at all.
    func make(_ payload: String) async throws -> (width: Int, height: Int) {
        let turn = begin()
        let before = last
        let (write, root, date) = (write, root, now())
        let work = Task {
            await before?.value
            guard turn == self.turn else {
                throw BridgeError.unavailable("the picture was taken back")
            }
            return try await write(payload, root, date)
        }
        last = Task { _ = try? await work.value }
        let made = try await work.value
        guard put(made.file, of: turn) else {
            throw BridgeError.unavailable("the picture was taken back")
        }
        return (made.width, made.height)
    }

    /// False when it was taken back meanwhile, or another came: its file is gone then.
    func put(_ file: URL, of begun: Int) -> Bool {
        guard begun == turn else {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
            return false
        }
        made = (file, false)
        return true
    }

    var file: URL? { made?.file }

    /// The file, which stays from now on: what it is given to may read it long after.
    func take() throws -> URL {
        guard let file = made?.file else { throw BridgeError.unavailable("no picture was given") }
        made?.taken = true
        return file
    }

    func clear() {
        turn += 1
        if let made, !made.taken {
            try? FileManager.default.removeItem(at: made.file.deletingLastPathComponent())
        }
        made = nil
    }
}

extension ShellHost {
    /// The file made of the picture the page gave last, while its panel is open. For the checks.
    package var keptPicture: URL? { native?.keptPictures.file }
}

extension NativeCommands {
    func registerKeptPicture(on bridge: ShellBridge) {
        bridge.register("shell.giveKeptPicture") { [weak self] in
            try await self?.giveKeptPicture($0) ?? "null"
        }
        bridge.register("shell.saveKeptPicture") { [weak self] _ in
            try await self?.saveKeptPicture() ?? "null"
        }
        bridge.register("shell.copyKeptPicture") { [weak self] _ in
            try self?.copyKeptPicture() ?? "null"
        }
        bridge.register("shell.dragKeptPicture") { [weak self] in
            try await self?.dragKeptPicture($0) ?? "null"
        }
        bridge.register("shell.shareKeptPicture") { [weak self] in
            try self?.shareKeptPicture($0) ?? "null"
        }
    }

    // MARK: shell.giveKeptPicture

    /// Takes the page's picture; `null` lets go of the one that waits.
    func giveKeptPicture(_ payload: String) async throws -> String {
        guard payload != "null" else {
            keptPictures.clear()
            return "null"
        }
        let made = try await keptPictures.make(payload)
        return ShellPayload.encode(["width": made.width, "height": made.height])
    }

    // MARK: shell.saveKeptPicture, shell.copyKeptPicture

    /// Asks where, and puts the picture there. False when the person decided against it.
    func saveKeptPicture() async throws -> String {
        let file = try keptPictures.take()
        guard let place = try await askWhere(file.lastPathComponent, boardPictureWindow) else {
            return ShellPayload.encode(["saved": false])
        }
        try await Self.put(file, at: place)
        return ShellPayload.encode(["saved": true])
    }

    func copyKeptPicture() throws -> String {
        guard effects.copy(files: [try keptPictures.take()]) else {
            throw BridgeError.failed("nothing was copied")
        }
        return ShellPayload.encode(["copied": true])
    }

    // MARK: shell.dragKeptPicture, shell.shareKeptPicture

    /// Lets it be dragged out, from the press that is down now.
    func dragKeptPicture(_ payload: String) async throws -> String {
        let request = try ShellPayload.decode(ShellPayload.KeptPictureDrag.self, payload)
        return try await dragOut {
            let file = try keptPictures.take()
            return Dragged(
                writers: { [file as NSURL] },
                pieces: [DragPicture.Piece(thumbnail: Self.small(file))],
                count: 1, grab: request.grab)
        }
    }

    /// The system's share picker beside a point of the page.
    func shareKeptPicture(_ payload: String) throws -> String {
        let request = try ShellPayload.decode(ShellPayload.KeptPictureShare.self, payload)
        try showShare([try keptPictures.take() as NSURL], x: request.x, y: request.y)
        return ShellPayload.encode(["shown": true])
    }
}
