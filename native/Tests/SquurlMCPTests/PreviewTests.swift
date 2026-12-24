import CoreGraphics
import Foundation
import ImageIO
import SquurlIngest
import Synchronization
import Testing

@testable import SquurlMCP

/// The stored preview becomes the JPEG an agent receives: sRGB, a clear ground filled, never
/// enlarged, at most 1,568 px; anything else ends as a failure, never a crash or a hang.
@Suite struct PreviewTests {
    @Test func theSizesAreTheCoresOwn() {
        #expect(PreviewJPEG.thumbnailEdge == MediaVariant.thumb256.longEdge)
        #expect(PreviewJPEG.largeEdge == MediaVariant.thumb1536.longEdge)
    }

    @Test func heicBecomesJPEGAtItsOwnSize() throws {
        let jpeg = try PreviewJPEG.encode(makeImage(width: 256, height: 170, type: "public.heic"))
            .get()
        #expect(ImageReader.mimeType(of: jpeg.data) == "image/jpeg")
        #expect((jpeg.width, jpeg.height) == (256, 170))
        #expect(Self.decoded(jpeg.data)?.width == 256)
    }

    @Test func transparencyIsFlattenedOntoWhite() throws {
        let png = Self.picture(width: 20, height: 20, space: CGColorSpace(name: CGColorSpace.sRGB)!)
        {
            $0.clear(CGRect(x: 0, y: 0, width: 20, height: 20))
        }
        let jpeg = try PreviewJPEG.encode(png).get()
        let pixel = try #require(Self.pixel(jpeg.data, 10, 10))
        #expect(pixel.allSatisfy { $0 >= 250 }, "\(pixel)")
    }

    /// A white logo on nothing would be white on white.
    @Test func aLogoStandsOnATileThatShowsIt() throws {
        for (level, ground) in [(1.0, 20...60), (0.0, 250...255)] {
            let png = Self.picture(
                width: 200, height: 200, space: CGColorSpace(name: CGColorSpace.sRGB)!
            ) {
                $0.clear(CGRect(x: 0, y: 0, width: 200, height: 200))
                $0.setFillColor(CGColor(srgbRed: level, green: level, blue: level, alpha: 1))
                $0.fillEllipse(in: CGRect(x: 50, y: 50, width: 100, height: 100))
            }
            let jpeg = try PreviewJPEG.encode(png).get()
            let corner = try #require(Self.pixel(jpeg.data, 5, 5)).prefix(3)
            #expect(corner.allSatisfy { ground.contains(Int($0)) }, "\(level): \(corner)")
            let middle = try #require(Self.pixel(jpeg.data, 100, 100)).prefix(3)
            #expect(middle.allSatisfy { abs(Int($0) - Int(level * 255)) < 6 }, "\(middle)")
        }
    }

    @Test func wideGamutIsConvertedToSRGB() throws {
        let p3 = CGColorSpace(name: CGColorSpace.displayP3)!
        let png = Self.picture(width: 16, height: 16, space: p3) {
            $0.setFillColor(CGColor(colorSpace: p3, components: [1, 0, 0, 1])!)
            $0.fill(CGRect(x: 0, y: 0, width: 16, height: 16))
        }
        let jpeg = try PreviewJPEG.encode(png).get()
        let image = try #require(Self.decoded(jpeg.data))
        #expect(image.colorSpace?.name == CGColorSpace.sRGB)
        let pixel = try #require(Self.pixel(jpeg.data, 8, 8))
        #expect(pixel[0] >= 240 && pixel[1] <= 40, "\(pixel)")
    }

    @Test func oneByOne() throws {
        let jpeg = try PreviewJPEG.encode(makeImage(width: 1, height: 1)).get()
        #expect((jpeg.width, jpeg.height) == (1, 1))
    }

    @Test func largerIsMadeSmallerAndSmallerIsNeverEnlarged() throws {
        let big = try PreviewJPEG.encode(makeImage(width: 3000, height: 1000)).get()
        #expect(big.width == PreviewJPEG.maxLongEdge)
        #expect(abs(big.height - 523) <= 1)
        let large = try PreviewJPEG.encode(makeImage(width: 1536, height: 1024)).get()
        #expect((large.width, large.height) == (1536, 1024))
    }

    @Test func notAnImageIsUndecodable() {
        #expect(PreviewJPEG.encode(Data("<svg onload=alert(1)>".utf8)) == .failure(.undecodable))
        #expect(PreviewJPEG.encode(Data()) == .failure(.undecodable))
    }

    @Test func aFileCutShortIsUndecodable() {
        for type in ["public.png", "public.heic", "public.jpeg"] {
            let whole = Self.noise(width: 300, height: 300, type: type)
            let cut = whole.prefix(whole.count / 2)
            #expect(PreviewJPEG.encode(Data(cut)) == .failure(.undecodable), "\(type)")
        }
    }

    @Test func hugeClaimedDimensionsAreRefusedBeforeDecoding() {
        var png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        png.append(Self.chunk("IHDR", Self.be(100_000) + Self.be(100_000) + [8, 6, 0, 0, 0]))
        png.append(Self.chunk("IDAT", [0x78, 0x9C, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]))
        png.append(Self.chunk("IEND", []))
        let started = ContinuousClock.now
        let result = PreviewJPEG.encode(png)
        #expect(result == .failure(.tooLarge) || result == .failure(.undecodable))
        #expect(ContinuousClock.now - started < .seconds(2))
    }

    @Test func aJPEGStillOverOneMegabyteIsTooLarge() {
        let noise = Self.noise(width: 1568, height: 1568, type: "public.png")
        #expect(PreviewJPEG.encode(noise) == .failure(.tooLarge))
    }

    @Test func aSlowPictureTimesOutWithoutWaitingForIt() async {
        let started = ContinuousClock.now
        let result = await PreviewJPEG.race(within: .milliseconds(100)) {
            Thread.sleep(forTimeInterval: 3)
            return .failure(.undecodable)
        }
        #expect(result == .failure(.timedOut))
        #expect(ContinuousClock.now - started < .seconds(2))
    }

    /// A Display P3 picture comes out converted (not just relabeled): tagged sRGB, and a color
    /// inside sRGB keeps its sRGB values.
    @Test func wideGamutColorsKeepTheirLookInSRGB() throws {
        let p3 = CGColorSpace(name: CGColorSpace.displayP3)!
        let green = CGColor(srgbRed: 0.2, green: 0.6, blue: 0.3, alpha: 1)
        let inP3 = try #require(green.converted(to: p3, intent: .defaultIntent, options: nil))
        let png = Self.picture(width: 16, height: 16, space: p3) {
            $0.setFillColor(inP3)
            $0.fill(CGRect(x: 0, y: 0, width: 16, height: 16))
        }
        let jpeg = try PreviewJPEG.encode(png).get()
        let source = try #require(CGImageSourceCreateWithData(jpeg.data as CFData, nil))
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let profile = properties?[kCGImagePropertyProfileName] as? String ?? ""
        #expect(profile.contains("sRGB"), "\(profile)")
        let pixel = try #require(Self.pixel(jpeg.data, 8, 8)).map(Int.init)
        for (got, want) in zip(pixel, [51, 153, 77]) { #expect(abs(got - want) <= 4, "\(pixel)") }
    }

    /// Over 1 MB at quality 0.8 but not at 0.6: sent, at 0.6.
    @Test func aJPEGOverOneMegabyteIsMadeAgainAtTheLowerQuality() throws {
        var found: (Data, CGImage)?
        for edge in stride(from: 560, through: 1400, by: 40) {
            let png = Self.noise(width: edge, height: edge, type: "public.png")
            let flat = try #require(Self.decoded(png).flatMap(PreviewJPEG.flattened))
            let high = try #require(PreviewJPEG.jpeg(flat, quality: PreviewJPEG.quality))
            let low = try #require(PreviewJPEG.jpeg(flat, quality: PreviewJPEG.lowerQuality))
            if high.count > PreviewJPEG.maxJPEGBytes, low.count <= PreviewJPEG.maxJPEGBytes {
                found = (png, flat)
                break
            }
        }
        let (png, flat) = try #require(found)
        let sent = try PreviewJPEG.encode(png).get()
        #expect(sent.data.count <= PreviewJPEG.maxJPEGBytes)
        #expect(sent.data == PreviewJPEG.jpeg(flat, quality: PreviewJPEG.lowerQuality))
    }

    /// Hostile files end as a failure or a picture, quickly, never a crash.
    @Test func hostileFilesEndCleanly() {
        let ihdr = Self.chunk("IHDR", Self.be(4) + Self.be(4) + [8, 2, 0, 0, 0])
        let idat = Self.chunk(
            "IDAT", [0x78, 0x9C, 0x63, 0x60, 0x80, 0x01, 0x46, 0x06, 0x00, 0x00, 0x40, 0x00, 0x05])
        let signature = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        // A malformed ICC profile, and an 6 MB text block standing in for a huge metadata block.
        let badICC = Self.chunk("iCCP", Array("p3\0".utf8) + [0] + [0x78, 0x9C, 0xFF, 0xFF, 0x00])
        let huge = Self.chunk(
            "tEXt", Array("Comment\0".utf8) + [UInt8](repeating: 0x41, count: 6 << 20))
        var plainJPEG = Self.noise(width: 32, height: 32, type: "public.jpeg")
        plainJPEG.replaceSubrange(
            2..<2, with: [0xFF, 0xE1, 0xFF, 0xFF] + [UInt8](repeating: 0, count: 65_533))
        let files: [Data] = [
            signature + ihdr + badICC + idat + Self.chunk("IEND", []),
            signature + ihdr + huge + idat + Self.chunk("IEND", []),
            plainJPEG, Data(), Data([0xFF, 0xD8, 0xFF, 0xD9]),
        ]
        for file in files {
            let started = ContinuousClock.now
            _ = PreviewJPEG.encode(file)
            #expect(ContinuousClock.now - started < .seconds(2))
        }
        #expect(PreviewJPEG.encode(Data()) == .failure(.undecodable))
        #expect(PreviewJPEG.encode(Data([0xFF, 0xD8, 0xFF, 0xD9])) == .failure(.undecodable))
    }

    /// A call's pictures take turns: never more at once than the limit, in the order asked.
    @Test func picturesTakeTurnsAndKeepTheirOrder() async {
        let running = Mutex((now: 0, most: 0))
        let answers = await ImageTools.map(Array(0..<8), atOnce: 3) { item in
            running.withLock {
                $0.now += 1
                $0.most = max($0.most, $0.now)
            }
            // The first three stay until all three run together, however late each got a thread.
            let until = ContinuousClock.now + .seconds(10)
            while item < 3, running.withLock({ $0.most }) < 3, ContinuousClock.now < until {
                try? await Task.sleep(for: .milliseconds(1))
            }
            // The first asked are the last done.
            try? await Task.sleep(for: .milliseconds(20 - 2 * item))
            running.withLock { $0.now -= 1 }
            return item
        }
        #expect(answers == Array(0..<8))
        #expect(running.withLock { $0.most } == 3)
        #expect(await ImageTools.map([Int](), atOnce: 3) { $0 } == [])
    }

    /// Work still waiting for a thread when its deadline passes is never started, so many slow
    /// pictures leave no backlog of abandoned decodes.
    @Test func workPastItsDeadlineIsNeverStarted() async {
        let started = Counter()
        await withTaskGroup(of: Void.self) { group in
            for _ in 0..<64 {
                group.addTask {
                    _ = await PreviewJPEG.race(within: .milliseconds(5)) {
                        started.count.withLock { $0 += 1 }
                        let until = ContinuousClock.now + .milliseconds(40)
                        while ContinuousClock.now < until {}
                        return .failure(.undecodable)
                    }
                }
            }
        }
        // Without the check all 64 start within a fraction of a second; give them a whole one.
        let until = ContinuousClock.now + .seconds(1)
        while started.count.withLock({ $0 }) < 64, ContinuousClock.now < until {
            try? await Task.sleep(for: .milliseconds(20))
        }
        #expect(started.count.withLock { $0 } < 64)
    }

    final class Counter: Sendable { let count = Mutex(0) }

    // MARK: Pictures made here

    static func picture(
        width: Int, height: Int, space: CGColorSpace, _ draw: (CGContext) -> Void
    ) -> Data {
        let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        draw(context)
        let data = NSMutableData()
        let destination = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil)!
        CGImageDestinationAddImage(destination, context.makeImage()!, nil)
        CGImageDestinationFinalize(destination)
        return data as Data
    }

    static func noise(width: Int, height: Int, type: String) -> Data {
        var generator = SystemRandomNumberGenerator()
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        for i in bytes.indices { bytes[i] = UInt8.random(in: 0...255, using: &generator) }
        let provider = CGDataProvider(data: Data(bytes) as CFData)!
        let image = CGImage(
            width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
            bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
            provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
        let data = NSMutableData()
        let destination = CGImageDestinationCreateWithData(data, type as CFString, 1, nil)!
        CGImageDestinationAddImage(destination, image, nil)
        CGImageDestinationFinalize(destination)
        return data as Data
    }

    static func decoded(_ data: Data) -> CGImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        return CGImageSourceCreateImageAtIndex(source, 0, nil)
    }

    /// RGBA of one pixel, read back in sRGB.
    static func pixel(_ data: Data, _ x: Int, _ y: Int) -> [UInt8]? {
        guard let image = decoded(data) else { return nil }
        var out = [UInt8](repeating: 0, count: 4)
        let drawn = out.withUnsafeMutableBytes { raw -> Bool in
            guard
                let context = CGContext(
                    data: raw.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { return false }
            context.draw(
                image,
                in: CGRect(
                    x: -x, y: -(image.height - 1 - y), width: image.width, height: image.height))
            return true
        }
        return drawn ? out : nil
    }

    static func be(_ value: UInt32) -> [UInt8] {
        [
            UInt8(value >> 24), UInt8(value >> 16 & 0xFF), UInt8(value >> 8 & 0xFF),
            UInt8(value & 0xFF),
        ]
    }

    static func chunk(_ type: String, _ body: [UInt8]) -> Data {
        let typed = Array(type.utf8) + body
        var crc: UInt32 = 0xFFFF_FFFF
        for byte in typed {
            crc ^= UInt32(byte)
            for _ in 0..<8 { crc = crc & 1 == 1 ? (crc >> 1) ^ 0xEDB8_8320 : crc >> 1 }
        }
        return Data(be(UInt32(body.count)) + typed + be(~crc))
    }
}
