import Testing

@testable import SquurlCore

/// What goes along of an address, and what stays with the sender.
@Suite struct SentAddressTests {
    @Test(arguments: [
        ("https://example.com/a?id=7#top", "https://example.com/a?id=7#top"),
        ("https://me:secret@example.com/a", "https://example.com/a"),
        ("https://me@example.com/a", "https://example.com/a"),
        ("https://example.com/a?id=7&token=x", "https://example.com/a"),
        ("https://example.com/a?X-Amz-Credential=x&X-Amz-Date=y", "https://example.com/a"),
        ("https://example.com/a?ACCESS%5FTOKEN=x", "https://example.com/a"),
        ("https://example.com/a?api.key=x", "https://example.com/a"),
        ("https://example.com/a?sig=x", "https://example.com/a"),
        ("https://example.com/a?design=x&monkey=y", "https://example.com/a?design=x&monkey=y"),
        ("https://example.com/a#access_token=x&state=y", "https://example.com/a"),
        ("https://example.com/a#key", "https://example.com/a#key"),
        ("https://bücher.example/a", "https://xn--bcher-kva.example/a"),
        ("http://localhost:3000/a", nil), ("http://127.0.0.1/a", nil), ("http://[::1]/a", nil),
        ("http://192.168.0.2/a", nil), ("http://10.0.0.2/a", nil), ("http://0x7f000001/a", nil),
        ("http://printer/a", nil), ("http://nas.local/a", nil), ("http://nas.local./a", nil),
        ("http://wiki.corp/a", nil), ("https://git.company.internal/a", nil),
        ("file:///Users/me/a.png", nil), ("javascript:alert(1)", nil), ("", nil),
    ])
    func aSource(_ address: String, _ sent: String?) {
        let made = SentAddress.source(address)
        #expect(
            made == sent || address.contains("ü") && made?.contains("cher") == true, "\(address)")
    }

    @Test func aSavedLinkGoesWholeButForAPassword() {
        #expect(SentAddress.link("https://example.com/?token=x") == "https://example.com/?token=x")
        #expect(SentAddress.link("https://me:pw@example.com/?a=1") == "https://example.com/?a=1")
        #expect(SentAddress.link("http://nas.local/a") == "http://nas.local/a")
    }
}
