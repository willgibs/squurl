import SquurlModels

/// The searches the user keeps under a name (`searches.list`, contract 1.1.0): an agent reads which
/// there are and asks for what one finds. Only the user makes and changes them.
enum KeptSearches {
    static let idDescription =
        "Only what this search of the user’s finds; ids come from list_collections. Without the other conditions."

    static let listDescription =
        "The searches the user keeps under a name. words and conditions say what each asks for, sort the order the user chose for it. A condition that is gone names something deleted, so the search finds nothing; so does a newer one, made by a later version of Squurl."

    /// Every one, in the user’s order; nil from a Squurl that knows none yet.
    static func list(_ context: Context) async throws -> [JSON]? {
        do {
            let all = try await context.call("searches.list")["searches"]?.array ?? []
            return all.map(short)
        } catch let error as ToolError where error.code == "UNKNOWN_COMMAND" {
            return nil
        }
    }

    /// Without the dates, and without its conditions written once more as ids.
    private static func short(_ search: JSON) -> JSON {
        var out: [String: JSON] = [:]
        for key in ["id", "name", "words", "conditions", "sort", "newer"] { out[key] = search[key] }
        return .object(out)
    }

    /// The arguments with `searchId` written out as the conditions it stands for, so everything
    /// after reads them as if the agent had given them. As they are without one, and beside a
    /// cursor, which goes on with the search it came from.
    static func written(_ args: Arguments, _ context: Context) async throws -> Arguments {
        guard let id = args["searchId"], !args.has("cursor") else { return args }
        let others = Set(ReadTools.conditions.keys).union(["ids"]).subtracting(["searchId"])
        if let other = others.sorted().first(where: args.has) {
            throw ToolError.invalid("searchId goes without \(other)", path: "$.\(other)")
        }
        let all = try await context.call("searches.list")["searches"]?.array ?? []
        guard let search = all.first(where: { $0["id"] == id }) else {
            throw ToolError.notFound("There is no such search; list_collections has them all.")
        }
        if let like = search["likeId"]?.string {
            throw ToolError.invalid(
                "This search asks for the pictures like one. Use find_similar with id \(like) and its other conditions.",
                path: "$.searchId")
        }
        var json = args.json.object ?? [:]
        json["searchId"] = nil
        json.merge(search["filter"]?.object ?? [:]) { own, _ in own }
        if json["sort"] == nil { json["sort"] = search["sort"] }
        return Arguments(json: .object(json))
    }
}
