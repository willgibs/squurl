import SquurlModels
import Testing

@testable import SquurlCore

/// The core parses every `HttpUrl` after the schema's pattern, as the mock does with the WHATWG
/// parser; the two agree on these.
@Suite struct HTTPURLTests {
    private func accepts(_ text: String) -> Bool {
        var issues: [API.ValidationIssue] = []
        HTTPURL.check(text, at: "$.url", into: &issues)
        return issues.isEmpty
    }

    @Test(arguments: [
        "https://a.test/x", "http://a.test:65535/", "https://[::1]/", "https://a:b@c.test/",
        "https://a.test/%zz", "https://a.test/x{y}", "https://a.test/😀",
    ])
    func acceptsWhatTheMockAccepts(text: String) {
        #expect(accepts(text))
    }

    @Test(arguments: [
        "https://a.test:99999/", "https://a.test:65536/", "https://%00.test/",
        "https://a%20b.test/",
        "https://a%3Cb.test/", "https://a:b@/", "https://:80/", "ftp://a.test/",
    ])
    func refusesWhatTheMockRefuses(text: String) {
        #expect(!accepts(text))
    }
}
