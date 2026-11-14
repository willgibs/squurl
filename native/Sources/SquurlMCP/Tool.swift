import Foundation
import SquurlModels

/// One MCP tool: its static description and the fixed sequence of Core API calls it makes.
struct Tool: Sendable {
    struct Annotations: Sendable, Hashable {
        var readOnly: Bool
        var destructive: Bool
        var idempotent: Bool
        var openWorld: Bool

        static let read = Annotations(
            readOnly: true, destructive: false, idempotent: false, openWorld: false)
    }

    let name: String
    let title: String
    let description: String
    let inputSchema: JSON
    /// What `structuredContent` holds on success (an error result holds `{ error }` instead).
    let outputSchema: JSON
    let annotations: Annotations
    /// The scope the tool needs; checked before any call so a multi-step tool never half-runs.
    let scope: API.Scope
    let run: @Sendable (Context, Arguments) async throws -> ToolOutput

    /// The input schema is closed at the top: an argument the tool does not declare is refused
    /// as INVALID (a misspelt filter must not silently widen a search or a change). Inside an
    /// add input, fields the contract does not declare are dropped (`WriteTools.coreInput`).
    init(
        name: String, title: String, description: String, inputSchema: JSON, outputSchema: JSON,
        annotations: Annotations, scope: API.Scope,
        run: @escaping @Sendable (Context, Arguments) async throws -> ToolOutput
    ) {
        self.name = name
        self.title = title
        self.description = description
        self.inputSchema =
            inputSchema["additionalProperties"] == nil
            ? inputSchema.setting("additionalProperties", false) : inputSchema
        self.outputSchema = outputSchema
        self.annotations = annotations
        self.scope = scope
        self.run = run
    }

    var listing: JSON {
        [
            "name": .string(name), "title": .string(title), "description": .string(description),
            "inputSchema": inputSchema, "outputSchema": Schema.output(outputSchema),
            "annotations": [
                "title": .string(title), "readOnlyHint": .bool(annotations.readOnly),
                "destructiveHint": .bool(annotations.destructive),
                "idempotentHint": .bool(annotations.idempotent),
                "openWorldHint": .bool(annotations.openWorld),
            ],
        ]
    }
}

/// What a tool returns: a sentence the shim writes from numbers and fixed words only, the
/// structured result (library text lives only here), and any images.
struct ToolOutput: Sendable {
    var summary: String
    var structured: JSON
    var images: [ImageBlock] = []
}

/// An image content block.
struct ImageBlock: Sendable, Hashable {
    var base64: String
    var mimeType: String
}

/// Validated tool arguments.
struct Arguments: Sendable {
    let json: JSON

    subscript(key: String) -> JSON? {
        guard let value = json[key] else { return nil }
        return value
    }

    func string(_ key: String) -> String? { json[key]?.string }
    func int(_ key: String) -> Int? { json[key]?.int }
    func bool(_ key: String) -> Bool? { json[key]?.bool }
    func strings(_ key: String) -> [String] { json[key]?.array?.compactMap(\.string) ?? [] }
    func has(_ key: String) -> Bool { json[key] != nil }

    /// The members named in `keys` that are present, nulls included (a patch clears with null).
    func pick(_ keys: [String]) -> [String: JSON] {
        var out: [String: JSON] = [:]
        for key in keys { if let value = json[key] { out[key] = value } }
        return out
    }
}

/// Builders for the tools' JSON Schemas. Fields that feed a command are the contract's own
/// definitions (`ContractSchemas`), with only a description added and limits tightened.
enum Schema {
    static func object(
        _ properties: [String: JSON], required: [String] = [], closed: Bool = false
    ) -> JSON {
        var schema: [String: JSON] = ["type": "object", "properties": .object(properties)]
        if !required.isEmpty { schema["required"] = .array(required.map { .string($0) }) }
        if closed { schema["additionalProperties"] = false }
        return .object(schema)
    }

    static let empty: JSON = ["type": "object", "additionalProperties": false]

    static func array(_ items: JSON, min: Int? = nil, max: Int? = nil) -> JSON {
        var schema: [String: JSON] = ["type": "array", "items": items]
        if let min { schema["minItems"] = .int(min) }
        if let max { schema["maxItems"] = .int(max) }
        return .object(schema)
    }

    static func string(min: Int? = nil, max: Int? = nil) -> JSON {
        var schema: [String: JSON] = ["type": "string"]
        if let min { schema["minLength"] = .int(min) }
        if let max { schema["maxLength"] = .int(max) }
        return .object(schema)
    }

    static func integer(min: Int, max: Int, default value: Int? = nil) -> JSON {
        var schema: [String: JSON] = [
            "type": "integer", "minimum": .int(min), "maximum": .int(max),
        ]
        if let value { schema["default"] = .int(value) }
        return .object(schema)
    }

    static let boolean: JSON = ["type": "boolean"]

    static func enumeration(_ values: [String], default value: String? = nil) -> JSON {
        var schema: [String: JSON] = ["type": "string", "enum": .array(values.map { .string($0) })]
        if let value { schema["default"] = .string(value) }
        return .object(schema)
    }

    static func nullable(_ schema: JSON) -> JSON { ["anyOf": [schema, ["type": "null"]]] }

    static func described(_ schema: JSON, _ text: String) -> JSON {
        schema.setting("description", .string(text))
    }

    /// A contract definition, references resolved.
    static func contract(_ name: String) -> JSON { ContractSchemas.def(name) }

    /// A contract add input whose `kind` constant the tool names differently (`data` is
    /// `image` to an agent).
    static func addInput(_ name: String, kind: String? = nil) -> JSON {
        var schema = contract(name)
        if let kind {
            schema = schema.setting(
                "properties",
                schema["properties"]?.setting("kind", ["const": .string(kind), "type": "string"]))
        }
        return schema
    }

    /// The tools' add inputs: a link, a note or an image as base64. Never a file path.
    static let agentAddInput: JSON = [
        "oneOf": [
            addInput("AddUrlInput"), addInput("AddNoteInput"),
            addInput("AddDataInput", kind: "image"),
        ]
    ]

    /// An output schema that also admits the error shape every tool may return.
    static func output(_ success: JSON) -> JSON {
        let required = success["required"] ?? []
        var properties = success["properties"]?.object ?? [:]
        properties["error"] = object(
            [
                "code": ["type": "string"], "message": ["type": "string"],
                "retryable": ["type": "boolean"], "details": ["type": "object"],
                "issues": ["type": "array"],
            ], required: ["code", "message"])
        return [
            "type": "object", "properties": .object(properties),
            "anyOf": [["required": required], ["required": ["error"]]],
        ]
    }

    // Loose output pieces: truthful types without repeating the whole contract.
    static let anyObject: JSON = ["type": "object"]
    static let objects: JSON = ["type": "array", "items": ["type": "object"]]
    static let ids: JSON = ["type": "array", "items": ["type": "string"]]
    static let nullableID: JSON = ["type": ["string", "null"]]
    static let count: JSON = ["type": "integer", "minimum": 0]
}
