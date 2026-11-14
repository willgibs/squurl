import AVFoundation
import Foundation
import Network
import Synchronization
import Testing

@testable import SquurlIngest

/// A QuickTime file whose media lives somewhere else: its data reference names an address.
enum ReferenceMovie {
    static let containers: Set<String> = ["moov", "trak", "mdia", "minf", "dinf"]

    /// `movie` with every track's data reference replaced by one `url ` entry naming `external`.
    static func referencing(_ movie: Data, to external: String) -> Data {
        rewrite(movie, external: external)
    }

    private static func rewrite(_ data: Data, external: String) -> Data {
        let bytes = [UInt8](data)
        var out = Data()
        var at = 0
        while at + 8 <= bytes.count {
            let size =
                Int(bytes[at]) << 24 | Int(bytes[at + 1]) << 16 | Int(bytes[at + 2]) << 8
                | Int(bytes[at + 3])
            let type = String(decoding: bytes[(at + 4)..<(at + 8)], as: UTF8.self)
            let end = size == 0 ? bytes.count : at + size
            guard size == 0 || size >= 8, end <= bytes.count else { break }
            let payload = Data(bytes[(at + 8)..<end])
            if containers.contains(type) {
                out.append(box(type, rewrite(payload, external: external)))
            } else if type == "dref" {
                var entry = Data([0, 0, 0, 0])  // version 0, flags 0: not self-contained
                entry.append(Data(external.utf8))
                entry.append(0)
                var dref = Data([0, 0, 0, 0, 0, 0, 0, 1])  // version, flags, one entry
                dref.append(box("url ", entry))
                out.append(box("dref", dref))
            } else {
                out.append(Data(bytes[at..<end]))
            }
            at = end
        }
        return out
    }

    private static func box(_ type: String, _ payload: Data) -> Data {
        let size = UInt32(payload.count + 8)
        var out = withUnsafeBytes(of: size.bigEndian) { Data($0) }
        out.append(Data(type.utf8))
        out.append(payload)
        return out
    }
}

/// Counts connections on a loopback port and answers none of them.
final class ConnectionCounter: Sendable {
    let listener: NWListener
    let port: UInt16
    final class Count: Sendable { let value = Mutex(0) }
    private let count = Count()
    var connections: Int { count.value.withLock { $0 } }

    init() async throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
        let count = self.count
        listener.newConnectionHandler = { connection in
            count.value.withLock { $0 += 1 }
            connection.cancel()
        }
        let ready = AsyncStream<UInt16?>.makeStream()
        let listener = self.listener
        listener.stateUpdateHandler = { state in
            switch state {
            case .ready: ready.continuation.yield(listener.port?.rawValue)
            case .failed, .cancelled: ready.continuation.yield(nil)
            default: break
            }
        }
        listener.start(queue: .global())
        var port: UInt16?
        for await value in ready.stream {
            port = value
            break
        }
        guard let port else { throw CocoaError(.fileReadUnknown) }
        self.port = port
    }

    deinit { listener.cancel() }
}

@Suite struct ReferenceTests {
    @Test func probingAndRenderingNeverFollowAMoviesExternalReferences() async throws {
        let scratch = try Scratch()
        let plain = try await Fixtures.video(
            to: scratch.file("plain.mov"), seconds: 1, fileType: .mov)
        let server = try await ConnectionCounter()
        let external = "http://127.0.0.1:\(server.port)/elsewhere.mov"
        let hostile = scratch.file("hostile.mov")
        try ReferenceMovie.referencing(try Data(contentsOf: plain), to: external).write(to: hostile)

        // The isolated asset is what ingest uses for every video. (On macOS 26 an unrestricted
        // asset did not follow this crafted reference either, so the setting is pinned too.)
        #expect(MediaProbe.isolatedAsset(hostile).referenceRestrictions == .forbidAll)
        _ = try? await MediaProbe.probe(hostile, limit: .seconds(60))
        _ = try? await Rendering.videoFrame(of: hostile, duration: 1, maxPixel: 64)
        #expect(server.connections == 0)
        // The file's own media still loads when it has no references.
        let own = try await MediaProbe.probe(plain, limit: .seconds(60))
        #expect(own.mediaClass == .video)
    }
}
