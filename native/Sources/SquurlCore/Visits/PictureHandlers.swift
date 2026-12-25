import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore

/// The commands that visit the page of a link for its picture (packages/api/README.md, "The picture
/// of a link").
enum PictureHandlers {
    /// Squurl visits a page only when the person asks, and only the app is the person's hand: an
    /// agent, the command line and the extension are refused whatever their scopes.
    private static func onlyTheApp(_ call: Call) throws {
        guard call.caller.kind == .app else {
            throw CoreError.scopeDenied(
                "only the app visits the page of a link", reason: "app_only")
        }
    }

    static func fetch(_ call: Call, _ params: API.ItemsFetchPictureParams) async throws
        -> API.ItemsFetchPictureResult
    {
        try onlyTheApp(call)
        func without(_ picture: API.FetchedPicture, _ error: API.ApiError? = nil)
            -> API.ItemsFetchPictureResult
        {
            API.ItemsFetchPictureResult(
                picture: picture, titled: false, error: error, activityId: nil)
        }
        let turn: Core.VisitTurn<API.ItemsFetchPictureResult>
        do {
            turn = try await call.core.visit(
                params.id, session: call.session.token, batch: call.batch
            ) { visit, sign -> API.ItemsFetchPictureResult in
                switch visit.brought {
                case .failed(let failure):
                    return without(.failed, told(failure, visit.link))
                case .page(let title, let picture):
                    return try await keep(call, visit, title: title, picture, unless: sign)
                }
            }
        } catch StoreError.notFound {
            throw CoreError.notFound("item", params.id.rawValue)
        }
        switch turn {
        case .kept: return without(.kept)
        case .stopped: return without(.stopped)
        case .rests(let status): return without(.failed, FetchFailure.httpStatus(status).apiError)
        case .visited(let result): return result
        }
    }

    /// A visit's failure, which says of a refused address what kind it is: `local`, the link's own
    /// address is one on this Mac or its network, or `private`, the network answered the name of its
    /// site, or of one it redirects to, with one.
    /// Only the person's own app hears this (`onlyTheApp`).
    static func told(_ failure: FetchFailure, _ link: LinkTarget) -> API.ApiError {
        var error = failure.apiError
        var kind: String?
        switch failure {
        case .privateAddress, .afterUpgrade(.privateAddress): kind = "private"
        case .blockedAddress, .afterUpgrade(.blockedAddress):
            if let host = LinkVisitor.host(of: link.url), AddressPolicy.refuses(host: host) {
                kind = "local"
            }
        default: break
        }
        if let kind { error.details?["address"] = .string(kind) }
        return error
    }

    /// Gives the link what its page brought, in one change, unless the visit was stopped by then.
    private static func keep(
        _ call: Call, _ visit: Core.Visit, title: String?, _ brought: Visited.Picture,
        unless sign: StopSign
    ) async throws -> API.ItemsFetchPictureResult {
        let link = visit.link
        var error: API.ApiError?
        var picture: NewLinkPicture?
        switch brought {
        case .none: break
        case .failed(let failure): error = failure.apiError
        case .bytes:
            switch visit.picture {
            case .unreadable?: error = FetchFailure.notMedia.apiError
            case .failed?, nil: error = FetchFailure.timedOut.apiError
            case let known?: picture = known
            }
        }
        let given: GivenPicture
        do {
            given = try await call.store.give(
                link.id, picture: picture, title: title, isStopped: { sign.isUp },
                context: call.context)
        } catch StoreError.notFound {
            // Deleted forever while its page was read.
            throw CoreError.notFound("item", link.id.rawValue)
        }
        call.wrote(given.activity)
        let became: API.FetchedPicture
        switch given.picture {
        case .added:
            became = .added
            await call.core.queueIngest([link.id], by: call.session.asker)
        case .kept: became = .kept
        case .unreadable, .notAllowed, .failed:
            // Read, and not written: a full disk.
            became = .unusable
            error = FetchFailure.storage.apiError
        case nil: became = error == nil ? .none : .unusable
        }
        return API.ItemsFetchPictureResult(
            picture: became, titled: given.titled, error: error, activityId: given.activity)
    }

    static func stop(_ call: Call, _ params: API.ItemsStopPicturesParams) async throws
        -> API.ItemsStopPicturesResult
    {
        try onlyTheApp(call)
        return API.ItemsStopPicturesResult(
            stopped: call.core.visits.stop(session: call.session.token, batch: params.batchId))
    }
}

extension Core {
    enum VisitTurn<Kept: Sendable>: Sendable {
        /// It had a picture, or has got one while it waited.
        case kept
        case stopped
        /// Its host asked to be left alone, with this status.
        case rests(Int)
        case visited(Kept)
    }

    /// A visit that was made: to which link, as it was then, and what it brought.
    struct Visit: Sendable {
        var link: LinkTarget
        /// Where its place is held.
        var host: String
        var brought: Visited
        /// The picture that came, as a link carries it.
        var picture: NewLinkPicture?
    }

    /// Visits a link's page when it is its host's turn. `keep` is given what came while the host's place
    /// is still held, so that a second visit to the same link sees what the first one brought. What was
    /// stopped it does not keep: it throws `StoreError.stopped`.
    func visit<Kept: Sendable>(
        _ id: ItemID, session: UUID, batch: BatchID,
        keep: (Visit, StopSign) async throws -> Kept
    ) async throws -> VisitTurn<Kept> {
        let places = visitor.places
        // Entered before its link is looked up, so that a stop which comes meanwhile finds it.
        let turn = try await visits.run(session: session, batch: batch) { [self] in
            do { return .success(try await visit(id)) } catch {
                return Task.isCancelled ? .success(.stopped) : .failure(error)
            }
        } keep: { outcome, sign -> VisitTurn<Kept> in
            switch try outcome.get() {
            case .visited(let visit):
                do {
                    let kept = try await keep(visit, sign)
                    await places.give(back: visit.host)
                    return .visited(kept)
                } catch {
                    await places.give(back: visit.host)
                    if case StoreError.stopped = error { return .stopped }
                    throw error
                }
            case .rests(let status): return .rests(status)
            case .kept: return .kept
            case .stopped: return .stopped
            }
        }
        return turn ?? .stopped
    }

    /// The part of a visit that a stop cuts off. After `visited` the place at its host is still held.
    private func visit(_ id: ItemID) async throws -> VisitTurn<Visit> {
        func look() async throws -> LinkTarget {
            guard let link = try await store.link(id) else {
                throw CoreError(
                    .invalid, "this item is not a link", details: ["reason": .string("not_a_link")])
            }
            return link
        }
        let asked = try await look()
        if asked.hasPicture { return .kept }
        let (places, host) = (visitor.places, LinkVisitor.host(of: asked.url) ?? "")
        switch await places.take(host) {
        case .cancelled: return .stopped
        case .rests(let status): return .rests(status)
        case .yours: break
        }
        do {
            // While it waited the link may have got one, from the browser or by being asked twice, or
            // a person may have thrown it away.
            let link = try await look()
            let isThrownAway = link.isTrashed && !asked.isTrashed
            if !link.hasPicture, !isThrownAway, !Task.isCancelled {
                let brought = await visitor.visit(link.url)
                var picture: NewLinkPicture?
                if case .page(_, .bytes(let bytes)) = brought, !Task.isCancelled {
                    picture = await ingest.offeredPicture(bytes)
                }
                if !Task.isCancelled {
                    return .visited(
                        Visit(link: link, host: host, brought: brought, picture: picture))
                }
            }
            await places.give(back: host)
            return link.hasPicture ? .kept : .stopped
        } catch {
            await places.give(back: host)
            throw error
        }
    }
}
