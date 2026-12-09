import Foundation
import SquurlModels
import Testing

@testable import SquurlMCP

/// The MCP tools of 1.0.0, frozen in `packages/api/frozen/1.0.0/mcp-tools.json`: within 1.x no
/// tool is removed, its input follows the contract's rule for parameters and its output the
/// rule for results (`packages/api/README.md`, "Versions"). The file was written once by this
/// suite with `SQUURL_WRITE_FROZEN=1`; it is never edited (`packages/api/src/frozen.test.ts`
/// holds its checksum).
@Suite struct FrozenToolsTests {
    static let frozenFile = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().appending(path: "packages/api/frozen/1.0.0/mcp-tools.json")

    /// What an agent reads of each tool that the promise covers, in `tools/list` order.
    static var current: [JSON] {
        Catalog.tools.map { tool in
            let listing = tool.listing
            return [
                "name": .string(tool.name), "inputSchema": listing["inputSchema"] ?? .null,
                "outputSchema": listing["outputSchema"] ?? .null,
            ]
        }
    }

    static func frozen() throws -> [JSON] {
        try #require(JSON.parse(Data(contentsOf: frozenFile))?.array)
    }

    @Test func theToolsKeepEveryPromiseOf1_0_0() throws {
        if ProcessInfo.processInfo.environment["SQUURL_WRITE_FROZEN"] == "1",
            !FileManager.default.fileExists(atPath: Self.frozenFile.path)
        {
            let object = try JSONSerialization.jsonObject(with: JSON.array(Self.current).data)
            let text = try JSONSerialization.data(
                withJSONObject: object,
                options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
            try (text + Data("\n".utf8)).write(to: Self.frozenFile)
        }
        let breaks = FrozenSchema.breaks(was: try Self.frozen(), now: Self.current)
        #expect(breaks.isEmpty, "\(breaks.joined(separator: "\n"))")
    }

    /// The frozen list changed in memory, never on disk.
    private func broken(_ change: (inout [String: JSON]) -> Void) throws -> [String] {
        let was = try Self.frozen()
        var now = was
        let index = try #require(now.firstIndex { $0["name"]?.string == "search_items" })
        var tool = try #require(now[index].object)
        change(&tool)
        now[index] = .object(tool)
        return FrozenSchema.breaks(was: was, now: now)
    }

    private func edit(_ json: JSON?, _ path: [String], _ change: (inout JSON) -> Void) -> JSON {
        guard var json else { return .null }
        guard let key = path.first else {
            change(&json)
            return json
        }
        return json.setting(key, edit(json[key], Array(path.dropFirst()), change))
    }

    @Test(arguments: [
        ("a tool removed", "search_items: tool is gone"),
        ("an input property removed", "search_items input: limit: is gone"),
        ("an input made required", "search_items input: limit: is now required"),
        ("an input type changed", "search_items input: limit: type integer -> string"),
        ("an input maximum lowered", "search_items input: limit: maximum 100 -> 1"),
        ("an input minimum raised", "search_items input: limit: minimum 1 -> 5"),
        ("an output field removed", "search_items output: total: is gone"),
        ("an output field that may now be null", "search_items output: total: may now be null"),
        (
            "an output field no longer always present",
            "search_items output: total: is no longer always present"
        ),
    ])
    func eachBreakIsOneLineNamingTheToolAndTheProperty(_ change: String, _ line: String) throws {
        let lines: [String]
        switch change {
        case "a tool removed":
            let was = try Self.frozen()
            lines = FrozenSchema.breaks(
                was: was, now: was.filter { $0["name"]?.string != "search_items" })
        case "an input property removed":
            lines = try broken { tool in
                tool["inputSchema"] = edit(tool["inputSchema"], ["properties"]) {
                    $0 = $0.setting("limit", nil)
                }
            }
        case "an input made required":
            lines = try broken { tool in
                tool["inputSchema"] = edit(tool["inputSchema"], []) {
                    $0 = $0.setting("required", .array(($0["required"]?.array ?? []) + ["limit"]))
                }
            }
        case "an input type changed":
            lines = try broken { tool in
                tool["inputSchema"] = edit(tool["inputSchema"], ["properties", "limit"]) {
                    $0 = $0.setting("type", "string")
                }
            }
        case "an input maximum lowered":
            lines = try broken { tool in
                tool["inputSchema"] = edit(tool["inputSchema"], ["properties", "limit"]) {
                    $0 = $0.setting("maximum", 1)
                }
            }
        case "an input minimum raised":
            lines = try broken { tool in
                tool["inputSchema"] = edit(tool["inputSchema"], ["properties", "limit"]) {
                    $0 = $0.setting("minimum", 5)
                }
            }
        case "an output field removed":
            lines = try broken { tool in
                tool["outputSchema"] = edit(tool["outputSchema"], ["properties"]) {
                    $0 = $0.setting("total", nil)
                }
            }
        case "an output field no longer always present":
            lines = try broken { tool in
                tool["outputSchema"] = edit(tool["outputSchema"], []) {
                    $0 = $0.setting(
                        "anyOf", [["required": ["items", "cursor"]], ["required": ["error"]]])
                }
            }
        default:
            lines = try broken { tool in
                tool["outputSchema"] = edit(tool["outputSchema"], ["properties", "total"]) {
                    $0 = ["anyOf": [$0, ["type": "null"]]]
                }
            }
        }
        #expect(lines == [line], "\(lines.joined(separator: "\n"))")
    }

    @Test func growthIsAllowed() throws {
        var now = try Self.frozen()
        now.append(["name": "new_tool", "inputSchema": [:], "outputSchema": [:]])
        let index = try #require(now.firstIndex { $0["name"]?.string == "search_items" })
        let tool = now[index]
        let input = tool["inputSchema"] ?? .null
        let properties = (input["properties"] ?? [:]).setting("extra", ["type": "string"])
        now[index] = tool.setting("inputSchema", input.setting("properties", properties))
        #expect(FrozenSchema.breaks(was: try Self.frozen(), now: now) == [])
    }
}

/// The contract's rule, applied to the MCP tools' schemas (the TypeScript walk in
/// `packages/api/src/frozen.test.ts` applies it to the contract's own schema).
enum FrozenSchema {
    enum Side { case params, result }

    static func breaks(was: [JSON], now: [JSON]) -> [String] {
        let tools = Dictionary(
            now.compactMap { tool in tool["name"]?.string.map { ($0, tool) } },
            uniquingKeysWith: { first, _ in first })
        var out: [String] = []
        for tool in was {
            let name = tool["name"]?.string ?? "?"
            guard let current = tools[name] else {
                out.append("\(name): tool is gone")
                continue
            }
            for (key, side, label) in [
                ("inputSchema", Side.params, "input"), ("outputSchema", Side.result, "output"),
            ] {
                let a = tool[key] ?? .null
                let b = current[key] ?? .null
                var lines: [String] = []
                compare(Node(a, a), Node(b, b), side, "", &lines)
                out += lines.map { "\(name) \(label): \($0)" }
            }
        }
        return out
    }

    struct Node {
        var json: JSON
        var root: JSON
        init(_ json: JSON, _ root: JSON) {
            self.json = json
            self.root = root
        }
        var resolved: Node {
            var node = self
            for _ in 0..<50 {
                guard let ref = node.json["$ref"]?.string else { break }
                let name = ref.replacingOccurrences(of: "#/$defs/", with: "")
                if name == "JsonValue" { break }
                node.json = root["$defs"]?[name] ?? .null
            }
            return node
        }
        func child(_ json: JSON) -> Node { Node(json, root) }
    }

    static func number(_ json: JSON?) -> Double? {
        switch json {
        case .int(let value): Double(value)
        case .double(let value): value
        default: nil
        }
    }

    static func kind(_ json: JSON) -> String {
        if json["$ref"]?.string?.hasSuffix("/JsonValue") == true { return "JsonValue" }
        if json["oneOf"] != nil { return "union" }
        if json["anyOf"] != nil, json["type"] == nil { return "anyOf" }
        switch json["type"] {
        case .string(let type): return type
        case .array(let types): return types.compactMap(\.string).joined(separator: "|")
        default: return "any"
        }
    }

    /// A value or null, as the contract writes a nullable field.
    static func unwrapNull(_ node: Node) -> (Node, Bool) {
        if let options = node.json["anyOf"]?.array, options.count == 2 {
            let other = options.filter { $0["type"]?.string != "null" }
            if other.count == 1 { return (node.child(other[0]).resolved, true) }
        }
        // A tool's own schemas write a nullable field as a list of types.
        if var types = node.json["type"]?.array, types.contains(.null) || types.contains("null") {
            types.removeAll { $0 == "null" }
            var plain = node
            plain.json = node.json.setting("type", types.count == 1 ? types[0] : .array(types))
            return (plain, true)
        }
        return (node, false)
    }

    static func compare(
        _ was: Node, _ now: Node, _ side: Side, _ path: String, _ out: inout [String]
    ) {
        let (wasNode, wasNull) = unwrapNull(was.resolved)
        let (nowNode, nowNull) = unwrapNull(now.resolved)
        let a = wasNode.json
        let b = nowNode.json
        let at = path.isEmpty ? "" : "\(path): "
        if side == .params, wasNull, !nowNull { out.append("\(at)no longer accepts null") }
        if side == .result, !wasNull, nowNull { out.append("\(at)may now be null") }
        guard kind(a) == kind(b) else {
            out.append("\(at)type \(kind(a)) -> \(kind(b))")
            return
        }
        switch kind(a) {
        case "JsonValue", "any": return
        case "anyOf":
            if a["anyOf"] != b["anyOf"] { out.append("\(at)anyOf changed") }
            return
        case "union":
            compareUnion(wasNode, nowNode, side, path, &out)
            return
        default: break
        }
        if let value = a["const"], value != b["const"] { out.append("\(at)const changed") }
        if let values = a["enum"]?.array {
            if let kept = b["enum"]?.array {
                for value in values where !kept.contains(value) {
                    out.append("\(at)enum value \(value.string ?? value.serialized()) is gone")
                }
            } else if side == .result, b["const"] == nil {
                out.append("\(at)is no longer an enum")
            }
        }
        if side == .params {
            for key in ["maxLength", "maxItems", "maximum", "exclusiveMaximum"] {
                if let limit = number(b[key]), number(a[key]).map({ limit < $0 }) ?? true {
                    out.append(
                        "\(at)\(key) \(a[key]?.serialized() ?? "none") -> \(b[key]!.serialized())")
                }
            }
            for key in ["minLength", "minItems", "minimum", "exclusiveMinimum"] {
                if let limit = number(b[key]), number(a[key]).map({ limit > $0 }) ?? true {
                    out.append(
                        "\(at)\(key) \(a[key]?.serialized() ?? "none") -> \(b[key]!.serialized())")
                }
            }
            for key in ["pattern", "format"] where a[key] != b[key] {
                out.append("\(at)\(key) changed")
            }
            if a["const"] == nil, b["const"] != nil { out.append("\(at)now only one value") }
            if a["enum"] == nil, b["enum"] != nil { out.append("\(at)is now an enum") }
        }
        if kind(a) == "object" { compareObject(wasNode, nowNode, side, path, &out) }
        if kind(a) == "array" {
            if let items = a["items"] {
                if let other = b["items"] {
                    compare(wasNode.child(items), nowNode.child(other), side, path + "[]", &out)
                } else {
                    out.append("\(at)items changed")
                }
            }
            for (index, item) in (a["prefixItems"]?.array ?? []).enumerated() {
                let position = "\(path)[\(index)]"
                if let other = b["prefixItems"]?.array, index < other.count {
                    compare(wasNode.child(item), nowNode.child(other[index]), side, position, &out)
                } else {
                    out.append("\(position): position is gone")
                }
            }
        }
    }

    static func compareObject(
        _ was: Node, _ now: Node, _ side: Side, _ path: String, _ out: inout [String]
    ) {
        let a = was.json
        let b = now.json
        func name(_ key: String) -> String { path.isEmpty ? key : "\(path).\(key)" }
        let wasRequired = Set((a["required"]?.array ?? []).compactMap(\.string))
        let nowRequired = Set((b["required"]?.array ?? []).compactMap(\.string))
        for (key, property) in (a["properties"]?.object ?? [:]).sorted(by: { $0.key < $1.key }) {
            guard let other = b["properties"]?[key] else {
                out.append("\(name(key)): is gone")
                continue
            }
            if side == .result, wasRequired.contains(key), !nowRequired.contains(key) {
                out.append("\(name(key)): is no longer always present")
            }
            compare(was.child(property), now.child(other), side, name(key), &out)
        }
        if side == .params {
            for key in nowRequired.subtracting(wasRequired).sorted() {
                out.append("\(name(key)): is now required")
            }
        }
        // A tool's output is either its result or `{ error }`: `anyOf` lists what each requires.
        let wasBranches = (a["anyOf"]?.array ?? []).map {
            Set(($0["required"]?.array ?? []).compactMap(\.string))
        }
        let nowBranches = (b["anyOf"]?.array ?? []).map {
            Set(($0["required"]?.array ?? []).compactMap(\.string))
        }
        for (index, was) in wasBranches.enumerated() {
            let now = index < nowBranches.count ? nowBranches[index] : []
            let lost = side == .result ? was.subtracting(now) : now.subtracting(was)
            for key in lost.sorted() {
                out.append(
                    "\(name(key)): \(side == .result ? "is no longer always present" : "is now required")"
                )
            }
        }
        if let extra = a["additionalProperties"], extra.object != nil {
            if let other = b["additionalProperties"], other.object != nil {
                compare(was.child(extra), now.child(other), side, name("*"), &out)
            } else {
                out.append("\(name("*")): is gone")
            }
        }
    }

    static func compareUnion(
        _ was: Node, _ now: Node, _ side: Side, _ path: String, _ out: inout [String]
    ) {
        let wasAlternatives = (was.json["oneOf"]?.array ?? []).map { was.child($0).resolved }
        let nowAlternatives = (now.json["oneOf"]?.array ?? []).map { now.child($0).resolved }
        let at = path.isEmpty ? "" : "\(path): "
        func discriminator(_ alternatives: [Node]) -> String? {
            (alternatives.first?.json["properties"]?.object ?? [:]).keys.sorted().first { key in
                alternatives.allSatisfy { $0.json["properties"]?[key]?["const"] != nil }
            }
        }
        guard let key = discriminator(wasAlternatives), discriminator(nowAlternatives) == key
        else {
            if was.json["oneOf"] != now.json["oneOf"] { out.append("\(at)union changed") }
            return
        }
        for alternative in wasAlternatives {
            let value = alternative.json["properties"]?[key]?["const"] ?? .null
            let label = value.string ?? value.serialized()
            let child = path.isEmpty ? "<\(key)=\(label)>" : "\(path).<\(key)=\(label)>"
            if let match = nowAlternatives.first(where: {
                $0.json["properties"]?[key]?["const"] == value
            }) {
                compare(alternative, match, side, child, &out)
            } else {
                out.append("\(at)\(key) \(label) is gone")
            }
        }
    }
}
