import Foundation
import SquurlICU

/// The host rules of the WHATWG URL parser that Foundation's parser does not apply: UTS 46
/// processing (so punycode must be valid) and the IPv4 parser (so a host that ends in a number
/// must be an address). `HTTPURL.check` is the one place that decides; the mock gets these from
/// `new URL`.
enum HTTPHost {
    /// Whether an http or https URL may have this host (as Foundation read it, percent escapes
    /// decoded). `bracketed` says whether the URL's text wrote it in brackets, which Foundation
    /// may or may not keep: only an IPv6 address may be, and only it may hold a colon or bracket.
    static func isValid(_ host: String, bracketed: Bool) -> Bool {
        guard !bracketed else {
            let inner = host.hasPrefix("[") ? host.dropFirst() : host[...]
            guard host.hasPrefix("[") == inner.hasSuffix("]") else { return false }
            var address = in6_addr()
            let text = inner.hasSuffix("]") ? String(inner.dropLast()) : String(inner)
            return text.withCString { inet_pton(AF_INET6, $0, &address) == 1 }
        }
        if host.unicodeScalars.contains(where: { $0 == ":" || $0 == "[" || $0 == "]" }) {
            return false
        }
        guard let ascii = toASCII(host), !ascii.isEmpty else { return false }
        if ascii.unicodeScalars.contains(where: HTTPURL.forbiddenInHost.contains) { return false }
        return endsInNumber(ascii) ? isIPv4(ascii) : true
    }

    /// Whether the host of an http or https URL's text (scheme known to be there) starts with a
    /// bracket: the authority runs to the first `/`, `?` or `#`, and the host follows its last `@`.
    static func isBracketed(_ text: String) -> Bool {
        guard let start = text.range(of: "://") else { return false }
        let authority = text[start.upperBound...].prefix { !"/?#".contains($0) }
        let host = authority.split(separator: "@", omittingEmptySubsequences: false).last ?? ""
        return host.hasPrefix("[")
    }

    // MARK: UTS 46

    /// The host as UTS 46 writes it in ASCII (ICU, through `SquurlICU`), or nil when refused.
    static func toASCII(_ host: String) -> String? {
        let name = Array(host.utf8)
        var capacity = max(256, name.count * 4)
        for _ in 0..<2 {
            var out = [CChar](repeating: 0, count: capacity)
            let length = name.withUnsafeBufferPointer { name in
                name.withMemoryRebound(to: CChar.self) {
                    squurl_domain_to_ascii($0.baseAddress, Int32($0.count), &out, Int32(capacity))
                }
            }
            guard length >= 0 else { return nil }
            guard Int(length) <= capacity else {
                capacity = Int(length)
                continue
            }
            return String(
                decoding: out[0..<Int(length)].map { UInt8(bitPattern: $0) }, as: UTF8.self)
        }
        return nil
    }

    // MARK: IPv4

    private static func parts(_ host: String) -> [Substring] {
        var parts = host.split(separator: ".", omittingEmptySubsequences: false)
        if parts.count > 1, parts.last == "" { parts.removeLast() }
        return parts
    }

    private static func isHexNumber(_ part: Substring) -> Bool {
        let lower = part.lowercased()
        return lower.hasPrefix("0x") && lower.dropFirst(2).allSatisfy(\.isHexDigit)
    }

    private static func endsInNumber(_ host: String) -> Bool {
        guard let last = parts(host).last, !last.isEmpty else { return false }
        return last.allSatisfy { $0.isASCII && $0.isNumber } || isHexNumber(last)
    }

    private static func number(_ part: Substring) -> UInt64? {
        guard !part.isEmpty else { return nil }
        var text = part.lowercased()[...]
        var radix = 10
        if text.hasPrefix("0x") {
            text = text.dropFirst(2)
            radix = 16
        } else if text.count > 1, text.hasPrefix("0") {
            text = text.dropFirst()
            radix = 8
        }
        if text.isEmpty { return 0 }
        return UInt64(text, radix: radix)
    }

    private static func isIPv4(_ host: String) -> Bool {
        let parts = parts(host)
        guard parts.count <= 4 else { return false }
        let numbers = parts.compactMap(number)
        guard numbers.count == parts.count, let last = numbers.last else { return false }
        if numbers.dropLast().contains(where: { $0 > 255 }) { return false }
        return last < UInt64(1) << UInt64(8 * (5 - numbers.count))
    }
}
