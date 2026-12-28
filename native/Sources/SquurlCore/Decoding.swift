import Foundation
import SquurlModels

/// Validation happens once, by decoding into the generated types and running their
/// `validate()`. Decoding stops at the first problem, so to report every problem (as Zod does)
/// a value that fails to decode is taken out of the request and decoding runs again; what
/// remains then also goes through `validate()`.
enum RequestDecoding {
    /// The id and command of a request, read before its params are known.
    struct Header {
        /// Nil when the request has no usable id (1 to 64 characters). For bytes that cannot be
        /// parsed it is the one `JSONGuard.topLevelID` is certain of, so the refusal finds its caller.
        var id: String?
        var command: String?
        /// False for bytes that are no JSON object, or that the parser refuses.
        var isObject: Bool
    }

    /// Only for bytes `JSONGuard` passed (`Session.handle` checks first): JSONSerialization
    /// recurses once per level, and so does `repair` below.
    static func header(_ data: Data) -> Header {
        guard
            let object = try? JSONSerialization.jsonObject(with: data, options: [])
                as? [String: Any]
        else { return Header(id: JSONGuard.topLevelID(data), command: nil, isObject: false) }
        let id = (object["id"] as? String).flatMap {
            (1...64).contains($0.unicodeScalars.count) ? $0 : nil
        }
        return Header(id: id, command: object["command"] as? String, isObject: true)
    }

    /// The decoded value (nil when it cannot be decoded at all) and every issue found.
    /// `ids` reads each id in it.
    static func decode<T: Decodable & APIValidatable>(
        _ type: T.Type, from data: Data, ids: IDReading? = nil
    ) -> (T?, [API.ValidationIssue]) {
        let decoder = APICoders.decoder()
        if let ids { decoder.userInfo[IDReading.key] = ids }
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
/// core also parses each one and refuses those it cannot parse or that have no host, a port past
/// 65535 or a host the URL standard refuses (`HTTPHost`). Only new input goes through this: an
/// address already stored is read and returned as it is.
protocol HTTPURLChecked {
    func urlIssues(at path: String, into issues: inout [API.ValidationIssue])
}

enum HTTPURL {
    /// What the WHATWG parser (and so the mock) refuses in a host once its percent escapes are
    /// decoded, where Foundation's parser takes it: C0 controls, space, DEL and the forbidden
    /// host code points other than those IPv6 brackets hold.
    static let forbiddenInHost: Set<Unicode.Scalar> = Set(
        (0...0x20).compactMap(Unicode.Scalar.init) + ["\u{7F}"] + "#%/<>?@\\^|".unicodeScalars)

    /// Whether the contract takes it as an address: its pattern, and what is checked below.
    static func isValid(_ text: String) -> Bool {
        var issues: [API.ValidationIssue] = []
        check(text, at: "$", into: &issues)
        return issues.isEmpty && FolderWatcher.isHTTPAddress(text)
    }

    static func check(_ text: String?, at path: String, into issues: inout [API.ValidationIssue]) {
        guard let text else { return }
        if let url = URL(string: text), let scheme = url.scheme?.lowercased(),
            scheme == "http" || scheme == "https",
            let host = url.host(percentEncoded: false), !host.isEmpty,
            (0...65_535).contains(url.port ?? 0),
            !host.unicodeScalars.contains(where: forbiddenInHost.contains),
            HTTPHost.isValid(host, bracketed: HTTPHost.isBracketed(text))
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
