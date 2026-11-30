import Foundation

/// The host rules of the WHATWG URL parser that Foundation's parser does not apply: UTS 46
/// processing (so punycode must be valid) and the IPv4 parser (so a host that ends in a number
/// must be an address). `HTTPURL.check` is the one place that decides; the mock gets these from
/// `new URL`.
enum HTTPHost {
    /// Whether an http or https URL may have this host (as Foundation read it, percent escapes
    /// decoded).
    static func isValid(_ host: String) -> Bool {
        if host.hasPrefix("[") || host.contains(":") {
            // An IPv6 address; Foundation may or may not keep the brackets.
            let inner = host.hasPrefix("[") ? String(host.dropFirst().dropLast()) : host
            guard !host.hasPrefix("[") || host.hasSuffix("]") else { return false }
            var address = in6_addr()
            return inner.withCString { inet_pton(AF_INET6, $0, &address) == 1 }
        }
        guard let ascii = toASCII(host), !ascii.isEmpty else { return false }
        if ascii.unicodeScalars.contains(where: HTTPURL.forbiddenInHost.contains) { return false }
        return endsInNumber(ascii) ? isIPv4(ascii) : true
    }

    // MARK: UTS 46

    private struct IDNAInfo {
        var size: Int16 = Int16(MemoryLayout<IDNAInfo>.size)
        var isTransitionalDifferent: Int8 = 0
        var reserved: Int8 = 0
        var errors: UInt32 = 0
        var reserved2: Int32 = 0
        var reserved3: Int32 = 0
    }

    // ICU, as the system ships it (libicucore, header unicode/uidna.h in the SDK).
    @_silgen_name("uidna_openUTS46")
    private static func uidnaOpen(_ options: UInt32, _ status: UnsafeMutablePointer<Int32>)
        -> OpaquePointer?
    @_silgen_name("uidna_nameToASCII")
    private static func uidnaNameToASCII(
        _ idna: OpaquePointer, _ name: UnsafePointer<UInt16>, _ length: Int32,
        _ dest: UnsafeMutablePointer<UInt16>, _ capacity: Int32,
        _ info: UnsafeMutablePointer<IDNAInfo>, _ status: UnsafeMutablePointer<Int32>
    ) -> Int32

    /// An ICU `UIDNA` is immutable once opened and safe to share between threads.
    nonisolated(unsafe) private static let converter: OpaquePointer? = {
        var status: Int32 = 0
        // CHECK_BIDI | CHECK_CONTEXTJ | NONTRANSITIONAL_TO_ASCII: the URL standard's domain to
        // ASCII, with CheckHyphens off and VerifyDnsLength off.
        let handle = uidnaOpen(0x4 | 0x8 | 0x10, &status)
        return status <= 0 ? handle : nil
    }()

    /// Errors the URL standard does not count: empty, long and hyphenated labels.
    private static let ignoredErrors: UInt32 = 0x3F

    static func toASCII(_ host: String) -> String? {
        guard let converter else { return nil }
        let name = Array(host.utf16)
        var capacity = max(256, name.count * 4)
        for _ in 0..<2 {
            var out = [UInt16](repeating: 0, count: capacity)
            var info = IDNAInfo()
            var status: Int32 = 0
            let length = Int(
                uidnaNameToASCII(
                    converter, name, Int32(name.count), &out, Int32(capacity), &info, &status))
            if status == 15 /* U_BUFFER_OVERFLOW_ERROR */ {
                capacity = length + 1
                continue
            }
            guard status <= 0, info.errors & ~ignoredErrors == 0 else { return nil }
            return String(decoding: out[0..<length], as: UTF16.self)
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
