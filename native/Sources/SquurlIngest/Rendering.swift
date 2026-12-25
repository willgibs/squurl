import AVFoundation
import CoreGraphics
import Darwin
import Foundation
import ImageIO
import SquurlModels
import Synchronization
import UniformTypeIdentifiers

/// Decoding and scaling. Images go through ImageIO's thumbnail path, which downsamples while
/// decoding (JPEG by DCT scaling, others row by row or tile by tile), so a 100-megapixel file is not
/// held whole in memory. One that would be is refused above a size (`MediaProbe.checkPixelBudget`).
enum Rendering {
    /// Decodes the first frame no larger than `maxPixel` on its long edge, never upscaled,
    /// with orientation applied. Blocking.
    static func thumbnail(of url: URL, maxPixel: Int) throws -> CGImage {
        guard let (source, type) = MediaProbe.imageSource(url)
        else { throw IngestError.unreadable("image header is damaged") }
        return try thumbnail(source, type: type, maxPixel: maxPixel)
    }

    static func thumbnail(_ source: CGImageSource, type: String, maxPixel: Int) throws -> CGImage {
        guard
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil)
                as? [CFString: Any],
            let width = properties[kCGImagePropertyPixelWidth] as? Int,
            let height = properties[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0
        else { throw IngestError.unreadable("image header is damaged") }
        try MediaProbe.checkPixelBudget(
            type: type, width: width, height: height, properties: properties)
        let target = min(maxPixel, max(width, height))
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: target,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceShouldCache: false,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else { throw IngestError.unreadable("image data cannot be decoded") }
        return image
    }

    /// A representative frame, oriented, at most `maxPixel` on its long edge.
    static func videoFrame(of url: URL, duration: Double?, maxPixel: Int) async throws -> CGImage {
        let asset = MediaProbe.isolatedAsset(url)
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: maxPixel, height: maxPixel)
        generator.requestedTimeToleranceBefore = .positiveInfinity
        generator.requestedTimeToleranceAfter = .positiveInfinity
        // A moment in, so a fade from black is not the poster.
        let moment = min(1.0, (duration ?? 0) * 0.1)
        var passing: IngestError?
        for seconds in [moment, 0] {
            do {
                return try await generator.image(
                    at: CMTime(seconds: seconds, preferredTimescale: 600)
                ).image
            } catch { passing = MediaProbe.failure(error) ?? passing }
        }
        throw passing ?? .unreadable("no video frame can be decoded")
    }

    /// Scales down so the long edge is `longEdge`. Returns the image itself if it is already
    /// that small (never upscales).
    static func scaled(_ image: CGImage, longEdge: Int) throws -> CGImage {
        let long = max(image.width, image.height)
        guard long > longEdge else { return image }
        let scale = Double(longEdge) / Double(long)
        let width = max(1, Int((Double(image.width) * scale).rounded()))
        let height = max(1, Int((Double(image.height) * scale).rounded()))
        let space = image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? srgb
        // On a sheet that could be clear, a photograph would count as a picture that may be, and be a
        // PNG where there is no HEIC (`DerivedEncoder.write`), of several times its size.
        guard
            let context = bitmapContext(
                width: width, height: height, space: space, isClear: hasAlpha(image))
        else {
            throw IngestError.encodeFailed("cannot allocate \(width)x\(height) bitmap")
        }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let result = context.makeImage() else {
            throw IngestError.encodeFailed("resize failed")
        }
        return result
    }

    static let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
    static let displayP3 = CGColorSpace(name: CGColorSpace.displayP3)!

    /// What every derived file is encoded from: 8 bits per channel, RGB with an ICC profile the
    /// encoder embeds, alpha kept. A tagged RGB image keeps its own profile (a Display P3 or
    /// Adobe RGB picture stays wide); CMYK, grey, Lab, untagged, extended-range (HDR) and
    /// 16-bit images are converted: to Display P3 when their gamut is wide, otherwise to sRGB.
    static func normalized(_ image: CGImage) throws -> CGImage {
        let space = image.colorSpace
        if let space, space.model == .rgb, space.copyICCData() != nil,
            !CGColorSpaceUsesExtendedRange(space), image.bitsPerComponent == 8,
            image.bitsPerPixel == 32 || image.bitsPerPixel == 24
        {
            return image
        }
        let wide = space.map { $0.model == .rgb && $0.isWideGamutRGB } ?? false
        let target = wide ? displayP3 : srgb
        let alpha = hasAlpha(image)
        guard
            let context = CGContext(
                data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
                bytesPerRow: 0, space: target,
                bitmapInfo: (alpha
                    ? CGImageAlphaInfo.premultipliedLast : CGImageAlphaInfo.noneSkipLast).rawValue)
        else { throw IngestError.encodeFailed("cannot allocate color conversion") }
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        guard let result = context.makeImage() else {
            throw IngestError.encodeFailed("color conversion failed")
        }
        return result
    }

    static func bitmapContext(
        width: Int, height: Int, space: CGColorSpace, isClear: Bool = true
    ) -> CGContext? {
        CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: space,
            bitmapInfo: (isClear
                ? CGImageAlphaInfo.premultipliedLast : CGImageAlphaInfo.noneSkipLast).rawValue)
    }

    static func hasAlpha(_ image: CGImage) -> Bool {
        switch image.alphaInfo {
        case .none, .noneSkipFirst, .noneSkipLast: false
        default: true
        }
    }

    /// Whether nothing shows through it, by its pixels: many a file could be clear and is not, the
    /// screenshots of a Mac among them. For small images: it is drawn for this.
    static func isSolid(_ image: CGImage) -> Bool {
        guard hasAlpha(image) else { return true }
        guard let context = bitmapContext(width: image.width, height: image.height, space: srgb)
        else { return false }
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        guard let data = context.data else { return false }
        let bytes = UnsafeRawBufferPointer(
            start: data, count: context.bytesPerRow * context.height)
        for y in 0..<context.height {
            let row = y * context.bytesPerRow
            // A little less than all of it: HEIC keeps this about as well as it keeps colors.
            for x in 0..<context.width where bytes[row + x * 4 + 3] < 250 { return false }
        }
        return true
    }
}

/// Writes derived images: HEIC (which keeps alpha and the colour profile and which WebKit
/// decodes), or, when HEIC encoding is unavailable, fails or does not come to it (`HEICEncoder`),
/// PNG for images with transparency and JPEG for opaque ones. Images are normalised first (`Rendering.normalized`).
enum DerivedEncoder {
    /// Not on a virtual Mac. It has no video encoder of its own and hands each HEIC to its host's:
    /// a process that ends while one is being written then never finishes ending, and no process on
    /// that Mac can write another (seen on GitHub's, at the first or second try).
    static let heicAvailable: Bool = {
        let types = CGImageDestinationCopyTypeIdentifiers() as? [String] ?? []
        return types.contains(UTType.heic.identifier) && !isVirtualMac
    }()

    static let isVirtualMac: Bool = {
        var present: Int32 = 0
        var size = MemoryLayout<Int32>.size
        return sysctlbyname("kern.hv_vmm_present", &present, &size, nil, 0) == 0 && present == 1
    }()

    /// Writes atomically (a temporary file in `derived/.tmp/`, then rename into the item's
    /// folder) and returns the extension used. Any other extension of the same variant is the
    /// caller's to remove.
    static func write(
        _ image: CGImage, layout: DerivedLayout, id: ItemID, variant: MediaVariant,
        quality: Double, heic: HEICEncoder? = .standard,
        awaited: Awaited = Awaited(),
        put: (Data, URL) throws -> Void = { try $0.write(to: $1) }
    ) throws -> String {
        let image = try Rendering.normalized(image)
        let (folder, temporaries) = try awaited.leave {
            (try layout.prepareFolder(for: id), try layout.prepareTemporaryFolder())
        }
        let base = folder.appending(path: variant.rawValue)
        // Written by us and not by ImageIO, which does not say when the disk is full.
        func save(_ bytes: Data, _ ext: String) throws -> String {
            let final = base.appendingPathExtension(ext)
            let temporary = temporaries.appending(path: "\(UUID().uuidString).\(ext)")
            defer { try? FileManager.default.removeItem(at: temporary) }
            try put(bytes, temporary)
            try awaited.leave {
                guard rename(temporary.path, final.path) == 0 else {
                    throw IngestError.encodeFailed("cannot move file into place (errno \(errno))")
                }
            }
            return ext
        }
        if let bytes = heic?(image, quality: quality) { return try save(bytes, "heic") }
        // Nobody waits for it any more.
        if awaited.isOver { throw CancellationError() }
        return try Rendering.hasAlpha(image)
            ? save(bytes(of: image, as: .png, quality: quality), "png")
            : save(bytes(of: image, as: .jpeg, quality: quality), "jpg")
    }

    static func bytes(of image: CGImage, as type: UTType, quality: Double) throws -> Data {
        let bytes = NSMutableData()
        let ext = type.preferredFilenameExtension ?? type.identifier
        guard
            let destination = CGImageDestinationCreateWithData(
                bytes, type.identifier as CFString, 1, nil)
        else { throw IngestError.encodeFailed("no \(ext) encoder") }
        CGImageDestinationAddImage(
            destination, image,
            [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw IngestError.encodeFailed("\(ext) encoding failed")
        }
        return bytes as Data
    }
}

/// Whether somebody still waits for a piece of work that cannot be stopped. Given up on, it goes on to
/// its end, and by then its item may show something else or be gone, or the library lie in another
/// place: so it leaves nothing behind any more, not a file and not a folder.
final class Awaited: Sendable {
    private let over = Mutex(false)

    var isOver: Bool { over.withLock { $0 } }

    /// Changes something on disk, unless it is over. It does not become so meanwhile.
    func leave<T: Sendable>(_ change: () throws -> T) throws -> T {
        try over.withLock { over in
            guard !over else { throw CancellationError() }
            return try change()
        }
    }

    fileprivate func end() { over.withLock { $0 = true } }
}

/// Runs blocking image work on a utility-priority queue, so decoding never holds one of the few
/// cooperative-pool threads, and bounds every decode in time: ImageIO and AVFoundation
/// can stall on hostile input and a blocking call cannot be interrupted, so the caller is
/// released on the deadline or on cancellation (`stop()`) and the stalled work is abandoned
/// on its own thread. Its result, if it ever comes, is dropped.
enum IngestExecutor {
    private static let queue = DispatchQueue(
        label: "squurl.ingest.work", qos: .utility, attributes: .concurrent)
    private static let timers = DispatchQueue(label: "squurl.ingest.deadlines", qos: .utility)

    /// The limit used where the caller gives none.
    static let defaultLimit: Duration = .seconds(60)

    /// Whether a person is waiting for all that the task does: `run` is then above the queue's own.
    @TaskLocal static var isWatched = false

    /// Knows of every decode for the item the task is at work on.
    @TaskLocal static var decodes: Decodes?

    /// `qos`: higher for what a person waits for, which on a busy Mac takes several times as long at
    /// the queue's own.
    static func run<T: Sendable>(
        limit: Duration = defaultLimit, qos: DispatchQoS? = nil,
        _ body: @escaping @Sendable () throws -> T
    ) async throws -> T {
        let qos = qos ?? (isWatched ? .userInitiated : .utility)
        let decodes = decodes
        let work: @Sendable () throws -> T = {
            if let decodes { return try decodes.doing(body) }
            return try body()
        }
        do {
            return try await race(limit: limit) { once in
                queue.async(qos: qos, flags: .enforceQoS) {
                    // What waited for a thread until its caller had gone is not begun.
                    guard !once.isDecided else { return }
                    once.resume(with: Result { try autoreleasepool { try work() } })
                }
                return nil
            }
        } catch let error as IngestError {
            if case .timedOut = error, let decodes { throw decodes.verdict(error) }
            throw error
        }
    }

    /// The same for work that leaves files: once this has returned or thrown, it leaves none any more.
    static func run<T: Sendable>(
        limit: Duration, leaving body: @escaping @Sendable (Awaited) throws -> T
    ) async throws -> T {
        let awaited = Awaited()
        defer { awaited.end() }
        return try await run(limit: limit) { try body(awaited) }
    }

    /// The same bound for async work (AVFoundation): on the deadline or on cancellation the
    /// work's task is cancelled and the caller released at once.
    static func deadline<T: Sendable>(
        limit: Duration = defaultLimit, _ body: @escaping @Sendable () async throws -> T
    ) async throws -> T {
        let decodes = decodes
        let work: @Sendable () async throws -> T = {
            if let decodes { return try await decodes.waiting(body) }
            return try await body()
        }
        return try await race(limit: limit) { once in
            let task = Task {
                do { once.resume(with: .success(try await work())) } catch {
                    once.resume(with: .failure(error))
                }
            }
            return { task.cancel() }
        }
    }

    private static func race<T: Sendable>(
        limit: Duration, start: @escaping @Sendable (Once<T>) -> (@Sendable () -> Void)?
    ) async throws -> T {
        let once = Once<T>()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                guard once.arm(continuation) else { return }
                let stop = start(once)
                once.onFinish(stop)
                let (seconds, attoseconds) = limit.components
                let delay = Double(seconds) + Double(attoseconds) / 1e18
                timers.asyncAfter(deadline: .now() + delay) {
                    once.resume(with: .failure(IngestError.timedOut(limit)))
                }
            }
        } onCancel: {
            once.resume(with: .failure(CancellationError()))
        }
    }
}

/// A continuation resumed exactly once, by whichever of work, deadline or cancellation comes
/// first, even if cancellation comes before it is armed.
final class Once<T: Sendable>: Sendable {
    private enum State {
        case idle
        case armed(CheckedContinuation<T, any Error>)
        case done
    }
    private let state = Mutex<(State, (@Sendable () -> Void)?)>((.idle, nil))

    /// False when the outcome is already decided (cancelled first); the continuation has been
    /// resumed then.
    func arm(_ continuation: CheckedContinuation<T, any Error>) -> Bool {
        let early = state.withLock { value -> Bool in
            if case .done = value.0 { return true }
            value.0 = .armed(continuation)
            return false
        }
        if early { continuation.resume(throwing: CancellationError()) }
        return !early
    }

    /// Whether the outcome is there already, so that nobody waits any longer.
    var isDecided: Bool {
        state.withLock { if case .done = $0.0 { true } else { false } }
    }

    /// Called when the outcome is decided before the work ends (to cancel async work).
    func onFinish(_ stop: (@Sendable () -> Void)?) {
        let finished = state.withLock { value -> Bool in
            if case .done = value.0 { return true }
            value.1 = stop
            return false
        }
        if finished { stop?() }
    }

    /// Whether the outcome is decided.
    var isDone: Bool {
        state.withLock { value in
            if case .done = value.0 { return true }
            return false
        }
    }

    func resume(with result: Result<T, any Error>) {
        let (continuation, stop) = state.withLock {
            value -> (CheckedContinuation<T, any Error>?, (@Sendable () -> Void)?) in
            switch value.0 {
            case .armed(let continuation):
                value.0 = .done
                let stop = value.1
                value.1 = nil
                return (continuation, stop)
            case .idle:
                value.0 = .done
                return (nil, nil)
            case .done:
                return (nil, nil)
            }
        }
        continuation?.resume(with: result)
        stop?()
    }
}
