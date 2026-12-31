import Foundation
import SquurlModels
import SquurlStore

/// `boards.applyOps` (packages/api/README.md, "Boards"): what is wrong with a list of operations
/// whatever is on the board, and then each of them on a draft, seeing what the ones before it did.
enum BoardOps {
    static let command = "boards.applyOps"

    static func invalid(_ path: String, _ message: String, _ command: String = command) -> CoreError
    {
        .invalid(
            "\(command): invalid request",
            issues: [API.ValidationIssue(path: path, message: message)])
    }

    static func conflict(_ reason: String, _ message: String, _ details: [String: API.JSONValue])
        -> CoreError
    {
        CoreError(
            .conflict, message, details: details.merging(["reason": .string(reason)]) { $1 })
    }

    static func full(op: Int? = nil) -> CoreError {
        let most = API.Limits.boardNodesMax
        return conflict(
            "board_full", "a board holds at most \(most) things",
            limit(Double(most), of: "things", op: op))
    }

    /// Refuses a place or a size the core worked out that the contract cannot say.
    static func checkFits(_ values: [Double], op: Int? = nil) throws {
        let most = API.Limits.boardCoordMax
        if values.allSatisfy({ abs($0) <= most }) { return }
        throw conflict(
            "board_full", "there is no room on the board there",
            limit(most, of: "place", op: op))
    }

    private static func limit(_ limit: Double, of what: String, op: Int?)
        -> [String: API.JSONValue]
    {
        var details: [String: API.JSONValue] = ["of": .string(what), "limit": .number(limit)]
        if let op { details["op"] = .number(Double(op)) }
        return details
    }

    private static func missing(_ op: Int, _ what: String, _ id: String) -> CoreError {
        CoreError(
            .notFound, "\(what) \(id) does not exist",
            details: ["op": .number(Double(op)), "id": .string(id)])
    }

    // MARK: Shapes

    static func issues(_ ops: [API.BoardOp]) -> [API.ValidationIssue] {
        var issues: [API.ValidationIssue] = []
        func issue(_ path: String, _ message: String) {
            issues.append(API.ValidationIssue(path: path, message: message))
        }
        func check(_ crop: API.BoardCrop?, _ path: @autoclosure () -> String) {
            if let crop, !crop.isInPicture { issue(path(), "a crop ends inside the picture") }
        }
        func check(_ take: API.BoardTake?, _ path: @autoclosure () -> String) {
            if let take, take.kept == nil {
                issue(path(), "names neither a kind nor words; null takes it away")
            }
        }
        for (index, op) in ops.enumerated() {
            let at = "$.params.ops[\(index)]"
            switch op {
            case .add(let add):
                let node = add.node
                let kinds = [
                    node.item != nil, node.text != nil, node.color != nil, node.arrow != nil,
                    node.frame != nil,
                ]
                guard kinds.count(where: \.self) == 1 else {
                    issue(
                        "\(at).node", "needs exactly one of item, text, color, arrow and frame")
                    continue
                }
                for (name, side) in [("w", node.w), ("h", node.h)] {
                    if let side {
                        if side < 1, node.arrow == nil {
                            issue("\(at).node.\(name)", "must be at least 1")
                        }
                    } else if node.item == nil {
                        issue("\(at).node.\(name)", "only an item may leave out its size")
                    }
                }
                if node.frame != nil, node.frameId != nil {
                    issue("\(at).node.frameId", "a frame is never in a frame")
                }
                check(node.item?.crop, "\(at).node.item.crop")
                check(node.item?.lift?.from, "\(at).node.item.lift.from")
                check(node.item?.take, "\(at).node.item.take")
            case .set(let set):
                if !set.set.namesSomething { issue("\(at).set", "names nothing to change") }
                if case .set(let crop)? = set.set.item?.crop {
                    check(crop, "\(at).set.item.crop")
                }
                if case .set(let lift)? = set.set.item?.lift {
                    check(lift.from, "\(at).set.item.lift.from")
                }
                if case .set(let take)? = set.set.item?.take {
                    check(take, "\(at).set.item.take")
                }
            case .remove: break
            }
        }
        return issues
    }

    // MARK: Applying

    static func apply(_ ops: [API.BoardOp], to draft: inout BoardDraft) throws {
        // What the items of every add need, read at once.
        let added = ops.compactMap { op -> ItemID? in
            if case .add(let add) = op { add.node.item?.itemId } else { nil }
        }
        let items = try draft.items(Array(Set(added)))
        for (index, op) in ops.enumerated() {
            switch op {
            case .add(let op): try add(op.node, index, to: &draft, items: items)
            case .set(let op): try set(op, index, on: &draft)
            // A thing already gone is no error: what was asked for is so.
            case .remove(let op): draft.remove(op.id)
            }
        }
    }

    private static func add(
        _ input: API.BoardNodeInput, _ op: Int, to draft: inout BoardDraft,
        items: [ItemID: API.BoardItem]
    ) throws {
        if let id = input.id, try draft.isTaken(id) {
            throw conflict(
                "node_exists", "\(id.rawValue) already exists",
                ["op": .number(Double(op)), "id": .string(id.rawValue)])
        }
        var picture: API.BoardItem?
        if let item = input.item {
            guard let found = items[item.itemId] else {
                throw missing(op, "item", item.itemId.rawValue)
            }
            picture = found
        }
        if let frame = input.frameId {
            try checkFrame(frame, op, "$.params.ops[\(op)].node.frameId", on: &draft)
        }
        guard draft.count < API.Limits.boardNodesMax else { throw full(op: op) }

        let (w, h): (Double, Double)
        if let picture, input.w == nil || input.h == nil {
            let thing = BoardLayout.Thing(picture, crop: input.item?.crop)
            if let given = input.w {
                (w, h) = (given, max(1, given / thing.ratio))
            } else if let given = input.h {
                (w, h) = (max(1, given * thing.ratio), given)
            } else {
                (w, h) = thing.size
            }
            try checkFits([w, h], op: op)
        } else {
            (w, h) = (input.w ?? 0, input.h ?? 0)
        }
        let hundredth = BoardLayout.hundredth
        draft.add(
            API.BoardNode(
                id: input.id ?? draft.newID(), x: hundredth(input.x), y: hundredth(input.y),
                w: hundredth(w), h: hundredth(h),
                z: input.z ?? inFront(of: draft.top(in: input.frameId)), frameId: input.frameId,
                item: input.item.map {
                    API.BoardNodeItem(
                        itemId: $0.itemId, crop: $0.crop, lift: $0.lift, take: $0.take?.kept)
                },
                text: input.text.map {
                    API.BoardNodeText(
                        text: $0.text, face: $0.face ?? .sans, size: $0.size ?? .m,
                        bold: $0.bold ?? false, align: $0.align ?? .left, muted: $0.muted ?? false,
                        color: $0.color)
                },
                color: input.color,
                arrow: input.arrow.map { API.BoardNodeArrow(start: $0.start, bend: $0.bend ?? 0) },
                frame: input.frame.map { API.BoardNodeFrame(title: $0.title ?? "") }))
    }

    /// The order in front of everything up to `top`: the next whole number, from 1.
    static func inFront(of top: Double?) -> Double {
        min(max(0, (top ?? 0).rounded(.down)) + 1, API.Limits.boardCoordMax)
    }

    private static func set(_ op: API.BoardOpSet, _ index: Int, on draft: inout BoardDraft) throws {
        guard var node = draft.thing(op.id) else { throw missing(index, "thing", op.id.rawValue) }
        let at = "$.params.ops[\(index)]"
        for (part, patch) in [("expect", op.expect), ("set", op.set)] {
            if let kind = patch?.kindMissing(from: node) {
                throw invalid("\(at).\(part).\(kind)", "\(op.id.rawValue) has no \(kind)")
            }
        }
        if let expect = op.expect, !expect.holds(for: node) {
            throw conflict(
                "changed_since", "\(op.id.rawValue) has changed since",
                ["op": .number(Double(index)), "id": .string(op.id.rawValue)])
        }
        let set = op.set
        for (name, side) in [("w", set.w), ("h", set.h)] {
            if let side, side < 1, node.arrow == nil {
                throw invalid("\(at).set.\(name)", "must be at least 1")
            }
        }
        switch set.frameId {
        case .keep: break
        case .clear: node.frameId = nil
        case .set(let frame):
            if node.frame != nil {
                throw invalid("\(at).set.frameId", "a frame is never in a frame")
            }
            try checkFrame(frame, index, "\(at).set.frameId", on: &draft)
            node.frameId = frame
        }
        set.change(&node)
        draft.put(node)
    }

    private static func checkFrame(
        _ id: NodeID, _ op: Int, _ path: String, on draft: inout BoardDraft
    ) throws {
        guard let frame = draft.thing(id) else { throw missing(op, "frame", id.rawValue) }
        if frame.frame == nil { throw invalid(path, "\(id.rawValue) is not a frame") }
    }
}

extension API.BoardNodePatch {
    /// Whether it names a field: a kind with nothing in it, or a field a newer client knows, does
    /// not.
    var namesSomething: Bool {
        if x != nil || y != nil || w != nil || h != nil || z != nil || frameId != .keep {
            return true
        }
        return (item.map { $0 != API.BoardItemPatch() } ?? false)
            || (text.map { $0 != API.BoardTextPatch() } ?? false)
            || (color.map { $0 != API.BoardColorPatch() } ?? false)
            || (arrow.map { $0 != API.BoardArrowPatch() } ?? false)
            || (frame.map { $0 != API.BoardFramePatch() } ?? false)
    }

    /// The first kind it names that `node` is not.
    func kindMissing(from node: API.BoardNode) -> String? {
        if item != nil, node.item == nil { return "item" }
        if text != nil, node.text == nil { return "text" }
        if color != nil, node.color == nil { return "color" }
        if arrow != nil, node.arrow == nil { return "arrow" }
        if frame != nil, node.frame == nil { return "frame" }
        return nil
    }

    /// Whether `node` is what this says: a missing key is not compared, and `null` expects no
    /// value. Numbers are compared as the core keeps them.
    func holds(for node: API.BoardNode) -> Bool {
        func same<T: Equatable>(_ want: T?, _ now: T?) -> Bool { want == nil || want == now }
        func same<T: Hashable & Sendable>(_ want: API.Patch<T>?, _ now: T?) -> Bool {
            switch want {
            case nil, .keep?: true
            case .clear?: now == nil
            case .set(let value)?: now == value
            }
        }
        // Compared as the core keeps it.
        func holds(_ want: API.Patch<API.BoardTake>?, _ now: API.BoardTake?) -> Bool {
            if case .set(let take)? = want { return take.kept == now }
            return same(want, now)
        }
        let hundredth = BoardLayout.hundredth
        return same(x.map(hundredth), node.x) && same(y.map(hundredth), node.y)
            && same(w.map(hundredth), node.w) && same(h.map(hundredth), node.h)
            && same(z, node.z) && same(frameId, node.frameId)
            && same(item?.crop, node.item?.crop) && same(item?.lift, node.item?.lift)
            && holds(item?.take, node.item?.take)
            && same(text?.text, node.text?.text) && same(text?.face, node.text?.face)
            && same(text?.size, node.text?.size) && same(text?.bold, node.text?.bold)
            && same(text?.align, node.text?.align) && same(text?.muted, node.text?.muted)
            && same(text?.color, node.text?.color) && same(color?.color, node.color?.color)
            && same(arrow?.start, node.arrow?.start) && same(arrow?.bend, node.arrow?.bend)
            && same(frame?.title, node.frame?.title)
    }

    /// Changes the fields it names, but for the frame, and leaves every other as it is.
    func change(_ node: inout API.BoardNode) {
        let hundredth = BoardLayout.hundredth
        if let x { node.x = hundredth(x) }
        if let y { node.y = hundredth(y) }
        if let w { node.w = hundredth(w) }
        if let h { node.h = hundredth(h) }
        if let z { node.z = z }
        if let item, var now = node.item {
            now.crop = item.crop.applied(to: now.crop)
            now.lift = item.lift.applied(to: now.lift)
            now.take = item.take.applied(to: now.take)?.kept
            node.item = now
        }
        if let text, var now = node.text {
            now.text = text.text ?? now.text
            now.face = text.face ?? now.face
            now.size = text.size ?? now.size
            now.bold = text.bold ?? now.bold
            now.align = text.align ?? now.align
            now.muted = text.muted ?? now.muted
            now.color = text.color.applied(to: now.color)
            node.text = now
        }
        if let color = color?.color { node.color?.color = color }
        if let arrow, var now = node.arrow {
            now.start = arrow.start ?? now.start
            now.bend = arrow.bend ?? now.bend
            node.arrow = now
        }
        if let title = frame?.title { node.frame?.title = title }
    }
}
