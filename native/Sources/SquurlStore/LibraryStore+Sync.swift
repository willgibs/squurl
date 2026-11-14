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
        force: Bool = false, tagOrigin: TagOrigin = .user, context: MutationContext? = nil
    ) async throws -> (outcomes: [UpsertOutcome], activity: ActivityID?) {
        var prepared: [Result<PreparedItem, StoreError>] = []
        for record in records { prepared.append(await prepare(record.item)) }
        let ready = prepared
        var inserted = Set<ItemID>()
        do {
            let (outcomes, activity) = try await recordedWrite(
                "sync.upsert", context,
                summary: { outcomes in
                    let n = outcomes.filter {
                        switch $0 {
                        case .created, .updated: true
                        default: false
                        }
                    }.count
                    return "Synced \(n) item\(n == 1 ? "" : "s") from \(system)"
                }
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
                                force: force, origin: tagOrigin))
                    }
                }
                return outcomes
            }
            for case .created(let id) in outcomes { inserted.insert(id) }
            for case .success(let item) in ready where !inserted.contains(item.id) {
                if let copied = item.copied { try? FileManager.default.removeItem(at: copied) }
            }
            return (outcomes, activity)
        } catch {
            for case .success(let item) in ready {
                if let copied = item.copied { try? FileManager.default.removeItem(at: copied) }
            }
            throw error
        }
    }

    /// Detail columns an upsert compares and writes.
    private static let detailColumns = [
        "title", "note", "source_url", "source_title", "author", "captured_at",
    ]

    private static func upsert(
        _ tx: inout WriteTx, system: String, _ record: UpsertInput, _ item: PreparedItem,
        collection: CollectionID?, force: Bool, origin: TagOrigin
    ) throws -> UpsertOutcome {
        let refKey: SQLRow = ["system": .text(system), "external_id": .text(record.externalID)]
        let ref = try tx.fetchRow("external_refs", key: refKey)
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
        func link(_ id: ItemID) throws {
            let rev = try tx.fetchRow("items", key: ["id": .text(id.rawValue)])?["rev"] ?? .null
            let values: SQLRow = [
                "entity": .text("items"), "entity_id": .text(id.rawValue),
                "url": .of(record.externalURL), "synced_rev": rev, "synced_at": .int(tx.now),
            ]
            let exists = try ref != nil || tx.fetchRow("external_refs", key: refKey) != nil
            if exists {
                try tx.update("external_refs", key: refKey, set: values)
            } else {
                try tx.insert("external_refs", refKey.merging(values) { a, _ in a })
            }
        }

        if current == nil {
            if case .duplicate(let owner, _, _) = try existing(tx.db, item) ?? .added(item.id) {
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
            if !linkedHere { try link(id) }
            return .unchanged(id)
        }
        let syncedRev = linkedHere ? ref?["synced_rev"] ?? .null : .null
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

    /// The activity log, newest first: optionally one batch or one client, and only activities
    /// older than `before` (for paging).
    public func activities(
        batch: BatchID? = nil, client: ClientID? = nil, before: ActivityID? = nil,
        limit: Int = 50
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
        let clause = parts.isEmpty ? "" : "WHERE " + parts.joined(separator: " AND ")
        arguments += [limit + 1]
        let sql = "SELECT * FROM activity \(clause) ORDER BY id DESC LIMIT ?"
        let final = arguments
        return try await pool.read { db in
            let rows = try Row.fetchAll(db, sql: sql, arguments: final)
            return ActivityPage(
                activities: rows.prefix(limit).map(Self.activityRecord),
                hasMore: rows.count > limit)
        }
    }

    /// One activity, or nil.
    public func activityRecord(_ id: ActivityID) async throws -> ActivityRecord? {
        try await pool.read { db in
            try Row.fetchOne(
                db, sql: "SELECT * FROM activity WHERE id = ?", arguments: [id.rawValue]
            )
            .map(Self.activityRecord)
        }
    }

    /// Every activity in a batch, undone or not.
    public func activityRecords(inBatch batch: BatchID) async throws -> [ActivityRecord] {
        try await pool.read { db in
            try Row.fetchAll(
                db, sql: "SELECT * FROM activity WHERE batch_id = ? ORDER BY id",
                arguments: [batch.rawValue]
            ).map(Self.activityRecord)
        }
    }

    // MARK: Clients

    /// The client row for a name and kind, created when missing and given these scopes when
    /// they changed. The app's own row is `appClientID`.
    public func ensureClient(
        name: String, kind: ClientKind, scopes: [String], context: MutationContext? = nil
    ) async throws -> ClientID {
        if kind == .app { return appClientID }
        let scopesJSON = String(decoding: try JSONEncoder().encode(scopes.sorted()), as: UTF8.self)
        let found: (id: String, scopes: String)? = try await pool.read { db in
            try Row.fetchOne(
                db,
                sql: """
                    SELECT id, scopes FROM clients
                    WHERE name = ? AND kind = ? AND revoked_at IS NULL ORDER BY id LIMIT 1
                    """, arguments: [name, kind.rawValue]
            ).map { ($0["id"], $0["scopes"]) }
        }
        if let found {
            let id = ClientID(unchecked: found.id)
            if found.scopes != scopesJSON {
                _ = try await recordedWrite("clients.update", context) { tx in
                    try tx.update(
                        "clients", key: ["id": .text(id.rawValue)],
                        set: ["scopes": .text(scopesJSON)])
                }
            }
            return id
        }
        let id = ClientID.generate(at: clock())
        _ = try await recordedWrite("clients.register", context) { tx in
            try tx.insert(
                "clients",
                [
                    "id": .text(id.rawValue), "name": .text(name), "kind": .text(kind.rawValue),
                    "scopes": .text(scopesJSON), "created_at": .int(tx.now),
                ])
        }
        return id
    }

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
