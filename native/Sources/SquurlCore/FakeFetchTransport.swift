import Foundation
import SquurlModels

/// The conformance fake (packages/api/README.md, "Fetching a url input"): the reserved host
/// `media.squurl.test` serves fixtures, every other host is unreachable, and nothing touches
/// the network. The mock core serves the same fixtures (packages/core-mock/src/fetch.ts).
/// Tests and `squurl rpc --stdio --fake-fetch` install it.
public struct FakeFetchTransport: FetchTransport {
    public static let host = "media.squurl.test"
    /// A 4x2 PNG, the bytes the scenarios also add as data.
    public static let png = Data(
        base64Encoded:
            "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4YaMBRwzIHAB++glhzkZgJwAAAABJRU5ErkJggg=="
    )!
    /// A 240x126 PNG of one color, the picture the fixture pages offer for sharing.
    public static let cover = Data(
        base64Encoded:
            "iVBORw0KGgoAAAANSUhEUgAAAPAAAAB+CAIAAACVjQttAAABBklEQVR42u3SQQ0AAAjEsBOENqxgGRO8SJMqWJbqgTciAYYGQ4OhwdAYGgwNhgZDg6ExNBgaDA2GBkNjaDA0GBoMDYbG0GBoMDQYGgyNocHQYGgwNBgaQ4OhwdBgaDA0hgZDg6HB0BgaDA2GBkODoTE0GBoMDYYGQ2NoMDQYGgwNhsbQYGgwNBgaDI2hwdBgaDA0GBpDg6HB0GBoMDSGBkODocHQYGgMDYYGQ4OhMTQYGgwNhgZDY2gwNBgaDA2GxtBgaDA0GBoMjaHB0GBoMDQYGkODocHQYGgwNIYGQ4OhwdBgaAwNhgZDg6ExtAoYGgwNhgZDY2gwNBgaDA2GxtBgaDA03Fu97RMo47q7+wAAAABJRU5ErkJggg=="
    )!
    /// A page of the reserved host, with what its head says.
    static func page(_ head: String...) -> Data {
        Data(
            "<!doctype html><html><head>\(head.joined())</head><body>A page</body></html>".utf8)
    }
    static func offers(_ address: String) -> String {
        #"<meta property="og:image" content="\#(address)">"#
    }

    /// What the fake says it connected to (a documentation address, not refused).
    public static let publicAddress = IPAddress.v4(0xCB00_710A)  // 203.0.113.10

    /// Extra fixtures by path, for tests: status, Location, body, connected address.
    public typealias Fixture = (status: Int, location: String?, body: Data, address: IPAddress)
    let extra: [String: Fixture]

    public init(extra: [String: Fixture] = [:]) { self.extra = extra }

    public func exchange(
        _ url: URL, for purpose: FetchPurpose, guarded: Bool, timeout: Duration, sink: BodySink
    ) async throws -> FetchExchange {
        guard url.host(percentEncoded: false)?.lowercased() == Self.host else {
            throw FetchFailure.unreachable
        }
        let path = url.path(percentEncoded: true)
        if path == "/huge" {
            // One byte past the limit, sent in chunks as a server would: the sink's count is
            // what stops it, never a declared length.
            let chunk = Data(count: 1 << 20)
            var left = API.Limits.urlFetchMaxBytes + 1
            while left > 0 {
                try Task.checkCancellation()
                guard sink.append(chunk.prefix(left)) else { throw FetchFailure.tooLarge }
                left -= min(left, chunk.count)
            }
            return FetchExchange(status: 200, connectedAddresses: [Self.publicAddress])
        }
        let fixture = try serve(path)
        if (200...299).contains(fixture.status), !sink.append(fixture.body), !sink.hasEnough {
            throw FetchFailure.tooLarge
        }
        return FetchExchange(
            status: fixture.status, location: fixture.location,
            connectedAddresses: [fixture.address])
    }

    func serve(_ path: String) throws -> Fixture {
        if let fixture = extra[path] { return fixture }
        let ok = Self.publicAddress
        if path.hasPrefix("/redirect/"), let n = Int(path.dropFirst("/redirect/".count)) {
            return (302, n <= 1 ? "/image.png" : "/redirect/\(n - 1)", Data(), ok)
        }
        if path.hasPrefix("/status/"), let code = Int(path.dropFirst("/status/".count)),
            (100...599).contains(code)
        {
            return (code, nil, Data("status".utf8), ok)
        }
        switch path {
        case "/image.png": return (200, nil, Self.png, ok)
        case "/page.html":
            return (200, nil, Data("<!doctype html><title>Not media</title>".utf8), ok)
        case "/cover.png": return (200, nil, Self.cover, ok)
        case "/shared":
            let title = #"<meta property="og:title" content="Type &amp; margins">"#
            return (
                200, nil,
                Self.page("<title>A page | Its site</title>", title, Self.offers("/cover.png")), ok
            )
        case "/titled":
            return (200, nil, Self.page("<title> A page without\n a picture </title>"), ok)
        case "/bare": return (200, nil, Self.page(), ok)
        case "/icon": return (200, nil, Self.page(Self.offers("/image.png")), ok)
        case "/lost-picture": return (200, nil, Self.page(Self.offers("/status/404")), ok)
        case "/local-picture":
            return (200, nil, Self.page(Self.offers("https://10.0.0.1/image.png")), ok)
        case "/redirect-to-sign-in": return (302, "/account/sign-in?next=%2F", Data(), ok)
        case "/account/sign-in":
            return (
                200, nil, Self.page("<title>Sign in</title>", Self.offers("/cover.png")), ok
            )
        case "/redirect-to-page-over-http":
            return (302, "http://media.squurl.test/shared", Data(), ok)
        case "/redirect-to-private": return (302, "https://10.0.0.1/image.png", Data(), ok)
        case "/redirect-to-ftp": return (302, "ftp://media.squurl.test/image.png", Data(), ok)
        case "/redirect-to-http": return (302, "http://media.squurl.test/image.png", Data(), ok)
        case "/empty": return (200, nil, Data(), ok)
        case "/rebind": return (200, nil, Self.png, .v4(0x7F00_0001))
        case "/slow": throw FetchFailure.timedOut
        default: return (404, nil, Data("not found".utf8), ok)
        }
    }
}
