import Foundation
import SquurlMCP
import SquurlModels

/// `show`, `tag`, `trash`, `restore`, `history`, `undo` and `rpc` (`docs/protocols/cli.md`).
/// Like `add`, they reach only what the paired command line's scopes allow: the core decides.
extension CLI {
    // MARK: Ids that are missing

    /// Lists each missing id on stderr (not with `--json`) and gives the exit code: 0 when none
    /// is missing, 6 when every id was, 11 when only some were (as `add` does).
    func missingExit(_ missing: [String], found: Int) -> Int32 {
        guard !missing.isEmpty else { return 0 }
        if !output.json {
            for id in missing { output.err("No item \(Terminal.clean(id)).") }
        }
        return found == 0 ? 6 : 11
    }

    // MARK: show

    /// `items.get`, then the file's path from `items.media`: `key: value` lines per record, a
    /// blank line between records. With `--json`, the core's result (`items`, `missing`).
    func show(ids: [String]) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            var ordered: [String] = []
            for id in ids where !ordered.contains(id) { ordered.append(id) }
            var items: [[String: Any]] = []
            var missing: [String] = []
            for start in stride(from: 0, to: ordered.count, by: 500) {
                let chunk = Array(ordered[start..<min(start + 500, ordered.count)])
                let got = try await call("items.get", ["ids": chunk])
                items += got["items"] as? [[String: Any]] ?? []
                missing += got["missing"] as? [String] ?? []
            }
            if output.json {
                printJSON(["items": items, "missing": missing])
                return missingExit(missing, found: items.count)
            }
            let paths = try await originals(of: items.compactMap { $0["id"] as? String })
            for (index, item) in items.enumerated() {
                if index > 0 { say("") }
                for line in Self.recordLines(item) { say(line) }
                if let path = paths[item["id"] as? String ?? ""] {
                    say("file: \(Terminal.clean(path))")
                }
            }
            return missingExit(missing, found: items.count)
        }
    }

    /// The absolute path of each item's original inside the library, for items that have one.
    func originals(of ids: [String]) async throws(Failure) -> [String: String] {
        var paths: [String: String] = [:]
        for start in stride(from: 0, to: ids.count, by: 50) {
            let chunk = Array(ids[start..<min(start + 50, ids.count)])
            let got = try await call("items.media", ["ids": chunk, "variant": "original"])
            for file in got["media"] as? [[String: Any]] ?? [] {
                if let id = file["id"] as? String, let path = file["path"] as? String {
                    paths[id] = path
                }
            }
        }
        return paths
    }

    static let recordKeys = [
        "id", "kind", "title", "note", "url", "sourceUrl", "sourceTitle", "author", "fileName",
        "mime", "byteSize", "width", "height", "duration", "color", "palette", "analysis",
        "imageTextLength", "labels", "capturedAt", "addedAt", "updatedAt", "viewCount",
        "hiddenAt", "trashedAt", "trashedBy", "rev", "tags", "collectionIds", "details",
    ]

    /// One `key: value` line per field the record has: the known fields in the contract's
    /// order, then any other, by name. Every value is one inert line. Of its details each has a line.
    static func recordLines(_ item: [String: Any]) -> [String] {
        var item = item
        // Its words are on its pages: that none were read from the picture of one says nothing.
        if item["mime"] as? String == "application/pdf" { item["imageTextLength"] = nil }
        let extra = item.keys.filter { !recordKeys.contains($0) }.sorted()
        return (recordKeys + extra).flatMap { key -> [String] in
            guard let value = item[key], !(value is NSNull) else { return [] }
            if key == "details", let details = value as? [[String: Any]] {
                return details.map { "detail: \(Terminal.clean(detailLine($0)))" }
            }
            return ["\(key): \(Terminal.clean(text(of: value)))"]
        }
    }

    /// `det_… x 0.25 y 0.1 width 0.5 height 0.2 page 2 by Claude: What it is about`: the place in
    /// fractions of the picture from its top left corner.
    private static func detailLine(_ detail: [String: Any]) -> String {
        let place = detail["place"] as? [String: Any] ?? [:]
        var line = detail["id"] as? String ?? ""
        for key in ["x", "y", "width", "height", "page", "at"] {
            if let number = place[key] as? NSNumber { line += " \(key) \(number.stringValue)" }
        }
        let maker = detail["madeBy"] as? [String: Any]
        if let name = maker?["clientName"] ?? maker?["clientId"] { line += " by \(text(of: name))" }
        return (detail["words"] as? String).map { "\(line): \($0)" } ?? line
    }

    private static func text(of value: Any) -> String {
        if let string = value as? String { return string }
        if let number = value as? NSNumber {
            return CFGetTypeID(number) == CFBooleanGetTypeID()
                ? (number.boolValue ? "true" : "false") : number.stringValue
        }
        if let list = value as? [Any], list.allSatisfy({ !($0 is [String: Any]) }) {
            return list.map { text(of: $0) }.joined(separator: ", ")
        }
        if let list = value as? [[String: Any]], list.allSatisfy({ $0["name"] is String }) {
            return list.compactMap { $0["name"] as? String }.joined(separator: ", ")
        }
        let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
        return data.map { String(decoding: $0, as: UTF8.self) } ?? ""
    }

    // MARK: tag

    /// `tags.add`, or `tags.list` and `tags.remove`.
    func tag(name: String, ids: [String], remove: Bool) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            if remove {
                let id = try await tagID(name)
                let result = try await call("tags.remove", ["id": id, "itemIds": ids])
                if output.json {
                    printJSON(result)
                } else {
                    say(
                        "removed \(result["removed"] as? Int ?? 0), not tagged \(result["notTagged"] as? Int ?? 0)"
                    )
                }
                return 0
            }
            // As `add --tag` does: a tag's id stands for its name.
            let named = try await tagNames([name])
            let result = try await call("tags.add", ["name": named[0], "itemIds": ids])
            let missing = result["missing"] as? [String] ?? []
            let added = result["added"] as? Int ?? 0
            let already = result["alreadyTagged"] as? Int ?? 0
            if output.json {
                printJSON(result)
            } else {
                say("tagged \(added), already \(already), missing \(missing.count)")
            }
            return missingExit(missing, found: added + already)
        }
    }

    // MARK: trash and restore

    /// `items.trash` or `items.restore`.
    func move(ids: [String], restore: Bool) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            let result = try await call(restore ? "items.restore" : "items.trash", ["ids": ids])
            let changed = result["changed"] as? Int ?? 0
            let unchanged = (result["unchanged"] as? [Any])?.count ?? 0
            let missing = result["missing"] as? [String] ?? []
            if output.json {
                printJSON(result)
            } else {
                say(
                    "\(restore ? "restored" : "trashed") \(changed), unchanged \(unchanged), missing \(missing.count)"
                )
            }
            return missingExit(missing, found: changed + unchanged)
        }
    }

    // MARK: history

    struct HistoryRequest: Sendable {
        var limit = 50
        var mine = false
    }

    /// `history.list`: one line per activity, newest first, five tab-separated fields: time,
    /// client, command, summary, id. Folders that were brought in are one line, with the id of their
    /// batch: the core records them in parts, and nobody means one of those.
    func history(_ request: HistoryRequest) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            var params: [String: Any] = ["limit": request.limit]
            if request.mine { params["clientId"] = try await ownID() }
            let result = try await call("history.list", params)
            if output.json {
                printJSON(result)
                return 0
            }
            for activity in try await wholeMoves(result, params, atMost: request.limit) {
                let client = activity["clientName"] ?? activity["clientId"]
                let fields = [
                    activity["at"], client, activity["command"], activity["summary"],
                    activity["id"],
                ]
                say(fields.map { Terminal.clean($0 as? String ?? "") }.joined(separator: "\t"))
            }
            return 0
        }
    }

    /// The batch and command that the parts of one move share, and those of an undo of one; nil for
    /// every other activity.
    private static func moveKey(_ activity: [String: Any]) -> String? {
        let command = activity["command"] as? String ?? ""
        guard command == "moves.start" || activity["undoesCommand"] as? String == "moves.start",
            let batch = activity["batchId"] as? String
        else { return nil }
        return "\(batch) \(command)"
    }

    /// The activities of `first`, a page that `params` asked for, and of those after it, up to `most`,
    /// each move as one.
    private func wholeMoves(
        _ first: [String: Any], _ params: [String: Any], atMost most: Int
    ) async throws(Failure) -> [[String: Any]] {
        var (page, params) = (first, params)
        var lines: [[String: Any]] = []
        var seen: Set<String> = []
        params["limit"] = 500
        while true {
            let activities = page["activities"] as? [[String: Any]] ?? []
            for var activity in activities where lines.count < most {
                if let key = Self.moveKey(activity) {
                    guard seen.insert(key).inserted else { continue }
                    let items = try await itemsOfMove(activity, key)
                    let said = "Brought in \(items) \(items == 1 ? "item" : "items")"
                    let isUndo = activity["command"] as? String == "history.undo"
                    activity["summary"] = (isUndo ? "Undid: " : "") + said
                    activity["id"] = activity["batchId"]
                }
                lines.append(activity)
            }
            guard lines.count < most, page["hasMore"] as? Bool == true,
                let last = activities.last?["id"]
            else { return lines }
            params["before"] = last
            page = try await call("history.list", params)
        }
    }

    /// How many items all parts of a move brought in, or an undo of it took back.
    private func itemsOfMove(_ part: [String: Any], _ key: String) async throws(Failure) -> Int {
        var params: [String: Any] = [
            "batchId": part["batchId"] as? String ?? "", "limit": 500, "changes": true,
        ]
        var items = 0
        while true {
            let page = try await call("history.list", params)
            let activities = page["activities"] as? [[String: Any]] ?? []
            for one in activities where Self.moveKey(one) == key {
                items += ((one["touched"] as? [String: Any])?["items"] as? NSNumber)?.intValue ?? 0
            }
            guard page["hasMore"] as? Bool == true, let last = activities.last?["id"] else {
                return items
            }
            params["before"] = last
        }
    }

    /// This client's id, from `library.info`.
    func ownID() async throws(Failure) -> String {
        let info = try await call("library.info")
        guard let id = (info["caller"] as? [String: Any])?["id"] as? String else {
            let message = "Squurl did not say which client this is."
            throw Failure(code: 1, message: message, error: Self.apiError("INTERNAL", message))
        }
        return id
    }

    // MARK: undo

    enum UndoTarget: Sendable, Equatable {
        case activity(String)
        case batch(String)
        /// The command line's newest batch.
        case last
    }

    /// `history.undo`; `--last` first finds this client's newest change's batch.
    func undo(_ target: UndoTarget, force: Bool) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            let named: [String: Any]
            switch target {
            case .activity(let id): named = ["kind": "activity", "id": id]
            case .batch(let id): named = ["kind": "batch", "id": id]
            case .last:
                let page = try await call(
                    "history.list", ["clientId": try await ownID(), "limit": 1, "changes": true])
                guard
                    let batch = (page["activities"] as? [[String: Any]])?.first?["batchId"]
                        as? String
                else {
                    let message = "The command line has nothing to undo."
                    throw Failure(
                        code: 6, message: message, error: Self.apiError("NOT_FOUND", message))
                }
                named = ["kind": "batch", "id": batch]
            }
            var params: [String: Any] = ["target": named]
            if force { params["force"] = true }
            let result = try await undone(params, named)
            if output.json {
                printJSON(result)
            } else {
                let count = (result["undone"] as? [Any])?.count ?? 0
                say("undone \(count) \(count == 1 ? "activity" : "activities")")
            }
            return 0
        }
    }

    private func undone(_ params: [String: Any], _ target: [String: Any]) async throws(Failure)
        -> [String: Any]
    {
        do {
            return try await call("history.undo", params)
        } catch let failure {
            // Waited for long enough, but it may be under way.
            guard failure.isTimeout, target["kind"] as? String == "batch",
                let batch = target["id"] as? String, let result = try await takenBack(batch)
            else { throw failure }
            return result
        }
    }

    // MARK: rpc

    /// One command with JSON params; prints the result as JSON. Errors end as everywhere.
    func rpc(command: String, params: [String: Any]) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            let result = try await call(command, params)
            if !output.quiet { printJSON(result) }
            return 0
        }
    }

    /// The parameters of `rpc`: JSON text that is an object.
    static func rpcParams(_ text: String?) throws(Failure) -> [String: Any] {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return [:]
        }
        let parsed = try? JSONSerialization.jsonObject(with: Data(text.utf8))
        guard let object = parsed as? [String: Any] else {
            let message = "The parameters must be one JSON object."
            throw Failure(code: 64, message: message, error: apiError("INVALID", message))
        }
        return object
    }

    /// Newline-delimited request envelopes in, response envelopes out, one line each and in
    /// order, on one connection (one batch). Ends when `next` returns nil.
    func rpcStream(next: () -> String?) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            while let line = next() {
                let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.isEmpty { continue }
                let response = await link.send(Data(trimmed.utf8))
                let text = String(decoding: response, as: UTF8.self)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                output.out(Terminal.escapeJSON(text))
                let object = (try? JSONSerialization.jsonObject(with: response)) as? [String: Any]
                if (object?["error"] as? [String: Any])?["code"] as? String == "APP_NOT_RUNNING" {
                    return 3
                }
            }
            return 0
        }
    }
}
