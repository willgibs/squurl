import Foundation
import SquurlModels

/// An address on its way to somebody else, in a collection file: what in it is a secret of the sender's,
/// or says something of their network, stays here.
enum SentAddress {
    /// Where an item was found; nil when that is on this Mac or the local network. Without a name and
    /// password, and without its query when a part of that is a key: it opened the page for the sender.
    static func source(_ text: String) -> String? {
        guard var parts = URLComponents(string: text), let host = parts.host, !isNear(host) else {
            return nil
        }
        (parts.user, parts.password) = (nil, nil)
        parts.percentEncodedPath = withoutKeys(parts.percentEncodedPath)
        if let query = parts.percentEncodedQuery, holdsKey(query, orItsName: true) {
            parts.percentEncodedQuery = nil
        }
        if let fragment = parts.percentEncodedFragment, holdsKey(fragment) {
            parts.percentEncodedFragment = nil
        }
        return parts.string.flatMap { HTTPURL.isValid($0) ? $0 : nil }
    }

    /// A saved link: it is the item itself, so it goes whole but for a name and password.
    static func link(_ text: String) -> String? {
        guard var parts = URLComponents(string: text) else { return nil }
        guard parts.user != nil || parts.password != nil else { return text }
        (parts.user, parts.password) = (nil, nil)
        return parts.string.flatMap { HTTPURL.isValid($0) ? $0 : nil }
    }

    /// Endings of names that mean something in one house or company alone.
    private static let nearEndings = [
        "lan", "home", "internal", "intranet", "intra", "corp", "private", "arpa", "test",
        "localdomain",
    ]
    /// And those of two parts: a private network over the internet, and a common router.
    private static let nearDomains = [["ts", "net"], ["fritz", "box"]]

    /// Whether a host is on this Mac or the local network, as far as its name says.
    static func isNear(_ host: String) -> Bool {
        if AddressPolicy.refuses(host: host) { return true }
        var name = host.lowercased()
        while name.hasSuffix(".") { name.removeLast() }
        if name.contains(":") { return false }
        let labels = name.split(separator: ".")
        // A number is an address, which was looked at.
        return labels.count < 2 && AddressPolicy.hostAddress(name) == nil
            || labels.last.map { nearEndings.contains(String($0)) } == true
            || nearDomains.contains(labels.suffix(2).map(String.init))
    }

    private static let keyParts = [
        "token", "signature", "secret", "password", "passwd", "credential", "apikey", "accesskey",
        "session", "xamz", "xgoog", "oauth",
    ]
    private static let keyNames: Set<String> = [
        "sig", "sign", "key", "auth", "authorization", "pwd", "pw", "pass", "passcode",
        "passphrase", "sid", "jwt", "ticket", "hmac", "hdnts", "hdnea", "keypairid",
        "googleaccessid", "otp", "invite", "authkey", "privatekey", "sharekey", "licensekey",
        "resourcekey",
    ]

    /// Whether a part of a query, or of what is written like one, is called as a key is. Some servers
    /// part them by semicolons.
    private static func holdsKey(_ text: String, orItsName: Bool = false) -> Bool {
        text.split(whereSeparator: { "&;".contains($0) }).contains { part in
            guard orItsName || part.contains("=") else { return false }
            return isKey(String(part.prefix { $0 != "=" }))
        }
    }

    /// A path without the keys that stand in it behind a semicolon, as in "/a;jsessionid=…".
    private static func withoutKeys(_ path: String) -> String {
        guard path.contains(";") else { return path }
        return path.split(separator: "/", omittingEmptySubsequences: false).map { part in
            let pieces = part.split(separator: ";", omittingEmptySubsequences: false)
            return pieces.enumerated().filter { at, piece in
                at == 0 || !isKey(String(piece.prefix { $0 != "=" }))
            }.map { String($0.element) }.joined(separator: ";")
        }.joined(separator: "/")
    }

    /// Whether a name is that of a key, however it is spelled: all of it, or a word in it.
    private static func isKey(_ text: String) -> Bool {
        let text = text.removingPercentEncoding ?? text
        let words = text.split(whereSeparator: { !$0.isLetter && !$0.isNumber })
            .map { $0.lowercased() }
        let name = words.joined()
        return keyNames.contains(name) || words.contains(where: keyNames.contains)
            || keyParts.contains { name.contains($0) }
    }
}
