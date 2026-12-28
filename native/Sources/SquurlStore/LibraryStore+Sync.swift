import Foundation
import GRDB
import SquurlModels

// Idempotent imports by external reference, history paging and client rows, for the command
// bus.

extension LibraryStore {
    // MARK: Upsert

    /// Creates or updates items by `(system, externalID)` in one activity. A record whose item
    /// changed in Squurl since its last upsert (or whose content was already here before the
    /// record named it) is a conflict unless `force`; content linked to another record of the
    /// same system is `linkedElsewhere`. On later upserts only the details are compared.
    public func upsert(
        system: String, _ records: [UpsertInput], collection: CollectionID? = nil,
        force: Bool = false, tagOrigin: TagOrigin = .user, measure: MediaMeasure? = nil,
        context: MutationContext? = nil
    ) async throws -> (outcomes: [UpsertOutcome], activity: ActivityID?) {
        let (outcomes, activity, _, _) = try await upsertReportingPutBacks(
            system: system, records, collection: collection, force: force,
            tagOrigin: tagOrigin, measure: measure, context: context)
        return (outcomes, activity)
    }

    /// `upsert`, also answering the originals its records found gone or replaced, so the host
    /// treats them as it treats an add's: one rule for a put-back, whoever makes it. And what
    /// became of the picture that came with each link, nil where none was used.
    public func upsertReportingPutBacks(
        system: String, _ records: [UpsertInput], collection: CollectionID? = nil,
        force: Bool = false, changesOthers: Bool = true, tagOrigin: TagOrigin = .user,
        measure: MediaMeasure? = nil, context: MutationContext? = nil
    ) async throws -> (
        outcomes: [UpsertOutcome], activity: ActivityID?,
        putBacks: [(id: ItemID, result: PutBack)], pictures: [API.AddPicture?]
    ) {
        let seer = context?.seer ?? .person
        var prepared: [Result<PreparedItem, StoreError>] = []
        for record in records { prepared.append(await prepare(record.item, for: seer)) }
        let ready = try await placeFiles(of: prepared, measure: measure)
        var inserted = Set<ItemID>()
        do {
            let summarize: @Sendable ([UpsertOutcome]) -> String? = { outcomes in
                let n = outcomes.filter {
                    switch $0 {
                    case .created, .updated: true
                    default: false
                    }
                }.count
                return ActivitySentence.imported(n)
            }
            let (outcomes, activity) = try await recordedWrite(
                "sync.upsert", context,
                summary: summarize
            ) { tx -> [UpsertOutcome] in
                if let collection {
                    guard
                        try tx.fetchRow("collections", key: ["id": .text(collection.rawValue)])
                            != nil
                    else { throw StoreError.notFound(collection.rawValue) }
                }
                var outcomes: [UpsertOutcome] = []
                for (record, entry) in zip(records, ready) {
                    switch entry {
                    case .failure(let error): outcomes.append(.failed(error))
                    case .success(let item):
                        outcomes.append(
                            try Self.upsert(
                                &tx, system: system, record, item, collection: collection,
                                force: force, changesOthers: changesOthers, origin: tagOrigin,
                                for: seer))
                    }
                }
                return outcomes
            }
            for case .created(let id) in outcomes { inserted.insert(id) }
            let pictures = ready.map { entry -> API.AddPicture? in
                guard case .success(let item) = entry, inserted.contains(item.id) else {
                    return nil
                }
                return Self.pictureOutcome(ofNew: item)
            }
            await discard(
                zip(ready, pictures).flatMap { entry, picture -> [IncomingFile] in
                    guard case .success(let item) = entry else { return [] }
                    let isTaken =
                        item.picture == nil ? inserted.contains(item.id) : picture == .added
                    return isTaken ? [] : item.files
                })
            let putBacks = ready.compactMap { try? $0.get().putBack }
            return (outcomes, activity, putBacks, pictures)
        } catch {
            await discard(ready.flatMap { (try? $0.get())?.files ?? [] })
            throw error
        }
    }

    /// Detail columns an upsert compares and writes.
    private static let detailColumns = [
        "title", "note", "source_url", "source_title", "author", "captured_at",
    ]

    /// Whether the client that writes is the one that linked a record last.
    private static func wasLinked(_ tx: WriteTx, _ ref: SQLRow?) throws -> Bool {
        guard case .int(let rev)? = ref?["rev"] else { return false }
        let client = try String.fetchOne(
            tx.db, sql: "SELECT client_id FROM changes WHERE seq = ?", arguments: [rev])
        return client == tx.client.rawValue
    }

    /// `changesOthers`: false for a client that may only add. It changes what it brought itself, and
    /// any other item counts as edited in Squurl.
    private static func upsert(
        _ tx: inout WriteTx, system: String, _ record: UpsertInput, _ item: PreparedItem,
        collection: CollectionID?, force: Bool, changesOthers: Bool, origin: TagOrigin,
        for seer: Seer
    ) throws -> UpsertOutcome {
        let refKey: SQLRow = ["system": .text(system), "external_id": .text(record.externalID)]
        let ref = try tx.fetchRow("external_refs", key: refKey)
        // An item out of sight stays as it is and keeps its tie, so that the sync goes on with it when it
        // is in sight again; one made anew would stand on the screen that was to be clear.
        if seer == .agent, ref?["entity"] == .text("items"),
            case .text(let id)? = ref?["entity_id"], try OutOfSight.hidesItem(tx.db, id)
        {
            return .unchanged(ItemID(unchecked: id))
        }
        var current: SQLRow?
        if let ref, ref["entity"] == .text("items"), case .text(let id) = ref["entity_id"] ?? .null
        {
            current = try tx.fetchRow("items", key: ["id": .text(id)])
        }
        func applyTags(_ id: ItemID) throws {
            for name in record.tags {
                guard let clean = clean(name) else { continue }
                let (tag, _) = try ensureTag(&tx, clean)
                _ = try self.tag(&tx, id, tag, origin: origin, confidence: nil)
            }
        }
        /// `asSynced`: what the item says now came from this record, so a later one may change it.
        func link(_ id: ItemID, asSynced: Bool = true) throws {
            let rev = try tx.fetchRow("items", key: ["id": .text(id.rawValue)])?["rev"] ?? .null
            let values: SQLRow = [
                "entity": .text("items"), "entity_id": .text(id.rawValue),
                "url": .of(record.externalURL), "synced_rev": asSynced ? rev : .null,
                "synced_at": .int(tx.now),
            ]
            if ref != nil {
                try tx.update("external_refs", key: refKey, set: values)
            } else {
                try tx.insert("external_refs", refKey.merging(values) { a, _ in a })
            }
        }

        if current == nil {
            if case .duplicate(let owner, _, _, _) = try existing(tx.db, item, for: seer)
                ?? .added(item.id)
            {
                if let putBack = item.putBack, putBack.id == owner, case .failed = putBack.result {
                    return .failed(notHeld)
                }
                let other = try String.fetchOne(
                    tx.db,
                    sql: """
                        SELECT external_id FROM external_refs
                        WHERE system = ? AND entity = 'items' AND entity_id = ?
                        """, arguments: [system, owner.rawValue])
                if other != nil { return .conflict(owner, .linkedElsewhere) }
                current = try tx.fetchRow("items", key: ["id": .text(owner.rawValue)])
            } else {
                guard !item.skippedCopy else {
                    return .failed(.invalid("the library changed; upsert it again"))
                }
                try insert(&tx, item, collection: collection)
                try applyTags(item.id)
                try link(item.id)
                return .created(item.id)
            }
        }
        guard let current, case .text(let raw) = current["id"] ?? .null else {
            throw StoreError.notFound("item")
        }
        let id = ItemID(unchecked: raw)
        var wanted = SQLRow()
        for column in detailColumns where (item.row[column] ?? .null) != .null {
            wanted[column] = item.row[column]
        }
        let differs = wanted.contains { (current[$0.key] ?? .null) != $0.value }
        let linkedHere = ref?["entity_id"] == .text(raw)
        if !differs {
            // The item was there: its words are the person's, or another client's.
            if !linkedHere { try link(id, asSynced: changesOthers) }
            return .unchanged(id)
        }
        let isOwn = try linkedHere && (changesOthers || wasLinked(tx, ref))
        let syncedRev = isOwn ? ref?["synced_rev"] ?? .null : .null
        if syncedRev == .null || syncedRev != current["rev"], !force {
            return .conflict(id, .editedLocally)
        }
        var update = wanted
        update["updated_at"] = .int(tx.now)
        try tx.update("items", key: ["id": .text(raw)], set: update)
        try applyTags(id)
        try link(id)
        return .updated(id)
    }

    // MARK: History

    /// The activity log, newest first: optionally one batch or one client, only activities
    /// older than `before` (for paging), and only changes (no reads) when `changesOnly`. An agent does
    /// not hear of one that did something to what is out of sight.
    public func activities(
        batch: BatchID? = nil, client: ClientID? = nil, before: ActivityID? = nil,
        changesOnly: Bool = false, limit: Int = 50, for seer: Seer = .person
    ) async throws -> ActivityPage {
        let limit = max(1, min(limit, 500))
        var parts: [String] = []
        var arguments = StatementArguments()
        if let batch {
            parts.append("batch_id = ?")
            arguments += [batch.rawValue]
        }
        if let client {
            parts.append("client_id = ?")
            arguments += [client.rawValue]
        }
        if let before {
            parts.append("id < ?")
            arguments += [before.rawValue]
        }
        if changesOnly { parts.append("read_calls IS NULL") }
        let clause = parts.isEmpty ? "" : "WHERE " + parts.joined(separator: " AND ")
        let sql = "SELECT \(Self.activityColumns) FROM activity \(clause) ORDER BY id DESC"
        let final = arguments
        return try await pool.read { db in
            let passes = try seer == .agent && OutOfSight.isAnyEver(db)
            var found: [ActivityRecord] = []
            let all = try Row.fetchCursor(db, sql: sql, arguments: final)
            while found.count <= limit {
                var some: [ActivityRecord] = []
                while some.count < max(20, limit + 1 - found.count), let row = try all.next() {
                    some.append(Self.activityRecord(row))
                }
                if some.isEmpty { break }
                let told = passes ? try OutOfSight.told(db, some.map(\.id.rawValue)) : [:]
                found += some.compactMap { activity in
                    switch told[activity.id.rawValue] ?? .all {
                    case .all: activity
                    case .items(let n): activity.counting(n)
                    case .nothing: nil
                    }
                }
            }
            return ActivityPage(
                activities: Array(found.prefix(limit)), hasMore: found.count > limit)
        }
    }

    /// One activity, or nil.
    public func activityRecord(_ id: ActivityID) async throws -> ActivityRecord? {
        try await pool.read { db in
            try Row.fetchOne(
                db, sql: "SELECT \(Self.activityColumns) FROM activity WHERE id = ?",
                arguments: [id.rawValue]
            )
            .map(Self.activityRecord)
        }
    }

    /// Every activity in a batch, undone or not.
    public func activityRecords(inBatch batch: BatchID) async throws -> [ActivityRecord] {
        try await pool.read { db in
            try Row.fetchAll(
                db,
                sql: "SELECT \(Self.activityColumns) FROM activity WHERE batch_id = ? ORDER BY id",
                arguments: [batch.rawValue]
            ).map(Self.activityRecord)
        }
    }

    // MARK: Clients

    /// Client names by id.
    public func clientNames(_ ids: Set<ClientID>) async throws -> [ClientID: String] {
        guard !ids.isEmpty else { return [:] }
        let raw = ids.map(\.rawValue)
        return try await pool.read { db in
            let marks = Array(repeating: "?", count: raw.count).joined(separator: ", ")
            var names: [ClientID: String] = [:]
            for row in try Row.fetchAll(
                db, sql: "SELECT id, name FROM clients WHERE id IN (\(marks))",
                arguments: StatementArguments(raw))
            {
                names[ClientID(unchecked: row["id"])] = row["name"]
            }
            return names
        }
    }
}
