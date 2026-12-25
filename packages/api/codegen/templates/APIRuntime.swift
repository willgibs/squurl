import Foundation

/// The Core API's wire types, generated from the Zod schemas in `packages/api`. Everything lives in
/// this namespace so names such as `API.Item` never clash with the store's own types; ids are the
/// hand-written `ItemID`, `CollectionID` and so on from this module.
public enum API {}

// MARK: - Payload protocols

/// Every generated type is a Sendable value that can be coded and validated.
public protocol APIPayload: Codable, Hashable, Sendable, APIValidatable {}

/// Checks the rules JSON decoding cannot: lengths, ranges, counts, patterns and formats.
/// Decoding already enforces shape, required keys, enum values, id prefixes and timestamps.
public protocol APIValidatable {
    func validate(at path: String, into issues: inout [API.ValidationIssue])
}

extension APIValidatable {
    /// Every rule this value breaks, with JSONPath-like paths rooted at `$`.
    public func validationIssues() -> [API.ValidationIssue] {
        var issues: [API.ValidationIssue] = []
        validate(at: "$", into: &issues)
        return issues
    }

    /// The value itself, or an `API.ValidationError` listing every broken rule.
    public func validated() throws -> Self {
        let issues = validationIssues()
        if !issues.isEmpty { throw API.ValidationError(issues: issues) }
        return self
    }
}

/// One command: its params and result types and its table entry.
public protocol APICommand {
    associatedtype Params: APIPayload
    associatedtype Result: APIPayload
    static var info: API.CommandInfo { get }
}

// `API.ValidationIssue` is the wire type from the schema (envelope.ts), so the core can return
// these issues in an INVALID error unchanged.
extension API.ValidationIssue: CustomStringConvertible {
    public var description: String { "\(path): \(message)" }
}

extension API {
    public struct ValidationError: Error, CustomStringConvertible {
        public let issues: [ValidationIssue]
        public var description: String { issues.map(\.description).joined(separator: "; ") }
    }

    /// One row of the command table.
    public struct CommandInfo: Hashable, Sendable {
        /// `noun.verb`.
        public let name: String
        public let scope: Scope
        /// Writes to the library (recorded in the activity log, undoable).
        public let mutates: Bool
        /// Reachable through the MCP shim.
        public let mcp: Bool
        /// Which layer answers it: the per-library core or the app-level service.
        public let layer: CommandLayer
    }

    /// A patch field: `keep` when the key is absent, `clear` when it is null, `set` otherwise.
    public enum Patch<Value: Hashable & Sendable>: Hashable, Sendable {
        case keep
        case clear
        case set(Value)

        /// The value after applying the patch to `current`.
        public func applied(to current: Value?) -> Value? {
            switch self {
            case .keep: current
            case .clear: nil
            case .set(let value): value
            }
        }
    }
}

extension KeyedDecodingContainer {
    func decodePatch<T: Decodable & Hashable & Sendable>(_ type: T.Type, forKey key: Key) throws
        -> API.Patch<T>
    {
        guard contains(key) else { return .keep }
        if try decodeNil(forKey: key) { return .clear }
        return .set(try decode(type, forKey: key))
    }
}

extension KeyedDecodingContainer {
    /// An optional key that is not nullable: absent is nil, null is an error (as in Zod).
    func decodeAbsentOrValue<T: Decodable>(_ type: T.Type, forKey key: Key) throws -> T? {
        guard contains(key) else { return nil }
        if try decodeNil(forKey: key) {
            throw DecodingError.valueNotFound(
                T.self,
                .init(
                    codingPath: codingPath + [key],
                    debugDescription: "null is not allowed; leave the key out instead"))
        }
        return try decode(type, forKey: key)
    }
}

extension KeyedEncodingContainer {
    mutating func encodePatch<T: Encodable & Hashable & Sendable>(
        _ patch: API.Patch<T>, forKey key: Key
    ) throws {
        switch patch {
        case .keep: break
        case .clear: try encodeNil(forKey: key)
        case .set(let value): try encode(value, forKey: key)
        }
    }
}

/// A compiled pattern from the schema. NSRegularExpression is immutable and documented thread-safe.
struct APIPattern: @unchecked Sendable {
    /// The pattern as the schema spells it (ECMAScript), for messages.
    let source: String
    let regex: NSRegularExpression
    /// `icu` is `source` in ICU's spelling (the generator's `icuPattern`): every `$` is `\z`,
    /// because ICU's `$` also matches before a final line terminator and ECMAScript's does not.
    init(_ source: String, icu: String) {
        self.source = source
        // Patterns are generated from the Zod schema, so a failure here is a generator bug.
        regex = try! NSRegularExpression(pattern: icu)
    }
    /// A search, as JSON Schema's `pattern` is: the anchors in the pattern decide what must match.
    func matches(_ s: String) -> Bool {
        regex.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }
}

enum APIStringFormat { case uri, base64 }

/// Validation helpers used by generated code.
enum APICheck {
    /// Lengths count Unicode code points, like Zod 4 and JSON Schema. Not `String.count` (graphemes)
    /// and not `utf16.count` (JavaScript's `.length`): both disagree with Zod on emoji.
    static func string(
        _ s: String, at path: @autoclosure () -> String, min: Int? = nil, max: Int? = nil,
        pattern: APIPattern? = nil, format: APIStringFormat? = nil,
        into issues: inout [API.ValidationIssue]
    ) {
        let n = s.unicodeScalars.count
        if let min, n < min { issues.append(.init(path: path(), message: "shorter than \(min)")) }
        if let max, n > max { issues.append(.init(path: path(), message: "longer than \(max)")) }
        if let pattern, !pattern.matches(s) {
            issues.append(.init(path: path(), message: "does not match \(pattern.source)"))
        }
        switch format {
        case .uri?:
            if URLComponents(string: s)?.scheme == nil {
                issues.append(.init(path: path(), message: "not a URL"))
            }
        case .base64?:
            if Data(base64Encoded: s) == nil {
                issues.append(.init(path: path(), message: "not base64"))
            }
        case nil: break
        }
    }

    static func number(
        _ x: Double, at path: @autoclosure () -> String, min: Double? = nil, max: Double? = nil,
        exclusiveMin: Double? = nil, exclusiveMax: Double? = nil,
        into issues: inout [API.ValidationIssue]
    ) {
        if let min, x < min { issues.append(.init(path: path(), message: "less than \(min)")) }
        if let max, x > max { issues.append(.init(path: path(), message: "greater than \(max)")) }
        if let exclusiveMin, x <= exclusiveMin {
            issues.append(.init(path: path(), message: "not greater than \(exclusiveMin)"))
        }
        if let exclusiveMax, x >= exclusiveMax {
            issues.append(.init(path: path(), message: "not less than \(exclusiveMax)"))
        }
    }

    static func count(
        _ n: Int, at path: @autoclosure () -> String, min: Int? = nil, max: Int? = nil,
        into issues: inout [API.ValidationIssue]
    ) {
        if let min, n < min { issues.append(.init(path: path(), message: "fewer than \(min) elements")) }
        if let max, n > max { issues.append(.init(path: path(), message: "more than \(max) elements")) }
    }

    static func equal<T: Equatable>(
        _ x: T, _ expected: T, at path: @autoclosure () -> String,
        into issues: inout [API.ValidationIssue]
    ) {
        if x != expected { issues.append(.init(path: path(), message: "must be \(expected)")) }
    }
}

// MARK: - Arbitrary JSON

extension API {
    public enum JSONValue: APIPayload {
        case null
        case bool(Bool)
        case number(Double)
        case string(String)
        case array([JSONValue])
        case object([String: JSONValue])

        /// How many arrays and objects enclose the value being decoded, counted from the outermost
        /// free-JSON value. Decoding recurses once per level, and a recursive decode runs out of a
        /// 512 KiB thread stack at a few hundred levels, so past `API.Limits.maxJSONDepth` it fails
        /// instead: safe even where the bytes did not go through `JSONGuard` first.
        @TaskLocal static var decodingDepth = 0

        public init(from decoder: any Decoder) throws {
            let c = try decoder.singleValueContainer()
            if c.decodeNil() {
                self = .null
            } else if let b = try? c.decode(Bool.self) {
                self = .bool(b)
            } else if let n = try? c.decode(Double.self) {
                self = .number(n)
            } else if let s = try? c.decode(String.self) {
                self = .string(s)
            } else {
                let depth = Self.decodingDepth + 1
                guard depth <= API.Limits.maxJSONDepth else {
                    throw DecodingError.dataCorrupted(
                        .init(
                            codingPath: decoder.codingPath,
                            debugDescription:
                                "arrays and objects nested more than \(API.Limits.maxJSONDepth) deep"
                        ))
                }
                self = try Self.$decodingDepth.withValue(depth) {
                    // Only the container's own type is tried, so an error inside an array (too
                    // deep, say) is reported as it is instead of as "not an object".
                    if var array = try? decoder.unkeyedContainer() {
                        var values: [JSONValue] = []
                        while !array.isAtEnd { values.append(try array.decode(JSONValue.self)) }
                        return .array(values)
                    }
                    return .object(try c.decode([String: JSONValue].self))
                }
            }
        }

        public func encode(to encoder: any Encoder) throws {
            var c = encoder.singleValueContainer()
            switch self {
            case .null: try c.encodeNil()
            case .bool(let b): try c.encode(b)
            case .number(let n): try c.encode(n)
            case .string(let s): try c.encode(s)
            case .array(let a): try c.encode(a)
            case .object(let o): try c.encode(o)
            }
        }

        public func validate(at path: String, into issues: inout [API.ValidationIssue]) {}
    }
}

// MARK: - Timestamps

/// The one wire spelling of a timestamp: `yyyy-MM-ddTHH:mm:ss.SSSZ`, UTC, millisecond precision.
/// Hand-rolled to match JavaScript exactly: ISO8601DateFormatter switches to the Julian calendar
/// before 1582, while JavaScript and Zod use the proleptic Gregorian calendar. It is also a pure
/// function, so there is no shared formatter to make Sendable.
public enum APITimestamp {
    /// The first and the last moment this spelling has: its year is four digits.
    private static let ends = (first: -62_167_219_200_000.0, last: 253_402_300_799_999.0)

    /// A date before or after what the spelling has is written as the nearest one that it has.
    public static func format(_ date: Date) -> String {
        let exact = (date.timeIntervalSince1970 * 1000).rounded()
        let ms = Int64(min(max(exact, ends.first), ends.last))
        let days = floorDiv(ms, 86_400_000)
        let msOfDay = ms - days * 86_400_000
        let (y, m, d) = civil(fromDays: days)
        func pad(_ v: Int64, _ w: Int) -> String {
            let s = String(v)
            return String(repeating: "0", count: max(0, w - s.count)) + s
        }
        let time =
            "\(pad(msOfDay / 3_600_000, 2)):\(pad(msOfDay / 60_000 % 60, 2)):"
            + "\(pad(msOfDay / 1000 % 60, 2)).\(pad(msOfDay % 1000, 3))"
        return "\(pad(y, 4))-\(pad(m, 2))-\(pad(d, 2))T\(time)Z"
    }

    public static func parse(_ s: String) -> Date? {
        let b = Array(s.utf8)
        guard b.count == 24, b[4] == 45, b[7] == 45, b[10] == 84, b[13] == 58, b[16] == 58,
            b[19] == 46, b[23] == 90
        else { return nil }
        func num(_ r: Range<Int>) -> Int64? {
            var v: Int64 = 0
            for i in r {
                guard b[i] >= 48, b[i] <= 57 else { return nil }
                v = v * 10 + Int64(b[i] - 48)
            }
            return v
        }
        guard let y = num(0..<4), let mo = num(5..<7), let d = num(8..<10), let h = num(11..<13),
            let mi = num(14..<16), let sec = num(17..<19), let ms = num(20..<23),
            (1...12).contains(mo), d >= 1, d <= daysInMonth(y, mo), h < 24, mi < 60, sec < 60
        else { return nil }
        let total =
            days(fromCivil: y, mo, d) * 86_400_000 + h * 3_600_000 + mi * 60_000 + sec * 1000 + ms
        return Date(timeIntervalSince1970: Double(total) / 1000)
    }

    private static func floorDiv(_ a: Int64, _ b: Int64) -> Int64 {
        a >= 0 ? a / b : -((-a + b - 1) / b)
    }

    private static func daysInMonth(_ y: Int64, _ m: Int64) -> Int64 {
        let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
        return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Int(m - 1)]
    }

    // Howard Hinnant's civil calendar algorithms (proleptic Gregorian).
    private static func days(fromCivil y0: Int64, _ m: Int64, _ d: Int64) -> Int64 {
        let y = m <= 2 ? y0 - 1 : y0
        let era = floorDiv(y, 400)
        let yoe = y - era * 400
        let doy = (153 * (m > 2 ? m - 3 : m + 9) + 2) / 5 + d - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }

    private static func civil(fromDays z0: Int64) -> (Int64, Int64, Int64) {
        let z = z0 + 719_468
        let era = floorDiv(z, 146_097)
        let doe = z - era * 146_097
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        let mp = (5 * doy + 2) / 153
        let d = doy - (153 * mp + 2) / 5 + 1
        let m = mp < 10 ? mp + 3 : mp - 9
        return (yoe + era * 400 + (m <= 2 ? 1 : 0), m, d)
    }
}

/// Coders configured for the wire format. Every transport must use these: a plain `JSONDecoder`
/// fails on the first timestamp.
public enum APICoders {
    public static func decoder() -> JSONDecoder {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .custom { decoder in
            let c = try decoder.singleValueContainer()
            let s = try c.decode(String.self)
            guard let date = APITimestamp.parse(s) else {
                throw DecodingError.dataCorruptedError(
                    in: c, debugDescription: "expected yyyy-MM-ddTHH:mm:ss.SSSZ, got \(s.debugDescription)")
            }
            return date
        }
        return d
    }

    public static func encoder() -> JSONEncoder {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .custom { date, encoder in
            var c = encoder.singleValueContainer()
            try c.encode(APITimestamp.format(date))
        }
        e.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return e
    }
}
