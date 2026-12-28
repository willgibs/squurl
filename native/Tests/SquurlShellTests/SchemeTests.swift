import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Testing
import WebKit

@testable import SquurlShell

@Suite struct ByteRangeTests {
    @Test(arguments: [
        ("bytes=0-1", RangeRequest.partial(start: 0, end: 1)),
        ("bytes=10-19", .partial(start: 10, end: 19)),
        ("bytes=90-200", .partial(start: 90, end: 99)),
        ("bytes=95-", .partial(start: 95, end: 99)),
        ("bytes=-10", .partial(start: 90, end: 99)),
        ("bytes=-500", .partial(start: 0, end: 99)),
        ("BYTES = 5-5", .full),
        ("bytes=5-5", .partial(start: 5, end: 5)),
        (" bytes=0-0 ", .partial(start: 0, end: 0)),
        ("bytes=100-", .unsatisfiable),
        ("bytes=100-150", .unsatisfiable),
        ("bytes=-0", .unsatisfiable),
        ("bytes=99999999999999999999999-", .unsatisfiable),
        ("bytes=20-10", .full),
        ("bytes=0-1,5-6", .full),
        ("items=0-1", .full),
        ("bytes=a-b", .full),
        ("bytes=-", .full),
        ("bytes=1", .full),
        ("bytes=+1-2", .full),
    ])
    func evaluates(header: String, expected: RangeRequest) {
        #expect(ByteRange.evaluate(header: header, fileSize: 100) == expected)
    }

    @Test func noHeaderIsFull() {
        #expect(ByteRange.evaluate(header: nil, fileSize: 100) == .full)
    }

    @Test func emptyFileHasNoSatisfiableRange() {
        #expect(ByteRange.evaluate(header: "bytes=0-", fileSize: 0) == .unsatisfiable)
        #expect(ByteRange.evaluate(header: "bytes=-1", fileSize: 0) == .unsatisfiable)
    }

    @Test func partialHead() {
        let head = MediaResponseHead.make(
            range: .partial(start: 10, end: 19), fileSize: 100, mimeType: "video/mp4")
        #expect(head.status == 206)
        #expect(head.headers["Content-Range"] == "bytes 10-19/100")
        #expect(head.headers["Content-Length"] == "10")
        #expect(head.headers["Accept-Ranges"] == "bytes")
        #expect(head.body == 10...19)
    }

    @Test func fullAndUnsatisfiableHeads() {
        let full = MediaResponseHead.make(range: .full, fileSize: 100, mimeType: "image/jpeg")
        #expect(full.status == 200 && full.headers["Content-Length"] == "100")
        #expect(full.headers["Content-Range"] == nil && full.body == 0...99)
        let empty = MediaResponseHead.make(range: .full, fileSize: 0, mimeType: "image/jpeg")
        #expect(empty.body == nil)
        let bad = MediaResponseHead.make(range: .unsatisfiable, fileSize: 100, mimeType: "x/y")
        #expect(bad.status == 416 && bad.headers["Content-Range"] == "bytes */100")
        #expect(bad.body == nil)
    }
}

@Suite struct MediaPathTests {
    @Test func parsesItemAndVariant() throws {
        let url = try #require(URL(string: "squurl-media://media/item_01H/thumb"))
        #expect(MediaRef.parse(url) == MediaRef(id: "item_01H", variant: "thumb"))
        #expect(
            ShellScheme.mediaURL(itemID: "a", variant: "original")?.absoluteString
                == "squurl-media://media/a/original")
    }

    @Test func whatIsOnlyLookedAtIsDrawnAndNotHandedOn() async throws {
        let url = try #require(URL(string: "squurl-media://opened/itm_01/original"))
        let ref = try #require(MediaRef.parse(url))
        #expect(ref.isOpened)
        #expect(ref != MediaRef(id: "itm_01", variant: "original"))
        let dir = try TempDir()
        let store = try LibraryStore.create(
            at: dir.url.appending(path: "T.squurllibrary"), name: "T")
        let resolver = LibraryMediaResolver(locator: MediaLocator(store: store))
        #expect(await resolver.stored(ref) == nil)
        #expect(await resolver.resolve(ref) == nil)
        #expect(await resolver.page(ref) == .missing)
        try await store.close()
    }

    @Test(arguments: [
        "squurl-media://opened/../etc",
        "squurl-media://elsewhere/a/thumb",
        "squurl-media://media/../etc",
        "squurl-media://media/../../etc/passwd",
        "squurl-media://media/%2e%2e/thumb",
        "squurl-media://media/a/%2e%2e",
        "squurl-media://media/a%2Fb/thumb",
        "squurl-media://media/a%5Cb/thumb",
        "squurl-media://media/.hidden/thumb",
        "squurl-media://media/a/b/c",
        "squurl-media://media/a",
        "squurl-media://media//thumb",
        "squurl-media://media/a/thumb%00",
        "squurl-media://other/a/thumb",
        "squurl-app://media/a/thumb",
    ])
    func rejects(_ string: String) throws {
        let url = try #require(URL(string: string))
        #expect(MediaRef.parse(url) == nil)
    }

    @Test func resolverRejectsTraversalAndSymlinkEscape() async throws {
        let dir = try TempDir()
        try dir.write("item1/thumb.jpg", Data("jpg".utf8))
        try dir.write("outside/secret.txt", Data("secret".utf8))
        let library = dir.url.appending(path: "library")
        try FileManager.default.createDirectory(at: library, withIntermediateDirectories: true)
        try FileManager.default.moveItem(
            at: dir.url.appending(path: "item1"), to: library.appending(path: "item1"))
        try FileManager.default.createDirectory(
            at: library.appending(path: "item2"), withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(
            at: library.appending(path: "item2/original.txt"),
            withDestinationURL: dir.url.appending(path: "outside/secret.txt"))

        let resolver = DirectoryMediaResolver(root: library)
        let found = await resolver.resolve(MediaRef(id: "item1", variant: "thumb"))
        #expect(found?.lastPathComponent == "thumb.jpg")
        #expect(await resolver.resolve(MediaRef(id: "item1", variant: "poster")) == nil)
        #expect(await resolver.resolve(MediaRef(id: "..", variant: "outside")) == nil)
        #expect(await resolver.resolve(MediaRef(id: "item2", variant: "original")) == nil)
    }
}

@Suite struct AppPathTests {
    @Test func resolvesInsideRoot() throws {
        let dir = try TempDir()
        let root = dir.url.resolvingSymlinksInPath()
        let index = try #require(AppPath.resolve(ShellScheme.indexURL, root: dir.url))
        #expect(index.path == root.appending(path: "index.html").path)
        let bare = try #require(URL(string: "squurl-app://app/"))
        #expect(AppPath.resolve(bare, root: dir.url)?.lastPathComponent == "index.html")
        let asset = try #require(URL(string: "squurl-app://app/assets/index-abc.js"))
        #expect(
            AppPath.resolve(asset, root: dir.url)?.path.hasSuffix("/assets/index-abc.js") == true)
    }

    @Test(arguments: [
        "squurl-app://app/../secret",
        "squurl-app://app/assets/../../secret",
        "squurl-app://app/%2e%2e/secret",
        "squurl-app://app/a%2F..%2F..%2Fsecret",
        "squurl-app://app/a%5C..%5Csecret",
        "squurl-app://app/a%00b",
        "squurl-app://other/index.html",
        "squurl-media://app/index.html",
    ])
    func rejects(_ string: String) throws {
        let dir = try TempDir()
        let url = try #require(URL(string: string))
        #expect(AppPath.resolve(url, root: dir.url) == nil)
    }

    @Test func rejectsSymlinkOutOfRoot() throws {
        let dir = try TempDir()
        try dir.write("secret.txt", Data("secret".utf8))
        let root = dir.url.appending(path: "ui")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(
            at: root.appending(path: "link.txt"),
            withDestinationURL: dir.url.appending(path: "secret.txt"))
        let url = try #require(URL(string: "squurl-app://app/link.txt"))
        #expect(AppPath.resolve(url, root: root) == nil)
    }

    @Test func clientRoutes() throws {
        #expect(AppPath.isClientRoute(try #require(URL(string: "squurl-app://app/library"))))
        #expect(!AppPath.isClientRoute(try #require(URL(string: "squurl-app://app/a.js"))))
    }

    @Test func mimeTypes() {
        #expect(MIMEType.forFile(URL(filePath: "/a/b.js")) == "text/javascript; charset=utf-8")
        #expect(MIMEType.forFile(URL(filePath: "/a/b.html")) == "text/html; charset=utf-8")
        #expect(MIMEType.forFile(URL(filePath: "/a/b.mp4")) == "video/mp4")
        #expect(MIMEType.forFile(URL(filePath: "/a/b.heic")) == "image/heic")
        #expect(MIMEType.forFile(URL(filePath: "/a/b.zzz")) == "application/octet-stream")
    }

    @Test func policyKeepsScriptsLocal() {
        let csp = ContentSecurityPolicy.bundledInterface
        #expect(csp.contains("script-src 'self';"))
        #expect(!csp.contains("unsafe-eval"))
        #expect(csp.contains("img-src 'self' squurl-media:"))
    }
}

/// A temporary directory removed when the value is released.
final class TempDir {
    let url: URL

    init() throws {
        url = FileManager.default.temporaryDirectory.appending(
            path: "squurl-shell-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    func write(_ relative: String, _ data: Data) throws {
        let file = url.appending(path: relative)
        try FileManager.default.createDirectory(
            at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: file)
    }

    deinit { try? FileManager.default.removeItem(at: url) }
}

@Suite struct SchemeCSPTests {
    /// A saved SVG or HTML file must stay inert even if it is ever loaded as a document.
    @Test func everyMediaResponseIsSandboxed() {
        let heads = [
            MediaResponseHead.make(range: .full, fileSize: 10, mimeType: "image/svg+xml"),
            MediaResponseHead.make(
                range: .partial(start: 0, end: 1), fileSize: 10, mimeType: "x/y"),
            MediaResponseHead.make(range: .unsatisfiable, fileSize: 10, mimeType: "x/y"),
        ]
        for head in heads + [
            MediaResponseHead(status: 404, headers: MediaResponseHead.commonHeaders)
        ] {
            #expect(head.headers["Content-Security-Policy"] == "sandbox; default-src 'none'")
        }
    }
}

extension SchemeCSPTests {
    /// The policy rides on every squurl-app response, so an SVG or XHTML document loaded from the
    /// bundle is covered too.
    @Test(arguments: ["index.html", "a.svg", "a.xhtml", "a.js", "a.css", "a.zzz"])
    func everyAppResponseCarriesThePolicy(_ name: String) {
        let headers = AppSchemeHandler.headers(
            for: URL(filePath: "/ui/\(name)"), length: 1, policy: "p")
        #expect(headers["Content-Security-Policy"] == "p")
    }

    @Test func workersOnlyFromTheBundle() {
        #expect(ContentSecurityPolicy.bundledInterface.contains("worker-src 'self';"))
    }
}

/// What the web view hears about a PDF's page.
@MainActor @Suite struct PageAnswerTests {
    private final class Asked: NSObject, WKURLSchemeTask {
        let request: URLRequest
        var status = 0
        var length: String?
        var body = Data()
        var finished = false

        init(_ url: String, method: String = "GET") {
            var request = URLRequest(url: URL(string: url)!)
            request.httpMethod = method
            self.request = request
        }

        func didReceive(_ response: URLResponse) {
            let response = response as? HTTPURLResponse
            status = response?.statusCode ?? 0
            length = response?.value(forHTTPHeaderField: "Content-Length")
        }
        func didReceive(_ data: Data) { body += data }
        func didFinish() { finished = true }
        func didFailWithError(_ error: any Error) { finished = true }
    }

    private struct Pages: MediaResolver {
        let picture: PagePicture
        func resolve(_ ref: MediaRef) async -> URL? { nil }
        func page(_ ref: MediaRef) async -> PagePicture { picture }
    }

    private func answer(_ picture: PagePicture, method: String = "GET") async throws -> Asked {
        let task = Asked("squurl-media://media/itm_1/page.1.w600", method: method)
        let handler = MediaSchemeHandler(resolver: Pages(picture: picture))
        handler.start(task)
        let end = ContinuousClock.now + .seconds(30)
        while !task.finished, ContinuousClock.now < end { await Task.yield() }
        #expect(handler.liveTaskCount == 0)
        return task
    }

    /// The icon of an app that is here, as a picture; by the contract's words alone, and in no page that
    /// was not given them.
    @Test func anAppsIconIsAskedForByItsWord() async throws {
        let finder = URL(filePath: "/System/Library/CoreServices/Finder.app")
        var icons = AppIcons()
        icons.place = { $0 == "com.microsoft.VSCode" ? finder : nil }
        func ask(_ word: String, _ icons: AppIcons?) -> Asked {
            let task = Asked("squurl-media://icon/\(word)", method: "GET")
            MediaSchemeHandler(resolver: Pages(picture: .missing), icons: icons).start(task)
            return task
        }
        let here = ask("vscode", icons)
        #expect(here.status == 200 && here.finished)
        #expect(NSBitmapImageRep(data: here.body)?.pixelsWide == AppIcons.side)
        // Not on this Mac, none of them, a bundle id, a path, and a page without icons.
        for word in ["cursor", "claude_code", "com.microsoft.VSCode", "../vscode", ""] {
            #expect(ask(word, icons).status == 404, "\(word)")
        }
        #expect(ask("vscode", nil).status == 404)
        // Every app Settings can set up has its place, but the one that is a command line.
        for app in API.AgentAppSetup.allCases where app != .claudeCode {
            #expect(AppIcons.bundles[app.rawValue] != nil)
        }
        for browser in API.BrowserId.allCases {
            #expect(AppIcons.bundles[browser.rawValue] != nil)
        }
    }

    /// Only a picture is a success. A page there is none of and one that may come when it is asked
    /// for again are told apart, and an empty answer is never taken for a picture.
    @Test func onlyAPictureIsASuccess() async throws {
        let data = Data("a picture".utf8)
        let drawn = try await answer(.drawn(data))
        #expect(drawn.status == 200 && drawn.body == data && drawn.length == "9")
        let head = try await answer(.drawn(data), method: "HEAD")
        #expect(head.status == 200 && head.body.isEmpty && head.length == "9")
        #expect(try await answer(.missing).status == 404)
        #expect(try await answer(.notNow).status == 503)
        let empty = try await answer(.drawn(Data()))
        #expect(empty.status == 503 && empty.length == "0")
    }

    // MARK: Many small pictures at once

    @Test func manySmallPicturesAreAskedForByIds() throws {
        let url = try #require(URL(string: "squurl-media://media/small/16?ids=itm_1,itm_2"))
        let (ask, isOne) = SmallPicturesAsk.parse(url, most: 2)
        #expect(isOne && ask == SmallPicturesAsk(ids: ["itm_1", "itm_2"], side: 16))
        #expect(SmallPicturesAsk.parse(url, most: 1) == (nil, true))
    }

    @Test(arguments: [
        "small/16", "small/16?ids=", "small/16?ids=itm_1,", "small/16?ids=../itm_1",
        "small/16?ids=a%2Fb", "small/7?ids=itm_1", "small/65?ids=itm_1", "small/-16?ids=itm_1",
        "small/x?ids=itm_1", "small/16?v=1&ids=itm_1", "small/16?ids=itm_1&side=64",
    ]) func aWrongAskIsNoneAndNoItemEither(path: String) throws {
        let url = try #require(URL(string: "squurl-media://media/\(path)"))
        #expect(SmallPicturesAsk.parse(url, most: 256) == (nil, true))
    }

    @Test(arguments: [
        "squurl-media://media/itm_1/thumb256", "squurl-media://media/small/16/x?ids=itm_1",
        "squurl-app://app/small/16?ids=itm_1", "squurl-media://other/small/16?ids=itm_1",
    ]) func everythingElseIsAskedForAsBefore(address: String) throws {
        #expect(!SmallPicturesAsk.parse(try #require(URL(string: address)), most: 256).isOne)
    }

    private struct Small: MediaResolver {
        func resolve(_ ref: MediaRef) async -> URL? { nil }
        func small(_ ask: SmallPicturesAsk) async -> Data? {
            Data("\(ask.side):\(ask.ids.joined(separator: "+"))".utf8)
        }
    }

    /// A resolver that is not the library's own, such as a board's, has none to give.
    @Test func onlyTheLibraryAnswersWithMany() async throws {
        func answer(_ resolver: any MediaResolver, _ path: String) async -> Asked {
            let task = Asked("squurl-media://media/\(path)")
            let handler = MediaSchemeHandler(resolver: resolver)
            handler.start(task)
            let end = ContinuousClock.now + .seconds(30)
            while !task.finished, ContinuousClock.now < end { await Task.yield() }
            return task
        }
        let given = await answer(Small(), "small/16?ids=itm_1,itm_2")
        #expect(given.status == 200 && given.body == Data("16:itm_1+itm_2".utf8))
        #expect(await answer(Small(), "small/16?ids=").status == 404)
        #expect(
            await answer(Pages(picture: .missing), "small/16?ids=itm_1").status == 404)
    }
}
