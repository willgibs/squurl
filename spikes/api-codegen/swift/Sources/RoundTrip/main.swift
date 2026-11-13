// Round-trip harness. Reads lines of `<type>\t<json>` on stdin and writes one line per input:
// `ok\t<json>` after decode -> validate -> encode, or `err\t<reason>`.
// `--list` prints the registered type names.
import Foundation
import SquurlAPI

enum HarnessError: Error, CustomStringConvertible {
    case unknownType(String)
    case badLine
    var description: String {
        switch self {
        case .unknownType(let t): "unknown type \(t)"
        case .badLine: "expected <type>\\t<json>"
        }
    }
}

func describe(_ error: any Error) -> String {
    switch error {
    case DecodingError.keyNotFound(let key, let ctx):
        return "decode: missing \(path(ctx.codingPath + [key]))"
    case DecodingError.typeMismatch(let type, let ctx):
        return "decode: \(path(ctx.codingPath)) expected \(type): \(ctx.debugDescription)"
    case DecodingError.valueNotFound(let type, let ctx):
        return "decode: \(path(ctx.codingPath)) expected \(type), found null"
    case DecodingError.dataCorrupted(let ctx):
        return "decode: \(path(ctx.codingPath)) \(ctx.debugDescription)"
    case let v as APIValidationError:
        return "validate: \(v)"
    default:
        return "\(error)"
    }
}

func path(_ keys: [any CodingKey]) -> String {
    "$" + keys.map { $0.intValue.map { "[\($0)]" } ?? ".\($0.stringValue)" }.joined()
}

func roundTrip<T: APIPayload>(_: T.Type, _ data: Data, _ decoder: JSONDecoder, _ encoder: JSONEncoder) throws -> Data {
    let value = try decoder.decode(T.self, from: data)
    return try encoder.encode(value.validated())
}

if CommandLine.arguments.contains("--list") {
    print(registeredTypeNames.joined(separator: "\n"))
    exit(0)
}

/// `--bench`: for each input line, time decode, validate and encode separately (median of 9 runs).
func bench<T: APIPayload>(_: T.Type, _ data: Data, _ label: String) throws {
    let decoder = APICoders.decoder(), encoder = APICoders.encoder()
    let clock = ContinuousClock()
    func median(_ body: () throws -> Void) rethrows -> Double {
        var runs: [Double] = []
        for _ in 0..<9 {
            let d = try clock.measure(body)
            runs.append(Double(d.components.attoseconds) / 1e15 + Double(d.components.seconds) * 1000)
        }
        return runs.sorted()[4]
    }
    var value: T? = nil
    let dec = try median { value = try decoder.decode(T.self, from: data) }
    var issues = 0
    let val = median { issues = value!.validationIssues().count }
    let enc = try median { _ = try encoder.encode(value!) }
    print(String(format: "%@  %.1f KB  decode %.2f ms  validate %.2f ms  encode %.2f ms  (%d issues)", label, Double(data.count) / 1000, dec, val, enc, issues))
}

if CommandLine.arguments.contains("--bench") {
    while let line = readLine(strippingNewline: true), let tab = line.firstIndex(of: "\t") {
        let type = String(line[..<tab])
        let json = Data(line[line.index(after: tab)...].utf8)
        try withType(named: type) { t in try bench(t, json, type) }
    }
    exit(0)
}

let decoder = APICoders.decoder()
let encoder = APICoders.encoder()
var out = FileHandle.standardOutput
var buffer = Data()
var ok = 0, failed = 0, bytes = 0
var codingTime = Duration.zero
let clock = ContinuousClock()

while let line = readLine(strippingNewline: true) {
    var reply: String
    do {
        guard let tab = line.firstIndex(of: "\t") else { throw HarnessError.badLine }
        let type = String(line[..<tab])
        let json = Data(line[line.index(after: tab)...].utf8)
        bytes += json.count
        var encoded = Data()
        codingTime += try clock.measure {
            encoded = try withType(named: type) { t in try roundTrip(t, json, decoder, encoder) }
        }
        reply = "ok\t" + String(decoding: encoded, as: UTF8.self)
        ok += 1
    } catch {
        reply = "err\t" + describe(error).replacingOccurrences(of: "\n", with: " ")
        failed += 1
    }
    buffer.append(Data((reply + "\n").utf8))
    if buffer.count > 1 << 20 { out.write(buffer); buffer.removeAll(keepingCapacity: true) }
}
out.write(buffer)
let seconds = Double(codingTime.components.seconds) + Double(codingTime.components.attoseconds) / 1e18
FileHandle.standardError.write(Data(
    "swift: \(ok) ok, \(failed) failed; decode+validate+encode \(Int(seconds * 1000)) ms for \(bytes / 1_000_000) MB (\(Int(Double(bytes) / 1e6 / max(seconds, 1e-9))) MB/s)\n".utf8))
