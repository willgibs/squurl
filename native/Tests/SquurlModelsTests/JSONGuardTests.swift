import Foundation
import Testing

@testable import SquurlModels

/// `depth` arrays (or objects) around a 0: nested exactly `depth` deep.
private func nested(_ depth: Int, objects: Bool = false) -> String {
    String(repeating: objects ? #"{"a":"# : "[", count: depth) + "0"
        + String(repeating: objects ? "}" : "]", count: depth)
}

/// Runs `body` on a thread with the stack every thread but the main one gets (512 KiB), so an
/// unbounded recursion would crash the test run instead of passing on the main thread's 8 MiB.
private func onSmallStack<T: Sendable>(_ body: @escaping @Sendable () -> T) -> T {
    let done = DispatchSemaphore(value: 0)
    let box = Box<T>()
    let thread = Thread {
        box.value = body()
        done.signal()
    }
    thread.stackSize = 512 * 1024
    thread.start()
    done.wait()
    return box.value!
}

private final class Box<T>: @unchecked Sendable {
    var value: T?
}

@Suite struct JSONGuardTests {
    static let depths = [100, 500, 5_000, 100_000]

    @Test func theContractLimitIs64() {
        #expect(API.Limits.maxJSONDepth == 64)
    }

    @Test(arguments: depths, [false, true])
    func refusesNestingPastTheLimit(depth: Int, objects: Bool) {
        let text = nested(depth, objects: objects)
        #expect(JSONGuard.check(Data(text.utf8)) == .tooDeep(limit: 64))
        #expect(JSONGuard.check(text) == .tooDeep(limit: 64))
        #expect(JSONGuard.check(text)?.reason == "too_deep")
    }

    @Test(arguments: [false, true])
    func acceptsTheLimitExactly(objects: Bool) {
        #expect(JSONGuard.check(nested(64, objects: objects)) == nil)
        #expect(JSONGuard.check(nested(65, objects: objects)) == .tooDeep(limit: 64))
        #expect(JSONGuard.nests(Data(nested(32).utf8), deeperThan: 32) == false)
        #expect(JSONGuard.nests(Data(nested(33).utf8), deeperThan: 32) == true)
    }

    @Test func bracketsInsideStringsDoNotCount() {
        let deep = String(repeating: "[{", count: 200)
        #expect(JSONGuard.check(#"{"s":"\#(deep)"}"#) == nil)
        // An escaped quote does not end the string; an escaped backslash before a quote does.
        #expect(JSONGuard.check(#"{"s":"\"\#(deep)"}"#) == nil)
        #expect(JSONGuard.check(#"{"s":"\\\"\#(deep)"}"#) == nil)
        #expect(JSONGuard.check(#"{"s":"\\", "t":\#(nested(70))}"#) == .tooDeep(limit: 64))
        #expect(JSONGuard.check(#"{"s":"\\\\\\", "t":\#(nested(70))}"#) == .tooDeep(limit: 64))
        // Unicode escapes and multibyte text are plain string content.
        #expect(JSONGuard.check(#"{"s":"\u005c\u0022 é 😀 [[[["}"#) == nil)
        // An unterminated string hides nothing a parser would read.
        #expect(JSONGuard.check(#"{"s":"\#(deep)"#) == nil)
    }

    /// Foundation's parsers read UTF-16 and UTF-32 as well as UTF-8, with or without a byte-order
    /// mark. There a byte can look like a quote that is not one (U+2200 is 00 22 in UTF-16LE), so
    /// counting bytes could think the text was inside a string while the parser read brackets.
    @Test(arguments: [
        String.Encoding.utf16LittleEndian, .utf16BigEndian, .utf16, .utf32LittleEndian,
    ])
    func refusesTextThatIsNotUTF8(encoding: String.Encoding) throws {
        let text = #"{"a":"\#u{2200}\#u{225B}","b":"# + nested(5_000) + "}"
        let bytes = try #require(text.data(using: encoding))
        #expect(JSONGuard.check(bytes) == .tooDeep(limit: 64))
        let shallow = try #require(#"{"a":1}"#.data(using: encoding))
        #expect(JSONGuard.check(shallow) != nil)
        // UTF-8 JSON never holds a zero byte: one is a control character outside any escape.
        #expect(JSONGuard.check(Data("{\"a\":\"x\0\"}".utf8)) != nil)
        // A UTF-8 byte-order mark is not structure; the count is unchanged.
        #expect(JSONGuard.check(Data([0xEF, 0xBB, 0xBF]) + Data(nested(64).utf8)) == nil)
        #expect(JSONGuard.check(Data([0xEF, 0xBB, 0xBF]) + Data(nested(65).utf8)) != nil)
    }

    @Test func closersWithNothingOpenNeverMakeTextShallower() {
        let text = String(repeating: "]}", count: 100) + nested(65)
        #expect(JSONGuard.check(text) == .tooDeep(limit: 64))
    }

    @Test func refusesBytesOverTheSizeFirst() {
        #expect(JSONGuard.check(Data(count: 11), maxBytes: 10) == .tooLarge(bytes: 11, limit: 10))
        #expect(JSONGuard.check(nested(100), maxBytes: 10)?.reason == "too_large")
        #expect(JSONGuard.check(Data(repeating: 0x20, count: 10), maxBytes: 10) == nil)
        #expect(JSONGuard.check(Data()) == nil)
    }

    @Test(arguments: depths)
    func findsTheTopLevelIDAfterAnyNesting(depth: Int) {
        let request = #"{"params":{"deep":\#(nested(depth))},"id":"probe-1"}"#
        #expect(JSONGuard.topLevelID(Data(request.utf8)) == "probe-1")
        let first = #"{"id":"probe-2","params":\#(nested(depth, objects: true))}"#
        #expect(JSONGuard.topLevelID(Data(first.utf8)) == "probe-2")
    }

    @Test(arguments: [false, true])
    func freeJSONDecodesToTheLimit(objects: Bool) throws {
        // Counted from the outermost free-JSON value, wherever it sits.
        let value = try JSONDecoder().decode(
            API.JSONValue.self, from: Data(nested(64, objects: objects).utf8))
        var depth = 0
        var current = value
        walk: while true {
            switch current {
            case .array(let a): current = a[0]
            case .object(let o): current = o["a"] ?? .null
            default: break walk
            }
            depth += 1
        }
        #expect(depth == 64)
        #expect(throws: DecodingError.self) {
            try JSONDecoder().decode(
                API.JSONValue.self, from: Data(nested(65, objects: objects).utf8))
        }
    }

    @Test(arguments: depths, [false, true])
    func freeJSONRefusesDeeperValuesOnASmallStack(depth: Int, objects: Bool) {
        let data = Data(nested(depth, objects: objects).utf8)
        let failed = onSmallStack {
            (try? JSONDecoder().decode(API.JSONValue.self, from: data)) == nil
        }
        #expect(failed)
        // Inside a typed value too: the depth counts from the free-JSON value.
        let wrapped = Data(#"{"details":{"x":\#(nested(depth, objects: objects))}}"#.utf8)
        struct Holder: Decodable { var details: [String: API.JSONValue] }
        let failedInside = onSmallStack {
            (try? JSONDecoder().decode(Holder.self, from: wrapped)) == nil
        }
        #expect(failedInside)
    }

    @Test func freeJSONStillDecodesEveryKind() throws {
        let text = #"{"n":null,"b":true,"x":1.5,"s":"é","a":[1,[2,{"k":[]}]],"o":{}}"#
        let value = try JSONDecoder().decode(API.JSONValue.self, from: Data(text.utf8))
        let again = try JSONDecoder().decode(
            API.JSONValue.self, from: try JSONEncoder().encode(value))
        #expect(value == again)
        guard case .object(let o) = value else {
            Issue.record("not an object")
            return
        }
        #expect(o["n"] == .null && o["b"] == .bool(true) && o["x"] == .number(1.5))
        #expect(o["a"] == .array([.number(1), .array([.number(2), .object(["k": .array([])])])]))
    }
}
