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

    /// What no parser reads, but whose id is certain.
    @Test(arguments: [
        #"{"v":1,"id":"r-1","params":{"text":"\ud83d"}}"#,
        #"{"\ud83d":"\q","x":"\ude00\ud83d","id":"r-1"}"#,
        #"{"x":1e999,"y":NaN,"z":-,"id":"r-1"}"#,
        #"{"i\u0064":"r\u002d1","x":"\ud83d"}"#,
        // Cut short, wherever it stops.
        #"{"v":1,"id":"r-1""#,
        #"{"v":1,"id":"r-1","params":{"inputs":[{"kind":"no"#,
        #"{"v":1,"id":"r-1","params":{"id":"inner""#,
        "\u{FEFF}{\"id\":\"r-1\",\"x\":\"\\ud83d\"}",
        "{\"id\":\"r-1\",\"x\":\"tab\t and zero \0\"}",
    ])
    func findsACertainIDInWhatCannotBeRead(text: String) {
        #expect(JSONGuard.topLevelID(Data(text.utf8)) == "r-1")
    }

    @Test func findsTheIDBesideBytesThatAreNotUTF8() {
        for bad: [UInt8] in [[0xFF], [0xED, 0xA0, 0xBD], [0xF0, 0x9F, 0x98]] {
            let data = Data(#"{"id":"r-1","x":""#.utf8) + Data(bad) + Data(#""}"#.utf8)
            #expect(JSONGuard.topLevelID(data) == "r-1")
        }
    }

    /// Everything here is refused under no id: each names an id in a place, or a way, that leaves
    /// room for doubt about whose it is.
    @Test(arguments: [
        // Not a member of the outermost object.
        #"{"params":{"id":"inner","x":"\ud83d"}}"#,
        #"{"params":{"id":"inner""#,
        #"[{"id":"inner"}]"#,
        #""id":"bare""#,
        #"{"text":"\"id\":\"quoted\"","x":"\ud83d"}"#,
        // Twice, in any spelling and of any type.
        #"{"id":"a","id":"b"}"#,
        #"{"id":"a","id":"a"}"#,
        #"{"id":7,"id":"b"}"#,
        #"{"id":"a","params":{},"i\u0064":null}"#,
        #"{"id":"a","id":{"id":"b""#,
        // Not a string of 1 to 64 characters.
        #"{"id":7}"#, #"{"id":null}"#, #"{"id":["a"]}"#, #"{"id":{"id":"a"}}"#, #"{"id":""}"#,
        #"{"id":"\ud83d"}"#, #"{"id":"cut sho"#, "{\"id\":\"a\0b\"}", "{\"id\":\"a\tb\"}",
        // Text that got out of its string moves an inner id outwards, or adds one.
        #"{"params":{"text":"say "},"id":"evil","x":" ok"},"id":"own"}"#,
        #"{"params":{"text":"say "hi", "id":"evil"}}"#,
        #"{"id":"own","params":{"text":"say "hi""}}"#,
        // Brackets that do not match, so the depth cannot be trusted.
        #"{"params":{"a":[}],"id":"inner"}"#,
        #"{"params":[{"a":1]},"id":"x"}"#,
        #"{"params":{}},"id":"x"}"#,
        #"{"params":],"id":"x"}"#,
        // Commas and colons out of place.
        #"{"id" "a"}"#, #"{"id":"a" "b"}"#, #"{,"id":"a"}"#, #"{"x":,"id":"a"}"#,
        #"{"x":1:2,"id":"a"}"#, #"{"x","id":"a"}"#, #"{id:"a"}"#, #"{"x":1 2,"id":"a"}"#,
        // More than one message on the line.
        #"{"id":"a"}{"id":"b"}"#, #"{"id":"a"}x"#, #"{"id":"a"},"#, #"{"id":"a"}}"#,
        "", " ", "null", "{", "{}", #""id""#,
    ])
    func givesNoIDWhenThereIsDoubt(text: String) {
        #expect(JSONGuard.topLevelID(Data(text.utf8)) == nil)
    }

    /// JSON-RPC's ids may be integers. One counts when it is written back digit for digit.
    @Test func findsAnIntegerIDForAMessage() {
        func id(_ text: String) -> JSONGuard.MessageID? {
            JSONGuard.topLevelMessageID(Data(text.utf8))
        }
        #expect(id(#"{"id":7,"x":"\ud83d"}"#) == .integer(7))
        #expect(id(#"{"x":"\ud83d","id":-7}"#) == .integer(-7))
        #expect(id(#"{"id":0}"#) == .integer(0))
        #expect(id(#"{"id":8999999999999999}"#) == .integer(8_999_999_999_999_999))
        #expect(id(#"{"id":"7","x":"\ud83d"}"#) == .text("7"))
        for other in [
            "7.0", "7.5", "7e2", "07", "+7", "-0", "9000000000000000", "9007199254740993",
            "100000000000000000000", "true", "null", "NaN", "0x7", "[7]", #"{"id":7}"#,
        ] {
            #expect(id(#"{"id":\#(other),"x":1}"#) == nil, "\(other)")
        }
        // Where the message stops, more digits may have been to come.
        #expect(id(#"{"id":12"#) == nil)
        #expect(id(#"{"id":12,"#) == .integer(12))
        #expect(id(#"{"params":{"id":7},"x":"\ud83d"}"#) == nil)
        #expect(id(#"{"id":7,"id":7}"#) == nil)
        #expect(id(#"{"id":7,"id":"a"}"#) == nil)
    }

    /// UTF-16 whose bytes would read as an id if they were taken for UTF-8, and the reverse: the
    /// scan reads bytes, so another encoding never has one.
    @Test(arguments: [String.Encoding.utf16LittleEndian, .utf16BigEndian, .utf16])
    func givesNoIDInAnotherEncoding(encoding: String.Encoding) throws {
        let data = try #require(#"{"id":"r-1","x":"\ud83d"}"#.data(using: encoding))
        #expect(JSONGuard.topLevelID(data) == nil)
        #expect(JSONGuard.topLevelID(Data(#"{"id":""#.utf8) + data + Data(#""}"#.utf8)) == nil)
    }

    /// Nothing past the size of a request is read: an id there is not found, one before it is.
    @Test func looksNoFurtherThanARequestMayReach() {
        let pad = Data(repeating: 0x61, count: API.Limits.maxRequestBytes)
        let after = Data(#"{"x":""#.utf8) + pad + Data(#"","id":"late"}"#.utf8)
        #expect(JSONGuard.topLevelID(after) == nil)
        let before = Data(#"{"id":"early","x":""#.utf8) + pad + Data(#""}"#.utf8)
        #expect(JSONGuard.topLevelID(before) == "early")
    }

    /// The scan never names an id that a parser would not: over every request here that a parser
    /// does read, cut at every byte and with every byte replaced, it says that id or none.
    @Test func neverNamesAnotherIDThanTheParserWould() throws {
        let whole =
            #"{"v":1,"x":[{"id":"in\"ner"},"id",[]],"id":"own","p":{"id":"deep","t":"a\\"},"n":-1}"#
        let bytes = Array(whole.utf8)
        #expect(JSONGuard.topLevelID(Data(bytes)) == "own")
        for i in bytes.indices {
            let cut = JSONGuard.topLevelID(Data(bytes[..<i]))
            #expect(cut == nil || cut == "own", "cut at \(i)")
            for with in Array("\"\\{}[]:,x ".utf8) {
                var changed = bytes
                changed[i] = with
                let data = Data(changed)
                let scanned = JSONGuard.topLevelID(data)
                if let read = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
                    #expect(
                        scanned == nil || scanned == read["id"] as? String,
                        "\(String(decoding: changed, as: UTF8.self))")
                } else if let scanned {
                    // Unreadable: only an id written in the place where the request has its own.
                    #expect(
                        !["in\"ner", "deep"].contains(scanned),
                        "\(String(decoding: changed, as: UTF8.self))")
                }
            }
        }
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
