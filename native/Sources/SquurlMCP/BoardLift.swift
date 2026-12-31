import SquurlModels

/// Things taken out of their pictures on a board, and put back: what the app's Lift does
/// (packages/canvas/src/lift.ts). A thing stays where it is on the board, and its box closes around it.
extension BoardTools {
    static func lift(
        _ out: Bool, _ board: JSON, _ args: Arguments, _ context: Context
    ) async throws -> ToolOutput {
        let named = args.strings("nodeIds")
        if args.has("at"), named.count != 1 {
            throw ToolError.invalid("name one picture in nodeIds with it", path: "$.at")
        }
        // Looked at once each, also when the board has to be read again.
        var seen: [String: [JSON]] = [:]
        var without = 0
        let result = try await revise(board, context) { nodes, items in
            without = 0
            var ops: [JSON] = []
            for id in named {
                guard let node = nodes.first(where: { $0["id"]?.string == id }) else {
                    throw ToolError.notFound("Something in nodeIds is not on the board.")
                }
                guard let item = node["item"], let itemId = item["itemId"],
                    let picture = Part(node, items.first { $0["id"] == itemId })
                else {
                    throw ToolError.invalid("\(id) is not a picture", path: "$.nodeIds")
                }
                if !out {
                    guard let lift = item["lift"] else { continue }
                    let from = lift["from"] ?? .null
                    ops.append(
                        set(
                            node, to: picture.box(of: Part.Crop(from) ?? .whole),
                            [
                                "crop": from, "lift": .null,
                            ]))
                    continue
                }
                guard item["lift"] == nil else { continue }
                if seen[id] == nil {
                    var params: [String: JSON] = ["id": itemId]
                    params["crop"] = picture.seen?.json
                    seen[id] =
                        try await context.call("items.subjects", .object(params))["subjects"]?
                        .array ?? []
                }
                let subjects = chosen(seen[id] ?? [], at: args["at"])
                guard let crop = Part.Crop.around(subjects.compactMap { Part.Crop($0["crop"]) })
                else {
                    without += 1
                    continue
                }
                var lift: [String: JSON] = ["at": .array(subjects.compactMap { $0["at"] })]
                lift["from"] = picture.seen?.json
                ops.append(
                    set(
                        node, to: picture.box(of: crop), ["crop": crop.json, "lift": .object(lift)])
                )
            }
            return ops
        }
        var done = await done(
            out ? "Lifted out of their pictures" : "Put back into their pictures", result, context)
        if without > 0 {
            done.summary += " Nothing stands out in \(counted(without, "picture")) of them."
        }
        return done
    }

    /// The thing at a point: the smallest whose box has it, or none.
    private static func chosen(_ subjects: [JSON], at point: JSON?) -> [JSON] {
        guard let x = point?["x"]?.double, let y = point?["y"]?.double else { return subjects }
        let there = subjects.compactMap { subject -> (JSON, Part.Crop)? in
            guard let crop = Part.Crop(subject["crop"]), crop.has(x, y) else { return nil }
            return (subject, crop)
        }
        return there.min { $0.1.w * $0.1.h < $1.1.w * $1.1.h }.map { [$0.0] } ?? []
    }

    private static func set(_ node: JSON, to box: BoardPlaces.Box, _ item: [String: JSON]) -> JSON {
        [
            "op": "set", "id": node["id"] ?? .null,
            "set": [
                "x": .double(box.x), "y": .double(box.y), "w": .double(box.w), "h": .double(box.h),
                "item": .object(item),
            ],
        ]
    }

    /// Where the whole of a cropped picture lies on the board.
    private struct Part {
        struct Crop {
            var x, y, w, h: Double
            static let whole = Crop(x: 0, y: 0, w: 1, h: 1)

            init(x: Double, y: Double, w: Double, h: Double) {
                (self.x, self.y, self.w, self.h) = (x, y, w, h)
            }
            init?(_ json: JSON?) {
                guard let x = json?["x"]?.double, let y = json?["y"]?.double,
                    let w = json?["w"]?.double, let h = json?["h"]?.double
                else { return nil }
                self.init(x: x, y: y, w: w, h: h)
            }
            var json: JSON { ["x": .double(x), "y": .double(y), "w": .double(w), "h": .double(h)] }

            func has(_ px: Double, _ py: Double) -> Bool {
                px >= x && py >= y && px <= x + w && py <= y + h
            }
            static func around(_ all: [Crop]) -> Crop? {
                guard let x = all.map(\.x).min(), let y = all.map(\.y).min(),
                    let right = all.map({ $0.x + $0.w }).max(),
                    let bottom = all.map({ $0.y + $0.h }).max()
                else { return nil }
                return Crop(x: x, y: y, w: min(1 - x, right - x), h: min(1 - y, bottom - y))
            }
        }
        var x, y, w, h: Double
        /// The part of it that shows, nil when that is all of it.
        var seen: Crop?

        init?(_ node: JSON, _ item: JSON?) {
            guard let box = Crop(node), box.w > 0, box.h > 0, let wide = item?["width"]?.double,
                let high = item?["height"]?.double, wide > 0, high > 0
            else { return nil }
            var crop = Crop(node["item"]?["crop"]) ?? .whole
            guard crop.w > 0, crop.h > 0 else { return nil }
            // Cut evenly where the box has another shape, as it is drawn (`shownPart`).
            let ratio = wide / high
            let (have, want) = (crop.w * ratio / crop.h, box.w / box.h)
            if have > want * 1.0001 {
                let w = crop.h * want / ratio
                (crop.x, crop.w) = (crop.x + (crop.w - w) / 2, w)
            } else if have < want * 0.9999 {
                let h = crop.w * ratio / want
                (crop.y, crop.h) = (crop.y + (crop.h - h) / 2, h)
            }
            (w, h) = (box.w / crop.w, box.h / crop.h)
            (x, y) = (box.x - crop.x * w, box.y - crop.y * h)
            seen = Crop(node["item"]?["crop"]) ?? (crop.w < 1 || crop.h < 1 ? crop : nil)
        }
        func box(of crop: Crop) -> BoardPlaces.Box {
            BoardPlaces.Box(x: x + crop.x * w, y: y + crop.y * h, w: crop.w * w, h: crop.h * h)
        }
    }
}
