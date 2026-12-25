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
        let (core, store) = (call.core, call.store)
        let target: LinkTarget?
        do { target = try await store.link(params.id) } catch StoreError.notFound {
            throw CoreError.notFound("item", params.id.rawValue)
        }
        guard let link = target else {
            throw CoreError(
                .invalid, "this item is not a link", details: ["reason": .string("not_a_link")])
        }
        func without(_ picture: API.FetchedPicture, _ error: API.ApiError? = nil)
            -> API.ItemsFetchPictureResult
        {
            API.ItemsFetchPictureResult(
                picture: picture, titled: false, error: error, activityId: nil)
        }
        if link.hasPicture { return without(.kept) }
        let turn = try await core.visit(
            link, session: call.session.token, batch: call.batch
        ) { visited -> API.ItemsFetchPictureResult in
            switch visited {
            case .failed(let failure): return without(.failed, failure.apiError)
            case .page(let title, let picture):
                return try await keep(call, link, title: title, picture)
            }
        }
        switch turn {
        case .kept: return without(.kept)
        case .stopped: return without(.stopped)
        case .rests(let status): return without(.failed, FetchFailure.httpStatus(status).apiError)
        case .visited(let result): return result
        }
    }

    /// Gives the link what its page brought, in one change.
    private static func keep(
        _ call: Call, _ link: LinkTarget, title: String?, _ brought: Visited.Picture
    ) async throws -> API.ItemsFetchPictureResult {
        var error: API.ApiError?
        var picture: NewLinkPicture?
        switch brought {
        case .none: break
        case .failed(let failure): error = failure.apiError
        case .bytes(let bytes):
            switch await call.core.ingest.offeredPicture(bytes) {
            case .unreadable: error = FetchFailure.notMedia.apiError
            case .failed: error = FetchFailure.timedOut.apiError
            case let known: picture = known
            }
        }
        let given: GivenPicture
        do {
            given = try await call.store.give(
                link.id, picture: picture, title: title, context: call.context)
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
        /// It has got a picture while it waited.
        case kept
        case stopped
        /// Its host asked to be left alone, with this status.
        case rests(Int)
        case visited(Kept)
    }

    /// Visits a link's page when it is its host's turn. `keep` is given what came while the host's place
    /// is still held, so that a second visit to the same link sees what the first one brought.
    func visit<Kept: Sendable>(
        _ link: LinkTarget, session: UUID, batch: BatchID,
        keep: (Visited) async throws -> Kept
    ) async throws -> VisitTurn<Kept> {
        let (visitor, store, places) = (visitor, store, visitor.places)
        let host = LinkVisitor.host(of: link.url) ?? ""
        let turn = await visits.run(session: session, batch: batch) { () -> VisitTurn<Visited> in
            switch await places.take(host) {
            case .cancelled: return .stopped
            case .rests(let status): return .rests(status)
            case .yours: break
            }
            // While it waited the link may have got one, from the browser or by being asked twice.
            let now = try? await store.link(link.id)
            if let now, !now.hasPicture, !Task.isCancelled {
                let visited = await visitor.visit(link.url)
                if !Task.isCancelled { return .visited(visited) }
            }
            await places.give(back: host)
            return .stopped
        }
        switch turn {
        case .visited(let visited)?:
            var status: Int?
            if case .failed(let failure) = visited { status = failure.status }
            do {
                let kept = try await keep(visited)
                await places.give(back: host, status: status)
                return .visited(kept)
            } catch {
                await places.give(back: host, status: status)
                throw error
            }
        case .rests(let status)?: return .rests(status)
        case .kept?, .stopped?, nil:
            return try await store.link(link.id)?.hasPicture == true ? .kept : .stopped
        }
    }
}
