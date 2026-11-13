import Foundation
import Synchronization

/// Universally unique lexicographically sortable identifiers: 26 Crockford base32 characters
/// holding 48 bits of milliseconds and 80 random bits. Ids made in the same millisecond by this
/// process increase monotonically, so sorting by id matches creation order.
public enum ULID {
    static let alphabet = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ".utf8)
    static let length = 26

    private struct State {
        var millis: UInt64 = 0
        var high: UInt16 = 0
        var low: UInt64 = 0
    }

    private static let state = Mutex(State())

    /// A new ULID string for the given time.
    public static func make(at date: Date = Date()) -> String {
        let requested = UInt64(max(0, date.timeIntervalSince1970 * 1000)) & 0xFFFF_FFFF_FFFF
        let (millis, high, low): (UInt64, UInt16, UInt64) = state.withLock { state in
            if requested <= state.millis {
                // Same or earlier millisecond: bump the random part to stay monotonic.
                state.low &+= 1
                if state.low == 0 { state.high &+= 1 }
            } else {
                var generator = SystemRandomNumberGenerator()
                state.millis = requested
                // Leave headroom so increments within one millisecond never wrap.
                state.high = UInt16.random(in: 0...0x7FFF, using: &generator)
                state.low = UInt64.random(in: 0...UInt64.max, using: &generator)
            }
            return (state.millis, state.high, state.low)
        }
        var value = UInt128(millis) << 80 | UInt128(high) << 64 | UInt128(low)
        var chars = [UInt8](repeating: 0, count: length)
        for index in stride(from: length - 1, through: 0, by: -1) {
            chars[index] = alphabet[Int(value & 31)]
            value >>= 5
        }
        return String(decoding: chars, as: UTF8.self)
    }

    /// Whether the text is a canonical (uppercase) ULID.
    public static func isValid(_ text: Substring) -> Bool {
        guard text.utf8.count == length, let first = text.utf8.first, first <= UInt8(ascii: "7")
        else { return false }
        return text.utf8.allSatisfy { alphabet.contains($0) }
    }

    /// The creation time encoded in a ULID, or nil when the text is not one.
    public static func date(of text: Substring) -> Date? {
        guard isValid(text) else { return nil }
        var millis: UInt64 = 0
        for byte in text.utf8.prefix(10) {
            guard let digit = alphabet.firstIndex(of: byte) else { return nil }
            millis = millis << 5 | UInt64(digit)
        }
        return Date(timeIntervalSince1970: Double(millis) / 1000)
    }
}
