import Foundation
import SquurlModels

/// A JSON value. The shim passes Core API params and results through as JSON rather than as the
/// generated types, so a newer core's extra fields reach the agent and nothing is re-encoded
/// differently on the way.
public enum JSON: Sendable, Hashable {
    case null
    case bool(Bool)
    case int(Int)
    case double(Double)
    case string(String)
    case array([JSON])
    case object([String: JSON])

    // MARK: Access

    public subscript(key: String) -> JSON? {
        if case .object(let members) = self { return members[key] }
        return nil
    }

    public var string: String? {
        if case .string(let value) = self { return value }
        return nil
    }

    public var int: Int? {
        switch self {
        case .int(let value): value
        case .double(let value) where value.rounded() == value && abs(value) < 9.0e15: Int(value)
        default: nil
        }
    }

    /// An integer or a fraction.
    public var number: Double? {
        switch self {
        case .int(let value): Double(value)
        case .double(let value): value
        default: nil
        }
    }

    public var bool: Bool? {
        if case .bool(let value) = self { return value }
        return nil
    }

    public var array: [JSON]? {
        if case .array(let value) = self { return value }
        return nil
    }

    public var object: [String: JSON]? {
        if case .object(let value) = self { return value }
        return nil
    }

    public var isNull: Bool { self == .null }

    /// The same object with `key` set (or removed, for nil). Not an object: unchanged.
    func setting(_ key: String, _ value: JSON?) -> JSON {
        guard case .object(var members) = self else { return self }
        members[key] = value
        return .object(members)
    }

    // MARK: Parse

    /// The deepest nesting `parse` accepts. Nothing the shim reads nests nearly this deep, and
    /// decoding recurses, so a hostile line of brackets must not reach the decoder.
    public static let maxDepth = 64

    /// Parses UTF-8 JSON text. Nil for anything that is not exactly one JSON value, or that
    /// nests deeper than `maxDepth`. The shared `JSONGuard` counts first: it also refuses text
    /// with a zero byte, since Foundation decodes UTF-16 and UTF-32, where a byte counter can
    /// take half a character for a quote and miss every bracket after it.
    public static func parse(_ data: Data) -> JSON? {
        guard JSONGuard.check(data, maxBytes: .max, maxDepth: maxDepth) == nil else { return nil }
        return try? JSONDecoder().decode(JSON.self, from: data)
    }

    public static func parse(_ text: String) -> JSON? { parse(Data(text.utf8)) }

    // MARK: Write

    /// Compact JSON with sorted keys and no raw newline. `forData: true` also writes `<`, `>`,
    /// `&`, U+2028 and U+2029 as `\u` escapes, so the text can sit inside `<squurl-data>`
    /// without any saved string closing the tag (the value it parses to is unchanged).
    public func serialized(forData: Bool = false) -> String {
        var out = ""
        write(into: &out, forData: forData)
        return out
    }

    public var data: Data { Data(serialized().utf8) }

    private func write(into out: inout String, forData: Bool) {
        switch self {
        case .null: out += "null"
        case .bool(let value): out += value ? "true" : "false"
        case .int(let value): out += String(value)
        case .double(let value):
            if !value.isFinite {
                out += "null"
            } else if value.rounded() == value, abs(value) < 9.0e15 {
                out += String(Int(value))
            } else {
                out += "\(value)"
            }
        case .string(let value): Self.writeString(value, into: &out, forData: forData)
        case .array(let values):
            out += "["
            for (index, value) in values.enumerated() {
                if index > 0 { out += "," }
                value.write(into: &out, forData: forData)
            }
            out += "]"
        case .object(let members):
            out += "{"
            for (index, key) in members.keys.sorted().enumerated() {
                if index > 0 { out += "," }
                Self.writeString(key, into: &out, forData: forData)
                out += ":"
                members[key]!.write(into: &out, forData: forData)
            }
            out += "}"
        }
    }

    private static func writeString(_ value: String, into out: inout String, forData: Bool) {
        out += "\""
        for scalar in value.unicodeScalars {
            switch scalar {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            case _ where forData && hiddenOrLookAlike(scalar):
                out += unicodeEscape(scalar.value)
            default:
                // Control characters, and the C1 range and DEL for good measure, never appear raw.
                if scalar.value < 0x20 || (0x7F...0x9F).contains(scalar.value) {
                    out += unicodeEscape(scalar.value)
                } else {
                    out.unicodeScalars.append(scalar)
                }
            }
        }
        out += "\""
    }

    /// Written as `\u` escapes inside `<squurl-data>`: the tag's own characters, line and
    /// paragraph separators, and anything a reader cannot see or could mistake for a tag
    /// delimiter (format characters such as bidi overrides, zero-width joiners and Unicode tag
    /// characters, variation selectors, private use, unassigned code points and look-alike
    /// angle brackets). The parsed value is unchanged; only the text the model reads is.
    static func hiddenOrLookAlike(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x3C, 0x3E, 0x26, 0x2028, 0x2029: return true
        case 0x2039, 0x203A, 0x2329, 0x232A, 0x27E8, 0x27E9, 0x3008, 0x3009, 0xFE64, 0xFE65,
            0xFF1C, 0xFF1E:
            return true
        case 0xFE00...0xFE0F, 0xE0100...0xE01EF: return true
        default: break
        }
        switch scalar.properties.generalCategory {
        case .format, .privateUse, .unassigned, .surrogate: return true
        default: return false
        }
    }

    private static func unicodeEscape(_ value: UInt32) -> String {
        if value > 0xFFFF {
            let offset = value - 0x10000
            return unicodeEscape(0xD800 + (offset >> 10)) + unicodeEscape(0xDC00 + (offset & 0x3FF))
        }
        let hex = String(value, radix: 16)
        return "\\u" + String(repeating: "0", count: max(0, 4 - hex.count)) + hex
    }
}

extension JSON: Codable {
    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Int.self) {
            self = .int(value)
        } else if let value = try? container.decode(Double.self) {
            self = .double(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([JSON].self) {
            self = .array(value)
        } else {
            self = .object(try container.decode([String: JSON].self))
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .bool(let value): try container.encode(value)
        case .int(let value): try container.encode(value)
        case .double(let value): try container.encode(value)
        case .string(let value): try container.encode(value)
        case .array(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        }
    }
}

extension JSON: ExpressibleByStringLiteral, ExpressibleByIntegerLiteral,
    ExpressibleByBooleanLiteral,
    ExpressibleByArrayLiteral, ExpressibleByDictionaryLiteral, ExpressibleByNilLiteral,
    ExpressibleByFloatLiteral
{
    public init(stringLiteral value: String) { self = .string(value) }
    public init(integerLiteral value: Int) { self = .int(value) }
    public init(booleanLiteral value: Bool) { self = .bool(value) }
    public init(floatLiteral value: Double) { self = .double(value) }
    public init(arrayLiteral elements: JSON...) { self = .array(elements) }
    public init(nilLiteral: ()) { self = .null }
    public init(dictionaryLiteral elements: (String, JSON)...) {
        self = .object(Dictionary(elements, uniquingKeysWith: { _, last in last }))
    }
}
