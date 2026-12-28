import SquurlModels

/// The boards each item is on, as an agent reads them: `items.get` answers with the boards that hold
/// the items asked for, and a record says its own, a few by name.
enum BoardsOfItems {
    /// The most boards named in one record; `list_boards` with `itemIds` lists them all.
    static let shownMax = 10

    static let description =
        "An item that is on boards has boardCount and, in boards, the \(shownMax) changed last of them, each with its id and name; none of those in the Trash. list_boards with itemIds lists them all."

    static func add(_ boards: [JSON], to items: [JSON]) -> [JSON] {
        var on: [JSON: [JSON]] = [:]
        for board in boards {
            let short = JSON.object(Arguments(json: board).pick(["id", "name"]))
            for id in board["itemIds"]?.array ?? [] { on[id, default: []].append(short) }
        }
        return items.map { item in
            guard let id = item["id"], let its = on[id] else { return item }
            return item.setting("boardCount", .int(its.count))
                .setting("boards", .array(Array(its.prefix(shownMax))))
        }
    }
}
