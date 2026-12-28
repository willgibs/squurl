import Foundation
import SquurlIngest
import SquurlStore
import WebKit

/// Turns an item id plus a variant into a file on disk. The store implements this later; the
/// shell only needs the answer.
public protocol MediaResolver: Sendable {
    /// The file for `ref` that Squurl's own views may draw, or nil if there is none. Must never
    /// return a file the library does not own, nor the original of an SVG or of a picture that would
    /// take too much memory (`MediaProbe.isTooLargeToShow`).
    func resolve(_ ref: MediaRef) async -> URL?
    /// The file for `ref` to be handed on, whatever it is: to Finder, Quick Look, another app or a
    /// drag. Never to a view of Squurl's.
    func stored(_ ref: MediaRef) async -> URL?
    /// What the originals of the items `ids` are called, for a file that is handed on; no entry for
    /// one it has no names for.
    func names(of ids: [String]) async -> [String: OriginalNames]
    /// The picture of a PDF's page or of an SVG for a variant that names one (`page.…`, BRIDGE.md),
    /// drawn now and in no file.
    func page(_ ref: MediaRef) async -> PagePicture
    /// The small pictures of many items in one answer (`SmallPictureDesk`); nil where only single files
    /// are given.
    func small(_ ask: SmallPicturesAsk) async -> Data?
    /// The folder every file it returns lies in (the library), or nil when it has none. Checked
    /// again before a file is shown in Finder.
    func libraryFolder() async -> URL?
}

extension MediaResolver {
    public func stored(_ ref: MediaRef) async -> URL? { await resolve(ref) }
    public func names(of ids: [String]) async -> [String: OriginalNames] { [:] }
    public func libraryFolder() async -> URL? { nil }
    public func page(_ ref: MediaRef) async -> PagePicture { .missing }
    public func small(_ ask: SmallPicturesAsk) async -> Data? { nil }
}

/// Resolves `<root>/<item id>/<variant>.<ext>`. For tests and the demo until the store lands.
public struct DirectoryMediaResolver: MediaResolver {
    public let root: URL

    public init(root: URL) { self.root = root }

    public func libraryFolder() async -> URL? { root }

    public func resolve(_ ref: MediaRef) async -> URL? {
        guard ref.isValid else { return nil }
        let base = root.standardizedFileURL.resolvingSymlinksInPath()
        let folder = base.appending(path: ref.id, directoryHint: .isDirectory)
        guard
            let names = try? FileManager.default.contentsOfDirectory(
                atPath: folder.path(percentEncoded: false))
        else { return nil }
        for name in names.sorted() where (name as NSString).deletingPathExtension == ref.variant {
            let file = folder.appending(path: name).resolvingSymlinksInPath()
            // A symlink inside the root must not lead out of it.
            if AppPath.contains(file, in: base) { return file }
        }
        return nil
    }
}

/// Serves `squurl-media://media/<item id>/<variant>` with single-range `Range` support (206,
/// `Content-Range`, 416). File IO runs off the main thread in chunks; WebKit callbacks happen on
/// the main thread and are dropped once WebKit has stopped the task.
@MainActor
public final class MediaSchemeHandler: NSObject, WKURLSchemeHandler {
    public static let chunkSize = 512 * 1024

    private let resolver: any MediaResolver
    /// Nil in every page but the main window's: no other has a use for the icons of a person's apps.
    private let icons: AppIcons?
    private let registry = SchemeTaskRegistry()
    private var work: [SchemeTaskRegistry.Token: Task<Void, Never>] = [:]

    public convenience init(resolver: any MediaResolver) {
        self.init(resolver: resolver, icons: nil)
    }

    init(resolver: any MediaResolver, icons: AppIcons?) {
        self.resolver = resolver
        self.icons = icons
    }

    /// Tasks that have neither finished nor been stopped. For tests and the smoke check.
    public var liveTaskCount: Int { registry.liveCount }

    public func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) { start(task) }

    func start(_ task: any WKURLSchemeTask) {
        let token = registry.begin(task)
        if let url = task.request.url {
            let (ask, isOne) = SmallPicturesAsk.parse(url, most: SmallPictureDesk.most)
            if isOne { return startSmall(ask, token) }
            if let word = AppIcons.word(url) { return answerIcon(word, token) }
        }
        guard let url = task.request.url, let ref = MediaRef.parse(url) else {
            registry.complete(token, status: 404, headers: MediaResponseHead.commonHeaders)
            return
        }
        let rangeHeader = task.request.value(forHTTPHeaderField: "Range")
        let isHead = task.request.httpMethod == "HEAD"
        let resolver = self.resolver
        work[token] = Task {
            defer { work[token] = nil }
            if ref.variant.hasPrefix("page.") {
                let picture = await resolver.page(ref)
                // Nothing at all is never a picture: the web view would take it for one.
                guard case .drawn(let page) = picture, !page.isEmpty else {
                    registry.complete(
                        token, status: picture == .missing ? 404 : 503,
                        headers: MediaResponseHead.commonHeaders)
                    return
                }
                let head = MediaResponseHead.make(
                    range: .full, fileSize: page.count,
                    mimeType: page.first == 0x89 ? "image/png" : "image/jpeg")
                registry.respond(token, status: head.status, headers: head.headers)
                if !isHead { registry.send(token, page) }
                registry.finish(token)
                return
            }
            guard let file = await resolver.resolve(ref), let info = await SchemeFileIO.info(file)
            else {
                registry.complete(token, status: 404, headers: MediaResponseHead.commonHeaders)
                return
            }
            let range = ByteRange.evaluate(header: rangeHeader, fileSize: info.size)
            let head = MediaResponseHead.make(
                range: range, fileSize: info.size, mimeType: MediaContentType.forFile(file))
            registry.respond(token, status: head.status, headers: head.headers)
            guard !isHead, let body = head.body else {
                registry.finish(token)
                return
            }
            var offset = body.lowerBound
            while offset <= body.upperBound {
                guard registry.isLive(token), !Task.isCancelled else { return }
                let count = min(Self.chunkSize, body.upperBound - offset + 1)
                do {
                    let data = try await SchemeFileIO.read(file, offset: offset, count: count)
                    guard !data.isEmpty else { break }
                    registry.send(token, data)
                    offset += data.count
                } catch {
                    registry.fail(token, error)
                    return
                }
            }
            registry.finish(token)
        }
    }

    private func answerIcon(_ word: String, _ token: SchemeTaskRegistry.Token) {
        guard let icon = icons?.png(word) else {
            registry.complete(token, status: 404, headers: MediaResponseHead.commonHeaders)
            return
        }
        let head = MediaResponseHead.make(
            range: .full, fileSize: icon.count, mimeType: "image/png")
        registry.respond(token, status: head.status, headers: head.headers)
        registry.send(token, icon)
        registry.finish(token)
    }

    private func startSmall(_ ask: SmallPicturesAsk?, _ token: SchemeTaskRegistry.Token) {
        let resolver = self.resolver
        work[token] = Task {
            defer { work[token] = nil }
            guard let ask, let answer = await resolver.small(ask), !answer.isEmpty else {
                registry.complete(token, status: 404, headers: MediaResponseHead.commonHeaders)
                return
            }
            var head = MediaResponseHead.make(
                range: .full, fileSize: answer.count, mimeType: "application/octet-stream")
            // The same address answers with another picture once one of them is replaced.
            head.headers["Cache-Control"] = "no-store"
            registry.respond(token, status: head.status, headers: head.headers)
            registry.send(token, answer)
            registry.finish(token)
        }
    }

    public func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        registry.stop(task)
        for (token, job) in work where !registry.isLive(token) { job.cancel() }
    }
}
