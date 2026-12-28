import Foundation
import SquurlModels

/// `get_selection` (docs/protocols/mcp.md, "Tools"): what the user has selected and open in Squurl's
/// window, `view.get` with the items' records.
enum SelectionTool {
    /// The words of one thing on a board that come with it; `get_board` has them whole.
    static let wordsMax = 500

    static let getSelection = Tool(
        name: "get_selection", title: "Get what is selected",
        description:
            "What the user has selected in Squurl’s window now, and what is open in it: a picture shown large, a board, a collection. Call it when the user points at something without naming it: “these”, “this picture”, “the ones I have selected”, “what I am looking at”; do not guess. Then look with view_sheet (pass the ids) or view_image. Items come in the order the user sees them; total counts all, and the cursor gets more. Ask again each time: nothing tells you when the selection changes. \(dataNotice)",
        inputSchema: Schema.object([
            "limit": Schema.integer(min: 1, max: 100, default: 30),
            "cursor": Schema.described(
                Schema.contract("Cursor"),
                "The cursor from the previous page. It ends when the user selects something else."),
        ]),
        outputSchema: Schema.object(
            [
                "window": Schema.described(Schema.boolean, "Whether Squurl has a window open."),
                "item": Schema.described(
                    nullableObject, "The item open large, alone in the window; null when none is."),
                "board": Schema.described(
                    nullableObject, "The board that is open: id, name; null when none is."),
                "collection": Schema.described(
                    nullableObject, "The collection that is open: id, name; null when none is."),
                "total": Schema.described(
                    Schema.count,
                    "How many are selected, on all pages: items, or things on the open board."),
                "items": Schema.described(
                    Schema.objects,
                    "The items selected, on this page. On a board, those that the things selected show."
                ),
                "nodes": Schema.described(
                    Schema.objects,
                    "Only on a board: the things selected on it, from the top left, as get_board gives them (item, text, color, arrow or frame). wordsCut: the words go on; get_board has them whole."
                ),
                "cursor": Schema.nullableID,
                "boardsNotAllowed": Schema.described(
                    Schema.boolean,
                    "true: this agent may not see boards, so it is never told whether one is open."),
            ], required: ["window", "item", "board", "collection", "total", "items", "cursor"]),
        annotations: .read, scope: .read
    ) { context, args in
        var params = args.pick(["cursor"])
        params["limit"] = .int(args.int("limit") ?? 30)
        let view: JSON
        do {
            view = try await context.call("view.get", .object(params))
        } catch var error as ToolError where error.code == "CURSOR_EXPIRED" {
            error.sentence = selectedAnew
            throw error
        }
        let selected = view["itemIds"]?.array ?? []
        let open = view["itemId"]
        let ids = selected + (open.map { selected.contains($0) ? [] : [$0] } ?? [])
        let records = try await ItemRecords.fetch(ids, context).found
        let summaries = Dictionary(
            records.map { ($0["id"] ?? .null, ItemRecords.summary($0)) },
            uniquingKeysWith: { first, _ in first })
        var structured: [String: JSON] = [
            "window": view["window"] ?? false, "item": open.flatMap { summaries[$0] } ?? .null,
            "board": view["board"] ?? .null, "collection": view["collection"] ?? .null,
            "total": view["total"] ?? 0, "items": .array(selected.compactMap { summaries[$0] }),
            "cursor": view["cursor"] ?? .null,
        ]
        if let nodes = view["nodes"]?.array { structured["nodes"] = .array(nodes.map(shortened)) }
        if view["boardsNotAllowed"]?.bool == true { structured["boardsNotAllowed"] = true }
        return ToolOutput(
            summary: sentence(view) + DescribeTool.notice(records), structured: .object(structured))
    }

    static let selectedAnew = "Something else is selected now; ask again without a cursor."
    static let withoutBoards =
        " This agent may not see boards, so it is not told whether one is open."

    /// What there is, as numbers and fixed words.
    static func sentence(_ view: JSON) -> String {
        guard view["window"]?.bool == true else {
            return
                "Squurl has no window open, so nothing is selected. Ask the user to open it and select what they mean."
        }
        let isOnBoard = !(view["board"] ?? .null).isNull
        var open: [String] = []
        if view["itemId"] != nil { open.append("One item is open large.") }
        if isOnBoard { open.append("A board is open.") }
        if !(view["collection"] ?? .null).isNull { open.append("A collection is open.") }

        let total = view["total"]?.int ?? 0
        let returned = (view[isOnBoard ? "nodes" : "itemIds"]?.array ?? []).count
        let what = counted(total, isOnBoard ? "thing" : "item")
        let more = !(view["cursor"] ?? .null).isNull
        let selected =
            switch (total, open.isEmpty) {
            case (0, true):
                "Nothing is selected or open. If the user means something, ask them to select it. Hidden items and the Trash are never told."
            case (0, false): "Nothing is selected."
            case (_, _) where returned == total: "\(what) \(total == 1 ? "is" : "are") selected."
            default:
                "\(what) \(total == 1 ? "is" : "are") selected; returning \(returned), in the order the user sees them.\(more ? " Pass the cursor for more." : "")"
            }
        let boards = view["boardsNotAllowed"]?.bool == true ? withoutBoards : ""
        return (open + [selected]).joined(separator: " ") + boards
    }

    /// A thing on a board, with at most `wordsMax` characters of its words.
    private static func shortened(_ node: JSON) -> JSON {
        guard let words = node["text"]?["text"]?.string, words.count > wordsMax,
            let text = node["text"]
        else { return node }
        return node.setting("text", text.setting("text", .string(String(words.prefix(wordsMax)))))
            .setting("wordsCut", true)
    }

    private static let nullableObject: JSON = ["type": ["object", "null"]]
}
