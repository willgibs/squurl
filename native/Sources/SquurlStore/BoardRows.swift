import Foundation
import GRDB
import SquurlModels
import Synchronization

// How a board's things are stored, and what a write did to a board (packages/api/README.md,
// "Boards"). A row is a box, an order and two references; `data` is the JSON of what the thing is
// (the contract's `text`, `color`, `arrow` or `frame`, or an item's `crop` and `lift`), one value to an undo.
// `item_id` has a column of its own, so taking back a crop names no item; and so has `take`, what a
// picture is on the board for, so that undoing one of the two says nothing of the other.

/// A row of `board_nodes`. What it is stays JSON until someone asks (`node`): moving one thing on
/// a board of thousands reads them all and needs none of it.
struct BoardThing {
    var id: NodeID
    var frame: NodeID?
    var kind: String
    var item: ItemID?
    var x, y, w, h, z: Double
    var data: String?
    /// What an item is there for, as JSON.
    var take: String?
    /// `data` was left out of the row because it is long.
    var isLong = false

    static let columns = "id, parent_id, kind, item_id, x, y, w, h, z, data, take"
    /// SQLite answers `octet_length` from a row's first bytes, without reading the value.
    static let columnsWithoutLongWords = """
        id, parent_id, kind, item_id, x, y, w, h, z, \
        CASE WHEN octet_length(data) <= 2000 THEN data END, take, octet_length(data) > 2000
        """

    /// From a row whose first columns are `columns`, read by position: by name costs a search each.
    init(_ row: Row) {
        id = NodeID(unchecked: row[0])
        frame = (row[1] as String?).map(NodeID.init(unchecked:))
        kind = row[2]
        item = (row[3] as String?).map(ItemID.init(unchecked:))
        (x, y, w, h, z) = (row[4], row[5], row[6], row[7], row[8])
        data = row[9]
        take = row[10]
        if row.count > 11 { isLong = row[11] ?? false }
    }

    var isFrame: Bool { kind == Kind.frame.rawValue }

    enum Kind: String { case item, text, color, arrow, frame }

    /// The thing as the contract has it. One whose kind this build does not know, or whose words
    /// cannot be read, has its box and none of the five.
    func node() -> API.BoardNode {
        var node = API.BoardNode(id: id, x: x, y: y, w: w, h: h, z: z, frameId: frame)
        func read<T: Decodable>(_ type: T.Type, from json: String?) -> T? {
            json.flatMap { try? JSONDecoder().decode(type, from: Data($0.utf8)) }
        }
        func read<T: Decodable>(_ type: T.Type) -> T? { read(type, from: data) }
        switch Kind(rawValue: kind) {
        case .item:
            let shown = read(API.BoardNodeItem.self)
            node.item = API.BoardNodeItem(
                itemId: item, crop: shown?.crop, lift: shown?.lift,
                take: read(API.BoardTake.self, from: take))
        case .text: node.text = read(API.BoardNodeText.self)
        case .color: node.color = read(API.BoardNodeColor.self)
        case .arrow: node.arrow = read(API.BoardNodeArrow.self)
        case .frame: node.frame = read(API.BoardNodeFrame.self) ?? API.BoardNodeFrame(title: "")
        case nil: break
        }
        return node
    }

    /// How many characters (code points) the words of a row have: 0 for all but a text.
    static func words(in row: SQLRow) -> Int {
        guard case .text(Kind.text.rawValue)? = row["kind"], case .text(let data)? = row["data"]
        else { return 0 }
        return words(in: data)
    }

    /// The same for the `data` of a text.
    static func words(in data: String) -> Int {
        struct Words: Decodable { let text: String }
        let words = try? JSONDecoder().decode(Words.self, from: Data(data.utf8))
        return words?.text.unicodeScalars.count ?? 0
    }

    private static func json(_ value: some Encodable) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return String(decoding: try encoder.encode(value), as: UTF8.self)
    }

    /// The `take` column of a thing.
    static func take(of node: API.BoardNode) throws -> String? {
        try node.item?.take.map(json)
    }

    /// The `kind` and `data` columns of a thing; nil for a kind this build does not know.
    static func content(of node: API.BoardNode) throws -> (kind: Kind, data: String?)? {
        if let item = node.item {
            let shown = API.BoardNodeItem(crop: item.crop, lift: item.lift)
            return (.item, shown == API.BoardNodeItem() ? nil : try json(shown))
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
    /// What an activity did. A deletion adds to it with each of its parts, and the last one may
    /// not be committed yet: it is kept apart, with the feed's position after it.
    private struct News {
        var committed: [BoardChange] = []
        var last: (seq: Int64, changes: [BoardChange], isCommitted: Bool)?

        /// One change for each board. A board that two parts changed is read again.
        mutating func settle() {
            for var change in last?.changes ?? [] {
                if let earlier = committed.firstIndex(where: { $0.id == change.id }) {
                    change.previousRev = committed.remove(at: earlier).previousRev
                    (change.nodes, change.removed, change.items) = ([], [], [])
                    change.truncated = true
                }
                committed.append(change)
            }
            last = nil
        }
    }

    private struct State {
        var order: [ActivityID] = []
        var news: [ActivityID: News] = [:]

        mutating func remove(_ activity: ActivityID) {
            order.removeAll { $0 == activity }
            news[activity] = nil
        }
    }
    private let state = Mutex(State())
    static let kept = 256

    /// Called before the commit, so that whoever sees the activity in the feed finds this too.
    /// `seq` is where the feed will be after it. What the activity added before is committed by
    /// now, since there is one writer.
    func add(_ activity: ActivityID, _ changes: [BoardChange], at seq: Int64) {
        state.withLock { state in
            var news = state.news[activity] ?? News()
            news.settle()
            news.last = (seq, changes, false)
            state.remove(activity)
            state.order.append(activity)
            state.news[activity] = news
            if state.order.count > Self.kept { state.remove(state.order[0]) }
        }
    }

    /// What was added last is committed.
    func confirm(_ activity: ActivityID) {
        state.withLock { $0.news[activity]?.last?.isCommitted = true }
    }

    /// Forgets what was added last: it was not committed.
    func forgetLast(_ activity: ActivityID) {
        state.withLock { state in
            state.news[activity]?.last = nil
            if state.news[activity]?.committed.isEmpty == true { state.remove(activity) }
        }
    }

    /// What `activity` did, once, for whoever has read the feed up to `seq`; nil when nothing is
    /// known of it. What was added last is held back until it is committed. The feed says so a
    /// moment before `confirm` does; and it can end before that addition did, when a write after
    /// it took its last entries away, but then `confirm` came first.
    func take(_ activity: ActivityID, upTo seq: Int64) -> [BoardChange]? {
        state.withLock { state in
            guard var news = state.news[activity] else { return nil }
            if let last = news.last, last.seq > seq, !last.isCommitted {
                state.news[activity]?.committed = []
                return news.committed
            }
            news.settle()
            state.remove(activity)
            return news.committed
        }
    }
}
