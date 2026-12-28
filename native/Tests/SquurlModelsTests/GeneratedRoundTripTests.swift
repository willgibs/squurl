import Foundation
import SquurlModels
import Testing

/// Payloads generated from the Zod schemas (`packages/api/codegen/payloads.ts`, run by `just test`)
/// must decode, validate and re-encode to the same JSON.
private let payloadsURL: URL = {
    if let path = ProcessInfo.processInfo.environment["SQUURL_API_PAYLOADS"] {
        return URL(filePath: path)
    }
    // native/Tests/SquurlModelsTests/<this file> -> native/.build/api-roundtrip/payloads.jsonl
    return URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().appending(path: ".build/api-roundtrip/payloads.jsonl")
}()

private func canonical(_ data: Data) throws -> Data {
    let object = try JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed)
    return try JSONSerialization.data(
        withJSONObject: spelledAlike(object),
        options: [.sortedKeys, .fragmentsAllowed, .withoutEscapingSlashes])
}

/// Every number as a `Double`. Foundation keeps one written with some twenty characters
/// (0.000007471069693565369) as a decimal and writes it back that way, so it would differ from the
/// same number written with an exponent. It is read by its digits: a decimal's own `doubleValue` can
/// be one off in the last place.
private func spelledAlike(_ value: Any) -> Any {
    switch value {
    case let object as [String: Any]: object.mapValues(spelledAlike)
    case let array as [Any]: array.map(spelledAlike)
    case let number as NSDecimalNumber: Double(number.stringValue) ?? number
    default: value
    }
}

@Test func payloadsAreComparedByTheirNumbersAndNotTheirSpelling() throws {
    func same(_ one: String, _ other: String) throws -> Bool {
        try canonical(Data("{\"a\":[\(one)]}".utf8)) == canonical(Data("{\"a\":[\(other)]}".utf8))
    }
    #expect(try same("0.000007471069693565369", "7.471069693565369e-06"))
    #expect(try same("0.00000747106969356537", "7.47106969356537e-06"))
    // The next number there is, and the one after it.
    #expect(try !same("0.000007471069693565369", "7.4710696935653695e-06"))
    #expect(try !same("0.000007471069693565369", "0.00000747106969356537"))
}

private func roundTrip<T: APIPayload>(_: T.Type, _ data: Data) throws -> (
    Data, [API.ValidationIssue]
) {
    let value = try APICoders.decoder().decode(T.self, from: data)
    return (try APICoders.encoder().encode(value), value.validationIssues())
}

/// `just test` names the payload file in SQUURL_API_PAYLOADS, so there a missing file fails the
/// test; a bare `swift test` without payloads shows the test as skipped, with the reason.
private let payloadsRequired = ProcessInfo.processInfo.environment["SQUURL_API_PAYLOADS"] != nil

@Test(
    "Schema-generated payloads survive decode, validate and encode unchanged",
    .enabled(
        if: payloadsRequired || FileManager.default.fileExists(atPath: payloadsURL.path),
        "SKIPPED, schema payloads not generated: run `just test` (or node packages/api/codegen/payloads.ts)"
    ))
func generatedPayloadsRoundTrip() throws {
    guard FileManager.default.fileExists(atPath: payloadsURL.path) else {
        Issue.record("SQUURL_API_PAYLOADS names \(payloadsURL.path), which does not exist")
        return
    }
    let text = try String(contentsOf: payloadsURL, encoding: .utf8)
    var failures: [String] = []
    var count = 0
    var refused = 0
    var types = Set<String>()
    for line in text.split(separator: "\n") {
        guard let tab = line.firstIndex(of: "\t") else { continue }
        var type = String(line[..<tab])
        let json = Data(line[line.index(after: tab)...].utf8)
        if type.hasPrefix("!") {
            // Zod refuses this payload, so Swift must too: decoding throws or validate() objects.
            type.removeFirst()
            refused += 1
            do {
                let issues = try withAPIType(named: type) { try roundTrip($0, json).1 }
                if issues?.isEmpty == true {
                    failures.append(
                        "\(type): accepted a payload Zod refuses: \(String(decoding: json, as: UTF8.self).prefix(300))"
                    )
                }
            } catch {}  // refused while decoding
            if failures.count >= 20 { break }
            continue
        }
        count += 1
        types.insert(type)
        do {
            guard let (encoded, issues) = try withAPIType(named: type, { try roundTrip($0, json) })
            else {
                failures.append("\(type): no Swift type registered")
                continue
            }
            if !issues.isEmpty {
                failures.append("\(type): validate() rejected a valid payload: \(issues)")
            } else if try canonical(encoded) != canonical(json) {
                failures.append(
                    "\(type): changed in the round trip\n  in:  \(String(decoding: json, as: UTF8.self).prefix(300))\n  out: \(String(decoding: encoded, as: UTF8.self).prefix(300))"
                )
            }
        } catch {
            failures.append("\(type): \(error)")
        }
        if failures.count >= 20 { break }
    }
    #expect(count > 1000)
    #expect(refused > 100)
    #expect(types.count > 50)
    #expect(failures.isEmpty, "\(failures.count) failures:\n\(failures.joined(separator: "\n"))")
}

@Test func generatedIDsReuseTheHandWrittenTypes() {
    for (swift, schema) in apiIDPrefixes {
        #expect(swift == schema)
    }
}

@Test func patchFieldsKeepClearOrSet() throws {
    let id = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"
    let decode = { (json: String) in
        try APICoders.decoder().decode(API.ItemsUpdateParams.self, from: Data(json.utf8))
    }
    let kept = try decode(#"{"id":"\#(id)"}"#)
    #expect(kept.title == .keep)
    let cleared = try decode(#"{"id":"\#(id)","title":null}"#)
    #expect(cleared.title == .clear)
    #expect(cleared.title.applied(to: "old") == nil)
    let set = try decode(#"{"id":"\#(id)","title":"New","capturedAt":"0870-05-26T00:00:00.000Z"}"#)
    #expect(set.title == .set("New"))
    #expect(
        APITimestamp.format(try #require(set.capturedAt.applied(to: nil)))
            == "0870-05-26T00:00:00.000Z")
    let encoded = String(decoding: try APICoders.encoder().encode(cleared), as: UTF8.self)
    #expect(encoded == #"{"id":"\#(id)","title":null}"#)
}

@Test func validationCountsCodePointsAndReportsPaths() throws {
    let tag = API.TagsAddParams(name: String(repeating: "😀", count: 100), itemIds: [.generate()])
    #expect(tag.validationIssues().isEmpty)
    let tooLong = API.TagsAddParams(name: String(repeating: "😀", count: 101), itemIds: [])
    #expect(tooLong.validationIssues().map(\.path) == ["$.name", "$.itemIds"])
}

@Test func commandTableCoversEveryCommand() {
    #expect(API.Commands.all.count == 106)
    #expect(API.Commands.all(in: .core).count == 78)
    #expect(API.Commands.info(named: "clients.list")?.layer == .service)
    #expect(API.Commands.info(named: "library.storage")?.layer == .service)
    #expect(API.Commands.info(named: "extension.setBrowser")?.scope == .settings)
    #expect(API.Commands.ItemsMedia.info.layer == .core)
    #expect(API.Commands.info(named: "items.trash")?.scope == .organize)
    #expect(API.Commands.info(named: "boards.applyOps")?.scope == .canvas)
    #expect(API.Commands.info(named: "boards.explode") == nil)
    #expect(API.Commands.ItemsQuery.info.mutates == false)
    #expect(API.Limits.maxRequestBytes == 32 * 1024 * 1024)
}

@Test func unknownKeysAreIgnoredAndBadIDsRejected() throws {
    let ok = #"{"ids":["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"],"extra":1}"#
    #expect(
        try APICoders.decoder().decode(API.ItemIDsParams.self, from: Data(ok.utf8)).ids.count == 1)
    let bad = #"{"ids":["col_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"]}"#
    #expect(throws: DecodingError.self) {
        try APICoders.decoder().decode(API.ItemIDsParams.self, from: Data(bad.utf8))
    }
}

/// A damaged library can hold any number as a time. The contract's spelling has four digits for the
/// year, so what lies outside is written as its first or its last moment.
@Test func aTimeThatNoCalendarHoldsIsStillWritten() {
    for (seconds, written) in [
        (-9_223_372_036_854_775.808, "0000-01-01T00:00:00.000Z"),
        (-62_167_219_200.001, "0000-01-01T00:00:00.000Z"),
        (0, "1970-01-01T00:00:00.000Z"),
        (253_402_300_800, "9999-12-31T23:59:59.999Z"),
        (9_223_372_036_854_775.807, "9999-12-31T23:59:59.999Z"),
        (.infinity, "9999-12-31T23:59:59.999Z"),
    ] {
        let date = Date(timeIntervalSince1970: seconds)
        #expect(APITimestamp.format(date) == written, "\(seconds)")
    }
}
