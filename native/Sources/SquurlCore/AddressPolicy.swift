import Darwin
import Foundation

/// An IPv4 or IPv6 address as bytes.
public enum IPAddress: Hashable, Sendable, CustomStringConvertible {
    case v4(UInt32)
    /// Sixteen bytes, network order.
    case v6([UInt8])

    /// Parses a numeric address strictly: dotted-decimal IPv4 or IPv6 (brackets and a zone
    /// allowed). For host names written by a page, use `AddressPolicy.hostAddress`, which also
    /// reads the forms `inet_aton` accepts.
    public init?(_ text: String) {
        var t = text
        if t.hasPrefix("["), t.hasSuffix("]") { t = String(t.dropFirst().dropLast()) }
        if let zone = t.firstIndex(of: "%") { t = String(t[..<zone]) }
        var v4 = in_addr()
        if inet_pton(AF_INET, t, &v4) == 1 {
            self = .v4(UInt32(bigEndian: v4.s_addr))
            return
        }
        var v6 = in6_addr()
        if inet_pton(AF_INET6, t, &v6) == 1 {
            self = .v6(withUnsafeBytes(of: v6) { Array($0) })
            return
        }
        return nil
    }

    public var description: String {
        switch self {
        case .v4(let n): "\(n >> 24).\(n >> 16 & 0xff).\(n >> 8 & 0xff).\(n & 0xff)"
        case .v6(let b): b.map { String(format: "%02x", $0) }.joined()
        }
    }
}

/// Which addresses a download for a client other than the app may reach
/// (packages/api/README.md, "Fetching a url input"). Checked on the host before connecting, on
/// every address the name resolves to, and on the address actually connected to.
public enum AddressPolicy {
    /// True when a host, as written in a URL, is refused without resolving it: a refused
    /// address in any spelling, `localhost` or anything under it, anything under `.local`.
    public static func refuses(host: String) -> Bool {
        var h = host.lowercased()
        if h.hasPrefix("["), h.hasSuffix("]") { h = String(h.dropFirst().dropLast()) }
        while h.hasSuffix(".") { h.removeLast() }
        if h.isEmpty || h == "localhost" || h.hasSuffix(".localhost") || h == "local"
            || h.hasSuffix(".local")
        {
            return true
        }
        if let address = hostAddress(h) { return refuses(address) }
        // A name with a colon or percent sign that did not parse as IPv6 is no name at all.
        return h.contains(":") || h.contains("%")
    }

    /// The address a host names, if it is numeric: IPv6, or IPv4 in any form `inet_aton`
    /// reads (one to four parts, each decimal, `0x` hex or `0` octal: `2130706433`,
    /// `0x7f000001`, `0177.0.0.1`, `127.1`), as a resolver would read it.
    public static func hostAddress(_ host: String) -> IPAddress? {
        if host.contains(":") { return IPAddress(host) }
        return atonIPv4(host).map(IPAddress.v4)
    }

    static func atonIPv4(_ text: String) -> UInt32? {
        let parts = text.split(separator: ".", omittingEmptySubsequences: false)
        guard (1...4).contains(parts.count) else { return nil }
        var values: [UInt64] = []
        for part in parts {
            let s = part.lowercased()
            let value: UInt64?
            if s.hasPrefix("0x") {
                value = s.count == 2 ? 0 : UInt64(s.dropFirst(2), radix: 16)
            } else if s.hasPrefix("0"), s.count > 1 {
                value = UInt64(s.dropFirst(), radix: 8)
            } else {
                value = s.isEmpty ? nil : UInt64(s, radix: 10)
            }
            // Digits only (UInt64 refuses signs), and no part past 32 bits.
            guard let value, value <= 0xFFFF_FFFF,
                s.allSatisfy({ $0.isHexDigit || $0 == "x" })
            else { return nil }
            values.append(value)
        }
        let last = values.removeLast()
        guard values.allSatisfy({ $0 <= 0xff }) else { return nil }
        let lastBits = 8 * (4 - values.count)
        guard lastBits == 32 || last < (UInt64(1) << UInt64(lastBits)) else { return nil }
        var n: UInt64 = 0
        for (i, v) in values.enumerated() { n |= v << UInt64(24 - 8 * i) }
        return UInt32(n | last)
    }

    /// Loopback, link-local, private, unique-local, shared (CGNAT), multicast, broadcast,
    /// reserved and unspecified addresses. IPv6 forms that carry an IPv4 address (mapped,
    /// translated, well-known NAT64, 6to4) are judged by that address; the deprecated
    /// IPv4-compatible form (`::a.b.c.d`), local-use NAT64 (`64:ff9b:1::/48`) and discard-only
    /// (`100::/64`) are refused outright.
    public static func refuses(_ address: IPAddress) -> Bool {
        switch address {
        case .v4(let n): return refusesIPv4(n)
        case .v6(let b):
            guard b.count == 16 else { return true }
            let group = { (i: Int) in UInt16(b[2 * i]) << 8 | UInt16(b[2 * i + 1]) }
            let embedded =
                UInt32(b[12]) << 24 | UInt32(b[13]) << 16 | UInt32(b[14]) << 8 | UInt32(b[15])
            let zeroHead = (0..<4).allSatisfy { group($0) == 0 }
            if zeroHead, group(4) == 0, group(5) == 0 { return true }  // ::, ::1, compatible
            // IPv4-mapped (::ffff:a.b.c.d) and IPv4-translated (::ffff:0:a.b.c.d).
            if zeroHead, group(4) == 0, group(5) == 0xffff { return refusesIPv4(embedded) }
            if zeroHead, group(4) == 0xffff, group(5) == 0 { return refusesIPv4(embedded) }
            if group(0) == 0x64, group(1) == 0xff9b, (2..<6).allSatisfy({ group($0) == 0 }) {
                return refusesIPv4(embedded)  // NAT64
            }
            if group(0) == 0x64, group(1) == 0xff9b, group(2) == 1 { return true }  // local NAT64
            if group(0) == 0x100, (1..<4).allSatisfy({ group($0) == 0 }) { return true }  // discard
            if group(0) == 0x2002 {  // 6to4 carries the IPv4 address in bytes 2 to 5
                return refusesIPv4(
                    UInt32(b[2]) << 24 | UInt32(b[3]) << 16 | UInt32(b[4]) << 8 | UInt32(b[5]))
            }
            let first = group(0)
            return first & 0xfe00 == 0xfc00  // unique local
                || first & 0xffc0 == 0xfe80  // link-local
                || first & 0xffc0 == 0xfec0  // site-local (deprecated)
                || first & 0xff00 == 0xff00  // multicast
        }
    }

    static func refusesIPv4(_ n: UInt32) -> Bool {
        let a = n >> 24
        let b = n >> 16 & 0xff
        let c = n >> 8 & 0xff
        return a == 0  // "this network", unspecified
            || a == 10 || a == 127
            || (a == 100 && (64...127).contains(b))  // shared address space (CGNAT)
            || (a == 169 && b == 254)
            || (a == 172 && (16...31).contains(b))
            || (a == 192 && b == 0 && c == 0)  // IETF protocol assignments
            || (a == 192 && b == 168)
            || (a == 198 && (b == 18 || b == 19))  // benchmarking
            || a >= 224  // multicast, reserved, broadcast
    }
}
