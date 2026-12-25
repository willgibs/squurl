import CoreGraphics
import Foundation
import ImageIO
import Synchronization
import UniformTypeIdentifiers

/// Makes a HEIC, for as long as the Mac comes to it. macOS scales and compresses one with the graphics
/// processor and the video encoder, which every call, recording and page on this Mac uses too, and
/// there is no end to how long it waits for them. A preview is not to wait for that: whoever asked gets
/// nothing after `patience`, and writes what a processor alone can make.
///
/// One that was given up on cannot be stopped and keeps its thread. The encoder is asked again once it
/// has come back, or after `rest`: a bad minute does not decide for as long as Squurl is open. With
/// `most` of them out nobody asks until one has come back.
package final class HEICEncoder: Sendable {
    /// The largest preview took under 0.2 s on a Mac with a load of a hundred.
    /// Nil on a Mac that has none (`DerivedEncoder.heicAvailable`), and in a test: a run writes hundreds
    /// of previews at once, beside other runs. A test that is about HEIC brings an encoder of its own.
    static let standard: HEICEncoder? = {
        guard DerivedEncoder.heicAvailable, !isTest else { return nil }
        return HEICEncoder(patience: .seconds(5), rest: .seconds(60)) { image, quality in
            try? DerivedEncoder.bytes(of: image, as: .heic, quality: quality)
        }
    }()

    /// Whether this is the process that `swift test` runs the tests in.
    private static let isTest = ["swiftpm-testing-helper", "xctest"].contains(
        ProcessInfo.processInfo.processName)

    private static let most = 8

    private let patience: Duration
    private let rest: Duration
    private let encode: @Sendable (CGImage, Double) -> Data?
    private let queue = DispatchQueue(label: "squurl.ingest.heic", attributes: .concurrent)
    private struct Out {
        /// How many were given up on and have not come back.
        var count = 0
        var last = ContinuousClock.now
    }
    private let out = Mutex(Out())

    init(
        patience: Duration, rest: Duration,
        encode: @escaping @Sendable (CGImage, Double) -> Data?
    ) {
        (self.patience, self.rest, self.encode) = (patience, rest, encode)
    }

    /// Whether it is not worth asking now.
    var isStuck: Bool {
        out.withLock { out in
            out.count >= Self.most || (out.count > 0 && .now < out.last + rest)
        }
    }

    /// Nil when the image cannot be one, or the encoder is not to be had. Holds the calling thread.
    func callAsFunction(_ image: CGImage, quality: Double) -> Data? {
        guard !isStuck else { return nil }
        let answer = Answer()
        queue.async(qos: DispatchQoS(qosClass: Self.current, relativePriority: 0)) { [self] in
            let bytes = autoreleasepool { encode(image, quality) }
            if !answer.came(bytes) { out.withLock { $0.count -= 1 } }
        }
        let (seconds, attoseconds) = patience.components
        let end = DispatchTime.now() + Double(seconds) + Double(attoseconds) / 1e18
        return answer.wait(until: end) {
            out.withLock { $0 = Out(count: $0.count + 1) }
        }
    }

    private static var current: DispatchQoS.QoSClass {
        DispatchQoS.QoSClass(rawValue: qos_class_self()) ?? .utility
    }

    private final class Answer: Sendable {
        private enum State {
            case awaited
            case here(Data?)
            case givenUp
        }
        private let state = Mutex(State.awaited)
        private let arrived = DispatchSemaphore(value: 0)

        /// False when nobody waits for it any more.
        func came(_ bytes: Data?) -> Bool {
            let isAwaited = state.withLock { state in
                if case .givenUp = state { return false }
                state = .here(bytes)
                return true
            }
            if isAwaited { arrived.signal() }
            return isAwaited
        }

        func wait(until end: DispatchTime, givesUp: () -> Void) -> Data? {
            _ = arrived.wait(timeout: end)
            return state.withLock { state in
                if case .here(let bytes) = state { return bytes }
                state = .givenUp
                givesUp()
                return nil
            }
        }
    }
}
