import Foundation
import SquurlModels

/// Validation happens once, by decoding into the generated types and running their
/// `validate()`. Decoding stops at the first problem, so to report every problem (as Zod does)
/// a value that fails to decode is taken out of the request and decoding runs again; what
/// remains then also goes through `validate()`.
enum RequestDecoding {
    /// The id and command of a request, read before its params are known.
    struct Header {
        /// Nil when the request has no usable id (1 to 64 characters).
        var id: String?
        var command: String?
        var isObject: Bool
    }

    static func header(_ data: Data) -> Header {
        guard
            let object = try? JSONSerialization.jsonObject(with: data, options: [])
                as? [String: Any]
        else { return Header(id: nil, command: nil, isObject: false) }
        let id = (object["id"] as? String).flatMap {
            (1...64).contains($0.unicodeScalars.count) ? $0 : nil
        }
        return Header(id: id, command: object["command"] as? String, isObject: true)
    }

    /// The top-level `id` of a request too large to parse, found by scanning the bytes once
    /// without building anything (only the id itself is decoded). Nil when the request is not
    /// an object, has no string id, or its id is not 1 to 64 characters.
    static func scanID(_ data: Data) -> String? {
        data.withUnsafeBytes { raw -> String? in
            let bytes = raw.bindMemory(to: UInt8.self)
            var i = 0
            let n = bytes.count
            func skipSpace() {
                while i < n,
                    bytes[i] == 0x20 || bytes[i] == 0x0A || bytes[i] == 0x0D || bytes[i] == 0x09
                {
                    i += 1
                }
            }
            /// Moves past a string starting at `i` (a quote); returns its raw byte range.
            func skipString() -> Range<Int>? {
                guard i < n, bytes[i] == 0x22 else { return nil }
                let start = i + 1
                i += 1
                while i < n {
                    switch bytes[i] {
                    case 0x5C: i += 2
                    case 0x22:
                        i += 1
                        return start..<(i - 1)
                    default: i += 1
                    }
                }
                return nil
            }
            /// Moves past any value, tracking nesting and strings.
            func skipValue() -> Bool {
                guard i < n else { return false }
                switch bytes[i] {
                case 0x22: return skipString() != nil
                case 0x7B, 0x5B:
                    var depth = 0
                    while i < n {
                        switch bytes[i] {
                        case 0x22: if skipString() == nil { return false }
                        case 0x7B, 0x5B:
                            depth += 1
                            i += 1
                        case 0x7D, 0x5D:
                            depth -= 1
                            i += 1
                            if depth == 0 { return true }
                        default: i += 1
                        }
                    }
                    return false
                default:
                    // A number, true, false or null.
                    while i < n, ![0x2C, 0x7D, 0x5D, 0x20, 0x0A, 0x0D, 0x09].contains(bytes[i]) {
                        i += 1
                    }
                    return true
                }
            }
            skipSpace()
            guard i < n, bytes[i] == 0x7B else { return nil }
            i += 1
            while true {
                skipSpace()
                guard let key = skipString() else { return nil }
                skipSpace()
                guard i < n, bytes[i] == 0x3A else { return nil }
                i += 1
                skipSpace()
                let isID = bytes[key].elementsEqual("id".utf8)
                if isID, i < n, bytes[i] == 0x22 {
                    guard let value = skipString(), value.count <= 64 * 12 else { return nil }
                    // Decode just this string (escapes included) with the real parser.
                    let fragment = Data(bytes[(value.lowerBound - 1)...value.upperBound])
                    guard
                        let id = try? JSONSerialization.jsonObject(
                            with: fragment, options: [.fragmentsAllowed]) as? String,
                        (1...64).contains(id.unicodeScalars.count)
                    else { return nil }
                    return id
                }
                guard skipValue() else { return nil }
                skipSpace()
                guard i < n, bytes[i] == 0x2C else { return nil }
                i += 1
            }
        }
    }

    /// The decoded value (nil when it cannot be decoded at all) and every issue found.
    static func decode<T: Decodable & APIValidatable>(_ type: T.Type, from data: Data) -> (
        T?, [API.ValidationIssue]
    ) {
        let decoder = APICoders.decoder()
        var issues: [API.ValidationIssue] = []
        var value: T?
        do {
            value = try decoder.decode(T.self, from: data)
        } catch let error as DecodingError {
            issues.append(issue(error))
            value = repair(T.self, data: data, first: error, decoder: decoder, issues: &issues)
        } catch {
            return (nil, [API.ValidationIssue(path: "$", message: "not valid JSON")])
        }
        value?.validate(at: "$", into: &issues)
        return (value, issues)
    }

    /// Removes each value that failed to decode and tries again, collecting one issue per
    /// problem. Gives up when a required value is missing or a problem sits in an array.
    private static func repair<T: Decodable>(
        _ type: T.Type, data: Data, first: DecodingError, decoder: JSONDecoder,
        issues: inout [API.ValidationIssue]
    ) -> T? {
        guard var tree = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
        else {
            issues = [API.ValidationIssue(path: "$", message: "not valid JSON")]
            return nil
        }
        var error = first
        for _ in 0..<100 {
            guard case .some(let path) = removablePath(error),
                let pruned = removing(path, from: tree)
            else { return nil }
            tree = pruned
            guard
                let next = try? JSONSerialization.data(
                    withJSONObject: tree, options: [.fragmentsAllowed])
            else { return nil }
            do {
                return try decoder.decode(T.self, from: next)
            } catch let again as DecodingError {
                let issue = issue(again)
                if issues.contains(issue) { return nil }
                issues.append(issue)
                error = again
            } catch {
                return nil
            }
        }
        return nil
    }

    /// The path of a value that can be taken out: an object member that is present but wrong.
    private static func removablePath(_ error: DecodingError) -> [any CodingKey]? {
        let path: [any CodingKey]
        switch error {
        case .typeMismatch(_, let context), .dataCorrupted(let context),
            .valueNotFound(_, let context):
            path = context.codingPath
        case .keyNotFound: return nil
        @unknown default: return nil
        }
        guard let last = path.last, last.intValue == nil else { return nil }
        return path
    }

    private static func removing(_ path: [any CodingKey], from tree: Any) -> Any? {
        guard let key = path.first else { return nil }
        if let index = key.intValue {
            guard var array = tree as? [Any], array.indices.contains(index) else { return nil }
            guard let child = removing(Array(path.dropFirst()), from: array[index]) else {
                return nil
            }
            array[index] = child
            return array
        }
        guard var object = tree as? [String: Any], object[key.stringValue] != nil else {
            return nil
        }
        if path.count == 1 {
            object.removeValue(forKey: key.stringValue)
        } else {
            guard let child = removing(Array(path.dropFirst()), from: object[key.stringValue]!)
            else { return nil }
            object[key.stringValue] = child
        }
        return object
    }

    static func issue(_ error: DecodingError) -> API.ValidationIssue {
        switch error {
        case .keyNotFound(let key, let context):
            return API.ValidationIssue(path: path(context.codingPath + [key]), message: "required")
        case .typeMismatch(let type, let context):
            return API.ValidationIssue(
                path: path(context.codingPath), message: "expected \(describe(type))")
        case .valueNotFound(_, let context):
            return API.ValidationIssue(
                path: path(context.codingPath), message: trim(context.debugDescription))
        case .dataCorrupted(let context):
            return API.ValidationIssue(
                path: path(context.codingPath), message: trim(context.debugDescription))
        @unknown default:
            return API.ValidationIssue(path: "$", message: "invalid")
        }
    }

    /// `$.params.ids[3]`.
    static func path(_ keys: [any CodingKey]) -> String {
        var out = "$"
        for key in keys {
            if let index = key.intValue {
                out += "[\(index)]"
            } else {
                out += "." + key.stringValue
            }
        }
        return String(out.unicodeScalars.prefix(500))
    }

    private static func describe(_ type: Any.Type) -> String {
        switch type {
        case is String.Type: "a string"
        case is Int.Type: "an integer"
        case is Double.Type: "a number"
        case is Bool.Type: "a boolean"
        default:
            String(describing: type).contains("Array") ? "an array" : "an object"
        }
    }

    private static func trim(_ text: String) -> String {
        String(text.unicodeScalars.prefix(500))
    }
}

/// Params holding `HttpUrl` values. The schema's pattern is looser than a URL parser, so the
/// core also parses each one and refuses those it cannot parse or that have no host.
protocol HTTPURLChecked {
    func urlIssues(at path: String, into issues: inout [API.ValidationIssue])
}

enum HTTPURL {
    static func check(_ text: String?, at path: String, into issues: inout [API.ValidationIssue]) {
        guard let text else { return }
        if let url = URL(string: text), let scheme = url.scheme?.lowercased(),
            scheme == "http" || scheme == "https",
            let host = url.host(percentEncoded: false), !host.isEmpty
        {
            return
        }
        issues.append(API.ValidationIssue(path: path, message: "not a valid http or https URL"))
    }

    static func check(
        _ input: API.AddInput, at path: String, into issues: inout [API.ValidationIssue]
    ) {
        switch input {
        case .file(let v): check(v.sourceUrl, at: path + ".sourceUrl", into: &issues)
        case .url(let v):
            check(v.url, at: path + ".url", into: &issues)
            check(v.sourceUrl, at: path + ".sourceUrl", into: &issues)
        case .data(let v): check(v.sourceUrl, at: path + ".sourceUrl", into: &issues)
        case .note(let v): check(v.sourceUrl, at: path + ".sourceUrl", into: &issues)
        }
    }
}

extension API.ItemsAddParams: HTTPURLChecked {
    func urlIssues(at path: String, into issues: inout [API.ValidationIssue]) {
        for (index, input) in inputs.enumerated() {
            HTTPURL.check(input, at: "\(path).inputs[\(index)]", into: &issues)
        }
    }
}

extension API.ItemsUpdateParams: HTTPURLChecked {
    func urlIssues(at path: String, into issues: inout [API.ValidationIssue]) {
        if case .set(let url) = sourceUrl {
            HTTPURL.check(url, at: path + ".sourceUrl", into: &issues)
        }
    }
}

extension API.SyncUpsertParams: HTTPURLChecked {
    func urlIssues(at path: String, into issues: inout [API.ValidationIssue]) {
        for (index, record) in records.enumerated() {
            let at = "\(path).records[\(index)]"
            HTTPURL.check(record.externalUrl, at: at + ".externalUrl", into: &issues)
            HTTPURL.check(record.input, at: at + ".input", into: &issues)
        }
    }
}
