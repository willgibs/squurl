import Dispatch
import Foundation
import GRDB
import SquurlModels
import Synchronization

/// What the first page of a list found out, for the pages after it.
///
/// How well words fit an item, how near its colors are and where it stands among all colors is known
/// only once every match was read, so a page costs as much as the whole list. A window lays a list
/// out from many pages: worked out again for each, a word that half of a large library has would take
/// as many searches as it has pages.
///
/// An item keeps the place it had when the order was worked out: so none comes twice and none is left
/// out, though pictures are read and titles change meanwhile. What came to match since is on no page;
/// the change feed and `analysis.ready` tell every client to ask anew.
struct KeptOrder: Sendable {
    /// What is kept of an item: 24 bytes, for there may be a great many.
    struct Entry: Sendable {
        var rid: Int64
        /// What the order goes by before the date, the smallest first (`ListOrder`).
        var place: Int64
        var addedAt: Int64
    }

    /// Whose pages these are (`queryLayout`), and the client that asks for them.
    var run: Int
    var client: ClientID?
    var filter: ItemFilter
    /// The change feed's position when the order, or the total, was worked out. While it stands no
    /// item was added, filed or taken away.
    var seq: Int64
    /// Every match in its order. None for an order that an index gives: of that only the total is kept.
    var entries: [Entry]
    /// The items of `entries` that a page found to belong there no more.
    var gone = Set<Int64>()
    /// Where in `entries` the page after a cursor begins, for the last two: an answer that was lost on
    /// its way is asked for again. Any other's place is looked for.
    private(set) var starts: [Start] = []
    var total: Int

    struct Start: Sendable {
        var cursor: PageCursor
        var at: Int
    }

    mutating func note(_ start: Start) {
        starts.removeAll { $0.cursor == start.cursor }
        starts = starts.suffix(1) + [start]
    }

    /// The room it takes, in entries: a set takes no more for each of its numbers.
    var size: Int { entries.count + gone.count }
}

/// The orders whose pages are being asked for, the one asked for last at the end.
///
/// Nothing depends on an order being there. The page after one that has gone is read anew from where
/// its cursor stands: whatever kept its place since is on it or on a later one, and once.
final class KeptOrders: Sendable {
    /// How many entries are kept for all runs together: 24 MB, ten lists of 100,000 items. A list
    /// that is longer by itself is given out and not kept.
    static let entriesMost = 1_000_000
    /// How many runs are kept, however short: as many as a core remembers the questions of
    /// (`QueryCursors`).
    static let runsMost = 1000
    /// How many runs of one filter are kept for a client that asked for their first page only.
    static let begunOfOneFilter = 4
    /// How many rows a first page has that is taken for the beginning of the whole list.
    static let longPage = 1000
    /// How long a run is kept after a page of it was last asked for. An agent looks at a page and
    /// thinks before it asks for the next.
    static let time = Duration.seconds(600)

    private struct Kept {
        var order: KeptOrder
        /// More than its first page was asked for.
        var goesOn: Bool
        var askedAt: ContinuousClock.Instant
    }

    private struct State {
        var kept: [Kept] = []
        /// Whether a look at what was kept too long is due.
        var isTimed = false

        /// Takes out a run to make room for the one asked for last: one of the client that has the
        /// most, so that whoever asks again and again does not take the place of a list that somebody
        /// else goes through.
        mutating func dropOneOfMost(by weight: (KeptOrder) -> Int) {
            var sums: [ClientID?: Int] = [:]
            for one in kept { sums[one.order.client, default: 0] += weight(one.order) }
            let most = kept.dropLast().compactMap { sums[$0.order.client] }.max()
            dropOne { sums[$0.client] == most }
        }

        /// Of those that `goes` admits the oldest that was only begun, which a shelf or a list of
        /// suggestions never goes on with, and then the oldest.
        mutating func dropOne(where goes: (KeptOrder) -> Bool) {
            let others = kept.indices.dropLast().filter { goes(kept[$0].order) }
            guard let oldest = others.first else { return }
            kept.remove(at: others.first { !kept[$0].goesOn } ?? oldest)
        }
    }

    private let state = Mutex(State())
    private let time: Duration
    /// Tells when macOS runs short of memory. Only ever set up and cancelled here.
    nonisolated(unsafe) private let memoryIsShort: any DispatchSourceProtocol

    /// `memoryIsShort`: a stand-in in tests.
    init(
        time: Duration = KeptOrders.time,
        memoryIsShort: any DispatchSourceProtocol = DispatchSource.makeMemoryPressureSource(
            eventMask: [.warning, .critical], queue: .global(qos: .utility))
    ) {
        self.time = time
        self.memoryIsShort = memoryIsShort
        memoryIsShort.setEventHandler { [weak self] in self?.letGo() }
        memoryIsShort.activate()
    }

    deinit { memoryIsShort.cancel() }

    func order(of run: Int) -> KeptOrder? {
        state.withLock { $0.kept.first { $0.order.run == run }?.order }
    }

    /// Keeps a run's order for its next page, in place of the one before. `goesOn`: more than its
    /// first page was asked for.
    func keep(_ order: KeptOrder, goesOn: Bool) {
        let begins = state.withLock { state -> Bool in
            state.kept.removeAll { $0.order.run == order.run }
            guard order.size <= Self.entriesMost else { return false }
            state.kept.append(Kept(order: order, goesOn: goesOn, askedAt: .now))
            let isLike = { (other: KeptOrder) in
                other.client == order.client && other.filter == order.filter
            }
            if state.kept.count(where: { !$0.goesOn && isLike($0.order) }) > Self.begunOfOneFilter {
                state.dropOne(where: isLike)
            }
            if state.kept.count > Self.runsMost { state.dropOneOfMost(by: { _ in 1 }) }
            while state.kept.reduce(0, { $0 + $1.order.size }) > Self.entriesMost {
                state.dropOneOfMost(by: \.size)
            }
            let begins = !state.isTimed
            state.isTimed = true
            return begins
        }
        if begins { look(in: time) }
    }

    /// The last page of a run was given out.
    func end(_ run: Int) {
        state.withLock { $0.kept.removeAll { $0.order.run == run } }
    }

    /// Lets go of all of them.
    func letGo() { state.withLock { $0.kept = [] } }

    /// Lets go what was not asked for in `time`. Only while something is kept: a library nobody asks
    /// anything wakes nobody.
    private func look(in wait: Duration) {
        let deadline = DispatchTime.now() + max(0, wait / .seconds(1))
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: deadline) { [weak self] in
            guard let self else { return }
            let next = state.withLock { state -> Duration? in
                let now = ContinuousClock.now
                state.kept.removeAll { $0.askedAt + self.time <= now }
                let oldest = state.kept.map(\.askedAt).min()
                state.isTimed = oldest != nil
                return oldest.map { $0 + self.time - now }
            }
            if let next { look(in: next) }
        }
    }

    /// For tests: the runs kept, and whether a look at them is due.
    var runs: [Int] { state.withLock { $0.kept.map(\.order.run) } }
    var isTimed: Bool { state.withLock { $0.isTimed } }
}

/// How a list is ordered whose places are worked out, and what its cursors hold beside the last
/// item's id (`ItemSort`).
enum ListOrder {
    /// By `place`, then the newest: by the color that stands out, or by how well words fit.
    case placed
    /// By how near a color is, then by its share (both in `place`), then the newest.
    case near
    /// As an index gives it, for a list that a color narrows. `place` is 0, or for `mostViewed` the
    /// count negated.
    case newest, oldest, mostViewed

    private static let shares: Int64 = 1 << 20

    /// The place of a match in `near`: the nearer, and of two as near the one with more of the color.
    static func near(_ match: ColorMatch) -> Int64 {
        match.key * shares + (shares - 1 - Int64(match.share))
    }

    /// Whether `one` comes before `other`; the ids tell two that are otherwise equal.
    func comes(
        _ one: (entry: KeptOrder.Entry, id: String),
        before other: (entry: KeptOrder.Entry, id: String)
    ) -> Bool {
        let (a, b) = (one.entry, other.entry)
        if a.place != b.place { return a.place < b.place }
        if a.addedAt != b.addedAt, self != .mostViewed {
            return self == .oldest ? a.addedAt < b.addedAt : a.addedAt > b.addedAt
        }
        return comes(one.id, before: other.id)
    }

    /// Of two items that differ by their ids alone.
    func comes(_ id: String, before other: String) -> Bool {
        self == .oldest ? id < other : id > other
    }

    func sortKeys(_ entry: KeptOrder.Entry) -> [Int64] {
        switch self {
        case .placed: [entry.place, -entry.addedAt]
        case .near:
            [
                entry.place / Self.shares, entry.place % Self.shares - (Self.shares - 1),
                -entry.addedAt,
            ]
        case .newest, .oldest: [entry.addedAt]
        case .mostViewed: [-entry.place]
        }
    }

    /// Whether an item with `keys` comes before one with `others`. They are only compared: a client
    /// can write any number in a cursor, also the one that cannot be negated.
    func comes(_ keys: [Int64], before others: [Int64]) -> Bool {
        switch self {
        case .newest, .mostViewed: others.lexicographicallyPrecedes(keys)
        case .placed, .near, .oldest: keys.lexicographicallyPrecedes(others)
        }
    }
}

extension LibraryStore {
    /// `queryLayout`'s page of a list whose order `work` gives: every match, in it. Worked out once
    /// for all the pages of `run`.
    ///
    /// When the feed has moved since then, the page's items are asked again whether `filter` admits
    /// them (its color aside), and those it does not are left out. So each row belongs to the list as
    /// it is now, as far as the feed can tell. `total` leaves out those that were found gone.
    func orderedPage(
        _ db: Database, _ filter: ItemFilter, _ order: ListOrder, run: Int?, client: ClientID?,
        after cursor: PageCursor?, limit: Int, _ work: () throws -> [KeptOrder.Entry]
    ) throws -> ItemPage {
        let seq = try Self.latestSeq(db)
        var kept: KeptOrder
        if cursor != nil, let run, let known = keptOrders.order(of: run) {
            kept = known
        } else {
            let entries = try work()
            kept = KeptOrder(
                run: run ?? 0, client: client, filter: filter, seq: seq, entries: entries,
                total: entries.count)
        }

        // One more than the page holds, to know whether another follows.
        var rows: [(row: LayoutRow, at: Int)] = []
        var at = 0
        if let cursor {
            at =
                try kept.starts.first { $0.cursor == cursor }?.at
                ?? Self.start(db, after: cursor, in: kept.entries, order)
            kept.note(KeptOrder.Start(cursor: cursor, at: at))
        }
        var count = limit + 1
        while rows.count <= limit, at < kept.entries.count {
            let some = kept.entries[at..<min(kept.entries.count, at + count)]
            let found = try Self.pageRows(db, some, of: kept.seq == seq ? nil : filter)
            for (at, entry) in zip(some.indices, some) {
                if let row = found[entry.rid] {
                    rows.append((row, at))
                    kept.gone.remove(entry.rid)
                } else {
                    kept.gone.insert(entry.rid)
                }
            }
            at = some.endIndex
            // Where a great many in a row are gone, few readings pass them.
            count *= 2
        }
        kept.total = kept.entries.count - kept.gone.count
        let page = rows.prefix(limit)
        var next: PageCursor?
        if rows.count > limit, let last = page.last {
            let cursor = PageCursor(
                sortKeys: order.sortKeys(kept.entries[last.at]), id: last.row.id.rawValue)
            kept.note(KeptOrder.Start(cursor: cursor, at: last.at + 1))
            next = cursor
        }
        if let run {
            if next == nil {
                keptOrders.end(run)
            } else {
                keptOrders.keep(kept, goesOn: cursor != nil)
            }
        }
        return ItemPage(rows: page.map(\.row), total: kept.total, next: next)
    }

    /// Where the page after `cursor` begins: behind the item it names, or where that would stand.
    private static func start(
        _ db: Database, after cursor: PageCursor, in entries: [KeptOrder.Entry], _ order: ListOrder
    ) throws -> Int {
        func first(
            from start: Int, to end: Int, _ isPast: (KeptOrder.Entry) throws -> Bool?
        ) rethrows -> Int {
            var (start, end) = (start, end)
            while start < end {
                let middle = (start + end) / 2
                // Nothing can be told of an item that was deleted: the next one that is there says it.
                var asked = middle
                var answer: Bool?
                while asked < end {
                    answer = try isPast(entries[asked])
                    if answer != nil { break }
                    asked += 1
                }
                if answer ?? true { end = middle } else { start = asked + 1 }
            }
            return start
        }
        let keys = cursor.sortKeys
        let level = first(from: 0, to: entries.count) {
            !order.comes(order.sortKeys($0), before: keys)
        }
        let past = first(from: level, to: entries.count) {
            order.comes(keys, before: order.sortKeys($0))
        }
        // What was saved in one go can have one date, and then the ids tell. A row's number can go to
        // another item once its own was deleted, whose id says nothing of this place.
        let name = try db.cachedStatement(
            sql: "SELECT id FROM items WHERE rid = ? AND added_at = ?")
        return try first(from: level, to: past) {
            try String.fetchOne(name, arguments: [$0.rid, $0.addedAt]).map {
                order.comes(cursor.id, before: $0)
            }
        }
    }

    /// The layout rows of some entries by their items' row numbers; of those alone that `filter`
    /// admits, when it is given.
    private static func pageRows(
        _ db: Database, _ entries: ArraySlice<KeptOrder.Entry>, of filter: ItemFilter?
    ) throws -> [Int64: LayoutRow] {
        let matching = try matching(db, filter, among: list(entries))
        let added = Dictionary(
            entries.map { ($0.rid, $0.addedAt) }, uniquingKeysWith: { one, _ in one })
        let rows = try Row.fetchAll(
            db,
            sql: """
                SELECT rid, id, added_at, \(layoutSize), \(textAmount), \(isPage), placeholder
                FROM \(matching.source) WHERE \(matching.clause)
                """, arguments: matching.arguments)
        // A row's number can go to another item once its own was deleted.
        return Dictionary(
            rows.filter { added[$0["rid"]] == $0["added_at"] as Int64 }
                .map { ($0["rid"] as Int64, layoutRow($0)) }, uniquingKeysWith: { one, _ in one })
    }

    /// The row numbers as a list in JSON.
    private static func list(_ entries: ArraySlice<KeptOrder.Entry>) -> String {
        "[\(entries.map { String($0.rid) }.joined(separator: ","))]"
    }

    /// How many items a list holds whose order an index gives: counted once for all the pages of
    /// `run`, and again when the feed has moved.
    func total(
        _ db: Database, _ filter: ItemFilter, run: Int?, client: ClientID?,
        after cursor: PageCursor?, limit: Int, isLast: Bool, _ count: () throws -> Int
    ) throws -> Int {
        guard let run, cursor != nil || limit >= KeptOrders.longPage else { return try count() }
        let seq = try Self.latestSeq(db)
        let known = cursor == nil ? nil : keptOrders.order(of: run)
        let total = try known?.seq == seq ? known?.total ?? count() : count()
        if isLast {
            keptOrders.end(run)
        } else {
            keptOrders.keep(
                KeptOrder(
                    run: run, client: client, filter: filter, seq: seq, entries: [], total: total),
                goesOn: cursor != nil)
        }
        return total
    }

    /// Lets go what is kept for the pages of lists: nobody has looked at one for a while.
    public func letGoOfLists() { keptOrders.letGo() }

    /// How many lists are kept for their later pages.
    package var keptLists: Int { keptOrders.runs.count }
}
