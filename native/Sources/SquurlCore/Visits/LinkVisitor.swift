import Foundation
import SquurlModels
import Synchronization

/// Limits for one visit; the contract's by default (`API.Limits.visit*`).
public struct VisitLimits: Sendable, Hashable {
    public var pageBytes: Int
    public var pictureBytes: Int
    /// For the page and the picture together, redirects included.
    public var timeout: Duration
    public var maxRedirects: Int
    public var atOnce: Int
    /// How long a host that says it is asked too much is left alone.
    public var rest: Duration

    public init(
        pageBytes: Int = API.Limits.visitPageMaxBytes,
        pictureBytes: Int = API.Limits.visitPictureMaxBytes,
        timeout: Duration = .milliseconds(API.Limits.visitTimeoutMs),
        maxRedirects: Int = API.Limits.urlFetchMaxRedirects,
        atOnce: Int = API.Limits.visitsAtOnce, rest: Duration = .seconds(60)
    ) {
        self.pageBytes = pageBytes
        self.pictureBytes = pictureBytes
        self.timeout = timeout
        self.maxRedirects = maxRedirects
        self.atOnce = atOnce
        self.rest = rest
    }
}

/// What a visit to the page of a link brought.
enum Visited: Sendable, Hashable {
    enum Picture: Sendable, Hashable {
        case none
        case bytes(Data)
        case failed(FetchFailure)
    }
    case page(title: String?, picture: Picture)
    case failed(FetchFailure)
}

/// Visits the page of a link, for the picture and the title it offers: at most two GETs, the page
/// and the one picture its head names. Only ever for a person who asked (`Core.fetchPicture`).
///
/// A link can have come from anybody, an agent or an import, so the rule against addresses on this
/// Mac and its network holds here for the app too, and for the picture as for the page.
public final class LinkVisitor: Sendable {
    let transport: any FetchTransport
    let limits: VisitLimits
    let places: VisitPlaces

    public init(transport: any FetchTransport, limits: VisitLimits = VisitLimits()) {
        let places = VisitPlaces(limit: max(1, limits.atOnce), rest: limits.rest)
        self.transport = LeavingAlone(base: transport, places: places)
        self.limits = limits
        self.places = places
    }

    /// The host a visit takes a place at, as `VisitPlaces` counts them; nil for no address.
    static func host(of address: String) -> String? {
        guard var host = URL(string: address)?.host(percentEncoded: false)?.lowercased() else {
            return nil
        }
        while host.hasSuffix(".") { host.removeLast() }
        return host
    }

    /// The visit itself, for a caller that holds a place at the host.
    func visit(_ address: String) async -> Visited {
        guard let given = URL(string: address), let start = Following.httpsURL(given) else {
            return .failed(.afterUpgrade(.blockedAddress))
        }
        let clock = ContinuousClock()
        let deadline = clock.now + limits.timeout
        // What is a picture after all may be as large as one.
        let sink = BodySink(page: limits.pageBytes, orPicture: limits.pictureBytes)
        let answer = await get(start, for: .page, into: sink, until: deadline)
        let (final, page): (URL, FetchExchange)
        switch answer {
        case .success(let got): (final, page) = got
        case .failure(let failure):
            return .failed(given == start ? failure : .afterUpgrade(failure))
        }
        guard let read = sink.page else { return .failed(.unreachable) }
        if read.isPicture { return .page(title: nil, picture: .bytes(read.bytes)) }
        // Nobody asked for a compressed page, and nothing here opens one.
        if page.isEncoded { return .failed(.notMedia) }
        let offer = read.offer(contentType: page.contentType)
        let title = Self.isElsewhere(from: start, final) ? nil : offer.title
        guard
            let named = offer.picture.flatMap({ URL(string: $0, relativeTo: final)?.absoluteURL }),
            ["http", "https"].contains(named.scheme?.lowercased())
        else { return .page(title: title, picture: .none) }
        guard let at = Following.httpsURL(named) else {
            return .page(title: title, picture: .failed(.afterUpgrade(.blockedAddress)))
        }
        let bytes = BodySink(limit: limits.pictureBytes)
        switch await get(at, for: .picture, into: bytes, until: deadline) {
        case .success: return .page(title: title, picture: .bytes(bytes.bytes))
        case .failure(let failure):
            return .page(
                title: title, picture: .failed(at == named ? failure : .afterUpgrade(failure)))
        }
    }

    private func get(
        _ url: URL, for purpose: FetchPurpose, into sink: BodySink,
        until deadline: ContinuousClock.Instant
    ) async -> Result<(URL, FetchExchange), FetchFailure> {
        let left = ContinuousClock.now.duration(to: deadline)
        guard left > .zero else { return .failure(.timedOut) }
        let following = Following(
            transport: transport, purpose: purpose, guarded: true, timeout: left,
            maxRedirects: limits.maxRedirects, securesRedirects: true)
        return await withDeadline(left) {
            await following.get(url, into: sink).map { ($0.url, $0.exchange) }
        }
    }

    /// Whether a visit that was sent on ended at another site, or at a form to sign in: what such a
    /// page is called is no title for the link.
    static func isElsewhere(from start: URL, _ final: URL) -> Bool {
        func site(_ url: URL) -> String? {
            let host = host(of: url.absoluteString)
            return host.map { $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0 }
        }
        if site(start) != site(final) { return true }
        if start.path() == final.path() { return false }
        return final.pathComponents.contains { part in
            let name = part.lowercased().prefix { $0 != "." }.filter { $0 != "-" && $0 != "_" }
            return ["login", "signin", "sso"].contains(name)
        }
    }
}

/// Asks nothing of a host that has said that it is asked too much, whichever way a visit comes to it:
/// as the link, sent on from another, or for a picture.
private struct LeavingAlone: FetchTransport {
    let base: any FetchTransport
    let places: VisitPlaces

    func exchange(
        _ url: URL, for purpose: FetchPurpose, guarded: Bool, timeout: Duration, sink: BodySink
    ) async throws -> FetchExchange {
        let host = LinkVisitor.host(of: url.absoluteString) ?? ""
        if let status = await places.rests(host) { throw FetchFailure.httpStatus(status) }
        // The last moment at which a stop can keep it from being asked.
        try Task.checkCancellation()
        let exchange = try await base.exchange(
            url, for: purpose, guarded: guarded, timeout: timeout, sink: sink)
        if exchange.status == 429 || exchange.status == 503 {
            await places.leaveAlone(host, status: exchange.status)
        }
        return exchange
    }
}

/// Who may visit now: so many at once, one at a time to a host, first come, first served among those
/// whose host is free. A waiter that is cancelled leaves the line.
actor VisitPlaces {
    enum Turn: Sendable, Hashable {
        case yours
        /// The host has said that it is asked too much, with this status, and is left alone.
        case rests(Int)
        case cancelled
    }
    let limit: Int
    let rest: Duration
    private var busy: Set<String> = []
    private var waiters:
        [(id: UUID, host: String, continuation: CheckedContinuation<Turn, Never>)] = []
    private var resting: [String: (status: Int, until: ContinuousClock.Instant)] = [:]

    init(limit: Int, rest: Duration) {
        self.limit = limit
        self.rest = rest
    }

    func take(_ host: String) async -> Turn {
        if Task.isCancelled { return .cancelled }
        if let status = rests(host) { return .rests(status) }
        if busy.count < limit, !busy.contains(host) {
            busy.insert(host)
            return .yours
        }
        let id = UUID()
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                // Checked here, on the actor: a cancel that came first is seen now.
                if Task.isCancelled {
                    continuation.resume(returning: .cancelled)
                } else {
                    waiters.append((id, host, continuation))
                }
            }
        } onCancel: {
            Task { await self.leave(id) }
        }
    }

    /// Leaves a host alone for a while that has said, with this status, that it is asked too much.
    func leaveAlone(_ host: String, status: Int) {
        resting[host] = (status, ContinuousClock.now + rest)
        let its = waiters.filter { $0.host == host }
        waiters.removeAll { $0.host == host }
        for waiter in its { waiter.continuation.resume(returning: .rests(status)) }
    }

    /// Gives the place back.
    func give(back host: String) {
        busy.remove(host)
        while busy.count < limit, let next = waiters.firstIndex(where: { !busy.contains($0.host) })
        {
            let waiter = waiters.remove(at: next)
            busy.insert(waiter.host)
            waiter.continuation.resume(returning: .yours)
        }
    }

    /// What a host that is left alone now has answered.
    func rests(_ host: String) -> Int? {
        let now = ContinuousClock.now
        resting = resting.filter { $0.value.until > now }
        return resting[host]?.status
    }

    private func leave(_ id: UUID) {
        guard let index = waiters.firstIndex(where: { $0.id == id }) else { return }
        waiters.remove(at: index).continuation.resume(returning: .cancelled)
    }

    /// Visits running and waiting, for tests.
    var load: (running: Int, waiting: Int) { (busy.count, waiters.count) }
}

/// Goes up when a visit is stopped. What the visit brought is written only while it is down.
final class StopSign: Sendable {
    private let up = Mutex(false)
    var isUp: Bool { up.withLock { $0 } }
    fileprivate func put() { up.withLock { $0 = true } }
}

/// The visits asked for and not answered yet, by the session and the batch they were asked in, so
/// that a person, the end of a session and the end of the core can stop them.
final class Visits: Sendable {
    typealias Outcome = Result<Core.VisitTurn<Core.Visit>, any Error>
    private struct Running: Sendable {
        let task: Task<Outcome, Never>
        let sign: StopSign
        func stop() {
            sign.put()
            task.cancel()
        }
    }
    private struct State {
        var running: [UUID: [BatchID: [UUID: Running]]] = [:]
        var closed: Set<UUID> = []
        var stopped = false
    }
    private let state = Mutex(State())

    /// Runs `work` as a visit of that batch, and then `keep` with what came; nil when it never began.
    /// It can be stopped until `keep` has ended: the task of `work` is cancelled, and the sign goes up
    /// that `keep` was given.
    func run<Kept: Sendable>(
        session: UUID, batch: BatchID, _ work: @escaping @Sendable () async -> Outcome,
        keep: (Outcome, StopSign) async throws -> Kept
    ) async throws -> Kept? {
        let (id, sign) = (UUID(), StopSign())
        // Asked, begun and entered under the one lock that stopping takes, so that none is missed.
        let task = state.withLock { s -> Task<Outcome, Never>? in
            guard !s.stopped, !s.closed.contains(session) else { return nil }
            let task = Task { await work() }
            s.running[session, default: [:]][batch, default: [:]][id] = Running(
                task: task, sign: sign)
            return task
        }
        guard let task else { return nil }
        defer {
            state.withLock { s in
                s.running[session]?[batch]?[id] = nil
                if s.running[session]?[batch]?.isEmpty == true { s.running[session]?[batch] = nil }
                if s.running[session]?.isEmpty == true { s.running[session] = nil }
            }
        }
        let outcome = await withTaskCancellationHandler {
            await task.value
        } onCancel: {
            sign.put()
            task.cancel()
        }
        return try await keep(outcome, sign)
    }

    /// Stops the visits of a batch; answers how many there were.
    func stop(session: UUID, batch: BatchID) -> Int {
        let its = state.withLock { s in
            s.running[session]?.removeValue(forKey: batch).map { Array($0.values) } ?? []
        }
        for one in its { one.stop() }
        return its.count
    }

    /// Stops a closed session's; it begins no more.
    func close(session: UUID) {
        let its = state.withLock { s in
            s.closed.insert(session)
            return s.running.removeValue(forKey: session)?.values.flatMap(\.values) ?? []
        }
        for one in its { one.stop() }
    }

    /// Stops all of them, for good.
    func stopAll() {
        let all = state.withLock { s in
            s.stopped = true
            defer { s.running.removeAll() }
            return s.running.values.flatMap { $0.values.flatMap(\.values) }
        }
        for one in all { one.stop() }
    }

    /// How many are running or waiting, for tests.
    var count: Int {
        state.withLock {
            $0.running.values.reduce(0) { $0 + $1.values.reduce(0) { $0 + $1.count } }
        }
    }
}
