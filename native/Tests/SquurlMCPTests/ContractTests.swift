import Foundation
import SquurlIPC
import SquurlModels
import Testing

@testable import SquurlMCP

/// The tool list against the contract: schemas derived from the Core API's JSON Schema, and
/// annotations as `docs/protocols/mcp.md` sets them.
@Suite struct ContractTests {
    static let schemaFolder = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().appending(path: "packages/api/generated/json-schema")

    static func load(_ name: String) throws -> JSON {
        try #require(JSON.parse(Data(contentsOf: schemaFolder.appending(path: name))))
    }

    /// A command's params schema with its `$defs` resolved.
    static func params(_ command: String) throws -> JSON {
        let schema = try load("commands/\(command).params.json")
        return ContractSchemas.resolve(schema, in: schema["$defs"]?.object ?? [:])
    }

    /// The contract keeps `x-` keywords and descriptions; the comparison ignores them.
    static func stripped(_ schema: JSON) -> JSON {
        switch schema {
        case .object(let members):
            var out: [String: JSON] = [:]
            for (key, value) in members
            where key != "description" && key != "default" && !key.hasPrefix("x-") {
                out[key] = stripped(value)
            }
            return .object(out)
        case .array(let values): return .array(values.map(stripped))
        default: return schema
        }
    }

    /// Same schema, except that the tool may tighten a limit.
    static func compatible(_ tool: JSON, _ contract: JSON, _ path: String) -> [String] {
        let tool = stripped(tool)
        let contract = stripped(contract)
        guard let t = tool.object, let c = contract.object else {
            return tool == contract
                ? [] : ["\(path): \(tool.serialized()) vs \(contract.serialized())"]
        }
        var problems: [String] = []
        for key in Set(t.keys).union(c.keys) {
            let (a, b) = (t[key], c[key])
            switch key {
            case "maxItems", "maximum", "maxLength":
                if let a = a?.int, let b = b?.int, a <= b { continue }
            case "minItems", "minimum", "minLength":
                if let a = a?.int, a >= (b?.int ?? 0) { continue }
            case "items":
                if let a, let b {
                    problems += compatible(a, b, "\(path).items")
                    continue
                }
            case "properties":
                if let a = a?.object, let b = b?.object, Set(a.keys) == Set(b.keys) {
                    for (name, schema) in a {
                        problems += compatible(schema, b[name]!, "\(path).\(name)")
                    }
                    continue
                }
            default:
                break
            }
            if a != b {
                problems.append(
                    "\(path).\(key): \(a?.serialized() ?? "-") vs \(b?.serialized() ?? "-")")
            }
        }
        return problems
    }

    @Test func embeddedDefinitionsMatchTheContract() throws {
        let contract = try Self.load("api.schema.json")["$defs"]?.object ?? [:]
        #expect(!ContractSchemas.defs.isEmpty)
        for (name, mine) in ContractSchemas.defs {
            let theirs = try #require(contract[name], "\(name) is gone from the contract")
            // Properties the shim knows must be unchanged; new contract properties may appear.
            if let properties = mine["properties"]?.object {
                for (key, schema) in properties {
                    #expect(
                        theirs["properties"]?[key] == schema,
                        "\(name).\(key) changed in the contract")
                }
                #expect(mine["required"] == theirs["required"], "\(name).required changed")
            } else {
                #expect(mine == theirs, "\(name) changed in the contract")
            }
        }
    }

    /// (tool, field, command, path of the field in the command's params; `items` steps into an
    /// array's elements: the tool's single `collectionId` joins the filter's `collectionIds`).
    static let fields: [(String, String, String, [String])] = [
        ("search_items", "text", "items.query", ["filter", "text"]),
        ("search_items", "collectionId", "items.query", ["filter", "collectionIds", "items"]),
        ("search_items", "kinds", "items.query", ["filter", "kinds"]),
        ("search_items", "scope", "items.query", ["filter", "scope"]),
        ("search_items", "untagged", "items.query", ["filter", "untagged"]),
        ("search_items", "addedAfter", "items.query", ["filter", "addedAfter"]),
        ("search_items", "addedBefore", "items.query", ["filter", "addedBefore"]),
        ("search_items", "color", "items.query", ["filter", "color"]),
        ("search_items", "description", "items.query", ["filter", "description"]),
        ("search_items", "sort", "items.query", ["sort"]),
        ("search_items", "limit", "items.query", ["limit"]),
        ("search_items", "cursor", "items.query", ["cursor"]),
        ("get_items", "ids", "items.get", ["ids"]),
        ("library_colors", "scope", "library.colors", ["filter", "scope"]),
        ("library_colors", "collectionIds", "library.colors", ["filter", "collectionIds"]),
        ("view_sheet", "ids", "items.sheet", ["ids"]),
        ("view_sheet", "limit", "items.sheet", ["limit"]),
        ("view_sheet", "sort", "items.sheet", ["sort"]),
        ("view_sheet", "cursor", "items.sheet", ["cursor"]),
        ("view_sheet", "text", "items.sheet", ["filter", "text"]),
        ("view_sheet", "scope", "items.sheet", ["filter", "scope"]),
        ("view_sheet", "description", "items.sheet", ["filter", "description"]),
        ("view_sheet", "kinds", "items.sheet", ["filter", "kinds"]),
        ("view_sheet", "color", "items.sheet", ["filter", "color"]),
        ("view_image", "ids", "items.media", ["ids"]),
        ("view_image", "size", "items.media", ["variant"]),
        ("read_pdf", "id", "items.pages", ["id"]),
        ("read_pdf", "pages", "items.pageText", ["pages"]),
        ("get_selection", "limit", "view.get", ["limit"]),
        ("get_selection", "cursor", "view.get", ["cursor"]),
        ("find_similar", "id", "items.similar", ["id"]),
        ("find_similar", "limit", "items.similar", ["limit"]),
        ("find_similar", "text", "items.similar", ["filter", "text"]),
        ("find_similar", "collectionId", "items.similar", ["filter", "collectionIds", "items"]),
        ("find_similar", "collectionIds", "items.similar", ["filter", "collectionIds"]),
        ("search_items", "collectionIds", "items.query", ["filter", "collectionIds"]),
        ("find_similar", "kinds", "items.similar", ["filter", "kinds"]),
        ("find_similar", "scope", "items.similar", ["filter", "scope"]),
        ("find_similar", "untagged", "items.similar", ["filter", "untagged"]),
        ("find_similar", "addedAfter", "items.similar", ["filter", "addedAfter"]),
        ("find_similar", "addedBefore", "items.similar", ["filter", "addedBefore"]),
        ("find_similar", "color", "items.similar", ["filter", "color"]),
        ("add_items", "collectionId", "items.add", ["collectionId"]),
        ("add_items", "tags", "items.add", ["tags"]),
        ("update_item", "id", "items.update", ["id"]),
        ("update_item", "title", "items.update", ["title"]),
        ("update_item", "note", "items.update", ["note"]),
        ("update_item", "sourceTitle", "items.update", ["sourceTitle"]),
        ("update_item", "sourceUrl", "items.update", ["sourceUrl"]),
        ("update_item", "author", "items.update", ["author"]),
        ("update_item", "capturedAt", "items.update", ["capturedAt"]),
        ("update_item", "expectedRev", "items.update", ["expectedRev"]),
        ("describe_pictures", "language", "descriptions.write", ["language"]),
        ("describe_pictures", "replace", "descriptions.write", ["replace"]),
        ("organize_items", "itemIds", "collections.addItems", ["itemIds"]),
        ("organize_items", "itemIds", "tags.add", ["itemIds"]),
        ("organize_items", "addToCollection", "collections.addItems", ["id"]),
        ("organize_items", "removeFromCollection", "collections.removeItems", ["id"]),
        ("edit_details", "itemId", "details.add", ["itemId"]),
        ("edit_collection", "id", "collections.delete", ["id"]),
        ("edit_collection", "name", "collections.create", ["name"]),
        ("edit_collection", "parentId", "collections.update", ["parentId"]),
        ("edit_collection", "color", "collections.update", ["color"]),
        ("edit_tag", "id", "tags.rename", ["id"]),
        ("edit_tag", "name", "tags.rename", ["name"]),
        ("trash_items", "ids", "items.trash", ["ids"]),
        ("restore_items", "ids", "items.restore", ["ids"]),
        ("sync_upsert", "system", "sync.upsert", ["system"]),
        ("sync_upsert", "collectionId", "sync.upsert", ["collectionId"]),
        ("sync_changes", "cursor", "sync.changes", ["cursor"]),
        ("sync_changes", "entities", "sync.changes", ["entities"]),
        ("sync_changes", "limit", "sync.changes", ["limit"]),
        ("sync_changes", "excludeOwn", "sync.changes", ["excludeOwn"]),
        ("list_activity", "limit", "history.list", ["limit"]),
        ("list_activity", "before", "history.list", ["before"]),
        ("list_activity", "batchId", "history.list", ["batchId"]),
        ("list_boards", "itemIds", "boards.list", ["itemIds"]),
        ("list_boards", "trashed", "boards.list", ["trashed"]),
        ("get_board", "id", "boards.get", ["id"]),
        ("view_board", "id", "boards.picture", ["id"]),
        ("view_board", "frameId", "boards.picture", ["frameId"]),
        ("get_references", "id", "boards.get", ["id"]),
        ("get_references", "frameId", "boards.picture", ["frameId"]),
        ("edit_board", "id", "boards.update", ["id"]),
        ("edit_board", "name", "boards.create", ["name"]),
        ("edit_board", "name", "boards.update", ["name"]),
        ("edit_board", "itemIds", "boards.create", ["itemIds"]),
        ("edit_board", "itemIds", "boards.addItems", ["itemIds"]),
        ("edit_board", "collectionId", "boards.create", ["collectionId"]),
        ("edit_board", "nodeIds", "boards.arrange", ["nodeIds"]),
        ("edit_board", "layout", "boards.create", ["layout"]),
        ("edit_board", "layout", "boards.addItems", ["layout"]),
        ("edit_board", "layout", "boards.arrange", ["layout"]),
        ("edit_board", "order", "boards.arrange", ["order"]),
        ("edit_board", "frameId", "boards.addItems", ["frameId"]),
    ]

    @Test func toolFieldsAreTheCommandsFields() throws {
        for (tool, field, command, path) in Self.fields {
            let schema = try #require(Catalog.toolsByName[tool]?.inputSchema["properties"]?[field])
            var contract = try Self.params(command)
            for key in path {
                contract = try #require(
                    key == "items" ? contract["items"] : contract["properties"]?[key],
                    "\(command) \(path)")
            }
            let problems = Self.compatible(schema, contract, "\(tool).\(field)")
            #expect(problems.isEmpty, "\(problems)")
        }
    }

    @Test func addInputsAreTheContractsInputsWithoutFiles() throws {
        let contract =
            try Self.params("items.add")["properties"]?["inputs"]?["items"]?["oneOf"]?.array ?? []
        let byKind = Dictionary(
            contract.compactMap { b in b["properties"]?["kind"]?["const"]?.string.map { ($0, b) } },
            uniquingKeysWith: { a, _ in a })
        #expect(byKind["file"] != nil)
        for tool in ["add_items", "sync_upsert"] {
            let inputs = try #require(Catalog.toolsByName[tool]?.inputSchema["properties"])
            let union =
                tool == "add_items"
                ? inputs["inputs"]?["items"] : inputs["records"]?["items"]?["properties"]?["input"]
            let branches = union?["oneOf"]?.array ?? []
            let kinds = branches.compactMap { $0["properties"]?["kind"]?["const"]?.string }
            #expect(kinds == ["url", "note", "image"])
            for branch in branches {
                let kind = branch["properties"]?["kind"]?["const"]?.string ?? ""
                let theirs = try #require(byKind[kind == "image" ? "data" : kind])
                let mine = branch.setting("properties", branch["properties"]?.setting("kind", nil))
                let problems = Self.compatible(
                    mine, theirs.setting("properties", theirs["properties"]?.setting("kind", nil)),
                    "\(tool).\(kind)")
                #expect(problems.isEmpty, "\(problems)")
            }
        }
        let record = try Self.params("sync.upsert")["properties"]?["records"]?["items"]
        let mine = Catalog.toolsByName["sync_upsert"]?.inputSchema["properties"]?["records"]?[
            "items"]
        for key in ["externalId", "externalUrl", "tags"] {
            let toolField = mine?["properties"]?[key] ?? .null
            let contractField = record?["properties"]?[key] ?? .null
            let problems = Self.compatible(toolField, contractField, key)
            #expect(problems.isEmpty, "\(problems)")
        }
    }

    @Test func annotationsAreTheTableInMcpMd() {
        // R D I O, docs/protocols/mcp.md "Tools".
        let table: [String: (Bool, Bool, Bool, Bool)] = [
            "library_info": (true, false, false, false),
            "library_colors": (true, false, false, false),
            "search_items": (true, false, false, false),
            "get_items": (true, false, false, false), "view_image": (true, false, false, false),
            "view_sheet": (true, false, false, false),
            "find_similar": (true, false, false, false),
            "get_selection": (true, false, false, false),
            "list_collections": (true, false, false, false),
            "list_tags": (true, false, false, false),
            "read_pdf": (true, false, false, false),
            "add_items": (false, false, false, true), "update_item": (false, true, true, false),
            "organize_items": (false, true, true, false),
            "edit_details": (false, true, false, false),
            "describe_pictures": (false, true, true, false),
            "edit_collection": (false, true, false, false),
            "edit_tag": (false, true, false, false), "trash_items": (false, true, true, false),
            "restore_items": (false, false, true, false), "sync_upsert": (false, true, true, true),
            "sync_changes": (true, false, false, false),
            "list_activity": (true, false, false, false),
            "undo": (false, true, false, false),
            "list_boards": (true, false, false, false), "get_board": (true, false, false, false),
            "view_board": (true, false, false, false),
            "get_references": (true, false, false, false),
            "edit_board": (false, true, false, false),
        ]
        #expect(Set(table.keys) == Set(Catalog.tools.map(\.name)))
        for tool in Catalog.tools {
            let listed = tool.listing["annotations"]
            let want = table[tool.name]!
            #expect(listed?["readOnlyHint"] == .bool(want.0), "\(tool.name)")
            #expect(listed?["destructiveHint"] == .bool(want.1), "\(tool.name)")
            #expect(listed?["idempotentHint"] == .bool(want.2), "\(tool.name)")
            #expect(listed?["openWorldHint"] == .bool(want.3), "\(tool.name)")
            // A read-only tool needs only the read scope; anything else needs more.
            #expect((tool.scope == .read) == want.0, "\(tool.name)")
        }
    }

    @Test func everyToolIsWellFormed() {
        for tool in Catalog.tools {
            let listing = tool.listing
            #expect(listing["inputSchema"]?["type"] == "object")
            #expect(listing["outputSchema"]?["type"] == "object")
            #expect(listing["outputSchema"]?["anyOf"]?.array?.count == 2)
            #expect(tool.description.count < 600, "\(tool.name): \(tool.description.count)")
            #expect(SocketProtocol.isValidLabel(tool.name.replacingOccurrences(of: "_", with: "-")))
        }
    }

    /// Every core command a tool uses is in the contract and open to MCP.
    @Test func commandsAreMcpCommands() {
        for name in [
            "boards.list", "boards.get", "boards.create", "boards.update", "boards.trash",
            "boards.restore", "boards.applyOps", "boards.addItems", "boards.arrange",
            "library.info", "library.colors", "items.query", "items.get", "items.media",
            "items.similar", "items.subjects",
            "collections.list", "searches.list",
            "tags.list",
            "items.add", "items.update", "collections.addItems", "collections.removeItems",
            "tags.add",
            "tags.remove", "collections.create", "collections.update", "collections.delete",
            "tags.rename", "tags.delete", "details.add", "details.update", "details.remove",
            "items.matches", "items.trash", "items.restore", "sync.upsert",
            "sync.changes",
            "history.list", "history.undo",
        ] {
            #expect(API.Commands.info(named: name)?.mcp == true, "\(name)")
        }
    }

    @Test func validatorAcceptsWhatTheSchemasDescribe() {
        let tool = Catalog.toolsByName["add_items"]!
        #expect(
            SchemaValidator.issues(
                [
                    "inputs": [
                        ["kind": "url", "url": "https://example.com"],
                        ["kind": "note", "text": "x"],
                    ]
                ],
                against: tool.inputSchema
            ).isEmpty)
        let issues = SchemaValidator.issues(
            ["inputs": [["kind": "note"], ["kind": "image", "mime": "image/png"]], "tags": [""]],
            against: tool.inputSchema)
        #expect(
            issues.map(\.path) == ["$.inputs[0].text", "$.inputs[1].base64", "$.tags[0]"])
        #expect(
            SchemaValidator.issues(
                ["id": "itm_x", "title": nil],
                against: Catalog.toolsByName["update_item"]!.inputSchema
            )
            .isEmpty)
    }
}
