import CryptoKit
import Foundation
import Security

/// A client credential: `sqt_` and 43 base64url characters (32 random bytes from the system's
/// secure source). Only its SHA-256 is stored in the registry; the token itself lives only in
/// the client's credential file. It never prints: `description` is redacted, so a token cannot
/// reach a log by interpolation.
public struct ClientToken: Sendable, Hashable, CustomStringConvertible,
    CustomDebugStringConvertible
{
    static let prefix = "sqt_"
    static let bodyLength = 43

    /// The token text, as written in the credential file (without the newline).
    let text: String

    public var description: String { "sqt_<redacted>" }
    public var debugDescription: String { description }

    /// Parses token text; nil unless it is exactly `sqt_` plus 43 base64url characters.
    public init?(_ text: String) {
        let bytes = Array(text.utf8)
        guard bytes.count == Self.prefix.utf8.count + Self.bodyLength,
            text.hasPrefix(Self.prefix),
            bytes.dropFirst(Self.prefix.utf8.count).allSatisfy(Self.isBase64URL)
        else { return nil }
        self.text = text
    }

    /// A new token from `SecRandomCopyBytes`. Throws if the system cannot supply randomness.
    static func generate() throws -> ClientToken {
        let bytes = try SecureRandom.bytes(32)
        let body = Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        guard let token = ClientToken(prefix + body) else { throw SecureRandom.Failure() }
        return token
    }

    /// The lowercase hex SHA-256 of the token text: what the registry stores.
    var sha256Hex: String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// The credential file's contents: the token and a newline.
    var fileContents: Data { Data((text + "\n").utf8) }

    private static func isBase64URL(_ b: UInt8) -> Bool {
        (0x41...0x5A).contains(b) || (0x61...0x7A).contains(b) || (0x30...0x39).contains(b)
            || b == 0x2D || b == 0x5F
    }
}

enum SecureRandom {
    struct Failure: Error {}

    static func bytes(_ count: Int) throws -> [UInt8] {
        var bytes = [UInt8](repeating: 0, count: count)
        let status = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        guard status == errSecSuccess else { throw Failure() }
        return bytes
    }

    /// Random lowercase hex, for temporary file names and request ids.
    static func hex(_ byteCount: Int) throws -> String {
        try bytes(byteCount).map { String(format: "%02x", $0) }.joined()
    }
}

enum ConstantTime {
    /// Compares two byte strings in time that depends only on their lengths.
    static func equal(_ a: some StringProtocol, _ b: some StringProtocol) -> Bool {
        let x = Array(a.utf8)
        let y = Array(b.utf8)
        var diff = UInt8(truncatingIfNeeded: x.count ^ y.count)
        for i in 0..<max(x.count, y.count) {
            let p = i < x.count ? x[i] : 0
            let q = i < y.count ? y[i] : 0
            diff |= p ^ q
        }
        return diff == 0 && x.count == y.count
    }

    /// Is `s` 64 lowercase hex characters (a stored SHA-256)?
    static func isSHA256Hex(_ s: String) -> Bool {
        let b = Array(s.utf8)
        return b.count == 64
            && b.allSatisfy { (0x30...0x39).contains($0) || (0x61...0x66).contains($0) }
    }
}
