import Foundation
import SquurlModels
import SquurlStore
import Synchronization

/// What stands between an agent and the core: for it, what hidden collections take out of sight is not
/// there. In a request each id of such a thing is changed for one that stands for nothing, so that every
/// command answers as it does for an id that does not exist; the answer has the asked ids again. Lists,
/// counts and searches leave such things out by themselves (`ItemFilter.passesOver`); whatever else names one
/// goes from the answer here, so no command has to think of it.
struct AgentSight: Sendable {
    let store: LibraryStore
    /// The ids that were asked for, by what stood in for them.
    private(set) var asked: [String: String] = [:]
    /// Ids out of sight that the command answers with all the same (`Call.mayName`).
    var named = Set<String>()

    /// Nil when there is nothing to keep back: for a person, and in a library that never hid any.
    init?(_ session: Session) async throws {
        guard session.seer == .agent, try await session.core.store.keepsFromAgents() else {
            return nil
        }
        store = session.core.store
    }

    /// The request's value as `decode` reads it, with the ids changed that stand for something out of
    /// sight. Read once to learn its ids, however they are written, and again only when one is.
    mutating func veiled<T>(_ decode: (IDReading) -> T) async throws -> T {
        let ids = Mutex(Set<String>())
        let read = decode(
            IDReading { id in
                ids.withLock { _ = $0.insert(id) }
                return id
            })
        let out = try await store.outOfSight(among: ids.withLock { $0 })
        guard !out.isEmpty else { return read }
        let standIns = Dictionary(uniqueKeysWithValues: out.map { ($0, Self.standIn(for: $0)) })
        for (id, standIn) in standIns { asked[standIn] = id }
        return decode(IDReading { standIns[$0] ?? $0 })
    }

    /// An id of nothing. For an activity one that is in order right after it: `history.list` goes on from
    /// there by the id alone, and others were made in the same millisecond.
    private static func standIn(for id: String) -> String {
        if id.hasPrefix("act") { return "\(id)0" }
        return "\(id.prefix(4))\(ItemID.generate().rawValue.dropFirst(4))"
    }

    /// The answer an agent gets.
    func answer(_ envelope: Data) async throws -> Data {
        var data =
            try await Self.bare(
                envelope, within: ["result", "error"], but: named, store) ?? envelope
        guard !asked.isEmpty else { return data }
        // Also in the words of an error.
        var text = String(decoding: data, as: UTF8.self)
        for (standIn, id) in asked { text = text.replacingOccurrences(of: standIn, with: id) }
        data = Data(text.utf8)
        return data
    }

    /// An event as an agent hears it; nil when it is about nothing it knows.
    static func heard(_ event: API.Event, _ store: LibraryStore) async throws -> Data? {
        let sight = try await store.sightOfAgents()
        var event = event
        if case .changes(var changes) = event {
            changes.cursor.epoch = sight.epoch
            event = .changes(changes)
        }
        guard sight.keepsBack else { return try APICoders.encoder().encode(event) }
        func seen(_ ids: [ItemID]) async throws -> [ItemID] {
            let out = try await store.outOfSight(among: Set(ids.map(\.rawValue)))
            return ids.filter { !out.contains($0.rawValue) }
        }
        switch event {
        case .changes(var changes):
            let named = changes.itemIds
            changes.itemIds = try await seen(named)
            let activity = changes.activityId.rawValue
            if !named.isEmpty, changes.itemIds.isEmpty { return nil }
            if try await !store.outOfSight(among: [activity]).isEmpty { return nil }
            event = .changes(changes)
        case .mediaReady(var media):
            media.itemIds = try await seen(media.itemIds)
            if media.itemIds.isEmpty { return nil }
            event = .mediaReady(media)
        case .analysisReady(var analysis):
            analysis.itemIds = try await seen(analysis.itemIds)
            if analysis.itemIds.isEmpty { return nil }
            event = .analysisReady(analysis)
        default: break
        }
        let data = try APICoders.encoder().encode(event)
        return try await bare(data, within: nil, but: [], store) ?? data
    }

    /// JSON without what is out of sight: such an id, and a record that has one for its own, goes from
    /// the list or the field it is in. Nil when nothing in it is, as nearly always. The id of an activity
    /// says nothing by itself and stays; what the activity did, `history.list` keeps to itself. `within`:
    /// only in these fields of the whole.
    /// `named`: may be told all the same.
    private static func bare(
        _ data: Data, within fields: [String]?, but named: Set<String>, _ store: LibraryStore
    ) async throws -> Data? {
        let ids = IDText.ids(in: data).filter { !$0.hasPrefix("act") && !$0.hasPrefix("bat") }
        let out = try await store.outOfSight(among: ids.subtracting(named))
        guard !out.isEmpty,
            var whole = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return nil }
        func left(_ value: Any) -> Any? {
            switch value {
            case let text as String:
                if out.contains(text) { return nil }
                // Words that name one say nothing else worth keeping.
                return IDText.ids(in: Data(text.utf8)).isDisjoint(with: out) ? text : unsaid
            case let list as [Any]:
                // A row begins with its item's id, and the rest of it is about that.
                if let id = list.first as? String, out.contains(id),
                    list.contains(where: { !($0 is String) })
                {
                    return nil
                }
                return list.compactMap(left)
            case let record as [String: Any]:
                if let id = record["id"] as? String, out.contains(id) { return nil }
                return record.compactMapValues(left)
            default: return value
            }
        }
        for field in fields ?? Array(whole.keys) { whole[field] = whole[field].flatMap(left) }
        return try JSONSerialization.data(
            withJSONObject: whole, options: [.sortedKeys, .withoutEscapingSlashes])
    }
}

/// Stands for words that named something out of sight.
private let unsaid = "something stands in the way"

/// Finds the ids of things that can be out of sight in text.
enum IDText {
    private static let kinds: Set<String> = ["itm", "col", "tag", "sch", "det", "act", "bat"]
    private static let length = 30

    /// Every such id in some JSON, each once.
    static func ids(in data: Data) -> Set<String> {
        var found = Set<String>()
        data.withUnsafeBytes { bytes in
            var at = 3
            while at + length - 3 <= bytes.count {
                guard bytes[at] == UInt8(ascii: "_") else {
                    at += 1
                    continue
                }
                let text = String(decoding: bytes[(at - 3)..<(at - 3 + length)], as: UTF8.self)
                if isID(text) { found.insert(text) }
                at += 1
            }
        }
        return found
    }

    /// The ids a key of the change feed is made of: one, or two with a slash between.
    static func ids(inKey key: String) -> [String] {
        key.split(separator: "/").map(String.init).filter(isID)
    }

    static func isID(_ text: String) -> Bool {
        text.utf8.count == length && kinds.contains(String(text.prefix(3)))
            && ItemID("itm_" + text.dropFirst(4)) != nil
    }
}
