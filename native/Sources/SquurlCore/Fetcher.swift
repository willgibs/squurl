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
    case unreachable
    case timedOut
    case httpStatus(Int)
    case tooLarge
    case notMedia
    case tooManyRedirects

    public var reason: String {
        switch self {
        case .blockedAddress: "blocked_address"
        case .unreachable: "unreachable"
        case .timedOut: "timed_out"
        case .httpStatus: "http_status"
        case .tooLarge: "too_large"
        case .notMedia: "not_media"
        case .tooManyRedirects: "too_many_redirects"
        }
    }

    /// The outcome's error. It never carries a response body, a header or an address.
    var apiError: API.ApiError {
        var details: [String: API.JSONValue] = ["reason": .string(reason)]
        let message: String
        var retryable = false
        switch self {
        case .blockedAddress: message = "that address is not allowed"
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
    /// How long the bytes may take to be recognised once downloaded.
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
    let limit: Int
    private let state: Mutex<(handle: FileHandle?, count: Int, overflowed: Bool)>

    init(handle: FileHandle, limit: Int) {
        self.limit = limit
        state = Mutex((handle, 0, false))
    }

    /// Appends a chunk; false (and nothing written) once the body would pass the limit.
    @discardableResult
    public func append(_ data: Data) -> Bool {
        state.withLock { s in
            guard !s.overflowed, let handle = s.handle else { return false }
            guard data.count <= limit - s.count else {
                s.overflowed = true
                return false
            }
            do { try handle.write(contentsOf: data) } catch {
                s.overflowed = true
                return false
            }
            s.count += data.count
            return true
        }
    }

    public var overflowed: Bool { state.withLock { $0.overflowed } }
    var count: Int { state.withLock { $0.count } }

    /// Empties the file (the body of a redirect is not kept).
    func reset() {
        state.withLock { s in
            try? s.handle?.truncate(atOffset: 0)
            try? s.handle?.seek(toOffset: 0)
            s.count = 0
        }
    }

    func close() {
        state.withLock { s in
            try? s.handle?.close()
            s.handle = nil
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

    public init(status: Int, location: String? = nil, connectedAddresses: [IPAddress]) {
        self.status = status
        self.location = location
        self.connectedAddresses = connectedAddresses
    }
}

/// One HTTP GET without following redirects. `guarded`: refuse a name that resolves to a
/// refused address before connecting, where the transport can. Throws `FetchFailure`
/// (`.tooLarge` when the sink refused a chunk) or `CancellationError`, promptly on cancel.
public protocol FetchTransport: Sendable {
    func exchange(_ url: URL, guarded: Bool, timeout: Duration, sink: BodySink) async throws
        -> FetchExchange
}

/// A url downloaded to a private temporary file and recognised as media.
struct FetchedMedia: Sendable, Hashable {
    var file: URL
    var mime: String
    var finalURL: URL
}

/// Downloads `expect: media` url inputs: address rules, redirects, limits, deadline, the
/// type from the bytes. At most `concurrency` downloads run at once across every session;
/// later ones wait their turn (first come, first served), and each one's deadline starts
/// when it begins.
public final class MediaFetcher: Sendable {
    let transport: any FetchTransport
    let limits: FetchLimits
    let slots: FetchSlots

    public init(
        transport: any FetchTransport = URLSessionTransport(), limits: FetchLimits = FetchLimits(),
        concurrency: Int = 4
    ) {
        self.transport = transport
        self.limits = limits
        slots = FetchSlots(limit: max(1, concurrency))
    }

    /// Downloads into a new file in `directory` (created 0700). On failure or cancel nothing
    /// is left behind; on success the caller removes the file.
    func fetch(_ address: String, guarded: Bool, into directory: URL) async -> Result<
        FetchedMedia, FetchFailure
    > {
        guard await slots.acquire() else { return .failure(.timedOut) }
        let result = await fetchHoldingSlot(address, guarded: guarded, into: directory)
        await slots.release()
        return result
    }

    private func fetchHoldingSlot(_ address: String, guarded: Bool, into directory: URL) async
        -> Result<FetchedMedia, FetchFailure>
    {
        let file: URL
        let handle: FileHandle
        do { (file, handle) = try Self.createPrivateFile(in: directory) } catch {
            return .failure(.unreachable)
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
    func download(_ address: String, guarded: Bool, sink: BodySink) async -> Result<
        URL, FetchFailure
    > {
        guard var url = URL(string: address) else { return .failure(.blockedAddress) }
        var redirects = 0
        while true {
            if let refused = Self.refused(url, guarded: guarded) { return .failure(refused) }
            let exchange: FetchExchange
            do {
                exchange = try await transport.exchange(
                    url, guarded: guarded, timeout: limits.timeout, sink: sink)
            } catch let failure as FetchFailure {
                return .failure(failure)
            } catch {
                return .failure(Task.isCancelled ? .timedOut : .unreachable)
            }
            if sink.overflowed { return .failure(.tooLarge) }
            // A response from a refused address is never used, not even its Location.
            if guarded,
                exchange.connectedAddresses.isEmpty
                    || exchange.connectedAddresses.contains(where: AddressPolicy.refuses)
            {
                return .failure(.blockedAddress)
            }
            if (300...399).contains(exchange.status), let location = exchange.location {
                redirects += 1
                if redirects > limits.maxRedirects { return .failure(.tooManyRedirects) }
                guard let next = URL(string: location, relativeTo: url)?.absoluteURL,
                    let scheme = next.scheme?.lowercased(), scheme == "http" || scheme == "https",
                    !(url.scheme?.lowercased() == "https" && scheme == "http"),
                    next.absoluteString.utf8.count <= 4096
                else { return .failure(.blockedAddress) }
                sink.reset()
                url = next
                continue
            }
            guard (200...299).contains(exchange.status) else {
                return .failure(.httpStatus(exchange.status))
            }
            return .success(url)
        }
    }

    /// Why a url is refused before any connection, or nil.
    static func refused(_ url: URL, guarded: Bool) -> FetchFailure? {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
            let host = url.host(percentEncoded: false), !host.isEmpty
        else { return .blockedAddress }
        if url.user(percentEncoded: true) != nil || url.password(percentEncoded: true) != nil {
            return .blockedAddress
        }
        if guarded, AddressPolicy.refuses(host: host) { return .blockedAddress }
        return nil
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

    // MARK: Recognising the bytes

    /// Image types the core ingests, by ImageIO type identifier.
    static let imageTypes: Set<String> = [
        "public.jpeg", "public.png", "com.compuserve.gif", "org.webmproject.webp", "public.heic",
        "public.heif", "public.avif", "public.tiff", "com.microsoft.bmp",
    ]

    /// Image or video from the bytes alone; the file is renamed to the type's extension (the
    /// video probe needs one) and probed as ingest would.
    func recognise(_ file: URL, finalURL: URL) async -> Result<FetchedMedia, FetchFailure> {
        guard let (mime, ext) = Self.sniff(file) else { return .failure(.notMedia) }
        let named = file.appendingPathExtension(ext)
        do { try FileManager.default.moveItem(at: file, to: named) } catch {
            return .failure(.notMedia)
        }
        let probe = try? await MediaProbe.probe(named, limit: limits.probeTimeout)
        switch probe?.mediaClass {
        case .image?, .video?:
            return .success(FetchedMedia(file: named, mime: mime, finalURL: finalURL))
        default:
            try? FileManager.default.removeItem(at: named)
            return .failure(.notMedia)
        }
    }

    /// The MIME type and extension the bytes show, for the image and video types ingest
    /// handles. ImageIO reads the image signature; video is an ISO media file (`ftyp`).
    static func sniff(_ file: URL) -> (mime: String, ext: String)? {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        if let source = CGImageSourceCreateWithURL(file as CFURL, options),
            let type = CGImageSourceGetType(source) as String?
        {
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

    /// A new file only this user can read, opened without following links.
    static func createPrivateFile(in directory: URL) throws -> (URL, FileHandle) {
        try FileManager.default.createDirectory(
            at: directory, withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700])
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
