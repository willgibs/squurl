import Foundation
import SquurlMCP
import SquurlModels

/// `status`, `pair`, `add` and `search` (`docs/protocols/cli.md`, Subcommands).
extension CLI {
    // MARK: status

    /// Says whether Squurl is open, the library and whether the command line is allowed.
    /// Human output exits 0 in every state it can describe; `--json` prints `library.info`.
    func status() async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            let session: LinkSession
            do throws(Failure) {
                session = try await connect()
            } catch {
                if output.json { throw error }
                // Neither open nor closed can be told: say why, as the one line.
                if let socketProblem {
                    say(socketProblem)
                    return 0
                }
                if error.isOpen {
                    say("Squurl: open")
                    say("Library: not open. \(Terminal.clean(error.message))")
                    return 0
                }
                say(error.code == 3 ? "Squurl: not open" : "Squurl: open")
                if error.message != Self.notOpen {
                    say("Command line: not allowed. \(Terminal.clean(error.message))")
                }
                return 0
            }
            let info = try await call("library.info")
            if output.json {
                printJSON(info)
                return 0
            }
            say("Squurl: open\(session.paused ? ", agents paused" : "")")
            say("Library: \(Terminal.clean(info["name"] as? String ?? session.libraryName))")
            let scopes = (info["caller"] as? [String: Any])?["scopes"] as? [String]
            let granted = (scopes ?? session.scopes.map(\.rawValue)).joined(separator: ", ")
            say("Command line: allowed (\(Terminal.clean(granted)))")
            return 0
        }
    }

    // MARK: pair

    /// Flow B: asks Squurl to allow the command line, and waits up to 120 seconds.
    func pair(timeout: Duration = .seconds(120)) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            var state = await link.connect()
            if case .unpaired(let canRequest) = state {
                guard canRequest else {
                    throw Failure(
                        code: 4,
                        message:
                            "Squurl declined the command line earlier. Change this in Settings › Agents.",
                        error: Self.apiError("ACCESS_DENIED", "declined", reason: "denied"))
                }
                say("Waiting for you to allow the command line in Squurl…")
                state = await link.requestPairing(scopes: Self.defaultScopes, timeout: timeout)
            }
            switch state {
            case .connected(let session):
                if output.json {
                    printJSON(try await call("library.info"))
                } else {
                    say("Allowed: \(session.scopes.map(\.rawValue).joined(separator: ", ")).")
                }
                return 0
            case .unpaired:
                throw Failure(
                    code: 4, message: Self.pairingTimeout,
                    error: Self.apiError(
                        "ACCESS_DENIED", Self.pairingTimeout, reason: "pairing_timeout"))
            case .refused("pairing_timeout", _):
                throw Failure(
                    code: 4, message: Self.pairingTimeout,
                    error: Self.apiError(
                        "ACCESS_DENIED", Self.pairingTimeout, reason: "pairing_timeout"))
            case .refused(let reason, let message):
                throw Self.refusal(reason, message)
            case .noLibrary(let why, let message):
                throw Self.noLibrary(why, message)
            case .busy: throw Self.isBusy
            case .appNotRunning:
                throw Failure(
                    code: 3, message: Self.notOpen,
                    error: Self.apiError("APP_NOT_RUNNING", Self.notOpen))
            }
        }
    }

    // MARK: add

    struct AddRequest: Sendable {
        var inputs: [String] = []
        var texts: [String] = []
        var title: String?
        var collection: String?
        var tags: [String] = []
        /// Relative paths are made absolute against this folder.
        var workingDirectory = FileManager.default.currentDirectoryPath
    }

    /// Adds files by path, addresses and notes, in calls of 200 on one connection (one batch).
    func add(_ request: AddRequest) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            var inputs: [(label: String, input: [String: Any])] = request.inputs.map { argument in
                let lower = argument.lowercased()
                if lower.hasPrefix("http://") || lower.hasPrefix("https://") {
                    return (argument, ["kind": "url", "url": argument])
                }
                // Joined, never normalised: `link/..` must mean what the file system says, which
                // the core resolves, not what removing segments by text gives.
                let path =
                    argument.hasPrefix("/")
                    ? argument
                    : (request.workingDirectory.hasSuffix("/")
                        ? request.workingDirectory : request.workingDirectory + "/") + argument
                return (argument, ["kind": "file", "path": path])
            }
            inputs += request.texts.map { text in
                let short = text.count > 40 ? String(text.prefix(40)) + "…" : text
                return ("note \"\(short)\"", ["kind": "note", "text": text])
            }
            if let title = request.title, inputs.count == 1 { inputs[0].input["title"] = title }
            var params: [String: Any] = [:]
            if let collection = request.collection {
                params["collectionId"] = try await collectionID(collection)
            }
            if !request.tags.isEmpty { params["tags"] = try await tagNames(request.tags) }

            var outcomes: [[String: Any]] = []
            var activityIDs: [String] = []
            var batchID: String?
            for start in stride(from: 0, to: inputs.count, by: 200) {
                let chunk = inputs[start..<min(start + 200, inputs.count)]
                params["inputs"] = chunk.map(\.input)
                let result: [String: Any]
                do throws(Failure) {
                    result = try await call("items.add", params)
                } catch {
                    // Earlier calls already added items: say what, and how to undo all of them
                    // (one connection is one batch), then exit 11 as a partial failure.
                    guard !outcomes.isEmpty else { throw error }
                    return partial(
                        error, outcomes: outcomes, activityIDs: activityIDs, batchID: batchID)
                }
                if let id = result["activityId"] as? String { activityIDs.append(id) }
                // The app sends the batch before the first write's answer; the link keeps it.
                if case .connected(let session) = await link.connect() {
                    batchID = session.batchID?.rawValue ?? batchID
                }
                for var outcome in result["outcomes"] as? [[String: Any]] ?? [] {
                    let index = (outcome["index"] as? Int ?? 0) + start
                    outcome["index"] = index
                    outcomes.append(outcome)
                    describe(
                        outcome, input: index < inputs.count ? inputs[index].label : "?",
                        to: result["collection"] as? [String: Any])
                }
            }
            if output.json {
                printJSON(
                    Self.addResult(outcomes: outcomes, activityIDs: activityIDs, batchID: batchID))
            }
            let failed = outcomes.filter { $0["status"] as? String == "failed" }
            if failed.isEmpty { return 0 }
            if failed.count < outcomes.count { return 11 }
            let first = failed[0]["error"] as? [String: Any] ?? [:]
            return Self.failure(from: first, command: "items.add").code
        }
    }

    /// One call's result exactly as the API returns it; several calls add `activityIds` (every
    /// call's activity, in order) and `batchId` (the one batch that holds them all).
    static func addResult(outcomes: [[String: Any]], activityIDs: [String], batchID: String?)
        -> [String: Any]
    {
        var result: [String: Any] = [
            "outcomes": outcomes, "activityId": activityIDs.last ?? NSNull(),
        ]
        if outcomes.count > 200 || activityIDs.count > 1 {
            result["activityIds"] = activityIDs
            result["batchId"] = batchID ?? NSNull()
        }
        return result
    }

    /// A later call of a multi-call `add` failed after earlier ones added items.
    private func partial(
        _ failure: Failure, outcomes: [[String: Any]], activityIDs: [String], batchID: String?
    ) -> Int32 {
        if output.json {
            var result = Self.addResult(
                outcomes: outcomes, activityIDs: activityIDs, batchID: batchID)
            result["activityIds"] = activityIDs
            result["batchId"] = batchID ?? NSNull()
            let error = failure.error.flatMap { try? JSONSerialization.jsonObject(with: $0) }
            result["error"] = error ?? Self.apiError("INTERNAL", failure.message)
            printJSON(result)
        }
        output.err(Terminal.clean(failure.message))
        for issue in failure.issues { output.err(Terminal.clean(issue)) }
        let undo = batchID.map { " Undoing batch \($0) removes them all." } ?? ""
        output.err(
            "The first \(outcomes.count) of the inputs were sent before this; the rest were not."
                + Terminal.clean(undo))
        return 11
    }

    private func describe(
        _ outcome: [String: Any], input: String, to collection: [String: Any]?
    ) {
        let id = Terminal.clean(outcome["id"] as? String ?? "")
        let place = (collection?["name"] as? String).map(Terminal.clean)
        switch outcome["status"] as? String {
        case "added":
            say("added \(id)" + (place.map { " to \($0)" } ?? ""))
        case "duplicate":
            let notes = [
                outcome["trashed"] as? Bool == true ? "in trash" : nil,
                outcome["hidden"] as? Bool == true ? "hidden" : nil,
                outcome["filed"] as? Bool == true ? place.map { "now in \($0)" } : nil,
            ].compactMap { $0 }
            say("duplicate \(id)" + (notes.isEmpty ? "" : " (\(notes.joined(separator: ", ")))"))
        default:
            let message = (outcome["error"] as? [String: Any])?["message"] as? String ?? "failed"
            // A failure is a problem, so it goes to stderr even though it is one line per input.
            if !output.json {
                output.err("failed \(Terminal.clean(input)): \(Terminal.clean(message))")
            }
        }
    }

    // MARK: search

    struct SearchRequest: Sendable {
        var text: String?
        var collections: [String] = []
        var tags: [String] = []
        var kinds: [String] = []
        var scope: String?
        var color: Int?
        var limit = 50
        var closest = false
    }

    /// `items.query`, then `items.get` for the records: one tab-separated line per item.
    func search(_ request: SearchRequest) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            var filter = try await itemFilter(
                collections: request.collections, tags: request.tags, kinds: request.kinds,
                scope: request.scope)
            if let text = request.text, !text.isEmpty { filter["text"] = text }
            if let color = request.color { filter["color"] = color }
            var params: [String: Any] = ["filter": filter, "limit": request.limit]
            if request.closest { params["closest"] = true }
            let page = try await call("items.query", params)
            let ids = (page["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
            let records = try await records(ids)
            let items = ids.compactMap { records[$0] }
            let closest = page["closest"] as? [String: Any]
            if output.json {
                var result: [String: Any] = [
                    "total": page["total"] ?? items.count, "items": items,
                    "cursor": page["cursor"] ?? NSNull(),
                ]
                result["closest"] = closest
                printJSON(result)
                return 0
            }
            if let closest, !output.quiet { output.err(Self.closestLine(closest)) }
            for item in items { say(Self.fields(item).joined(separator: "\t")) }
            return 0
        }
    }

    /// What the items are when no item has every word: on stderr, apart from their lines.
    static func closestLine(_ closest: [String: Any]) -> String {
        func number(_ key: String) -> Int? { (closest[key] as? NSNumber)?.intValue }
        func words(_ key: String) -> [String] {
            (closest[key] as? [String] ?? []).map { "“\(Terminal.clean($0))”" }
        }
        guard number("most") == number("words") else {
            let missing = words("missing")
            let says =
                missing.isEmpty
                ? "No item has all the words."
                : "Nothing mentions \(missing.joined(separator: " or "))."
            return "\(says) These come closest."
        }
        let colors = words("colors")
        return colors.isEmpty
            ? "No item has exactly these words."
            : "Read as \(colors.count == 1 ? "a color" : "colors"): \(colors.joined(separator: ", "))."
    }

    // MARK: selected

    /// `view.get`, then `items.get` for the records: `search`'s line per item, in the order the
    /// window shows them. With nothing selected, the item that is open large. What else there is to
    /// say stands on stderr. With `--json`, the core's result as it is.
    func selected(limit: Int) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            let view = try await call("view.get", ["limit": limit])
            if output.json {
                printJSON(view)
                return 0
            }
            var ids = view["itemIds"] as? [String] ?? []
            let total = (view["total"] as? NSNumber)?.intValue ?? 0
            let open = view["itemId"] as? String
            if total == 0, let open { ids = [open] }
            let records = try await records(ids)
            for id in ids {
                if let item = records[id] { say(Self.fields(item).joined(separator: "\t")) }
            }
            if !output.quiet, let line = Self.selectedLine(view, open: open, total: total) {
                output.err(line)
            }
            return 0
        }
    }

    /// What the lines themselves do not say, or nil.
    static func selectedLine(_ view: [String: Any], open: String?, total: Int) -> String? {
        if view["window"] as? Bool != true { return "Squurl has no window open." }
        if total == 0 {
            return open == nil ? "Nothing is selected." : "Nothing is selected; this item is open."
        }
        let nodes = (view["nodes"] as? [Any])?.count
        if let nodes {
            return "\(total) \(total == 1 ? "thing is" : "things are") selected on a board"
                + (nodes < total ? "; these are the items of the first \(nodes)." : ".")
        }
        let shown = (view["itemIds"] as? [Any])?.count ?? 0
        return shown < total ? "\(total) items are selected; these are the first \(shown)." : nil
    }

    // MARK: colors

    /// `library.colors`: one line per color, the most common first, `#1f6feb<TAB>128`. An
    /// empty library prints nothing. With `--json`, the core's result as it is.
    func colors() async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            let result = try await call("library.colors")
            if output.json {
                printJSON(result)
                return 0
            }
            for entry in result["colors"] as? [[String: Any]] ?? [] {
                let color = (entry["color"] as? NSNumber)?.intValue ?? 0
                let items = (entry["items"] as? NSNumber)?.intValue ?? 0
                say(String(format: "#%06x", color) + "\t\(items)")
            }
            return 0
        }
    }

    // MARK: similar

    struct SimilarRequest: Sendable {
        var id: String
        var collections: [String] = []
        var tags: [String] = []
        var kinds: [String] = []
        var scope: String?
        var color: Int?
        var limit = 50
    }

    /// `items.similar`, then `items.get` for the records: `search`'s line per item, nearest
    /// first, with the distance as a fifth field. With `--json`, the core's result as it is.
    func similar(_ request: SimilarRequest) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            var filter = try await itemFilter(
                collections: request.collections, tags: request.tags, kinds: request.kinds,
                scope: request.scope)
            if let color = request.color { filter["color"] = color }
            var params: [String: Any] = ["id": request.id, "limit": request.limit]
            if !filter.isEmpty { params["filter"] = filter }
            let found = try await call("items.similar", params)
            if output.json {
                printJSON(found)
                return 0
            }
            let ids = (found["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
            let distances = (found["distances"] as? [Any] ?? []).map {
                ($0 as? NSNumber)?.doubleValue ?? 0
            }
            let records = try await records(ids)
            for (id, distance) in zip(ids, distances) {
                guard let item = records[id] else { continue }
                let fields = Self.fields(item) + [String(format: "%.4f", distance)]
                say(fields.joined(separator: "\t"))
            }
            return 0
        }
    }

    /// The filter of `search` and `similar`: names turned into ids (one list call for each kind),
    /// unknown ones NOT_FOUND. Every collection and every tag must hold.
    func itemFilter(
        collections: [String], tags: [String], kinds: [String], scope: String?
    ) async throws(Failure) -> [String: Any] {
        var filter: [String: Any] = [:]
        if !collections.isEmpty {
            let list = try await call("collections.list")["collections"] as? [[String: Any]] ?? []
            var ids: [String] = []
            for name in collections { ids.append(try Self.found(name, in: list, "collection")) }
            filter["collectionIds"] = ids
        }
        if !tags.isEmpty {
            let list = try await call("tags.list")["tags"] as? [[String: Any]] ?? []
            var ids: [String] = []
            for name in tags { ids.append(try Self.found(name, in: list, "tag")) }
            filter["tagIds"] = ids
        }
        if !kinds.isEmpty { filter["kinds"] = kinds }
        if let scope { filter["scope"] = scope }
        return filter
    }

    /// `items.get` for these ids, 500 at a time, by id.
    func records(_ ids: [String]) async throws(Failure) -> [String: [String: Any]] {
        var records: [String: [String: Any]] = [:]
        for start in stride(from: 0, to: ids.count, by: 500) {
            let chunk = Array(ids[start..<min(start + 500, ids.count)])
            let got = try await call("items.get", ["ids": chunk])
            for item in got["items"] as? [[String: Any]] ?? [] {
                if let id = item["id"] as? String { records[id] = item }
            }
        }
        return records
    }

    /// Four fields on every row, made inert for a terminal: id, kind, title (or the file's
    /// name), and a link's own address, empty for the other kinds.
    static func fields(_ item: [String: Any]) -> [String] {
        [item["id"], item["kind"], item["title"] ?? item["fileName"], item["url"]]
            .map { Terminal.clean($0 as? String ?? "") }
    }

    // MARK: Names, not ids

    /// A collection id from an id or a name (case-insensitive); unknown is NOT_FOUND (exit 6).
    func collectionID(_ nameOrID: String) async throws(Failure) -> String {
        let list = try await call("collections.list")
        return try Self.found(
            nameOrID, in: list["collections"] as? [[String: Any]] ?? [], "collection")
    }

    /// A tag id from an id or a name (case-insensitive); unknown is NOT_FOUND (exit 6).
    func tagID(_ nameOrID: String) async throws(Failure) -> String {
        let list = try await call("tags.list")
        return try Self.found(nameOrID, in: list["tags"] as? [[String: Any]] ?? [], "tag")
    }

    /// The id of the record with this name or id; "No <noun> named <name>." (exit 6) if none.
    static func found(_ nameOrID: String, in records: [[String: Any]], _ noun: String)
        throws(Failure) -> String
    {
        if let match = match(nameOrID, in: records) { return match }
        let message = "No \(noun) named \(nameOrID)."
        throw Failure(code: 6, message: message, error: apiError("NOT_FOUND", message))
    }

    /// Tag names for `items.add`, which creates unknown names; a tag id is turned into its name.
    func tagNames(_ values: [String]) async throws(Failure) -> [String] {
        guard values.contains(where: { $0.hasPrefix("tag_") }) else { return values }
        let tags = try await call("tags.list")["tags"] as? [[String: Any]] ?? []
        return values.map { value in
            tags.first { $0["id"] as? String == value }?["name"] as? String ?? value
        }
    }

    static func match(_ nameOrID: String, in records: [[String: Any]]) -> String? {
        let byID = records.first { $0["id"] as? String == nameOrID }
        let byName = records.first {
            ($0["name"] as? String)?.caseInsensitiveCompare(nameOrID) == .orderedSame
        }
        return (byID ?? byName)?["id"] as? String
    }
}
