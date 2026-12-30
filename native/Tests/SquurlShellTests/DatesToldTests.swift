import Foundation
import Testing
import WebKit

@testable import SquurlShell

/// How the person writes a date, as the page hears it.
@MainActor struct DatesToldTests {
    @Test(arguments: [
        ("en_US", "en-US", "sun", "h12"), ("en_GB", "en-GB", "mon", "h23"),
        ("de_DE", "en-GB", "mon", "h23"), ("en_DE", "en-GB", "mon", "h23"),
        ("pt_BR", "en-GB", "sun", "h23"), ("ja_JP", "en-CA", "sun", "h23"),
        ("ar_EG", "en-GB", "sat", "h12"), ("th_TH", "en-GB", "sun", "h23"),
        ("en_US@hours=h23;fw=mon", "en-US", "mon", "h23"),
    ])
    func anEnglishInTheOrderAndByTheClockOf(
        locale: String, english: String, week: String, clock: String
    ) {
        #expect(
            ShellWebView.dates(of: Locale(identifier: locale))
                == "\(english)-u-ca-gregory-fw-\(week)-hc-\(clock)-nu-latn")
    }

    @Test func thePageThatShowsIsToldAndTheNextOneToo() async throws {
        let web = ReducedTransparencyTests.webView()
        func says(_ english: String) -> String {
            "return document.documentElement.dataset.dates?.startsWith('\(english)') === true"
        }
        web.tellDates(of: Locale(identifier: "de_DE"))
        web.loadHTMLString("<p id=first>", baseURL: nil)
        #expect(try await ReducedTransparencyTests.until(says("en-GB"), web))
        web.tellDates(of: Locale(identifier: "ja_JP"))
        #expect(try await ReducedTransparencyTests.until(says("en-CA"), web))
        web.loadHTMLString("<p id=second>", baseURL: nil)
        #expect(
            try await ReducedTransparencyTests.until(
                "return !!document.getElementById('second')", web))
        #expect(await ReducedTransparencyTests.ask(says("en-CA"), of: web) == true)
    }
}
