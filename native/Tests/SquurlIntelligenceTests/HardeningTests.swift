import CoreGraphics
import Darwin
import Foundation
import ImageIO
import Synchronization
import Testing
import UniformTypeIdentifiers
import Vision

@testable import SquurlIntelligence

private func gaussian(_ dimension: Int, _ rng: inout SplitMix64) -> [Float] {
    (0..<dimension).map { _ in
        let u = Double.random(in: Double.ulpOfOne..<1, using: &rng)
        let v = Double.random(in: 0..<1, using: &rng)
        return Float((-2 * log(u)).squareRoot() * cos(2 * .pi * v))
    }
}

private func cosineDistance(_ a: [Float], _ b: [Float]) -> Double {
    var dot = 0.0
    var na = 0.0
    var nb = 0.0
    for i in a.indices {
        dot += Double(a[i]) * Double(b[i])
        na += Double(a[i]) * Double(a[i])
        nb += Double(b[i]) * Double(b[i])
    }
    return 1 - dot / (na.squareRoot() * nb.squareRoot())
}

@Suite struct IndexFuzzTests {
    /// Random shapes, duplicates (exact ties), replacements, removals and exclusions against a
    /// plain Double scan. Ties may come back in any order, so the check is: right count, sorted,
    /// every key eligible with its true distance, and the distances are the true best k.
    @Test func agreesWithAPlainScanOverManyShapes() throws {
        var rng = SplitMix64(seed: 2026)
        for round in 0..<80 {
            let dimension = [1, 2, 3, 7, 64, 255, 256, 257, 768][round % 9]
            let size = Int.random(in: 0...(round % 4 == 0 ? 1_400 : 300), using: &rng)
            var index = SimilarityIndex<Int>(method: "m", dimension: dimension)
            var items: [Int: ImageVector] = [:]
            var pool: [ImageVector] = []
            for _ in 0..<size {
                let key = Int.random(in: 0..<max(1, size + size / 3), using: &rng)
                let vector: ImageVector
                if !pool.isEmpty, Int.random(in: 0..<4, using: &rng) == 0 {
                    vector = pool.randomElement(using: &rng)!
                } else {
                    vector = ImageVector(method: "m", values: gaussian(dimension, &rng))!
                    pool.append(vector)
                }
                try index.add(key, vector)
                items[key] = vector
                if Int.random(in: 0..<10, using: &rng) == 0,
                    let gone = items.keys.randomElement(using: &rng)
                {
                    let removed = index.remove(gone)
                    #expect(removed)
                    items[gone] = nil
                }
            }
            #expect(index.count == items.count)
            for (key, vector) in items { #expect(index.vector(for: key) == vector) }
            for _ in 0..<4 {
                let query =
                    pool.isEmpty || Bool.random(using: &rng)
                    ? ImageVector(method: "m", values: gaussian(dimension, &rng))!
                    : pool.randomElement(using: &rng)!
                let excluded = Set(
                    items.keys.filter { _ in Int.random(in: 0..<5, using: &rng) == 0 })
                let q = query.values.map(Double.init)
                var truth: [Int: Double] = [:]
                for (key, vector) in items where !excluded.contains(key) {
                    var dot = 0.0
                    for i in q.indices { dot += Double(vector.components[i]) * q[i] }
                    truth[key] = 1 - dot * Double(vector.scale)
                }
                let sorted = truth.values.sorted()
                for k in [0, 1, 2, 5, 37, items.count, items.count + 3] {
                    let got = try index.nearest(to: query, k: k, excluding: excluded)
                    #expect(got.count == min(max(k, 0), truth.count))
                    #expect(Set(got.map(\.key)).count == got.count)
                    for (n, neighbor) in got.enumerated() {
                        let want = try #require(truth[neighbor.key])
                        #expect(abs(Double(neighbor.distance) - want) < 1e-4)
                        #expect(abs(want - sorted[n]) < 1e-4)
                        if n > 0 { #expect(got[n - 1].distance <= neighbor.distance) }
                    }
                }
            }
        }
    }

    @Test func hugeKAndEverythingExcluded() throws {
        var rng = SplitMix64(seed: 5)
        var index = SimilarityIndex<Int>(method: "m", dimension: 16)
        for n in 0..<10 { try index.add(n, ImageVector(method: "m", values: gaussian(16, &rng))!) }
        let query = ImageVector(method: "m", values: gaussian(16, &rng))!
        #expect(try index.nearest(to: query, k: .max).count == 10)
        #expect(try index.nearest(to: query, k: -3).isEmpty)
        #expect(try index.nearest(to: query, k: 4, excluding: Set(0..<10)).isEmpty)
        #expect(index.nearest(toKey: 3, k: .max).count == 9)
    }

    /// A vector built by hand with a scale that is not a positive finite number would rank
    /// first (NaN) or poison every distance; the index refuses it, stored or as a query.
    @Test func refusesUnusableScales() throws {
        var index = SimilarityIndex<Int>(method: "m", dimension: 2)
        try index.add(1, ImageVector(method: "m", values: [1, 0])!)
        for scale: Float in [.nan, .infinity, -.infinity, 0, -0.01] {
            let bad = ImageVector(method: "m", scale: scale, components: [1, 1])
            #expect(throws: SimilarityIndexError.self) { try index.add(2, bad) }
            #expect(throws: SimilarityIndexError.self) { try index.nearest(to: bad, k: 1) }
        }
        #expect(index.count == 1)
    }

    /// Copies are values: querying one copy while another is mutated is safe (run under TSan).
    @Test func queriesWhileACopyIsMutated() throws {
        var rng = SplitMix64(seed: 9)
        var index = SimilarityIndex<Int>(method: "m", dimension: 64)
        for n in 0..<3_000 {
            try index.add(n, ImageVector(method: "m", values: gaussian(64, &rng))!)
        }
        let snapshot = index
        let query = ImageVector(method: "m", values: gaussian(64, &rng))!
        let expected = try snapshot.nearest(to: query, k: 10)
        let shared = Mutex(index)
        let mismatches = Atomic(0)
        DispatchQueue.concurrentPerform(iterations: 8) { worker in
            if worker == 0 {
                for n in 0..<500 { shared.withLock { _ = $0.remove(n) } }
            } else {
                for _ in 0..<5 where (try? snapshot.nearest(to: query, k: 10)) != expected {
                    mismatches.add(1, ordering: .relaxed)
                }
            }
        }
        #expect(mismatches.load(ordering: .relaxed) == 0)
        #expect(shared.withLock { $0.count } == 2_500)
    }
}

@Suite struct VectorFormatTests {
    /// The error byte quantisation adds to cosine distance, against the Float original, over
    /// Gaussian pairs from identical to unrelated.
    @Test func quantisationErrorIsBounded() {
        var rng = SplitMix64(seed: 77)
        var worst = 0.0
        var total = 0.0
        let pairs = 2_000
        for n in 0..<pairs {
            let a = gaussian(768, &rng)
            let noise = gaussian(768, &rng)
            let mix = Float(n % 20) / 19
            let b = zip(a, noise).map { $0 * (1 - mix) + $1 * mix }
            let exact = cosineDistance(a, b)
            let qa = ImageVector(method: "m", values: a)!
            let qb = ImageVector(method: "m", values: b)!
            let error = abs(Double(qa.distance(to: qb)!) - exact)
            worst = max(worst, error)
            total += error
        }
        print("quantisation error, Gaussian 768: mean \(total / Double(pairs)), worst \(worst)")
        #expect(worst < 0.005)
    }

    /// The same error on real feature prints of different images.
    @Test func quantisationErrorOnRealFeaturePrints() async throws {
        let images = [
            Fixtures.dots(), Fixtures.shapes(), Fixtures.dots(spacing: 23),
            Fixtures.gradient((1, 0.3, 0), (0, 0.2, 1)), Fixtures.gradient((0, 0, 0), (1, 1, 1)),
        ]
        var prints: [[Float]] = []
        for image in images {
            var request = GenerateImageFeaturePrintRequest(.revision2)
            request.cropAndScaleAction = .scaleToFill
            // Through the lane like every Vision request of the process.
            let observation = try await VisionLane.run { try await request.perform(on: image) }
            prints.append(observation.data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) })
        }
        var worst = 0.0
        for i in prints.indices {
            for j in prints.indices {
                let exact = cosineDistance(prints[i], prints[j])
                let a = ImageVector(method: "m", values: prints[i])!
                let b = ImageVector(method: "m", values: prints[j])!
                worst = max(worst, abs(Double(a.distance(to: b)!) - exact))
            }
        }
        print("quantisation error, feature prints: worst \(worst)")
        #expect(worst < 0.005)
    }

    /// A vector is at distance 0 from itself, so an exact copy always ranks first.
    @Test func selfDistanceIsZero() {
        var rng = SplitMix64(seed: 3)
        for dimension in [1, 2, 768] {
            for _ in 0..<50 {
                let v = ImageVector(method: "m", values: gaussian(dimension, &rng))!
                #expect(abs(v.distance(to: v)!) < 1e-6)
            }
        }
        let constant = ImageVector(method: "m", values: Array(repeating: 3, count: 768))!
        #expect(constant.components.allSatisfy { $0 == constant.components[0] })
        #expect(abs(constant.distance(to: constant)!) < 1e-6)
        let spike = ImageVector(method: "m", values: [0, 0, 1e-30, 0])!
        #expect(abs(spike.distance(to: spike)!) < 1e-6)
        #expect(ImageVector(method: "m", values: [.greatestFiniteMagnitude, 1]) != nil)
    }

    /// The stored form names its method and length, so a blob from another method, version or
    /// size never reads back as a vector of this one.
    @Test func storedFormIsSelfDescribing() throws {
        var rng = SplitMix64(seed: 4)
        let v = ImageVector(method: VisionFeaturePrinter.method, values: gaussian(768, &rng))!
        let blob = v.bytes
        #expect(ImageVector(bytes: blob) == v)
        #expect(ImageVector(method: VisionFeaturePrinter.method, bytes: blob) == v)
        #expect(ImageVector(method: "vision-featureprint/r3/scale-fill/i8/v1", bytes: blob) == nil)
        #expect(ImageVector(bytes: blob.dropLast()) == nil)
        #expect(ImageVector(bytes: blob + Data([0])) == nil)
        #expect(ImageVector(bytes: Data()) == nil)
        #expect(ImageVector(bytes: Data(repeating: 0xFF, count: 900)) == nil)
        var badScale = blob
        let scaleAt = blob.count - 768 - 4
        badScale.replaceSubrange(scaleAt..<scaleAt + 4, with: [0, 0, 0xC0, 0x7F])
        #expect(ImageVector(bytes: badScale) == nil)
    }
}

@Suite struct BoundedTests {
    @Test func oddLimitsDoNotTrap() async throws {
        #expect(try await Bounded.run(within: .infinity) { 7 } == 7)
        for limit in [Double.nan, -1, 0] {
            do {
                _ = try await Bounded.run(within: limit) {
                    try await Task.sleep(for: .seconds(5))
                    return 1
                }
                Issue.record("expected a time-out for \(limit)")
            } catch let failure as AnalysisFailure {
                #expect(failure.kind == .timedOut)
            }
        }
    }

    /// On a time-out the caller gets `.timedOut` and the work is cancelled, so it lets go of what
    /// it holds. Only a loose bound is timed: on a busy machine the 50 ms timer has fired 8.4 s
    /// late, so 30 s catches a grossly late time-out without failing under load. If the time-out
    /// never comes, the work's own 60 s sleep ends the test (the hang limit).
    @Test func timeoutCancelsTheWork() async throws {
        let (cancellations, record) = AsyncStream<Void>.makeStream()
        let started = ContinuousClock.now
        let failure = try await #require(throws: AnalysisFailure.self) {
            try await Bounded.run(within: 0.05) {
                defer { record.finish() }
                do { try await Task.sleep(for: .seconds(60)) } catch {
                    record.yield()
                    throw error
                }
                return 1
            }
        }
        #expect(failure.kind == .timedOut)
        #expect(ContinuousClock.now - started < .seconds(30))
        var count = 0
        for await _ in cancellations { count += 1 }
        #expect(count == 1)
    }

    /// Work, timer and cancellation racing: every call settles exactly once (a double or missing
    /// resume traps or hangs here).
    @Test func racesSettleExactlyOnce() async {
        let settled = await withTaskGroup(of: Int.self) { group in
            for n in 0..<2_000 {
                group.addTask {
                    let task = Task {
                        try await Bounded.run(within: Double(n % 3) / 1_000) {
                            if n % 2 == 0 { try await Task.sleep(for: .microseconds(n % 1_500)) }
                            return n
                        }
                    }
                    if n % 5 == 0 { task.cancel() }
                    _ = try? await task.value
                    return 1
                }
            }
            return await group.reduce(0, +)
        }
        #expect(settled == 2_000)
    }
}

@Suite struct OddInputTests {
    static let directory: URL = {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("squurl-intelligence-odd-\(UUID().uuidString)")
        try! FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }()

    static func write(_ image: CGImage, _ name: String, _ type: UTType, frames: Int = 1) -> URL {
        let url = directory.appendingPathComponent(name)
        let destination = CGImageDestinationCreateWithURL(
            url as CFURL, type.identifier as CFString, frames, nil)!
        for _ in 0..<frames { CGImageDestinationAddImage(destination, image, nil) }
        precondition(CGImageDestinationFinalize(destination))
        return url
    }

    static func context(_ width: Int, _ height: Int, _ space: CGColorSpace, bits: Int, info: UInt32)
        -> CGImage
    {
        let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: bits, bytesPerRow: 0,
            space: space, bitmapInfo: info)!
        context.draw(Fixtures.shapes(), in: CGRect(x: 0, y: 0, width: width, height: height))
        return context.makeImage()!
    }

    /// Loads on another thread and gives up after a few seconds, so a hang is a failure.
    static func loadWithin(_ seconds: Double, _ url: URL) -> Result<CGImage, AnalysisFailure>? {
        final class Box: @unchecked Sendable {
            let lock = NSLock()
            var result: Result<CGImage, AnalysisFailure>?
        }
        let box = Box()
        let done = DispatchSemaphore(value: 0)
        Thread.detachNewThread { [box, done, url] in
            let result = Result { () throws(AnalysisFailure) in try ImageInput.load(url) }
            box.lock.withLock { box.result = result }
            done.signal()
        }
        guard done.wait(timeout: .now() + seconds) == .success else { return nil }
        return box.lock.withLock { box.result }
    }

    @Test func specialFilesFailFastInsteadOfHanging() throws {
        let fifo = Self.directory.appendingPathComponent("pipe.png")
        #expect(mkfifo(fifo.path, 0o600) == 0)
        for url in [fifo, URL(fileURLWithPath: "/dev/zero"), Self.directory] {
            let result = Self.loadWithin(3, url)
            guard case .failure(let failure)? = result else {
                Issue.record("\(url.lastPathComponent): \(result == nil ? "hung" : "loaded")")
                continue
            }
            #expect(failure.kind == .unreadableImage)
        }
    }

    @Test func oddImagesEndAsCleanOutcomes() async throws {
        let shapes = Fixtures.shapes()
        var files: [String: URL] = [
            "cmyk": Self.write(
                Self.context(
                    640, 640, CGColorSpace(name: CGColorSpace.genericCMYK)!, bits: 8,
                    info: CGImageAlphaInfo.none.rawValue), "cmyk.jpg", .jpeg),
            "16-bit": Self.write(
                Self.context(
                    640, 640, CGColorSpace(name: CGColorSpace.sRGB)!, bits: 16,
                    info: CGImageAlphaInfo.premultipliedLast.rawValue
                        | CGBitmapInfo.byteOrder16Little.rawValue), "deep.png", .png),
            "gray": Self.write(
                Self.context(
                    640, 640, CGColorSpaceCreateDeviceGray(), bits: 8,
                    info: CGImageAlphaInfo.none.rawValue), "gray.png", .png),
            "animated": Self.write(shapes, "animated.gif", .gif, frames: 3),
            "wide": Self.write(Fixtures.canvas(30_000, 3) { _ in }, "wide.png", .png),
            "tall": Self.write(Fixtures.canvas(3, 30_000) { _ in }, "tall.png", .png),
            "tiny": Self.write(Fixtures.canvas(1, 1) { _ in }, "tiny.png", .png),
            "big": Self.write(
                Fixtures.canvas(8_000, 5_000) {
                    $0.setFillColor(gray: 0.5, alpha: 1)
                    $0.fill(CGRect(x: 0, y: 0, width: 8_000, height: 5_000))
                },
                "big.png", .png),
        ]
        let good = Self.write(shapes, "good.png", .png)
        let data = try Data(contentsOf: good)
        let truncated = Self.directory.appendingPathComponent("truncated.png")
        try data.prefix(data.count / 2).write(to: truncated)
        files["truncated"] = truncated
        let header = Self.directory.appendingPathComponent("header-only.png")
        try data.prefix(40).write(to: header)
        files["header-only"] = header
        let empty = Self.directory.appendingPathComponent("empty.png")
        try Data().write(to: empty)
        files["empty"] = empty
        var rng = SplitMix64(seed: 11)
        let noise = Self.directory.appendingPathComponent("noise.jpg")
        try Data((0..<50_000).map { _ in UInt8.random(in: 0...255, using: &rng) }).write(to: noise)
        files["noise"] = noise

        let analyzer = ItemAnalyzer(limits: .init(text: 20, vector: 20, tags: 20))
        for (name, url) in files.sorted(by: { $0.key < $1.key }) {
            let start = ContinuousClock.now
            let result = try await analyzer.analyze(thumbnailAt: url)
            let took = ContinuousClock.now - start
            func describe<V>(_ outcome: PartOutcome<V>) -> String {
                switch outcome {
                case .done: "done"
                case .failed(let failure): "failed(\(failure.kind.rawValue))"
                case .skipped: "skipped"
                }
            }
            print(
                "odd input \(name): text \(describe(result.text)), vector \(describe(result.vector)), tags \(describe(result.tags)) in \(took)"
            )
            #expect(result.text != .skipped && result.vector != .skipped && result.tags != .skipped)
            #expect(took < .seconds(60), "\(name)")
            if let image = try? ImageInput.load(url) {
                #expect(max(image.width, image.height) <= ImageInput.maxEdge, "\(name)")
            }
        }
    }
}

@Suite struct HonestTagTests {
    /// The classifier names content, not medium or format: people or a sky can be drawn, a
    /// billboard is usually a street photograph, a textile is not always a pattern. Words that
    /// would rest only on such labels are left out rather than shown with false confidence.
    @Test func contentLabelsDoNotClaimAMediumOrFormat() {
        let tagger = Tagger()
        for label in ["people", "sky", "beach", "banner", "billboards", "textile", "polka_dots"] {
            let result = tagger.tags(from: [ClassifierLabel(label, 0.95)], classifier: "fake")
            #expect(result.words.isEmpty, "\(label) gave \(result.words)")
        }
        #expect(TagVocabulary.standard.version == 2)
    }
}
