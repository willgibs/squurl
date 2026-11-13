import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Generates the local test media: a 10 s MP4 whose colour changes every second (so a seek
/// can be checked by reading a pixel) and ~500 thumbnails as JPEG and HEIC.
enum AssetGen {
    /// Colour for second `i` of the test video. Kept in sync with web/tests/media.js.
    static func secondColor(_ i: Int) -> (UInt8, UInt8, UInt8) {
        let palette: [(UInt8, UInt8, UInt8)] = [
            (230, 30, 30), (30, 200, 30), (30, 30, 230), (230, 230, 30), (30, 230, 230),
            (230, 30, 230), (240, 140, 20), (120, 40, 200), (250, 250, 250), (20, 20, 20),
        ]
        return palette[i % palette.count]
    }

    static func makeVideo(at url: URL, seconds: Int = 20, fps: Int32 = 30) throws {
        try? FileManager.default.removeItem(at: url)
        let w = 1280, h = 720
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
            AVVideoCompressionPropertiesKey: [AVVideoMaxKeyFrameIntervalKey: Int(fps), AVVideoAverageBitRateKey: 8_000_000],
        ])
        input.expectsMediaDataInRealTime = false
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h,
        ])
        writer.add(input)
        writer.startWriting()
        writer.startSession(atSourceTime: .zero)
        let frames = seconds * Int(fps)
        for f in 0..<frames {
            while !input.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.002) }
            var pb: CVPixelBuffer?
            CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pb)
            guard let buf = pb else { throw NSError(domain: "gen", code: 1) }
            CVPixelBufferLockBaseAddress(buf, [])
            let base = CVPixelBufferGetBaseAddress(buf)!.assumingMemoryBound(to: UInt8.self)
            let bpr = CVPixelBufferGetBytesPerRow(buf)
            let (r, g, b) = secondColor(f / Int(fps))
            var seed = UInt32(truncatingIfNeeded: f &* 2654435761 &+ 1)
            for y in 0..<h {
                let row = base + y * bpr
                if y < h / 3 {
                    // Noise band so the file has a realistic bitrate (several MB) and needs many range reads.
                    for x in 0..<w {
                        seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5
                        let v = UInt8(truncatingIfNeeded: seed)
                        row[x * 4] = v; row[x * 4 + 1] = v; row[x * 4 + 2] = v; row[x * 4 + 3] = 255
                    }
                    continue
                }
                for x in 0..<w {
                    // A moving bar so playback is visibly animating.
                    let bar = (x / 16) == (f % (w / 16))
                    row[x * 4 + 0] = bar ? 0 : b
                    row[x * 4 + 1] = bar ? 0 : g
                    row[x * 4 + 2] = bar ? 0 : r
                    row[x * 4 + 3] = 255
                }
            }
            CVPixelBufferUnlockBaseAddress(buf, [])
            adaptor.append(buf, withPresentationTime: CMTime(value: CMTimeValue(f), timescale: fps))
        }
        input.markAsFinished()
        let sem = DispatchSemaphore(value: 0)
        writer.finishWriting { sem.signal() }
        sem.wait()
        if writer.status != .completed { throw writer.error ?? NSError(domain: "gen", code: 2) }
    }

    /// Writes `count` thumbnails (about 400 px wide, varied heights) as both JPEG and HEIC.
    static func makeThumbnails(in dir: URL, count: Int = 500) throws -> [String: Any] {
        let fm = FileManager.default
        let jpegDir = dir.appendingPathComponent("jpeg"), heicDir = dir.appendingPathComponent("heic")
        for d in [jpegDir, heicDir] { try? fm.removeItem(at: d); try fm.createDirectory(at: d, withIntermediateDirectories: true) }
        var jpegBytes = 0, heicBytes = 0
        var manifest: [[String: Int]] = []
        let cs = CGColorSpace(name: CGColorSpace.sRGB)!
        for i in 0..<count {
            let w = 400
            let h = [300, 400, 533, 600, 250, 711][i % 6]
            let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: cs,
                                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            // Deterministic abstract pattern: gradient plus rings plus noise-ish stripes (no real photos).
            let hue = CGFloat(i % 37) / 37
            let c1 = CGColor(colorSpace: cs, components: hsv(hue, 0.6, 0.95) + [1])!
            let c2 = CGColor(colorSpace: cs, components: hsv(fmod(hue + 0.3, 1), 0.8, 0.35) + [1])!
            let grad = CGGradient(colorsSpace: cs, colors: [c1, c2] as CFArray, locations: [0, 1])!
            ctx.drawLinearGradient(grad, start: .zero, end: CGPoint(x: w, y: h), options: [])
            for k in 0..<12 {
                ctx.setStrokeColor(CGColor(gray: CGFloat(k % 2), alpha: 0.25))
                ctx.setLineWidth(CGFloat(2 + (i + k) % 9))
                let r = CGFloat(20 + k * 22 + (i % 13))
                ctx.strokeEllipse(in: CGRect(x: CGFloat((i * 37 + k * 11) % w) - r, y: CGFloat((i * 53 + k * 7) % h) - r, width: r * 2, height: r * 2))
            }
            for y in stride(from: 0, to: h, by: 3) where (y * 7 + i) % 5 == 0 {
                ctx.setFillColor(CGColor(gray: CGFloat((y * 13 + i) % 255) / 255, alpha: 0.12))
                ctx.fill(CGRect(x: 0, y: y, width: w, height: 1))
            }
            let img = ctx.makeImage()!
            let name = String(format: "%04d", i)
            jpegBytes += try write(img, to: jpegDir.appendingPathComponent(name + ".jpg"), type: .jpeg)
            heicBytes += try write(img, to: heicDir.appendingPathComponent(name + ".heic"), type: .heic)
            manifest.append(["w": w, "h": h])
        }
        let m = try JSONSerialization.data(withJSONObject: manifest)
        try m.write(to: dir.appendingPathComponent("manifest.json"))
        return ["count": count, "jpegBytes": jpegBytes, "heicBytes": heicBytes]
    }

    private static func write(_ img: CGImage, to url: URL, type: UTType) throws -> Int {
        guard let dest = CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil) else {
            throw NSError(domain: "gen", code: 3, userInfo: [NSLocalizedDescriptionKey: "no encoder for \(type)"])
        }
        CGImageDestinationAddImage(dest, img, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { throw NSError(domain: "gen", code: 4) }
        return (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0
    }

    private static func hsv(_ h: CGFloat, _ s: CGFloat, _ v: CGFloat) -> [CGFloat] {
        let i = Int(h * 6) % 6, f = h * 6 - floor(h * 6)
        let p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s)
        switch i {
        case 0: return [v, t, p]
        case 1: return [q, v, p]
        case 2: return [p, v, t]
        case 3: return [p, q, v]
        case 4: return [t, p, v]
        default: return [v, p, q]
        }
    }
}
