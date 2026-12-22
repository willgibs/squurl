import Foundation
import SquurlModels
import Testing

@testable import SquurlCore

/// `depth` arrays (or objects) around a 0.
private func nested(_ depth: Int, objects: Bool) -> String {
    String(repeating: objects ? #"{"a":"# : "[", count: depth) + "0"
        + String(repeating: objects ? "}" : "]", count: depth)
}

/// A `library.info` request nested exactly `depth` deep, through an unknown member of params or
/// of the envelope itself. Unknown members are ignored, but they are still parsed.
private func request(_ depth: Int, objects: Bool, inParams: Bool) -> Data {
    let head = #"{"v":1,"id":"probe-1","command":"library.info","params":"#
    let text =
        inParams
        ? head + #"{"deep":\#(nested(depth - 2, objects: objects))}}"#
        : head + #"{},"extra":\#(nested(depth - 1, objects: objects))}"#
    return Data(text.utf8)
}

/// A request nested past the contract's limit used to end the process (SIGBUS from 465 nested
/// objects: the header parse recursed on a cooperative thread's 512 KiB stack).
@Suite struct RequestLimitTests {
    @Test(arguments: [100, 500, 5_000, 100_000], [false, true])
    func aRequestNestedTooDeepIsInvalidWithItsID(depth: Int, objects: Bool) async throws {
        let h = try Harness()
        let app = try await h.session(.cli, scopes: [.read])
        for inParams in [true, false] {
            let reply = try await app.raw(request(depth, objects: objects, inParams: inParams))
            #expect(reply.code == "INVALID")
            #expect(reply.id as? String == "probe-1")
            #expect(reply.reason == "too_deep")
            #expect(reply.issues.count == 1 && reply.issues.first?["path"] as? String == "$")
            #expect((reply.error["message"] as? String)?.contains("more than 64 deep") == true)
        }
        withExtendedLifetime(h) {}
    }

    @Test(arguments: [false, true])
    func theLimitItselfIsAnswered(objects: Bool) async throws {
        let h = try Harness()
        let app = try await h.session(.cli, scopes: [.read])
        for inParams in [true, false] {
            #expect(try await app.raw(request(64, objects: objects, inParams: inParams)).ok)
            let over = try await app.raw(request(65, objects: objects, inParams: inParams))
            #expect(over.reason == "too_deep" && over.id as? String == "probe-1")
        }
        // The core is still there: the library outlives every refusal.
        withExtendedLifetime(h) {}
    }

    /// The core answered these at once, but under no id, so a caller waiting for its own (the
    /// command line, an agent, a test) waited until it gave up.
    @Test(arguments: [
        #""text":"half \ud83d""#, #""text":"\ude00 half""#, #""\ud83d":1"#, #""x":1e999"#,
        #""x":"\q""#, #""text":"cut sho"#,
    ])
    func aRequestThatCannotBeReadIsInvalidWithItsID(params: String) async throws {
        let h = try Harness()
        let app = try await h.session(.cli, scopes: [.read])
        let cut = params.hasSuffix("cut sho")
        let text =
            #"{"v":1,"id":"probe-1","command":"library.info","params":{"# + params
            + (cut ? "" : "}}")
        let reply = try await app.raw(Data(text.utf8))
        #expect(reply.code == "INVALID")
        #expect(reply.id as? String == "probe-1")
        #expect(reply.issues.count == 1 && reply.issues.first?["path"] as? String == "$")
        // Nothing of the request but its id comes back.
        #expect(!String(describing: reply.error).contains("half"))
        withExtendedLifetime(h) {}
    }

    /// Foundation parses UTF-16 and UTF-32 too. There U+2200 is the bytes 00 22, which a byte
    /// count took for a quote, hiding every bracket after it: 600 objects ended the process.
    @Test(arguments: [String.Encoding.utf16LittleEndian, .utf16BigEndian, .utf32LittleEndian])
    func aRequestInAnotherEncodingIsRefusedUnread(encoding: String.Encoding) async throws {
        let h = try Harness()
        let app = try await h.session(.cli, scopes: [.read])
        let text =
            #"{"v":1,"id":"probe-1","command":"library.info","params":{"a":"\#u{2200}","deep":"#
            + nested(5_000, objects: true) + "}}"
        let reply = try await app.raw(try #require(text.data(using: encoding)))
        #expect(reply.code == "INVALID")
        #expect(reply.reason == "too_deep")
        let shallow = #"{"v":1,"id":"probe-2","command":"library.info","params":{}}"#
        #expect(try await !app.raw(try #require(shallow.data(using: encoding))).ok)
        withExtendedLifetime(h) {}
    }
}
