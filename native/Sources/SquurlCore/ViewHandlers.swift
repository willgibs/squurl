import Foundation
import SquurlModels
import SquurlStore
import Synchronization

/// What is open and selected in the window, as the window said it. In memory only, and gone with the
/// session that said it.
final class WindowView: Sendable {
    struct Said: Sendable {
        /// The session that said it.
        var by: UUID
        var view: API.ViewSetParams
        /// Which selection this is: a cursor goes on in one, and in no later one.
        var selection: Int
    }

    private struct State {
        var said: Said?
        var selections = 0
        /// Everything selected, in the order it is seen, once somebody asked: a page then goes on
        /// where the last one ended, whatever became of its items meanwhile.
        var listed: (selection: Int, ids: [String])?
    }

    private let state = Mutex(State())

    var said: Said? { state.withLock { $0.said } }

    func set(_ view: API.ViewSetParams, by session: UUID) {
        state.withLock { state in
            if let was = state.said, was.by == session, was.view.boardId == view.boardId,
                was.view.selected == view.selected
            {
                state.said?.view = view
                return
            }
            state.selections += 1
            state.said = Said(by: session, view: view, selection: state.selections)
            state.listed = nil
        }
    }

    func closed(_ session: UUID) {
        state.withLock { state in
            guard state.said?.by == session else { return }
            state.said = nil
            state.listed = nil
        }
    }

    func listed(_ selection: Int) -> [String]? {
        state.withLock { $0.listed?.selection == selection ? $0.listed?.ids : nil }
    }

    /// Keeps the list of a selection while that is the one there is. Of two who asked at once the
    /// first one's stays, so that a page of either goes on in it.
    func keep(_ ids: [String], for selection: Int) -> [String] {
        state.withLock { state in
            if let listed = state.listed, listed.selection == selection { return listed.ids }
            if state.said?.selection == selection { state.listed = (selection, ids) }
            return ids
        }
    }
}

/// The commands of what is selected or open (packages/api/README.md, "What is selected or open").
enum ViewHandlers {
    static func set(_ call: Call, _ params: API.ViewSetParams) async throws -> API.ViewSetResult {
        guard call.caller.kind == .app else {
            throw CoreError.scopeDenied("only the app says what is open", reason: "app_only")
        }
        call.core.view.set(params, by: call.session.token)
        return API.ViewSetResult()
    }

    static func get(_ call: Call, _ params: API.ViewGetParams) async throws -> API.ViewGetResult {
        let boards = call.session.options.boards
        let isOpen = await call.core.hasWindow.withLock { $0 }?() ?? true
        let said = isOpen ? call.core.view.said : nil
        let start = try params.cursor.map { try resolve($0, in: said, call) } ?? 0
        guard let said else {
            return API.ViewGetResult(
                window: false, total: 0, itemIds: [], cursor: nil,
                boardsNotAllowed: boards ? nil : true)
        }
        let view = said.view

        var board: API.ViewBoard?
        var things: [String: API.BoardNode] = [:]
        if boards, let id = view.boardId, let found = try await call.store.board(id),
            found.board.trashedAt == nil
        {
            board = API.ViewBoard(id: found.board.id, name: found.board.name)
            if case .nodes(let chosen)? = view.selected {
                let ids = Set(chosen.ids)
                let nodes = found.nodes.filter { ids.contains($0.id) }
                let seen = try await call.store.inSight(
                    nodes.compactMap { $0.item?.itemId }, for: call.seer)
                for node in nodes where node.item?.itemId.map(seen.contains) ?? true {
                    things[node.id.rawValue] = node
                }
            }
        }

        let ids: [String]
        if let listed = call.core.view.listed(said.selection) {
            ids = listed
        } else {
            ids = call.core.view.keep(try await list(call, view, things), for: said.selection)
        }
        let there: [(at: Int, id: String)]
        if case .nodes? = view.selected {
            there = ids.enumerated().filter { things[$0.element] != nil }.map { ($0, $1) }
        } else {
            let seen = try await call.store.inSight(
                ids.map { ItemID(unchecked: $0) }, for: call.seer)
            there = ids.enumerated().filter { seen.contains(ItemID(unchecked: $0.element)) }
                .map { ($0, $1) }
        }
        let rest = there.drop { $0.at < start }
        let limit = params.limit ?? API.Limits.viewGetDefault
        let page = rest.prefix(limit).map(\.id)
        let nodes = page.compactMap { things[$0] }

        var shown = Set<ItemID>()
        var itemIds = page.map { ItemID(unchecked: $0) }
        if case .nodes? = view.selected {
            itemIds = nodes.compactMap { $0.item?.itemId }.filter { shown.insert($0).inserted }
        }
        var item = view.itemId
        if let open = item, try await call.store.inSight([open], for: call.seer).isEmpty {
            item = nil
        }
        var collection: CollectionInfo?
        if let id = view.collectionId {
            collection = try await call.store.collectionInfos([id], for: call.seer).first
        }
        return API.ViewGetResult(
            window: true, itemId: item, board: board,
            collection: collection.map { API.ViewCollection(id: $0.id, name: $0.name) },
            total: there.count, itemIds: itemIds, nodes: nodes.isEmpty ? nil : nodes,
            cursor: rest.dropFirst(limit).first.map {
                "\(call.core.queries.instance).\(said.selection).\($0.at)"
            }, boardsNotAllowed: boards ? nil : true)
    }

    /// Where a page begins in the selection its cursor came from.
    private static func resolve(_ cursor: String, in said: WindowView.Said?, _ call: Call) throws
        -> Int
    {
        let parts = cursor.split(separator: ".", omittingEmptySubsequences: false)
        guard let said, parts.count == 3, parts[0] == call.core.queries.instance,
            Int(parts[1]) == said.selection, let at = Int(parts[2])
        else { throw CoreError(.cursorExpired, "something else is selected now; ask again") }
        return at
    }

    /// Everything selected, in the order it is seen.
    private static func list(
        _ call: Call, _ view: API.ViewSetParams, _ things: [String: API.BoardNode]
    ) async throws -> [String] {
        switch view.selected {
        case nil: return []
        case .items(let chosen):
            var seen = Set<ItemID>()
            return chosen.ids.filter { seen.insert($0).inserted }.map(\.rawValue)
        case .all(let all):
            let except = Set(all.except)
            var found: [String] = []
            var next = API.ItemsQueryParams(
                filter: all.query.filter, sort: all.query.sort, limit: 5000,
                closest: all.query.closest)
            while true {
                let page = try await Handlers.itemsQuery(call, next)
                found += page.rows.map(\.id).filter { !except.contains($0) }.map(\.rawValue)
                guard let cursor = page.cursor else { return found }
                next = API.ItemsQueryParams(limit: 5000, cursor: cursor)
            }
        case .nodes:
            // Of equal places the same one comes first each time.
            let nodes = things.values.sorted { $0.id.rawValue < $1.id.rawValue }
            return BoardLayout.readingOrder(.rows, nodes.map(BoardLayout.Box.init)).map {
                nodes[$0].id.rawValue
            }
        }
    }
}
