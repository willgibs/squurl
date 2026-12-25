import Foundation
import SquurlModels

/// Said in every writing tool's description.
let undoNotice =
    "The user sees the change as it happens; everything this agent does lands in its current batch, which undo reverses in one step."

enum WriteTools {
    /// The add inputs as the core takes them: an `image` is a `data` input. Only the fields
    /// the tool's schema declares are passed, so a field added to the contract (such as
    /// `expect` on links in API 0.3) reaches the core once it is in `ContractSchemas`.
    static func coreInput(_ input: JSON) -> JSON {
        guard let kind = input["kind"]?.string else { return input }
        let name: String
        switch kind {
        case "url": name = "AddUrlInput"
        case "note": name = "AddNoteInput"
        default: name = "AddDataInput"
        }
        let declared = ContractSchemas.def(name)["properties"]?.object?.keys.sorted() ?? []
        var picked = Arguments(json: input).pick(declared)
        picked["kind"] = .string(kind == "image" ? "data" : kind)
        return .object(picked)
    }

    static let addItems = Tool(
        name: "add_items", title: "Add items",
        description:
            "Save up to 50 things to Squurl: links (kind url), notes (kind note) or images as base64 (kind image, with mime). A link may bring a picture of its page (picture: PNG, JPEG or WebP as base64); one that is saved already and has none gets it, which needs Organize. Never a file path. A duplicate reports the item already saved. \(undoNotice)",
        inputSchema: Schema.object(
            [
                "inputs": Schema.array(Schema.agentAddInput, min: 1, max: 50),
                "collectionId": Schema.described(
                    Schema.contract("CollectionID"), "Also put every new item in this collection."),
                "tags": Schema.described(
                    Schema.array(Schema.string(min: 1, max: 100), max: 50),
                    "Tag names to give every new item."),
            ], required: ["inputs"]),
        outputSchema: Schema.object(
            [
                "outcomes": Schema.objects, "activityId": Schema.nullableID,
                "batchId": Schema.nullableID,
            ], required: ["outcomes", "activityId", "batchId"]),
        annotations: .init(readOnly: false, destructive: false, idempotent: false, openWorld: true),
        scope: .add
    ) { context, args in
        var params = args.pick(["collectionId", "tags"])
        params["inputs"] = .array((args["inputs"]?.array ?? []).map(coreInput))
        let result = try await context.call("items.add", .object(params))
        let outcomes = result["outcomes"]?.array ?? []
        let status = { (name: String) in outcomes.filter { $0["status"]?.string == name }.count }
        return ToolOutput(
            summary:
                "Added \(counted(status("added"), "item")); \(status("duplicate")) already in Squurl; \(status("failed")) failed.",
            structured: [
                "outcomes": .array(outcomes), "activityId": result["activityId"] ?? .null,
                "batchId": await batch(context),
            ])
    }

    static let updateItem = Tool(
        name: "update_item", title: "Update an item",
        description:
            "Change an item’s title, note, source title, source URL, author or capture date. A field set to null is cleared; a field left out is kept. \(undoNotice)",
        inputSchema: Schema.object(
            [
                "id": Schema.contract("ItemID"),
                "title": Schema.nullable(Schema.string(max: 500)),
                "note": Schema.nullable(Schema.string(max: 20000)),
                "sourceTitle": Schema.nullable(Schema.string(max: 500)),
                "sourceUrl": Schema.nullable(Schema.contract("HttpUrl")),
                "author": Schema.nullable(Schema.string(max: 200)),
                "capturedAt": Schema.nullable(Schema.contract("Timestamp")),
                "expectedRev": Schema.described(
                    Schema.integer(min: 0, max: 9_007_199_254_740_991),
                    "Fail instead of overwriting if the item changed since this revision."),
            ], required: ["id"]),
        outputSchema: Schema.object(
            ["item": Schema.anyObject, "activityId": Schema.nullableID],
            required: ["item", "activityId"]),
        annotations: .init(readOnly: false, destructive: true, idempotent: true, openWorld: false),
        scope: .organize
    ) { context, args in
        let fields = ["title", "note", "sourceTitle", "sourceUrl", "author", "capturedAt"]
        guard fields.contains(where: args.has) else {
            throw ToolError.invalid("name at least one field to change")
        }
        let result = try await context.call(
            "items.update", .object(args.pick(["id", "expectedRev"] + fields)))
        let changed = !(result["activityId"] ?? .null).isNull
        let item = result["item"].map(ItemRecords.named) ?? .null
        let note =
            (DetailRecords.of(item).isEmpty ? "" : DetailRecords.notice)
            + DescribeTool.notice([item])
        return ToolOutput(
            summary: (changed ? "Updated the item." : "Nothing changed.") + note,
            structured: [
                "item": DetailRecords.shortened(item).item,
                "activityId": result["activityId"] ?? .null,
            ])
    }

    static let organizeItems = Tool(
        name: "organize_items", title: "Organize items",
        description:
            "Add items to or remove them from a collection, and add or remove tags by name, for up to 500 items in one call. Runs in this order: add to collection, remove from collection, add tags, remove tags; stops at the first failure and reports what was done. \(undoNotice)",
        inputSchema: Schema.object(
            [
                "itemIds": Schema.array(Schema.contract("ItemID"), min: 1, max: 500),
                "addToCollection": Schema.contract("CollectionID"),
                "removeFromCollection": Schema.contract("CollectionID"),
                "addTags": Schema.array(Schema.string(min: 1, max: 100), min: 1, max: 20),
                "removeTags": Schema.array(Schema.string(min: 1, max: 100), min: 1, max: 20),
            ], required: ["itemIds"]),
        outputSchema: Schema.object(
            ["results": Schema.objects, "batchId": Schema.nullableID],
            required: ["results", "batchId"]),
        annotations: .init(readOnly: false, destructive: true, idempotent: true, openWorld: false),
        scope: .organize
    ) { context, args in
        let itemIds = args["itemIds"] ?? []
        let ops = ["addToCollection", "removeFromCollection", "addTags", "removeTags"]
        guard ops.contains(where: args.has) else {
            throw ToolError.invalid(
                "name at least one of addToCollection, removeFromCollection, addTags or removeTags")
        }
        var results: [JSON] = []
        func record(_ op: String, _ value: JSON, _ extra: [String: JSON] = [:]) {
            var result = value.object ?? [:]
            result["op"] = .string(op)
            result.merge(extra) { _, new in new }
            results.append(.object(result))
        }
        do {
            if let id = args["addToCollection"] {
                record(
                    "addToCollection",
                    try await context.call("collections.addItems", ["id": id, "itemIds": itemIds]))
            }
            if let id = args["removeFromCollection"] {
                record(
                    "removeFromCollection",
                    try await context.call(
                        "collections.removeItems", ["id": id, "itemIds": itemIds]))
            }
            for name in args.strings("addTags") {
                record(
                    "addTag",
                    try await context.call("tags.add", ["name": .string(name), "itemIds": itemIds]))
            }
            let removing = args.strings("removeTags")
            if !removing.isEmpty {
                let lookup = try await TagNames.lookup(context)
                for name in removing {
                    if let id = lookup(name) {
                        record(
                            "removeTag",
                            try await context.call("tags.remove", ["id": id, "itemIds": itemIds]),
                            ["name": .string(name)])
                    } else {
                        record("removeTag", [:], ["name": .string(name), "noSuchTag": true])
                    }
                }
            }
        } catch var error as ToolError {
            // Say what was done before the failure; it stays in the batch, so undo covers it.
            var details = error.details?.object ?? [:]
            details["completed"] = .array(results)
            error.details = .object(details)
            throw error
        }
        return ToolOutput(
            summary: "Ran \(counted(results.count, "step")) in this agent’s batch.",
            structured: ["results": .array(results), "batchId": await batch(context)])
    }

    static let editCollection = Tool(
        name: "edit_collection", title: "Edit a collection",
        description:
            "Create (name, optional parentId and color), update (id plus name, parentId or color; null clears parentId or color) or delete (id) a collection. Deleting keeps the items and deletes the collections inside it. \(undoNotice)",
        inputSchema: Schema.object(
            [
                "action": Schema.enumeration(["create", "update", "delete"]),
                "id": Schema.contract("CollectionID"),
                "name": Schema.string(min: 1, max: 200),
                "parentId": Schema.nullable(Schema.contract("CollectionID")),
                "color": Schema.nullable(Schema.contract("HexColor")),
            ], required: ["action"]),
        outputSchema: Schema.object(
            [
                "collection": Schema.anyObject, "deleted": Schema.ids,
                "activityId": Schema.nullableID,
            ], required: ["activityId"]),
        annotations: .init(readOnly: false, destructive: true, idempotent: false, openWorld: false),
        scope: .organize
    ) { context, args in
        switch args.string("action") {
        case "create":
            guard args.has("name") else { throw ToolError.invalid("required", path: "$.name") }
            let params = args.pick(["name", "parentId", "color"]).filter { !$0.value.isNull }
            let result = try await context.call("collections.create", .object(params))
            return ToolOutput(
                summary: "Created the collection.",
                structured: [
                    "collection": result["collection"] ?? .null,
                    "activityId": result["activityId"] ?? .null,
                ])
        case "update":
            guard args.has("id") else { throw ToolError.invalid("required", path: "$.id") }
            guard ["name", "parentId", "color"].contains(where: args.has) else {
                throw ToolError.invalid("name at least one of name, parentId or color")
            }
            let result = try await context.call(
                "collections.update", .object(args.pick(["id", "name", "parentId", "color"])))
            return ToolOutput(
                summary: "Updated the collection.",
                structured: [
                    "collection": result["collection"] ?? .null,
                    "activityId": result["activityId"] ?? .null,
                ])
        default:
            guard let id = args["id"] else { throw ToolError.invalid("required", path: "$.id") }
            let result = try await context.call("collections.delete", ["id": id])
            let deleted = result["deletedIds"]?.array ?? []
            return ToolOutput(
                summary:
                    "Deleted \(counted(deleted.count, "collection")); the items in them are kept.",
                structured: [
                    "deleted": .array(deleted), "activityId": result["activityId"] ?? .null,
                ])
        }
    }

    static let editTag = Tool(
        name: "edit_tag", title: "Edit a tag",
        description:
            "Rename a tag (name is the new name) or delete it from every item. Name the tag by id, or by its current name in tag. \(undoNotice)",
        inputSchema: Schema.object(
            [
                "action": Schema.enumeration(["rename", "delete"]),
                "id": Schema.contract("TagID"),
                "tag": Schema.described(
                    Schema.string(min: 1, max: 100), "The tag’s current name, instead of id."),
                "name": Schema.described(Schema.string(min: 1, max: 100), "The new name."),
            ], required: ["action"]),
        outputSchema: Schema.object(
            [
                "tag": Schema.anyObject, "deleted": ["type": "string"], "untagged": Schema.count,
                "activityId": Schema.nullableID,
            ], required: ["activityId"]),
        annotations: .init(readOnly: false, destructive: true, idempotent: false, openWorld: false),
        scope: .organize
    ) { context, args in
        let id: JSON
        if let given = args["id"] {
            id = given
        } else if let name = args.string("tag") {
            guard let found = try await TagNames.find(name, context) else {
                throw ToolError.notFound("No tag has that name.")
            }
            id = found
        } else {
            throw ToolError.invalid("name the tag by id or by tag")
        }
        if args.string("action") == "rename" {
            guard let name = args["name"] else {
                throw ToolError.invalid("required", path: "$.name")
            }
            let result = try await context.call("tags.rename", ["id": id, "name": name])
            return ToolOutput(
                summary: "Renamed the tag.",
                structured: [
                    "tag": result["tag"] ?? .null, "activityId": result["activityId"] ?? .null,
                ])
        }
        let result = try await context.call("tags.delete", ["id": id])
        let untagged = result["untagged"]?.int ?? 0
        return ToolOutput(
            summary: "Deleted the tag from \(counted(untagged, "item")).",
            structured: [
                "deleted": id, "untagged": .int(untagged),
                "activityId": result["activityId"] ?? .null,
            ])
    }

    static let trashItems = stateTool(
        name: "trash_items", title: "Trash items", command: "items.trash",
        description:
            "Move up to 500 items to the Trash; restore_items or undo brings them back. Squurl deletes items that stay in the Trash for \(API.Limits.trashDaysBeforeDeletion) days, and then nothing brings them back. \(undoNotice)",
        destructive: true, verb: "Moved", rest: "to the Trash")

    static let restoreItems = stateTool(
        name: "restore_items", title: "Restore items", command: "items.restore",
        description: "Bring up to 500 items back from the Trash. \(undoNotice)",
        destructive: false, verb: "Restored", rest: "from the Trash")

    static func stateTool(
        name: String, title: String, command: String, description: String, destructive: Bool,
        verb: String, rest: String
    ) -> Tool {
        Tool(
            name: name, title: title, description: description,
            inputSchema: Schema.object(
                ["ids": Schema.array(Schema.contract("ItemID"), min: 1, max: 500)],
                required: ["ids"]),
            outputSchema: Schema.object(
                [
                    "changed": Schema.count, "unchanged": Schema.ids, "missing": Schema.ids,
                    "activityId": Schema.nullableID,
                ], required: ["changed", "unchanged", "missing", "activityId"]),
            annotations: .init(
                readOnly: false, destructive: destructive, idempotent: true, openWorld: false),
            scope: .organize
        ) { context, args in
            let result = try await context.call(command, ["ids": args["ids"] ?? []])
            let changed = result["changed"]?.int ?? 0
            let unchanged = result["unchanged"]?.array ?? []
            let missing = result["missing"]?.array ?? []
            return ToolOutput(
                summary:
                    "\(verb) \(counted(changed, "item")) \(rest); \(unchanged.count) unchanged; \(missing.count) not found.",
                structured: [
                    "changed": .int(changed), "unchanged": .array(unchanged),
                    "missing": .array(missing), "activityId": result["activityId"] ?? .null,
                ])
        }
    }

    static let syncUpsert = Tool(
        name: "sync_upsert", title: "Sync records",
        description:
            "Create or update up to 200 items mirrored from an outside system (system is its slug, such as raindrop), keyed by externalId. Items edited in Squurl since the last sync, and without the organize scope any that you did not bring yourself, come back as conflicts and are left alone. \(undoNotice)",
        inputSchema: Schema.object(
            [
                "system": Schema.contract("SystemSlug"),
                "records": Schema.array(
                    Schema.object(
                        [
                            "externalId": Schema.string(min: 1, max: 256),
                            "externalUrl": Schema.contract("HttpUrl"),
                            "input": Schema.agentAddInput,
                            "tags": Schema.array(Schema.string(min: 1, max: 100), max: 50),
                        ], required: ["externalId", "input"]), min: 1, max: 200),
                "collectionId": Schema.contract("CollectionID"),
            ], required: ["system", "records"]),
        outputSchema: Schema.object(
            [
                "outcomes": Schema.objects, "activityId": Schema.nullableID,
                "batchId": Schema.nullableID,
            ], required: ["outcomes", "activityId", "batchId"]),
        annotations: .init(readOnly: false, destructive: true, idempotent: true, openWorld: true),
        scope: .add
    ) { context, args in
        var params = args.pick(["system", "collectionId"])
        params["records"] = .array(
            (args["records"]?.array ?? []).map { record in
                var picked = Arguments(json: record).pick(["externalId", "externalUrl", "tags"])
                picked["input"] = coreInput(record["input"] ?? [:])
                return .object(picked)
            })
        let result = try await context.call("sync.upsert", .object(params))
        let outcomes = result["outcomes"]?.array ?? []
        let status = { (name: String) in outcomes.filter { $0["status"]?.string == name }.count }
        return ToolOutput(
            summary:
                "\(status("created")) created, \(status("updated")) updated, \(status("unchanged")) unchanged, \(counted(status("conflict"), "conflict")), \(status("failed")) failed.",
            structured: [
                "outcomes": .array(outcomes), "activityId": result["activityId"] ?? .null,
                "batchId": await batch(context),
            ])
    }

    static let undo = Tool(
        name: "undo", title: "Undo",
        description:
            "Undo this agent’s own work: an activity id (act_...), a batch id (bat_...), or last_batch for everything in its current batch. Fails without changing anything if the user edited those records since, if one of them has since been deleted forever, or if it is not this agent’s work. Searches and other reads are listed in the activity too, but they changed nothing, so they cannot be undone.",
        inputSchema: Schema.object(
            [
                "target": Schema.described(
                    Schema.string(min: 1, max: 64),
                    "An activity id, a batch id, or last_batch.")
            ], required: ["target"]),
        outputSchema: Schema.object(
            ["undone": Schema.ids, "activityIds": Schema.ids],
            required: ["undone", "activityIds"]),
        annotations: .init(readOnly: false, destructive: true, idempotent: false, openWorld: false),
        scope: .organize
    ) { context, args in
        let text = args.string("target") ?? ""
        let target: JSON
        if let activity = ActivityID(text) {
            target = ["kind": "activity", "id": .string(activity.rawValue)]
        } else if let batch = BatchID(text) {
            target = ["kind": "batch", "id": .string(batch.rawValue)]
        } else if text == "last_batch" {
            guard let batch = try await lastBatch(context) else {
                throw ToolError.notFound("This agent has not changed anything yet.")
            }
            target = ["kind": "batch", "id": .string(batch)]
        } else {
            throw ToolError.invalid(
                "expected an activity id, a batch id or last_batch", path: "$.target")
        }
        let result = try await context.call("history.undo", ["target": target])
        let undone = result["undone"]?.array ?? []
        return ToolOutput(
            summary: "Undid \(counted(undone.count, "activity", "activities")).",
            structured: ["undone": .array(undone), "activityIds": result["activityIds"] ?? []])
    }

    /// The batch `last_batch` means: the link's current batch, else this client's latest
    /// change's batch.
    static func lastBatch(_ context: Context) async throws -> String? {
        if let batch = await context.currentBatch() { return batch.rawValue }
        let recent = try await context.call(
            "history.list",
            [
                "clientId": .string(context.session.clientID.rawValue), "limit": 1,
                "changes": true,
            ])
        return recent["activities"]?.array?.first?["batchId"]?.string
    }

    static func batch(_ context: Context) async -> JSON {
        (await context.currentBatch()).map { .string($0.rawValue) } ?? .null
    }
}
