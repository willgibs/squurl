import AVFoundation
import CoreGraphics
import Darwin
import Foundation
import ImageIO
import SquurlModels
import SquurlStore
import Synchronization
import UniformTypeIdentifiers

@testable import SquurlIngest

/// A temporary folder removed when the value is released.
final class Scratch: Sendable {
    let url: URL

    init() throws {
        url = FileManager.default.temporaryDirectory
            .appending(path: "squurl-ingest-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    deinit { try? FileManager.default.removeItem(at: url) }

    var libraryURL: URL { url.appending(path: "Test.squurllibrary", directoryHint: .isDirectory) }

    func file(_ name: String) -> URL { url.appending(path: name) }
}

enum Fixtures {
    /// A picture whose left half is `left` and right half is `right`, with a seeded stripe so
    /// different seeds give different bytes.
    static func image(
        width: Int, height: Int, left: (UInt8, UInt8, UInt8) = (220, 30, 30),
        right: (UInt8, UInt8, UInt8) = (30, 30, 220), seed: Int = 0, alpha: Bool = false
    ) -> CGImage {
        let info =
            alpha ? CGImageAlphaInfo.premultipliedLast : CGImageAlphaInfo.noneSkipLast
        let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: info.rawValue)!
        func color(_ c: (UInt8, UInt8, UInt8)) -> CGColor {
            CGColor(
                red: Double(c.0) / 255, green: Double(c.1) / 255, blue: Double(c.2) / 255, alpha: 1)
        }
        context.setFillColor(color(left))
        context.fill(CGRect(x: 0, y: 0, width: width / 2, height: height))
        context.setFillColor(color(right))
        context.fill(CGRect(x: width / 2, y: 0, width: width - width / 2, height: height))
        let stripe = CGFloat(seed % max(1, height))
        context.setFillColor(
            CGColor(red: Double(seed % 7) / 7, green: Double(seed % 5) / 5, blue: 0.5, alpha: 1))
        context.fill(CGRect(x: 0, y: stripe, width: CGFloat(width), height: 1))
        return context.makeImage()!
    }

    /// One color all over, whose pixels are just these numbers. Those of `image` are lighter: its colors
    /// are given in the system's older RGB and painted into sRGB.
    static func plain(_ c: (UInt8, UInt8, UInt8), width: Int = 80, height: Int = 40) -> CGImage {
        let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        context.setFillColor(
            CGColor(
                srgbRed: Double(c.0) / 255, green: Double(c.1) / 255, blue: Double(c.2) / 255,
                alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        return context.makeImage()!
    }

    @discardableResult
    static func write(
        _ image: CGImage, to url: URL, type: UTType, orientation: Int? = nil
    ) throws -> URL {
        let destination = CGImageDestinationCreateWithURL(
            url as CFURL, type.identifier as CFString, 1, nil)!
        var properties: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: 0.8]
        if let orientation { properties[kCGImagePropertyOrientation] = orientation }
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        let isWritten =
            type == .heic
            ? HEICEncoder.inTurn { CGImageDestinationFinalize(destination) }
            : CGImageDestinationFinalize(destination)
        guard isWritten else { throw FixtureError.encode(type.identifier) }
        return url
    }

    static func animatedGIF(to url: URL, width: Int = 40, height: Int = 30, frames: Int = 3)
        throws -> URL
    {
        let destination = CGImageDestinationCreateWithURL(
            url as CFURL, UTType.gif.identifier as CFString, frames, nil)!
        CGImageDestinationSetProperties(
            destination,
            [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
        for frame in 0..<frames {
            let picture = image(
                width: width, height: height, left: (UInt8(40 + frame * 80), 90, 40),
                seed: frame)
            CGImageDestinationAddImage(
                destination, picture,
                [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.1]]
                    as CFDictionary)
        }
        guard CGImageDestinationFinalize(destination) else { throw FixtureError.encode("gif") }
        return url
    }

    /// A real lossless WebP of `image` (ImageIO decodes WebP but cannot encode it), from a
    /// minimal VP8L encoder: no transforms, no back-references, every channel a flat 8-bit
    /// prefix code. Large files, but a genuine bitstream with real pixels and alpha.
    static func webp(to url: URL, image: CGImage? = nil) throws -> URL {
        let picture = image ?? Fixtures.image(width: 96, height: 64, alpha: true)
        let (width, height) = (picture.width, picture.height)
        let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
        let pixels = context.data!.assumingMemoryBound(to: UInt8.self)

        var bits = BitWriter()
        bits.write(0x2F, 8)
        bits.write(UInt32(width - 1), 14)
        bits.write(UInt32(height - 1), 14)
        bits.write(1, 1)  // alpha is used
        bits.write(0, 3)  // version
        bits.write(0, 1)  // no transform
        bits.write(0, 1)  // no colour cache
        bits.write(0, 1)  // no meta prefix codes
        // Green (280 symbols), red, blue, alpha (256 each): symbols 0-255 have length 8.
        for alphabet in [280, 256, 256, 256] {
            bits.write(0, 1)  // normal code
            bits.write(12 - 4, 4)  // code-length code lengths for order[0...11]
            // Order: 17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8. Lengths 0 and 8 get 1-bit codes.
            for symbol in [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8] {
                bits.write(symbol == 0 || symbol == 8 ? 1 : 0, 3)
            }
            bits.write(0, 1)  // no max_symbol
            for symbol in 0..<alphabet { bits.write(symbol < 256 ? 1 : 0, 1) }
        }
        // Distance: a simple code with the single symbol 0 (zero bits per use).
        bits.write(1, 1)
        bits.write(0, 1)
        bits.write(0, 1)
        bits.write(0, 1)
        func code(_ value: UInt8) {
            // Prefix codes are read most significant bit first.
            for bit in (0..<8).reversed() { bits.write(UInt32(value >> bit & 1), 1) }
        }
        for y in 0..<height {
            for x in 0..<width {
                let p = pixels + y * width * 4 + x * 4
                let alpha = Int(p[3])
                func straight(_ v: UInt8) -> UInt8 {
                    alpha == 0 ? 0 : UInt8(min(255, (Int(v) * 255 + alpha / 2) / alpha))
                }
                code(straight(p[1]))
                code(straight(p[0]))
                code(straight(p[2]))
                code(p[3])
            }
        }
        var payload = bits.bytes
        let chunkSize = UInt32(payload.count)
        if payload.count % 2 == 1 { payload.append(0) }
        var data = Data("RIFF".utf8)
        func le(_ value: UInt32) -> [UInt8] { withUnsafeBytes(of: value.littleEndian, Array.init) }
        data += le(UInt32(4 + 8 + payload.count))
        data += Data("WEBPVP8L".utf8)
        data += le(chunkSize)
        data += payload
        try data.write(to: url)
        return url
    }

    struct BitWriter {
        var bytes: [UInt8] = []
        private var used = 0

        /// Appends the low `count` bits of `value`, least significant first.
        mutating func write(_ value: UInt32, _ count: Int) {
            for index in 0..<count {
                if used == 0 { bytes.append(0) }
                if value >> index & 1 == 1 { bytes[bytes.count - 1] |= 1 << used }
                used = (used + 1) % 8
            }
        }
    }

    static func pdf(to url: URL, width: CGFloat = 300, height: CGFloat = 400) throws -> URL {
        var box = CGRect(x: 0, y: 0, width: width, height: height)
        let context = CGContext(url as CFURL, mediaBox: &box, nil)!
        context.beginPDFPage(nil)
        context.setFillColor(CGColor(red: 0.1, green: 0.5, blue: 0.2, alpha: 1))
        context.fill(CGRect(x: 20, y: 20, width: width - 40, height: height / 2))
        context.endPDFPage()
        context.closePDF()
        return url
    }

    /// A short H.264 clip in an MP4 or MOV container, whose picture is red.
    static func video(
        to url: URL, width: Int = 160, height: Int = 96, seconds: Int = 2,
        fileType: AVFileType = .mp4
    ) async throws -> URL {
        let writer = try AVAssetWriter(outputURL: url, fileType: fileType)
        let input = AVAssetWriterInput(
            mediaType: .video,
            outputSettings: [
                AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width,
                AVVideoHeightKey: height,
            ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(
            assetWriterInput: input,
            sourcePixelBufferAttributes: [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
                kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
            ])
        writer.add(input)
        guard writer.startWriting() else { throw FixtureError.encode("video") }
        writer.startSession(atSourceTime: .zero)
        let fps = 10
        for frame in 0..<(seconds * fps) {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(2)) }
            var buffer: CVPixelBuffer?
            CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, nil, &buffer)
            guard let buffer else { throw FixtureError.encode("video buffer") }
            CVPixelBufferLockBaseAddress(buffer, [])
            let base = CVPixelBufferGetBaseAddress(buffer)!.assumingMemoryBound(to: UInt8.self)
            let stride = CVPixelBufferGetBytesPerRow(buffer)
            for y in 0..<height {
                for x in 0..<width {
                    let p = base + y * stride + x * 4
                    p[0] = 40  // B
                    p[1] = 40  // G
                    p[2] = 220  // R
                    p[3] = 255
                }
            }
            CVPixelBufferUnlockBaseAddress(buffer, [])
            adaptor.append(
                buffer, withPresentationTime: CMTime(value: Int64(frame), timescale: Int32(fps)))
        }
        input.markAsFinished()
        await writer.finishWriting()
        guard writer.status == .completed else { throw FixtureError.encode("video finish") }
        return url
    }

    /// A JPEG of `width` x `height` pixels made without ever holding the pixels: the encoder
    /// pulls rows from a procedural data provider. The test process itself stays small.
    static func hugeJPEG(to url: URL, width: Int, height: Int) throws -> URL {
        let bytesPerRow = width * 4
        var callbacks = CGDataProviderDirectCallbacks(
            version: 0, getBytePointer: nil, releaseBytePointer: nil,
            getBytesAtPosition: { info, buffer, position, count in
                let rowBytes = info!.load(as: Int.self) * 4
                let out = buffer.assumingMemoryBound(to: UInt8.self)
                var done = 0
                while done < count {
                    let at = Int(position) + done
                    let y = at / rowBytes
                    let segment = min(count - done, rowBytes - at % rowBytes)
                    // One colour per row, so filling is a memset and the file compresses.
                    let pattern: [UInt8] = [
                        UInt8(truncatingIfNeeded: y >> 5), UInt8(truncatingIfNeeded: y >> 3), 128,
                        255,
                    ]
                    var filled = 0
                    if at & 3 == 0 {
                        filled = segment & ~3
                        pattern.withUnsafeBufferPointer {
                            memset_pattern4(out + done, $0.baseAddress!, filled)
                        }
                    }
                    for i in filled..<segment { out[done + i] = pattern[(at + i) & 3] }
                    done += segment
                }
                return count
            }, releaseInfo: nil)
        let info = UnsafeMutablePointer<Int>.allocate(capacity: 1)
        info.pointee = width
        defer { info.deallocate() }
        guard
            let provider = CGDataProvider(
                directInfo: info, size: Int64(bytesPerRow) * Int64(height), callbacks: &callbacks),
            let image = CGImage(
                width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
                bytesPerRow: bytesPerRow, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
        else { throw FixtureError.encode("huge") }
        let destination = CGImageDestinationCreateWithURL(
            url as CFURL, UTType.jpeg.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(
            destination, image, [kCGImageDestinationLossyCompressionQuality: 0.5] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw FixtureError.encode("huge") }
        return url
    }

    /// The decoded pixel at (x, y) of a file, as RGB.
    static func pixel(of url: URL, x: Int, y: Int) throws -> (Int, Int, Int) {
        let source = CGImageSourceCreateWithURL(url as CFURL, nil)!
        let image = CGImageSourceCreateImageAtIndex(source, 0, nil)!
        let context = CGContext(
            data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
            bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        let data = context.data!.assumingMemoryBound(to: UInt8.self)
        // Memory row 0 is the top of the image.
        let p = data + y * context.bytesPerRow + x * 4
        return (Int(p[0]), Int(p[1]), Int(p[2]))
    }

    /// Size and type of an image file.
    static func info(of url: URL) -> (width: Int, height: Int, type: String)? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
            let type = CGImageSourceGetType(source) as String?,
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil)
                as? [CFString: Any],
            let width = properties[kCGImagePropertyPixelWidth] as? Int,
            let height = properties[kCGImagePropertyPixelHeight] as? Int
        else { return nil }
        return (width, height, type)
    }

    /// Current physical memory footprint of this process, in bytes.
    static func footprint() -> Int {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(
            MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
        let result = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return result == KERN_SUCCESS ? Int(info.phys_footprint) : 0
    }
}

enum FixtureError: Error { case encode(String) }

extension Duration {
    /// For a wait for what is sure to come: past it something hangs. Never a measure of how fast it
    /// comes, which on a busy Mac can take ten times as long.
    static let untilStuck = Duration.seconds(300)
}

extension IngestWorker {
    func waitUntilIdle() async -> Bool { await waitUntilIdle(timeout: .untilStuck) }
}

extension HEICEncoder {
    /// The Mac's own, for the few tests that are about HEIC: one after another, and however long it has
    /// others to serve. Nil where there is none.
    static let patient: HEICEncoder? = {
        guard DerivedEncoder.heicAvailable else { return nil }
        return HEICEncoder(patience: .seconds(600), rest: .zero) { image, quality in
            inTurn { try? DerivedEncoder.bytes(of: image, as: .heic, quality: quality) }
        }
    }()

    private static let turns = DispatchQueue(label: "squurl.tests.heic")
    static func inTurn<T>(_ encode: () throws -> T) rethrows -> T {
        try turns.sync(execute: encode)
    }
}

/// An open library with a worker tuned for tests.
struct Harness {
    let scratch: Scratch
    let store: LibraryStore
    let worker: IngestWorker

    init(
        pause: @escaping @Sendable () -> IngestPauseReason? = { nil }, concurrency: Int = 3,
        maxAttempts: Int = 3, pausedPoll: Duration = .milliseconds(20),
        pdfs: PDFTool = .standard, drawings: PDFTool = .drawing,
        drawingLimit: Duration = .seconds(10), decodeLimit: Duration? = nil,
        laterPauses: [Duration]? = nil, heic: HEICEncoder? = .standard,
        log: @escaping @Sendable (String) -> Void = { _ in }
    ) throws {
        scratch = try Scratch()
        store = try LibraryStore.create(at: scratch.libraryURL, name: "Test")
        var configuration = IngestConfiguration(
            concurrency: concurrency, maxAttempts: maxAttempts, retryDelays: [0.01],
            errorWait: .milliseconds(20), pausedPoll: pausedPoll,
            reconcileInterval: .milliseconds(200), pauseReason: pause)
        (configuration.pdfs, configuration.log) = (pdfs, log)
        (configuration.drawings, configuration.drawingLimit) = (drawings, drawingLimit)
        configuration.tilesStart = .zero
        configuration.hasTime = { false }
        configuration.heic = heic
        if let decodeLimit { configuration.decodeLimit = decodeLimit }
        if let laterPauses { configuration.laterPauses = laterPauses }
        worker = IngestWorker(store: store, configuration: configuration)
    }

    /// On a library that is open already.
    init(scratch: Scratch, store: LibraryStore) {
        self.scratch = scratch
        self.store = store
        worker = IngestWorker(
            store: store,
            configuration: IngestConfiguration(
                retryDelays: [0.01], errorWait: .milliseconds(20), pausedPoll: .milliseconds(20),
                reconcileInterval: .milliseconds(200), pauseReason: { nil }))
    }

    /// The steps, to be run one by one.
    var pipeline: IngestPipeline {
        IngestPipeline(
            store: store, reader: PDFReader(.standard, calm: true, rest: .seconds(5)),
            drawings: SVGReader(.drawing, calm: true, rest: .seconds(5)))
    }

    func finish() async {
        await worker.stop()
        try? await store.close()
    }
}

/// How many tries PDFs and SVGs have had, where each of them fails.
final class Tries: Sendable {
    private let count = Mutex(0)

    init(of worker: IngestWorker) {
        worker.observe { [self] event in
            switch event {
            // The last is what is said of words that did not come.
            case .retrying, .failed, .pages: count.withLock { $0 += 1 }
            default: break
            }
        }
    }

    /// Since it was last asked.
    func taken() -> Int {
        count.withLock { count in
            defer { count = 0 }
            return count
        }
    }
}

/// Collects worker events as they arrive.
final class EventLog: Sendable {
    private final class Storage: Sendable {
        let events = Mutex<[IngestEvent]>([])
    }
    private let store: Storage
    private let task: Task<Void, Never>

    init(_ stream: AsyncStream<IngestEvent>) {
        let storage = Storage()
        self.store = storage
        task = Task { for await event in stream { storage.events.withLock { $0.append(event) } } }
    }

    var events: [IngestEvent] { store.events.withLock { $0 } }

    /// Waits (up to a generous limit, as delivery is asynchronous) until the events seen so
    /// far satisfy `condition`. Never a fixed sleep: it returns as soon as they do.
    func waitFor(
        timeout: Duration = .untilStuck, _ condition: @Sendable ([IngestEvent]) -> Bool
    ) async -> Bool {
        let deadline = ContinuousClock.now + timeout
        while ContinuousClock.now < deadline {
            if condition(events) { return true }
            try? await Task.sleep(for: .milliseconds(5))
        }
        return condition(events)
    }
    deinit { task.cancel() }
}
