import Foundation
import SquurlModels

/// `edit_details` (docs/protocols/mcp.md, "Tools"): the parts of one item's picture an agent points
/// at. The core changes one detail a command, so the whole call is looked over against the item's
/// record before the first of them: an agent that sends a half-done call again would make its
/// details twice.
enum DetailTools {
    /// The most details one call adds, changes and removes together.
    static let changesMax = API.Limits.detailsMax

    static let editDetails = Tool(
        name: "edit_details", title: "Edit details",
        description:
            "Point at parts of one item’s picture and say why each matters: add, change or remove its details. Look at the picture with view_image first; a contact sheet will not do, its pictures are small and some are cut. Pass a place to view_image to check your frame. All of a call is checked before anything is changed. Change or remove what others made only when the user asks. \(undoNotice)",
        inputSchema: Schema.object(
            [
                "itemId": Schema.contract("ItemID"),
                "add": Schema.array(
                    Schema.object(
                        [
                            "place": Schema.described(place, placeDescription),
                            "words": Schema.described(words, wordsDescription),
                        ], required: ["place"], closed: true), min: 1, max: changesMax),
                "change": Schema.described(
                    Schema.array(
                        Schema.object(
                            [
                                "id": Schema.contract("DetailID"),
                                "place": Schema.described(
                                    place,
                                    "The whole new frame, as in add. A page or an at left out stays."
                                ),
                                "words": Schema.described(
                                    Schema.nullable(words), "null clears them."),
                                "expectedRev": Schema.described(
                                    Schema.integer(min: 0, max: 9_007_199_254_740_991),
                                    "Fail if the detail changed since this revision."),
                            ], required: ["id"], closed: true), min: 1, max: changesMax),
                    "Details that are there, by their id from get_items. What is left out stays as it is."
                ),
                "remove": Schema.described(
                    Schema.array(Schema.contract("DetailID"), min: 1, max: changesMax),
                    "The ids of details to take away. The picture is untouched."),
            ], required: ["itemId"]),
        outputSchema: Schema.object(
            [
                "itemId": ["type": "string"],
                "added": Schema.described(
                    Schema.objects,
                    "In the order given: the id each got, its place as it is kept, its rev."),
                "changed": Schema.objects,
                "unchanged": Schema.described(
                    Schema.ids, "Details that were already as asked for."),
                "removed": Schema.ids,
                "detailCount": Schema.described(
                    Schema.count,
                    "How many details the item has by this call’s count: those it had when the call began, and what the call changed. What others did meanwhile is not in it; get_items tells."
                ),
                "activityIds": Schema.described(
                    Schema.ids, "One for each change; undo takes them back one at a time."),
                "batchId": Schema.nullableID,
            ],
            required: [
                "itemId", "added", "changed", "unchanged", "removed", "detailCount",
                "activityIds", "batchId",
            ]),
        annotations: .init(readOnly: false, destructive: true, idempotent: false, openWorld: false),
        scope: .organize
    ) { context, args in
        let id = args["itemId"] ?? .null
        // Calls sent together for one item are looked over and done one after another.
        return try await context.turns.take(id.serialized()) {
            let steps = try Step.all(args)
            let item = try await record(id, context)
            let before = item["details"]?.array ?? []
            var room = Room(before)
            let ready = try steps.map { try $0.checked(against: item, before, &room) }
            var done = Done()
            for step in ready {
                do {
                    done.take(
                        step, try await patiently(context, step.command, step.params(for: id)))
                } catch let error as ToolError {
                    throw done.stopped(by: error, at: step)
                }
            }
            return ToolOutput(
                summary: done.summary(left: room.details),
                structured: [
                    "itemId": id, "added": .array(done.added), "changed": .array(done.changed),
                    "unchanged": .array(done.unchanged), "removed": .array(done.removed),
                    "detailCount": .int(room.details), "activityIds": .array(done.activities),
                    "batchId": await WriteTools.batch(context),
                ])
        }
    }

    /// The contract's place, closed: a `w` for a `width` is refused, not passed over.
    static let place = Schema.contract("DetailPlace").setting("additionalProperties", false)

    static let placeDescription =
        "A frame on the picture as view_image shows it. x and y are its left and top edges, width and height its size, all as fractions of the whole picture, from 0 to 1, from the top left corner: the right half is x 0.5, y 0, width 0.5, height 1. Rather a little too large than cutting something off. page (in a PDF, from 1) and at (in a video, in seconds): you can look only at a PDF’s first page and at a video’s still, so leave both out unless you know what is there."

    /// The contract's DETAIL_WORDS_MAX.
    static let words = Schema.string(max: 2000)
    private static let wordsDescription =
        "Why this part matters, best in one line."

    private static func record(_ id: JSON, _ context: Context) async throws -> JSON {
        guard ItemID(id.string ?? "") != nil else {
            throw ToolError.invalid("not the id of an item", path: "$.itemId")
        }
        let found = try await context.call("items.get", ["ids": [id]])
        guard let item = found["items"]?.array?.first else {
            throw ToolError.notApplied(
                "NOT_FOUND", "No item has this id.", reason: nil, path: "$.itemId")
        }
        return item
    }

    /// The most times one call waits for the service's rate limit, which counts every command.
    private static let waitsMax = 100

    /// Runs a command, waiting out the rate limit: what it refuses has not been run.
    private static func patiently(_ context: Context, _ command: String, _ params: JSON)
        async throws -> JSON
    {
        var waits = 0
        while true {
            do { return try await context.call(command, params) } catch let error as ToolError {
                guard error.code == "RATE_LIMITED", waits < waitsMax else { throw error }
                waits += 1
                let wait = min(1000, max(1, error.details?["retryAfterMs"]?.int ?? 100))
                await context.configuration.sleep(.milliseconds(wait))
            }
        }
    }
}

extension DetailTools {
    /// One change of a call, and where in the call it stands.
    struct Step {
        enum Kind { case add, change, remove }
        var kind: Kind
        /// `$.add[2]`
        var path: String
        /// The detail's id; nil for a new one.
        var id: String?
        var given: JSON

        var command: String {
            switch kind {
            case .add: "details.add"
            case .change: "details.update"
            case .remove: "details.remove"
            }
        }

        func params(for item: JSON) -> JSON {
            var out = Arguments(json: given).pick(["place", "words"])
            switch kind {
            case .add: out["itemId"] = item
            case .change:
                out["id"] = given["id"]
                out["expectedRev"] = given["expectedRev"]
            case .remove: out["id"] = given["id"]
            }
            return .object(out)
        }

        /// In the order they are done: what is removed makes room for what is added.
        static func all(_ args: Arguments) throws -> [Step] {
            func steps(_ key: String, _ kind: Kind) -> [Step] {
                (args[key]?.array ?? []).enumerated().map { index, given in
                    let given = kind == .remove ? ["id": given] : given
                    return Step(
                        kind: kind, path: "$.\(key)[\(index)]", id: given["id"]?.string,
                        given: given)
                }
            }
            let steps =
                steps("remove", .remove) + steps("change", .change) + steps("add", .add)
            guard !steps.isEmpty else {
                throw ToolError.invalid("name at least one of add, change or remove")
            }
            guard steps.count <= changesMax else {
                throw ToolError.invalid(
                    "add, change and remove hold at most \(changesMax) together, not \(steps.count)"
                )
            }
            var seen = Set<String>()
            for step in steps {
                if let id = step.id, !seen.insert(id).inserted {
                    throw ToolError.invalid(
                        "this detail is named twice in the call", path: step.idPath)
                }
                if step.kind == .change, step.given["place"] == nil, step.given["words"] == nil {
                    throw ToolError.invalid("name place, words or both", path: step.path)
                }
            }
            return steps
        }

        var idPath: String { kind == .remove ? path : "\(path).id" }

        /// The step as it is sent, once nothing in the item's record speaks against it. A change
        /// names the revision it was checked at, so it never covers one made in between, and the page
        /// or the moment of a frame that is given without: the core would take page 1, or the still.
        func checked(against item: JSON, _ details: [JSON], _ room: inout Room) throws -> Step {
            var step = self
            var before: JSON?
            if let id {
                before = details.first { $0["id"]?.string == id }
                guard let before else {
                    throw ToolError.notApplied(
                        "NOT_FOUND", "This item has no detail with this id; get_items lists them.",
                        reason: nil, path: idPath)
                }
                if kind == .change, let rev = before["rev"] {
                    if let expected = given["expectedRev"], expected.int != rev.int {
                        throw ToolError.notApplied(
                            "CONFLICT",
                            "This detail was changed since that revision; read it again with get_items.",
                            reason: "stale_rev", ["rev": rev], path: "\(path).expectedRev")
                    }
                    step.given = given.setting("expectedRev", rev)
                }
                if var place = given["place"], let was = before["place"] {
                    let kept =
                        ItemRecords.isPDF(item) ? "page" : item["kind"] == "video" ? "at" : nil
                    if let kept, place[kept] == nil { place = place.setting(kept, was[kept]) }
                    step.given = step.given.setting("place", place)
                }
            }
            if let place = step.given["place"] {
                try Self.check(place, on: item, path: "\(path).place")
            }
            try room.take(self, before)
            return step
        }

        private static func check(_ place: JSON, on item: JSON, path: String) throws {
            // Read or waiting to be read: what the core says of every item with a picture.
            guard item["analysis"] != nil else {
                throw ToolError.notApplied(
                    "CONFLICT", "This item has no picture to point at.", reason: "no_picture",
                    path: path)
            }
            var issues = PicturePart.issues(place, at: path)
            func refuse(_ name: String, _ message: String) {
                issues.append(ValidationIssue(path: "\(path).\(name)", message: message))
            }
            if let page = place["page"]?.int {
                if !ItemRecords.isPDF(item) {
                    refuse("page", "only a PDF has pages; leave it out")
                } else if let pages = item["pageCount"]?.int, page > pages {
                    refuse("page", "the PDF has \(counted(pages, "page"))")
                }
            }
            if let at = place["at"]?.number {
                if item["kind"] != "video" {
                    refuse("at", "only a video has moments; leave it out")
                } else if let end = item["duration"]?.number,
                    (at * 1000 + 0.5).rounded(.down) > (end * 1000).rounded(.up)
                {
                    refuse("at", "the video ends at \(end)")
                }
            }
            guard issues.isEmpty else { throw ToolError.invalid(issues: issues) }
        }
    }

    /// How much an item holds as the steps of a call are done one after the other.
    struct Room {
        private(set) var details: Int
        private(set) var words: Int

        init(_ details: [JSON]) {
            self.details = details.count
            words = details.reduce(0) { $0 + Self.length($1["words"]) }
        }

        /// As the core keeps and counts them: without the white space around them, in code points.
        private static func length(_ words: JSON?) -> Int {
            (words?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines).unicodeScalars
                .count
        }

        mutating func take(_ step: Step, _ before: JSON?) throws {
            let was = Self.length(before?["words"])
            var grown = 0
            switch step.kind {
            case .remove:
                details -= 1
                words -= was
                return
            case .add:
                details += 1
                grown = Self.length(step.given["words"])
            case .change:
                guard let new = step.given["words"] else { return }
                grown = Self.length(new) - was
            }
            words += grown
            if step.kind == .add, details > API.Limits.detailsMax {
                throw full(
                    "details", API.Limits.detailsMax,
                    "An item holds at most \(API.Limits.detailsMax) details, and this would be one more. Remove some, or add fewer.",
                    path: step.path)
            }
            if grown > 0, words > API.Limits.detailsWordsMax {
                throw full(
                    "words", API.Limits.detailsWordsMax,
                    "The words of all details of one item hold at most \(API.Limits.detailsWordsMax) characters together, and with these there would be \(words). Say it shorter.",
                    path: "\(step.path).words")
            }
        }

        private func full(_ of: String, _ limit: Int, _ message: String, path: String) -> ToolError
        {
            .notApplied(
                "CONFLICT", message, reason: "details_full",
                ["of": .string(of), "limit": .int(limit)], path: path)
        }
    }

    /// What a call has changed so far.
    private struct Done {
        var added: [JSON] = []
        var changed: [JSON] = []
        var unchanged: [JSON] = []
        var removed: [JSON] = []
        var activities: [JSON] = []

        mutating func take(_ step: Step, _ result: JSON) {
            let activity = result["activityId"] ?? .null
            if !activity.isNull { activities.append(activity) }
            // Not the words, which the agent has just sent.
            let kept = JSON.object(
                Arguments(json: result["detail"] ?? [:]).pick(["id", "place", "rev"]))
            switch step.kind {
            case .add: added.append(kept)
            case .change where activity.isNull: unchanged.append(kept["id"] ?? .null)
            case .change: changed.append(kept)
            case .remove: removed.append(.string(step.id ?? ""))
            }
        }

        func summary(left: Int) -> String {
            guard !activities.isEmpty else {
                return "Nothing changed: the details were already as asked for."
            }
            var parts: [String] = []
            if !added.isEmpty { parts.append("added \(counted(added.count, "detail"))") }
            if !changed.isEmpty { parts.append("changed \(changed.count)") }
            if !removed.isEmpty { parts.append("removed \(removed.count)") }
            if !unchanged.isEmpty { parts.append("left \(unchanged.count) as asked for already") }
            let said = parts.joined(separator: ", ")
            return
                "\(said.prefix(1).uppercased())\(said.dropFirst()); by this call’s count the item has \(counted(left, "detail")). undo takes back one change by its activityId, or with last_batch everything of this session."
        }

        /// Somebody else was quicker between the look at the record and this step, or Squurl was gone.
        /// Not `retryable` once something is done or may be: the same call again would make it twice.
        func stopped(by error: ToolError, at step: Step) -> ToolError {
            var error = error
            let there = "$.params"
            error.issues = .array(
                (error.issues?.array ?? [
                    ["path": .string(there), "message": .string(error.message)]
                ])
                .map { issue in
                    let path = issue["path"]?.string ?? there
                    return issue.setting(
                        "path",
                        .string(
                            path.hasPrefix(there)
                                ? step.path + path.dropFirst(there.count) : step.path))
                })
            let unsure = error.isWithoutAnswer
            guard !activities.isEmpty || unsure else { return error }
            var details = error.details?.object ?? [:]
            if unsure { details["unsure"] = .string(step.path) }
            if activities.isEmpty {
                error.sentence +=
                    " The change named in unsure may have been made all the same: look with get_items before you send it again."
            } else {
                error.sentence =
                    "Squurl did part of this call and then could not go on; see the reason. completed says what is done"
                    + (unsure
                        ? ". The change named in unsure may have been made too: look with get_items, then send only what is missing."
                        : ", so send only the rest.")
                details["completed"] = [
                    "added": .array(added), "changed": .array(changed),
                    "removed": .array(removed), "activityIds": .array(activities),
                ]
            }
            error.details = .object(details)
            error.retryable = nil
            return error
        }
    }
}
