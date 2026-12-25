import Darwin
import Foundation
import ImageIO
import SquurlIngest
import SquurlModels
import Synchronization
import UniformTypeIdentifiers

/// Why a url download failed: `details.reason` of FETCH_FAILED.
public enum FetchFailure: Error, Hashable, Sendable {
    case blockedAddress
    /// The same refusal, for a name that the network answered with an address on it. Nobody but the
    /// person's own app is told of it: to any other client it would say what stands in this network.
    case privateAddress
    case unreachable
    case timedOut
    case httpStatus(Int)
    case tooLarge
    case notMedia
    case tooManyRedirects
    /// The download could not be written to disk (full, or the folder is unusable). Not a
    /// fetch failure: the outcome is INTERNAL.
    case storage
    /// The address was plain http and was fetched over https instead: whatever went wrong will
    /// not change by retrying, so the failure is never retryable.
    indirect case afterUpgrade(FetchFailure)

    public var reason: String {
        switch self {
        case .afterUpgrade(let inner): inner.reason
        case .storage: "storage"
        case .blockedAddress, .privateAddress: "blocked_address"
        case .unreachable: "unreachable"
        case .timedOut: "timed_out"
        case .httpStatus: "http_status"
        case .tooLarge: "too_large"
        case .notMedia: "not_media"
        case .tooManyRedirects: "too_many_redirects"
        }
    }

    /// What the server answered, when that is the failure.
    var status: Int? {
        switch self {
        case .afterUpgrade(let inner): inner.status
        case .httpStatus(let status): status
        default: nil
        }
    }

    /// The outcome's error. It never carries a response body, a header or an address.
    var apiError: API.ApiError {
        if case .afterUpgrade(let inner) = self {
            var error = inner.apiError
            error.retryable = nil
            return error
        }
        if case .storage = self {
            return CoreError(.internal, "the download could not be written to disk").error
        }
        var details: [String: API.JSONValue] = ["reason": .string(reason)]
        let message: String
        var retryable = false
        switch self {
        case .blockedAddress, .privateAddress: message = "that address is not allowed"
        case .unreachable:
            message = "the address could not be reached"
            retryable = true
        case .timedOut:
            message = "the download took too long"
            retryable = true
        case .httpStatus(let status):
            message = "the server did not return the file (HTTP \(status))"
            details["status"] = .number(Double(status))
            retryable = status == 408 || status == 429 || status >= 500
        case .tooLarge: message = "the file is larger than the download limit"
        case .notMedia: message = "the address is not an image or video"
        case .tooManyRedirects: message = "the address redirected too many times"
        case .storage, .afterUpgrade: message = ""  // answered above
        }
        return CoreError(
            .fetchFailed, message, details: details, retryable: retryable ? true : nil
        ).error
    }
}

/// Limits for one download; the contract's by default (`API.Limits.urlFetch*`).
public struct FetchLimits: Sendable, Hashable {
    public var maxBytes: Int
    public var timeout: Duration
    public var maxRedirects: Int
    /// How long it may take to look into the bytes once downloaded. What was not looked at by then goes
    /// by how it begins.
    public var probeTimeout: Duration

    public init(
        maxBytes: Int = API.Limits.urlFetchMaxBytes,
        timeout: Duration = .milliseconds(API.Limits.urlFetchTimeoutMs),
        maxRedirects: Int = API.Limits.urlFetchMaxRedirects,
        probeTimeout: Duration = .seconds(10)
    ) {
        self.maxBytes = maxBytes
        self.timeout = timeout
        self.maxRedirects = maxRedirects
        self.probeTimeout = probeTimeout
    }
}

/// Where a transport writes a body: counts every byte as it arrives and refuses past the
/// limit, so a Content-Length is never trusted. Thread-safe.
public final class BodySink: Sendable {
    /// Where the bytes go.
    private enum Store {
        case file(FileHandle)
        case memory(Data)
        /// A page, of which the head is read as it comes and nothing after it.
        case page(PageReader)
        case closed
    }
    let limit: Int
    private struct State {
        var store: Store
        var count = 0
        var overflowed = false
        var writeFailed = false
        var hasEnough = false
    }
    private let state: Mutex<State>

    init(handle: FileHandle, limit: Int) {
        self.limit = limit
        state = Mutex(State(store: .file(handle)))
    }

    /// Keeps the bytes in memory.
    init(limit: Int) {
        self.limit = limit
        state = Mutex(State(store: .memory(Data())))
    }

    /// Reads a page's head out of the bytes. What is a picture after all is kept, up to
    /// `pictureLimit`.
    init(page limit: Int, orPicture pictureLimit: Int) {
        self.limit = max(limit, pictureLimit)
        state = Mutex(State(store: .page(PageReader(limit: limit))))
    }

    /// Appends a chunk; false (and nothing more written) once the body would pass the limit,
    /// a write failed (a full disk) or the reader has what it wants (`hasEnough`).
    @discardableResult
    public func append(_ data: Data) -> Bool {
        state.withLock { s in
            guard !s.overflowed, !s.writeFailed, !s.hasEnough else { return false }
            guard data.count <= limit - s.count else {
                s.overflowed = true
                return false
            }
            switch s.store {
            case .file(let handle):
                do { try handle.write(contentsOf: data) } catch {
                    s.writeFailed = true
                    return false
                }
            case .memory(var bytes):
                s.store = .closed
                bytes.append(data)
                s.store = .memory(bytes)
            case .page(var reader):
                // Taken out while it grows, so that its bytes are not copied with every chunk.
                s.store = .closed
                s.hasEnough = reader.take(data)
                s.store = .page(reader)
            case .closed: return false
            }
            s.count += data.count
            return !s.hasEnough
        }
    }

    /// Whether a body that says it has this much more to come can still be taken. Of a page nobody
    /// reads the end.
    func takes(_ more: Int) -> Bool {
        state.withLock { s in
            if case .page = s.store { return true }
            return more <= limit - s.count
        }
    }

    public var overflowed: Bool { state.withLock { $0.overflowed } }
    /// A write failed: the disk is full or the file is gone. Reported as `storage`.
    public var writeFailed: Bool { state.withLock { $0.writeFailed } }
    /// The rest of the body is not wanted: the exchange ends here, and well.
    public var hasEnough: Bool { state.withLock { $0.hasEnough } }
    var count: Int { state.withLock { $0.count } }

    /// What came, for a sink in memory.
    var bytes: Data {
        state.withLock { if case .memory(let bytes) = $0.store { bytes } else { Data() } }
    }

    /// What came, for a page's.
    var page: PageReader? {
        state.withLock { if case .page(let reader) = $0.store { reader } else { nil } }
    }

    /// Empties the sink (the body of a redirect is not kept).
    func reset() {
        state.withLock { s in
            switch s.store {
            case .file(let handle):
                try? handle.truncate(atOffset: 0)
                try? handle.seek(toOffset: 0)
            case .memory: s.store = .memory(Data())
            case .page(let reader): s.store = .page(PageReader(limit: reader.limit))
            case .closed: break
            }
            s.count = 0
            s.hasEnough = false
        }
    }

    func close() {
        state.withLock { s in
            if case .file(let handle) = s.store { try? handle.close() }
            s.store = .closed
        }
    }
}

/// The head of one HTTP exchange, after its body went to the sink.
public struct FetchExchange: Sendable, Hashable {
    public var status: Int
    /// The Location header of a redirect, as sent.
    public var location: String?
    /// Every address the exchange connected to, as reported by the transport. Empty when it
    /// cannot tell, which a guarded download treats as refused.
    public var connectedAddresses: [IPAddress]
    /// The Content-Type header as sent: of a page, its character set can stand there.
    public var contentType: String?
    /// The body is compressed although nobody asked for it.
    public var isEncoded: Bool

    public init(
        status: Int, location: String? = nil, connectedAddresses: [IPAddress],
        contentType: String? = nil, isEncoded: Bool = false
    ) {
        self.status = status
        self.location = location
        self.connectedAddresses = connectedAddresses
        self.contentType = contentType
        self.isEncoded = isEncoded
    }
}

/// What a request is for, which is all that differs between two requests to one address.
public enum FetchPurpose: Sendable, Hashable {
    /// A picture or a video to save.
    case media
    /// The page of a link.
    case page
    /// The still picture such a page offers.
    case picture

    var accept: String {
        switch self {
        case .media: "image/*, video/*;q=0.9, */*;q=0.1"
        case .page: "text/html, application/xhtml+xml;q=0.9, */*;q=0.1"
        // A server that chooses by this sends what a link can carry.
        case .picture: "image/jpeg, image/png, image/webp, image/*;q=0.5"
        }
    }
}

/// One HTTP GET without following redirects. `guarded`: refuse a name that resolves to a
/// refused address before connecting, where the transport can. Throws `FetchFailure`
/// (`.tooLarge` when the sink refused a chunk) or `CancellationError`, promptly on cancel.
public protocol FetchTransport: Sendable {
    func exchange(
        _ url: URL, for purpose: FetchPurpose, guarded: Bool, timeout: Duration, sink: BodySink
    ) async throws -> FetchExchange
}

/// One GET that goes where it is sent on to, by hand, so that each address is checked before it is
/// asked. Every request Squurl makes for a client or a person goes through here.
struct Following: Sendable {
    let transport: any FetchTransport
    let purpose: FetchPurpose
    let guarded: Bool
    let timeout: Duration
    let maxRedirects: Int
    /// A redirect to http is asked for over https as well; else it is refused.
    var securesRedirects = false

    /// The last address and its answer; the body of that one alone is in `sink`.
    func get(_ start: URL, into sink: BodySink) async -> Result<
        (url: URL, exchange: FetchExchange), FetchFailure
    > {
        var url = start
        var redirects = 0
        while true {
            if let refused = Self.refused(url, guarded: guarded) { return .failure(refused) }
            let exchange: FetchExchange
            do {
                exchange = try await transport.exchange(
                    url, for: purpose, guarded: guarded, timeout: timeout, sink: sink)
            } catch let failure as FetchFailure {
                return .failure(failure)
            } catch {
                return .failure(Task.isCancelled ? .timedOut : .unreachable)
            }
            // A response from a refused address is never used, not even its size or Location,
            // and the failure says nothing else about it.
            if guarded {
                if exchange.connectedAddresses.isEmpty { return .failure(.blockedAddress) }
                if exchange.connectedAddresses.contains(where: AddressPolicy.refuses) {
                    return .failure(.privateAddress)
                }
            }
            if sink.writeFailed { return .failure(.storage) }
            if sink.overflowed { return .failure(.tooLarge) }
            if (300...399).contains(exchange.status), let location = exchange.location {
                redirects += 1
                if redirects > maxRedirects { return .failure(.tooManyRedirects) }
                let to = URL(string: location, relativeTo: url)?.absoluteURL
                guard let next = securesRedirects ? to.flatMap(Self.httpsURL) : to,
                    next.scheme?.lowercased() == "https",
                    next.absoluteString.utf8.count <= 4096
                else { return .failure(.blockedAddress) }
                sink.reset()
                url = next
                continue
            }
            guard (200...299).contains(exchange.status) else {
                return .failure(.httpStatus(exchange.status))
            }
            return .success((url, exchange))
        }
    }

    /// The https form of an address: https unchanged, http on its default port as https with
    /// the same host, path and query; nil for anything else.
    static func httpsURL(_ url: URL) -> URL? {
        switch url.scheme?.lowercased() {
        case "https": return url
        case "http":
            guard url.port == nil || url.port == 80,
                var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
            else { return nil }
            parts.scheme = "https"
            parts.port = nil
            return parts.url
        default: return nil
        }
    }

    /// Why a url is refused before any connection, or nil.
    static func refused(_ url: URL, guarded: Bool) -> FetchFailure? {
        guard url.scheme?.lowercased() == "https",
            let host = url.host(percentEncoded: false), !host.isEmpty
        else { return .blockedAddress }
        if url.user(percentEncoded: true) != nil || url.password(percentEncoded: true) != nil {
            return .blockedAddress
        }
        if guarded, AddressPolicy.refuses(host: host) { return .blockedAddress }
        return nil
    }
}

/// Runs `work`, or answers timed out once `limit` has passed (and cancels the work).
func withDeadline<T: Sendable>(
    _ limit: Duration, _ work: @escaping @Sendable () async -> Result<T, FetchFailure>
) async -> Result<T, FetchFailure> {
    await withTaskGroup(of: Result<T, FetchFailure>?.self) { group in
        group.addTask { await work() }
        group.addTask {
            do { try await Task.sleep(for: limit) } catch { return nil }
            return .failure(.timedOut)
        }
        var outcome: Result<T, FetchFailure> = .failure(.timedOut)
        for await result in group {
            if let result {
                outcome = result
                break
            }
        }
        group.cancelAll()
        return outcome
    }
}

/// A url downloaded to a private temporary file and recognised as media.
struct FetchedMedia: Sendable, Hashable {
    var file: URL
    var mime: String
    var finalURL: URL
}

/// Downloads `expect: media` url inputs: address rules, https only, redirects, limits,
/// deadline, the type from the bytes. At most `concurrency` downloads run at once across every
/// session, and at most `perSession` for any one session, so a session with many slow
/// downloads waits behind its own and never holds every slot; later ones wait their turn
/// (first come, first served), and each one's deadline starts when it begins.
public final class MediaFetcher: Sendable {
    let transport: any FetchTransport
    let limits: FetchLimits
    let slots: FetchSlots
    let perSession: Int
    private let sessionSlots = Mutex<[UUID: FetchSlots]>([:])

    public init(
        transport: any FetchTransport = NetworkTransport(), limits: FetchLimits = FetchLimits(),
        concurrency: Int = 4, perSession: Int = 2
    ) {
        self.transport = transport
        self.limits = limits
        slots = FetchSlots(limit: max(1, concurrency))
        self.perSession = max(1, perSession)
    }

    /// Forgets a session's slots once it is closed.
    func forget(session: UUID) { _ = sessionSlots.withLock { $0.removeValue(forKey: session) } }

    func slots(for session: UUID) -> FetchSlots {
        sessionSlots.withLock { all in
            if let existing = all[session] { return existing }
            let new = FetchSlots(limit: perSession)
            all[session] = new
            return new
        }
    }

    /// Downloads into a new file in `directory` (0700). On failure or cancel nothing is left
    /// behind; on success the caller removes the file. `session` bounds one client's share.
    func fetch(_ address: String, guarded: Bool, into directory: URL, session: UUID? = nil)
        async -> Result<FetchedMedia, FetchFailure>
    {
        let own = session.map(slots(for:))
        if let own {
            guard await own.acquire() else { return .failure(.timedOut) }
        }
        var result: Result<FetchedMedia, FetchFailure> = .failure(.timedOut)
        if await slots.acquire() {
            result = await fetchHoldingSlot(address, guarded: guarded, into: directory)
            await slots.release()
        }
        if let own { await own.release() }
        return result
    }

    private func fetchHoldingSlot(_ address: String, guarded: Bool, into directory: URL) async
        -> Result<FetchedMedia, FetchFailure>
    {
        let file: URL
        let handle: FileHandle
        do { (file, handle) = try Self.createPrivateFile(in: directory) } catch {
            return .failure(.storage)
        }
        let sink = BodySink(handle: handle, limit: limits.maxBytes)
        let downloaded = await withDeadline(limits.timeout) {
            await self.download(address, guarded: guarded, sink: sink)
        }
        sink.close()
        var result: Result<FetchedMedia, FetchFailure>
        switch downloaded {
        case .success(let finalURL):
            result = await recognise(file, finalURL: finalURL)
        case .failure(let failure):
            result = .failure(failure)
        }
        if case .success(let media) = result, Task.isCancelled {
            try? FileManager.default.removeItem(at: media.file)
            result = .failure(.timedOut)
        }
        if case .failure = result { try? FileManager.default.removeItem(at: file) }
        return result
    }

    /// Follows redirects by hand so each hop is checked; the body of the last goes to `sink`.
    /// Plain http is never requested: an http address on the default port is fetched over
    /// https (any failure then is not retryable), any other http address is refused, and so is
    /// a redirect to http.
    func download(_ address: String, guarded: Bool, sink: BodySink) async -> Result<
        URL, FetchFailure
    > {
        guard let given = URL(string: address) else { return .failure(.blockedAddress) }
        let upgraded = given.scheme?.lowercased() == "http"
        guard let url = Following.httpsURL(given) else {
            return .failure(upgraded ? .afterUpgrade(.blockedAddress) : .blockedAddress)
        }
        let following = Following(
            transport: transport, purpose: .media, guarded: guarded, timeout: limits.timeout,
            maxRedirects: limits.maxRedirects)
        let result = await following.get(url, into: sink).map(\.url)
        if upgraded, case .failure(let failure) = result { return .failure(.afterUpgrade(failure)) }
        return result
    }

    // MARK: Recognising the bytes

    /// Image types the core ingests, by ImageIO type identifier.
    static let imageTypes: Set<String> = [
        "public.jpeg", "public.png", "com.compuserve.gif", "org.webmproject.webp", "public.heic",
        "public.heif", "public.avif", "public.tiff", "com.microsoft.bmp",
    ]

    /// Image or video from the bytes alone; the file is renamed to the type's extension (the
    /// video probe needs one) and probed as ingest would. One that is all there and begins as an image
    /// or a video is taken when this Mac had no time to look further: it is judged once it is in the
    /// library, as a file is that was dropped there.
    func recognise(_ file: URL, finalURL: URL) async -> Result<FetchedMedia, FetchFailure> {
        guard let (mime, ext) = Self.sniff(file) else { return .failure(.notMedia) }
        let named = file.appendingPathExtension(ext)
        do { try FileManager.default.moveItem(at: file, to: named) } catch {
            return .failure(.storage)
        }
        let isMedia: Bool
        do {
            // Somebody waits for the answer.
            let found = try await MediaProbe.probe(
                named, limit: limits.probeTimeout, qos: .userInitiated)
            isMedia = found.mediaClass != .other
        } catch let error as IngestError {
            isMedia = error.hadNoTime
        } catch {
            isMedia = false
        }
        guard isMedia else {
            try? FileManager.default.removeItem(at: named)
            return .failure(Task.isCancelled ? .timedOut : .notMedia)
        }
        return .success(FetchedMedia(file: named, mime: mime, finalURL: finalURL))
    }

    /// The MIME type and extension the bytes show, for the image and video types ingest
    /// handles. ImageIO reads the image signature; video is an ISO media file (`ftyp`).
    static func sniff(_ file: URL) -> (mime: String, ext: String)? {
        if let (_, type) = MediaProbe.imageSource(file) {
            guard imageTypes.contains(type), let ut = UTType(type),
                let mime = ut.preferredMIMEType, let ext = ut.preferredFilenameExtension
            else { return nil }
            return (mime, ext)
        }
        guard let handle = try? FileHandle(forReadingFrom: file) else { return nil }
        defer { try? handle.close() }
        guard let head = try? handle.read(upToCount: 12), head.count == 12,
            head[4...7].elementsEqual("ftyp".utf8)
        else { return nil }
        if head[8...11].elementsEqual("qt  ".utf8) { return ("video/quicktime", "mov") }
        return ("video/mp4", "mp4")
    }

    /// A new file only this user can read, opened without following links, in a folder that
    /// must be a real directory of this user's with mode 0700 (a link there is refused). The folder
    /// is made, and the one it lies in, but not what those are in: a library that was moved while it
    /// is open would get the shell of a second one at its old place.
    static func createPrivateFile(in directory: URL) throws -> (URL, FileHandle) {
        for folder in [directory.deletingLastPathComponent(), directory] {
            guard mkdir(folder.path(percentEncoded: false), 0o700) == 0 || errno == EEXIST else {
                throw CocoaError(.fileNoSuchFile)
            }
        }
        var info = stat()
        guard lstat(directory.path, &info) == 0, info.st_mode & S_IFMT == S_IFDIR,
            info.st_uid == getuid()
        else { throw CocoaError(.fileWriteUnknown) }
        if info.st_mode & 0o777 != 0o700 {
            guard chmod(directory.path, 0o700) == 0 else {
                throw CocoaError(.fileWriteNoPermission)
            }
        }
        // The name is ours, never the server's.
        let file = directory.appending(path: "fetch-\(UUID().uuidString)")
        let fd = open(file.path, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw CocoaError(.fileWriteUnknown) }
        return (file, FileHandle(fileDescriptor: fd, closeOnDealloc: true))
    }
}

/// A counting semaphore for downloads, first come first served. A waiter that is cancelled
/// leaves the queue and gets false.
actor FetchSlots {
    let limit: Int
    private var used = 0
    private var waiters: [(id: UUID, continuation: CheckedContinuation<Bool, Never>)] = []

    init(limit: Int) { self.limit = limit }

    func acquire() async -> Bool {
        if Task.isCancelled { return false }
        if used < limit {
            used += 1
            return true
        }
        let id = UUID()
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                // Checked here, on the actor: a cancel that came first is seen now.
                if Task.isCancelled {
                    continuation.resume(returning: false)
                } else {
                    waiters.append((id, continuation))
                }
            }
        } onCancel: {
            Task { await self.cancel(id) }
        }
    }

    func release() {
        if waiters.isEmpty {
            used -= 1
        } else {
            waiters.removeFirst().continuation.resume(returning: true)
        }
    }

    private func cancel(_ id: UUID) {
        guard let index = waiters.firstIndex(where: { $0.id == id }) else { return }
        waiters.remove(at: index).continuation.resume(returning: false)
    }

    /// Downloads running and waiting, for tests.
    var load: (running: Int, waiting: Int) { (used, waiters.count) }
}
