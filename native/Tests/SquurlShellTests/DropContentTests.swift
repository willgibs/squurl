import AppKit
import Foundation
import Testing
import WebKit

@testable import SquurlShell

/// What a drop carried, read from a private pasteboard (never a real drag: promised files can
/// only be received from one, so receiving them is a hand check).
@MainActor @Suite struct DropContentTests {
    func board() -> NSPasteboard {
        let board = NSPasteboard(name: NSPasteboard.Name("squurl-test-\(UUID().uuidString)"))
        board.clearContents()
        return board
    }

    func link(_ url: String, _ name: String? = nil) -> NSPasteboardItem {
        let item = NSPasteboardItem()
        item.setString(url, forType: .URL)
        if let name { item.setString(name, forType: .init("public.url-name")) }
        return item
    }

    func picture() -> NSPasteboardItem {
        let item = NSPasteboardItem()
        item.setData(Data([0x89, 0x50, 0x4E, 0x47]), forType: .png)
        return item
    }

    @Test func filesComeFirstAndCarryNoLinks() {
        let b = board()
        defer { b.releaseGlobally() }
        let file = NSPasteboardItem()
        file.setString(URL(filePath: "/tmp/a.png").absoluteString, forType: .fileURL)
        b.writeObjects([file, link("https://example.com/page", "A page")])
        let content = DropContent.read(b)
        guard case .files(let files) = content.body else {
            Issue.record("not files")
            return
        }
        #expect(files.map { $0.path(percentEncoded: false) } == ["/tmp/a.png"])
        #expect(content.links.isEmpty)
        #expect(content.source == DropLink(url: "https://example.com/page", title: "A page"))
    }

    @Test func pictureDataTakesTheAddressBesideItAsItsSource() {
        let b = board()
        defer { b.releaseGlobally() }
        let item = picture()
        item.setString("https://example.com/shot.png", forType: .URL)
        item.setString("  Shot  ", forType: .init("public.url-name"))
        b.writeObjects([item])
        let content = DropContent.read(b)
        guard case .picture(_, let ext) = content.body else {
            Issue.record("no picture")
            return
        }
        #expect(ext == "png")
        #expect(content.source == DropLink(url: "https://example.com/shot.png", title: "Shot"))
        #expect(content.links.isEmpty)
    }

    @Test func addressesAloneAreLinksEachChecked() {
        let b = board()
        defer { b.releaseGlobally() }
        b.writeObjects([
            link("https://example.com/a", "A"), link("ftp://example.com/b"),
            link("https://user@example.com/c"), link("https://example.com/a", "again"),
            link("http://example.org/"),
        ])
        let content = DropContent.read(b)
        guard case .nothing = content.body else {
            Issue.record("not links alone")
            return
        }
        #expect(content.source == nil)
        #expect(
            content.links == [
                DropLink(url: "https://example.com/a", title: "A"),
                DropLink(url: "http://example.org/", title: nil),
            ])
    }

    @Test func hostileAddressesAreNotLinks() {
        let b = board()
        defer { b.releaseGlobally() }
        let long = "https://example.com/" + String(repeating: "a", count: 4096 - 20)
        b.writeObjects([
            link("javascript:alert(1)"), link("file:///etc/passwd"), link("data:text/html,x"),
            link("https://exa\u{0}mple.com/"), link("https://example.com/\u{7}"),
            link("https://example.com/a b"), link("https://"), link("https:///path"),
            link("https://user@example.com/"), link("https://ex\\ample.com/"),
            link(long + "a"), link(long, String(repeating: "t", count: 10_000)),
            link("https://exam\u{202E}ple.com/"),
        ])
        let content = DropContent.read(b)
        #expect(content.links.map(\.url) == [long])
        #expect(content.links.first?.title?.utf16.count == DropLink.maxTitle)
    }

    @Test func aReceivedFileCountsOnlyInsideTheDropsFolder() throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "squurl-test-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        #expect(FileIntake.inside(folder.appending(path: "a.png"), folder))
        #expect(!FileIntake.inside(folder.appending(path: "../a.png"), folder))
        #expect(!FileIntake.inside(folder, folder))
        let outside = folder.deletingLastPathComponent().appending(path: "x-\(UUID().uuidString)")
        try Data().write(to: outside)
        defer { try? FileManager.default.removeItem(at: outside) }
        let link = folder.appending(path: "link.png")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: outside)
        #expect(!FileIntake.inside(link, folder))
    }

    @Test func aLongNameIsCutToTheContractsLimit() {
        #expect(DropContent.cutTitle(String(repeating: "é", count: 600)).utf16.count == 500)
        #expect(DropContent.cutTitle(String(repeating: "😀", count: 300)).utf16.count == 500)
    }

    @Test func aDroppedPictureIsKeptAndReleasedAsAPasteIs() async throws {
        let webView = ShellWebView(frame: .zero, configuration: WKWebViewConfiguration())
        let root = FileManager.default.temporaryDirectory.appending(
            path: "squurl-drop-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: root) }
        let intake = FileIntake(webView: webView, temporaryRoot: root, onQuestion: {})
        let b = board()
        defer { b.releaseGlobally() }
        let item = picture()
        item.setString("https://example.com/page", forType: .URL)
        b.writeObjects([item])
        intake.received(b)
        let reply = try #require(
            try JSONSerialization.jsonObject(with: Data(await intake.takeDrop().utf8))
                as? [String: Any])
        let path = try #require((reply["paths"] as? [String])?.first)
        #expect(path.hasPrefix(root.path(percentEncoded: false)))
        #expect(FileManager.default.fileExists(atPath: path))
        #expect(
            (reply["source"] as? [String: Any])?["url"] as? String == "https://example.com/page")
        let release = try #require(reply["release"] as? String)
        try intake.releasePasted(#"{"release":"\#(release)"}"#)
        #expect(!FileManager.default.fileExists(atPath: path))
    }

    @Test func linksAloneAreAnsweredWithNoPaths() async throws {
        let webView = ShellWebView(frame: .zero, configuration: WKWebViewConfiguration())
        let intake = FileIntake(
            webView: webView,
            temporaryRoot: FileManager.default.temporaryDirectory.appending(
                path: "squurl-drop-\(UUID().uuidString)"),
            onQuestion: {})
        let b = board()
        defer { b.releaseGlobally() }
        b.writeObjects([link("https://example.com/a", "A")])
        intake.received(b)
        let reply = try #require(
            try JSONSerialization.jsonObject(with: Data(await intake.takeDrop().utf8))
                as? [String: Any])
        #expect(reply["paths"] as? [String] == [])
        #expect(reply["release"] is NSNull)
        let links = reply["links"] as? [[String: Any]]
        #expect(links?.count == 1 && links?.first?["title"] as? String == "A")
    }
}
