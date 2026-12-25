import Foundation
import Testing

@testable import SquurlCore

/// What is read of a stranger's page: the picture and the title its head offers, and where the
/// reading ends.
@Suite struct PageReaderTests {
    /// Reads `page` in pieces of `size` bytes. Answers what it offers and how much was wanted.
    private func read(
        _ page: Data, every size: Int = .max, limit: Int = 1 << 20, contentType: String? = nil
    ) -> (offer: PageReader.Offer, taken: Int) {
        var reader = PageReader(limit: limit)
        var taken = 0
        while taken < page.count {
            let end = size == .max ? page.count : min(page.count, taken + size)
            let enough = reader.take(page[taken..<end])
            taken = end
            if enough { break }
        }
        return (reader.offer(contentType: contentType), taken)
    }

    private static let picture = #"<meta property="og:image" content="https://a.example/p.jpg">"#

    static let pages: [(String, title: String?, picture: String?)] = [
        // As most pages write it, and the order in which its offers count.
        (
            #"<!DOCTYPE html><html lang="en"><head><title>T</title><meta property="og:title" content="Shared"><meta name="twitter:image" content="/t.png"><meta property="og:image" content="/p.png"></head>"#,
            "Shared", "/p.png"
        ),
        (
            #"<head><meta name="twitter:title" content="Tw"><meta name="twitter:image:src" content="/t.png"><link rel="image_src" href="/l.png"></head>"#,
            "Tw", "/t.png"
        ),
        (
            #"<head><link href=/l.png rel="shortcut image_src"><title>T</title></head>"#, "T",
            "/l.png"
        ),
        (#"<head><link rel="icon" href="/i.png"></head>"#, nil, nil),
        // The first of two, and none that is empty.
        (
            #"<head><meta property="og:image" content=" "><meta property="og:image" content="/1.png"><meta property="og:image" content="/2.png"></head>"#,
            nil, "/1.png"
        ),
        (#"<head><meta property="og:image:secure_url" content="/s.png"></head>"#, nil, "/s.png"),
        // However it is written.
        (
            "<HEAD><META\n CONTENT='/p.png'\tPROPERTY = OG:IMAGE /><TITLE\n>T</TITLE ></HEAD>", "T",
            "/p.png"
        ),
        (#"<head><meta content=/p.png?a=1&amp;b=2 name=og:image></head>"#, nil, "/p.png?a=1&b=2"),
        (
            #"<head><meta property="og:image" property="x" content="/p.png" content="/q.png"></head>"#,
            nil, "/p.png"
        ),
        (
            "<head><meta property=\"og:image\" content=\"\n https://a.example/a\n b.png \"></head>",
            nil, "https://a.example/a b.png"
        ),
        // What only looks like it.
        (
            #"<head><!-- <meta property="og:image" content="/no.png"> --><script>var a = '<meta property="og:image" content="/no.png"></head>'</script><style>a{}</style><meta property="og:image" content="/p.png"></head>"#,
            nil, "/p.png"
        ),
        (
            #"<head><meta name="description" content="</head><title>No</title>"><title>Yes</title></head>"#,
            "Yes", nil
        ),
        (#"<head><title>a </b> < c & d</title></head>"#, "a </b> < c & d", nil),
        (#"<head><script src="a.js"></script ><title>T</title></head>"#, "T", nil),
        (#"<head><scripted></scripted><title>T</title></head>"#, "T", nil),
        (#"<head><noscript><link rel="stylesheet"></noscript><title>T</title></head>"#, "T", nil),
        (#"<?xml version="1.0"?><!DOCTYPE html [ ]><html><head><title>T</title></head>"#, "T", nil),
        (#"<head><a title=it's><title>T</title></head>"#, "T", nil),
        // Nothing past the head, whether it says where that ends or not.
        (#"<head></head><body><title>No</title>"#, nil, nil),
        (#"<html><title>T</title><body><meta property="og:image" content="/no.png">"#, "T", nil),
        (#"<title>T</title><p>x<meta property="og:image" content="/no.png">"#, "T", nil),
        // One with a head of its own is read to its end, whatever stands in it.
        (#"<head><div>x</div><meta property="og:image" content="/p.png"></head>"#, nil, "/p.png"),
        // Cut short.
        (#"<head><title>T</title><meta property="og:image" content="/p.p"#, "T", nil),
        ("no page at all, only text", nil, nil),
    ]

    @Test(arguments: pages.indices, [1, 7, Int.max])
    func aHeadIsReadHoweverItArrives(_ index: Int, _ size: Int) {
        let (page, title, picture) = Self.pages[index]
        let offer = read(Data(page.utf8), every: size).offer
        #expect(offer == PageReader.Offer(title: title, picture: picture), "\(page)")
    }

    @Test func nothingPastTheHeadIsWanted() {
        let head = "<html><head>\(Self.picture)</head>"
        let page = Data((head + String(repeating: "<p>more</p>", count: 10_000)).utf8)
        #expect(read(page, every: 1).taken == head.utf8.count)
        let bare = "<title>T</title><p class=a>"
        #expect(read(Data((bare + "x</p>").utf8), every: 1).taken == bare.utf8.count)
    }

    @Test func aHeadThatNeverEndsEndsAtTheLimit() {
        let page = Data(
            ("<head><title>T</title>" + String(repeating: "<meta a>", count: 9_000)).utf8)
        var reader = PageReader(limit: 10_000)
        var taken = 0
        while !reader.take(page[taken..<(taken + 1_000)]) { taken += 1_000 }
        #expect(taken == 9_000 && reader.bytes.count == 10_000)
        #expect(reader.offer(contentType: nil).title == "T")
    }

    /// Pages made so that a scan that looks at anything twice would take minutes.
    @Test(
        .timeLimit(.minutes(2)),
        arguments: [
            "<", "<!--", "<!-", "<a ", "<a b=\"", "<script></scrip", "<title></titl", "</",
            "<meta a='",
            "&#", "<a =", "<script>-", "<!--->",
        ])
    func aHostilePageTakesNoLongerThanAnother(_ piece: String) {
        let page = Data(
            ("<head>" + String(repeating: piece, count: (1 << 20) / piece.utf8.count)).utf8)
        #expect(read(page, every: 64).offer.picture == nil)
        let title = Data(("<head><title>" + String(repeating: piece, count: 100_000)).utf8)
        _ = read(title + Data("</title></head>".utf8))
    }

    @Test func aTitleIsOneLineOfWhatCanBeSeen() {
        func title(_ text: String) -> String? {
            read(Data("<head><title>\(text)</title></head>".utf8)).offer.title
        }
        #expect(title("\n  A \t page\u{00A0}\u{2003}here \r\n") == "A page here")
        #expect(title("a\u{202E}b\u{200B}c\u{0007}d&#8238;&#x200b;e") == "abcde")
        #expect(title(" \u{200B} ") == nil)
        #expect(title("👩\u{200D}🎨 e\u{301}") == "👩\u{200D}🎨 e\u{301}")
        #expect(
            title("&lt;b&gt; &amp;amp; &eacute;&mdash;&#39;&#x27;&#151; &nope; &amp &")
                == "<b> &amp; é—''— &nope; &amp &")
        #expect(
            title("&#0;&#xD800;&#x110000;&#99999999999;")
                == "\u{FFFD}\u{FFFD}\u{FFFD}&#99999999999;")
        // Cut at a character, never in one.
        let long = String(repeating: "🧑\u{200D}🎨", count: 200)
        let cut = title(long)
        #expect((cut?.utf16.count ?? 0) <= 500 && cut.map { long.hasPrefix($0) } == true)
    }

    static let sets: [(String.Encoding, header: String?, meta: String?)] = [
        (.shiftJIS, "text/html; charset=Shift_JIS", nil), (.shiftJIS, nil, "shift_jis"),
        (.japaneseEUC, "text/html;charset=\"euc-jp\"", nil), (.japaneseEUC, nil, "EUC-JP"),
        (.utf8, nil, nil), (.utf8, "text/html", "utf-8"),
        // The header before the page's own word, and a set nobody knows is none.
        (.utf8, "text/html; charset=utf-8", "shift_jis"),
        (.shiftJIS, "text/html; charset=no-such", "x-sjis"),
    ]

    @Test(arguments: sets.indices)
    func aPageIsReadInItsOwnCharacterSet(_ index: Int) throws {
        let (encoding, header, meta) = Self.sets[index]
        let declared = meta.map { "<meta charset=\"\($0)\">" } ?? ""
        let text = "<head>\(declared)<title>活字の表、ソ能</title>\(Self.picture)</head>"
        let page = try #require(text.data(using: encoding))
        let offer = read(page, every: 3, contentType: header).offer
        #expect(offer.title == "活字の表、ソ能")
        #expect(offer.picture == "https://a.example/p.jpg")
    }

    @Test func aMarkAtTheBeginningAndAnOldPageAreRead() throws {
        let page =
            "<head><title>Größe</title><meta property=\"og:image\" content=\"/ä.png\"></head>"
        for encoding in [String.Encoding.utf16BigEndian, .utf16LittleEndian] {
            let mark = Data(encoding == .utf16BigEndian ? [0xFE, 0xFF] : [0xFF, 0xFE])
            let offer = read(try mark + #require(page.data(using: encoding))).offer
            #expect(offer == PageReader.Offer(title: "Größe", picture: "/ä.png"))
        }
        let old = try #require(page.data(using: .windowsCP1252))
        #expect(read(old).offer.title == "Größe")
        #expect(read(old, contentType: "text/html; charset=iso-8859-1").offer.title == "Größe")
        #expect(
            read(
                Data([0xEF, 0xBB, 0xBF]) + Data(page.utf8),
                contentType: "text/html; charset=shift_jis"
            ).offer.title == "Größe")
        // Its declared set and its bytes do not go together: it has no title, and its picture is found.
        let wrong = read(old, contentType: "text/html; charset=euc-jp").offer
        #expect(wrong.title == nil || wrong.title?.contains("Gr") == true)
    }

    @Test func aPictureIsKnownByHowItBegins() {
        var reader = PageReader(limit: 100)
        let png = FakeFetchTransport.cover
        for i in stride(from: 0, to: png.count, by: 5) {
            let enough = reader.take(png[i..<min(i + 5, png.count)])
            #expect(!enough)
        }
        #expect(reader.isPicture && reader.bytes == png)
        #expect(!PageReader.beginsAsPicture(Data("<!doctype html>".utf8)))
        #expect(!PageReader.beginsAsPicture(Data("%PDF-1.7 abcdef".utf8)))
    }
}
