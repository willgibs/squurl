import Foundation
import GRDB
import SquurlModels
import Synchronization

// How a board's things are stored, and what a write did to a board (packages/api/README.md,
// "Boards"). A row is a box, an order and two references; `data` is the JSON of what the thing is
// (the contract's `text`, `color`, `arrow` or `frame`, or an item's `crop`), one value to an undo.
// `item_id` has a column of its own, so taking back a crop names no item.

/// A row of `board_nodes`. What it is stays JSON until someone asks (`node`): moving one thing on
/// a board of thousands reads them all and needs none of it.
struct BoardThing {
    var id: NodeID
    var frame: NodeID?
    var kind: String
    var item: ItemID?
    var x, y, w, h, z: Double
    var data: String?
    /// `data` was left out of the row because it is long.
    var isLong = false

    static let columns = "id, parent_id, kind, item_id, x, y, w, h, z, data"
    /// SQLite answers `octet_length` from a row's first bytes, without reading the value.
    static let columnsWithoutLongWords = """
        id, parent_id, kind, item_id, x, y, w, h, z, \
        CASE WHEN octet_length(data) <= 2000 THEN data END, octet_length(data) > 2000
        """

    /// From a row whose first columns are `columns`, read by position: by name costs a search each.
    init(_ row: Row) {
        id = NodeID(unchecked: row[0])
        frame = (row[1] as String?).map(NodeID.init(unchecked:))
        kind = row[2]
        item = (row[3] as String?).map(ItemID.init(unchecked:))
        (x, y, w, h, z) = (row[4], row[5], row[6], row[7], row[8])
        data = row[9]
        if row.count > 10 { isLong = row[10] ?? false }
    }

    var isFrame: Bool { kind == Kind.frame.rawValue }

    enum Kind: String { case item, text, color, arrow, frame }

    /// The thing as the contract has it. One whose kind this build does not know, or whose words
    /// cannot be read, has its box and none of the five.
    func node() -> API.BoardNode {
        var node = API.BoardNode(id: id, x: x, y: y, w: w, h: h, z: z, frameId: frame)
        func read<T: Decodable>(_ type: T.Type) -> T? {
            data.flatMap { try? JSONDecoder().decode(type, from: Data($0.utf8)) }
        }
        switch Kind(rawValue: kind) {
        case .item:
            node.item = API.BoardNodeItem(
                itemId: item, crop: read(API.BoardNodeItem.self)?.crop)
        case .text: node.text = read(API.BoardNodeText.self)
        case .color: node.color = read(API.BoardNodeColor.self)
        case .arrow: node.arrow = read(API.BoardNodeArrow.self)
        case .frame: node.frame = read(API.BoardNodeFrame.self) ?? API.BoardNodeFrame(title: "")
        case nil: break
        }
        return node
    }

    /// The `kind` and `data` columns of a thing; nil for a kind this build does not know.
    static func content(of node: API.BoardNode) throws -> (kind: Kind, data: String?)? {
        func json(_ value: some Encodable) throws -> String {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
            return String(decoding: try encoder.encode(value), as: UTF8.self)
        }
        if let item = node.item {
            return (.item, try item.crop.map { try json(API.BoardNodeItem(crop: $0)) })
        }
        if let text = node.text { return (.text, try json(text)) }
        if let color = node.color { return (.color, try json(color)) }
        if let arrow = node.arrow { return (.arrow, try json(arrow)) }
        if let frame = node.frame { return (.frame, try json(frame)) }
        return nil
    }
}

/// Paint order, back to front: by `z`, then the id, among what shares a frame or stands on the
/// board itself, each frame right before what it holds.
func inPaintOrder<Thing>(
    _ things: [Thing], id: (Thing) -> NodeID, z: (Thing) -> Double, frame: (Thing) -> NodeID?
) -> [Thing] {
    let sorted = things.sorted {
        let (a, b) = (z($0), z($1))
        return a != b ? a < b : id($0) < id($1)
    }
    guard sorted.contains(where: { frame($0) != nil }) else { return sorted }
    let ids = Set(sorted.map(id))
    var held: [NodeID: [Thing]] = [:]
    var loose: [Thing] = []
    for thing in sorted {
        if let frame = frame(thing), ids.contains(frame) {
            held[frame, default: []].append(thing)
        } else {
            loose.append(thing)
        }
    }
    return loose.flatMap { [$0] + (held[id($0)] ?? []) }
}

extension [API.BoardNode] {
    public func paintOrder() -> [API.BoardNode] {
        inPaintOrder(self, id: \.id, z: \.z, frame: \.frameId)
    }
}

/// What one activity did to one board: what a command answers and `board.changed` carries.
public struct BoardChange: Sendable {
    public var id: BoardID
    /// The board right after the activity, without a preview; nil once it is gone.
    public var board: API.Board?
    public var rev: Int64
    public var previousRev: Int64
    /// Everything added or changed, whole, the first touched first.
    public var nodes: [API.BoardNode]
    public var removed: [NodeID]
    /// What is needed to draw each item `nodes` name.
    public var items: [API.BoardItem]
    /// More changed than an event carries: the lists are empty.
    public var truncated = false

    /// The same as an event carries it.
    var announced: BoardChange {
        let most = API.Limits.boardEventNodesMax
        guard nodes.count > most || removed.count > most else { return self }
        var cut = self
        (cut.nodes, cut.removed, cut.items, cut.truncated) = ([], [], [], true)
        return cut
    }
}

/// What each committed activity did to the boards, until the core announces it, which it does at
/// once: more than one waits here only while a batch is undone. Only the latest are kept, so
/// nothing can pile up; an activity that is no longer here is announced as `truncated`, and the app
/// reads the board again.
final class BoardNews: Sendable {
    private struct State {
        var order: [ActivityID] = []
        var changes: [ActivityID: [BoardChange]] = [:]
    }
    private let state = Mutex(State())
    static let kept = 256

    /// Called before the commit, so that whoever sees the activity in the feed finds this too.
    func add(_ activity: ActivityID, _ changes: [BoardChange]) {
        state.withLock { state in
            state.order.append(activity)
            state.changes[activity] = changes
            if state.order.count > Self.kept {
                state.changes[state.order.removeFirst()] = nil
            }
        }
    }

    func forget(_ activity: ActivityID) { _ = take(activity) }

    func take(_ activity: ActivityID) -> [BoardChange]? {
        state.withLock { state in
            state.order.removeAll { $0 == activity }
            return state.changes.removeValue(forKey: activity)
        }
    }
}
