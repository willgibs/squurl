import Foundation

/// What a `Range` request header asks for, evaluated against a file size.
public enum RangeRequest: Equatable, Sendable {
    /// No usable range: serve the whole file with 200.
    case full
    /// One satisfiable byte range, inclusive on both ends: serve it with 206.
    case partial(start: Int, end: Int)
    /// A well-formed range that lies outside the file: answer 416.
    case unsatisfiable
}

/// Single-range HTTP `Range` handling (RFC 9110 section 14).
///
/// WebKit's media loader only sends single ranges (`bytes=a-b`, `bytes=a-`, `bytes=-n`). Anything
/// the server does not understand (other units, several ranges, malformed text) is ignored and
/// the whole file is served, as the RFC allows.
public enum ByteRange {
    public static func evaluate(header: String?, fileSize: Int) -> RangeRequest {
        guard let header else { return .full }
        let trimmed = header.trimmingCharacters(in: .whitespaces)
        guard trimmed.lowercased().hasPrefix("bytes=") else { return .full }
        let spec = trimmed.dropFirst("bytes=".count).trimmingCharacters(in: .whitespaces)
        guard !spec.contains(",") else { return .full }
        let parts = spec.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return .full }
        let first = parts[0].trimmingCharacters(in: .whitespaces)
        let last = parts[1].trimmingCharacters(in: .whitespaces)

        switch (number(first), number(last)) {
        case (nil, let suffix?) where first.isEmpty:
            // `bytes=-n`: the last n bytes.
            guard suffix > 0, fileSize > 0 else { return .unsatisfiable }
            return .partial(start: max(0, fileSize - suffix), end: fileSize - 1)
        case (let start?, nil) where last.isEmpty:
            guard start < fileSize else { return .unsatisfiable }
            return .partial(start: start, end: fileSize - 1)
        case (let start?, let end?):
            guard end >= start else { return .full }  // Invalid per the RFC, so ignored.
            guard start < fileSize else { return .unsatisfiable }
            return .partial(start: start, end: min(end, fileSize - 1))
        default:
            return .full
        }
    }

    /// A run of ASCII digits; values too large for `Int` saturate, which still compares correctly.
    private static func number(_ text: String) -> Int? {
        guard !text.isEmpty, text.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
        return Int(text) ?? Int.max
    }
}

/// Status and headers for a media response, kept pure so the range logic is testable.
public struct MediaResponseHead: Equatable, Sendable {
    public var status: Int
    public var headers: [String: String]
    /// Byte offsets to send, inclusive; nil when there is no body.
    public var body: ClosedRange<Int>?

    /// Headers every media response carries, errors included: without the CORS ones a 404 reaches
    /// a cross-origin `fetch` as a network error rather than a status. The sandbox policy keeps a
    /// saved SVG or HTML file inert should it ever be loaded as a document; subresource loads
    /// (`<img>`, `<video>`, `fetch`) ignore it.
    public static let commonHeaders = [
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Accept-Ranges": "bytes",
        "Access-Control-Allow-Origin": "*",
        // The policy headers too, so the page (and the smoke check) can see they were sent.
        "Access-Control-Expose-Headers":
            "Content-Range, Accept-Ranges, Content-Length, Content-Security-Policy, X-Content-Type-Options",
        "Cross-Origin-Resource-Policy": "cross-origin",
        "X-Content-Type-Options": "nosniff",
    ]

    public static func make(range: RangeRequest, fileSize: Int, mimeType: String)
        -> MediaResponseHead
    {
        var headers = commonHeaders
        switch range {
        case .unsatisfiable:
            headers["Content-Range"] = "bytes */\(fileSize)"
            headers["Content-Length"] = "0"
            return MediaResponseHead(status: 416, headers: headers, body: nil)
        case .full:
            headers["Content-Type"] = mimeType
            headers["Content-Length"] = "\(fileSize)"
            headers["Cache-Control"] = "max-age=31536000, immutable"
            return MediaResponseHead(
                status: 200, headers: headers, body: fileSize > 0 ? 0...(fileSize - 1) : nil)
        case .partial(let start, let end):
            headers["Content-Type"] = mimeType
            headers["Content-Length"] = "\(end - start + 1)"
            headers["Content-Range"] = "bytes \(start)-\(end)/\(fileSize)"
            headers["Cache-Control"] = "max-age=31536000, immutable"
            return MediaResponseHead(status: 206, headers: headers, body: start...end)
        }
    }
}
