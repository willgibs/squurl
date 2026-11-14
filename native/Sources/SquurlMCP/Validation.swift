import Foundation

/// Checks tool arguments against the tool's own input schema before anything is sent, so a
/// handler only ever sees the shapes it declared. Covers the JSON Schema keywords the shim's
/// schemas use: type, properties, required, additionalProperties: false, items, enum, const,
/// minLength and maxLength (in Unicode code points, as Zod and JSON Schema count), minimum,
/// maximum, minItems, maxItems, oneOf and anyOf. `pattern` and `format` are left to the core,
/// which checks every request centrally and answers INVALID with its own issues.
enum SchemaValidator {
    static func issues(_ value: JSON, against schema: JSON, at path: String = "$")
        -> [ValidationIssue]
    {
        var found: [ValidationIssue] = []
        check(value, schema, path, &found)
        return Array(found.prefix(20))
    }

    private static func check(
        _ value: JSON, _ schema: JSON, _ path: String, _ found: inout [ValidationIssue]
    ) {
        if let branches = schema["oneOf"]?.array ?? schema["anyOf"]?.array {
            checkBranches(value, branches, path, &found)
            if schema["type"] == nil { return }
        }
        if let types = schema["type"] {
            let allowed = types.array?.compactMap(\.string) ?? [types.string].compactMap { $0 }
            guard allowed.contains(where: { matches(value, type: $0) }) else {
                found.append(
                    ValidationIssue(
                        path: path, message: "expected \(allowed.joined(separator: " or "))"))
                return
            }
        }
        if let constant = schema["const"], constant != value {
            found.append(ValidationIssue(path: path, message: "expected \(constant.serialized())"))
            return
        }
        if let options = schema["enum"]?.array, !options.contains(value) {
            let names = options.map { $0.serialized() }.joined(separator: ", ")
            found.append(ValidationIssue(path: path, message: "expected one of \(names)"))
            return
        }
        switch value {
        case .string(let text):
            let length = text.unicodeScalars.count
            if let min = schema["minLength"]?.int, length < min {
                found.append(ValidationIssue(path: path, message: "at least \(min) characters"))
            }
            if let max = schema["maxLength"]?.int, length > max {
                found.append(ValidationIssue(path: path, message: "at most \(max) characters"))
            }
        case .int, .double:
            let number: Double =
                if case .int(let int) = value {
                    Double(int)
                } else if case .double(let double) = value { double } else { 0 }
            if let min = schema["minimum"].flatMap(numberValue), number < min {
                found.append(ValidationIssue(path: path, message: "at least \(format(min))"))
            }
            if let max = schema["maximum"].flatMap(numberValue), number > max {
                found.append(ValidationIssue(path: path, message: "at most \(format(max))"))
            }
        case .array(let elements):
            if let min = schema["minItems"]?.int, elements.count < min {
                found.append(ValidationIssue(path: path, message: "at least \(min) entries"))
            }
            if let max = schema["maxItems"]?.int, elements.count > max {
                found.append(ValidationIssue(path: path, message: "at most \(max) entries"))
                return
            }
            if let items = schema["items"], items.object != nil {
                for (index, element) in elements.enumerated() where found.count < 20 {
                    check(element, items, "\(path)[\(index)]", &found)
                }
            }
        case .object(let members):
            for key in schema["required"]?.array?.compactMap(\.string) ?? []
            where members[key] == nil {
                found.append(ValidationIssue(path: "\(path).\(key)", message: "required"))
            }
            let properties = schema["properties"]?.object ?? [:]
            for key in members.keys.sorted() where found.count < 20 {
                if let property = properties[key] {
                    check(members[key]!, property, "\(path).\(key)", &found)
                } else if schema["additionalProperties"] == .bool(false) {
                    found.append(ValidationIssue(path: "\(path).\(key)", message: "unknown field"))
                }
            }
        default:
            break
        }
    }

    /// Valid if any branch is; otherwise reports the branch whose `kind` constant matches the
    /// value (the API's discriminated unions), or a single summary issue.
    private static func checkBranches(
        _ value: JSON, _ branches: [JSON], _ path: String, _ found: inout [ValidationIssue]
    ) {
        var firstFailure: [ValidationIssue]?
        for branch in branches {
            var branchIssues: [ValidationIssue] = []
            check(value, branch, path, &branchIssues)
            if branchIssues.isEmpty { return }
            if let kind = value["kind"], branch["properties"]?["kind"]?["const"] == kind {
                firstFailure = branchIssues
            }
        }
        if let firstFailure {
            found += firstFailure
        } else {
            let kinds = branches.compactMap { $0["properties"]?["kind"]?["const"]?.string }
            let message =
                kinds.isEmpty
                ? "matches none of the allowed shapes"
                : "expected kind to be one of \(kinds.joined(separator: ", "))"
            found.append(ValidationIssue(path: path, message: message))
        }
    }

    private static func matches(_ value: JSON, type: String) -> Bool {
        switch (type, value) {
        case ("null", .null), ("boolean", .bool), ("string", .string), ("array", .array),
            ("object", .object), ("number", .int), ("number", .double), ("integer", .int):
            true
        case ("integer", .double(let double)): double.rounded() == double && double.isFinite
        default: false
        }
    }

    private static func numberValue(_ value: JSON) -> Double? {
        switch value {
        case .int(let int): Double(int)
        case .double(let double): double
        default: nil
        }
    }

    private static func format(_ number: Double) -> String {
        number.rounded() == number && abs(number) < 1e15 ? String(Int(number)) : "\(number)"
    }
}
