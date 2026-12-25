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
        if (parts.percentEncodedQueryItems ?? []).contains(where: isKey) {
            parts.percentEncodedQuery = nil
        }
        if let fragment = parts.percentEncodedFragment {
            var asked = URLComponents()
            asked.percentEncodedQuery = fragment
            if (asked.percentEncodedQueryItems ?? []).contains(where: {
                $0.value != nil && isKey($0)
            }) {
                parts.percentEncodedFragment = nil
            }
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
        "lan", "home", "internal", "intranet", "corp", "private", "arpa", "test",
    ]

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
    }

    private static let keyParts = [
        "token", "signature", "secret", "password", "passwd", "credential", "apikey", "accesskey",
        "session", "xamz", "xgoog", "oauth",
    ]
    private static let keyNames: Set<String> = [
        "sig", "sign", "key", "auth", "authorization", "pwd", "pass", "sid", "jwt", "ticket",
        "hmac",
        "hdnts", "hdnea", "keypairid", "googleaccessid", "otp", "invite",
    ]

    /// Whether a part of a query is called as a key is, however it is spelled.
    private static func isKey(_ item: URLQueryItem) -> Bool {
        let name = (item.name.removingPercentEncoding ?? item.name).lowercased()
            .filter { $0.isLetter || $0.isNumber }
        return keyNames.contains(name) || keyParts.contains { name.contains($0) }
    }
}
