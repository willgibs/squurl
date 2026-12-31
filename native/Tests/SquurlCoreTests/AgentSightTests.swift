import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// For an agent, and the command line, a hidden collection and what only it holds are not there: whatever
/// it asks with an id it had before is answered as it is for an id of nothing.
@Suite struct AgentSightTests {
    /// A library with a collection in sight and a hidden one, and the ids of what is out of sight.
    private struct Setting {
        let h: Harness
        let app: Session
        let agent: Session
        var hidden: [String: String] = [:]
        var seen: [String: String] = [:]

        init(_ kind: API.ClientKind = .agent) async throws {
            h = try Harness()
            app = try await h.session()
            agent = try await h.session(kind, scopes: [.read, .add, .organize, .canvas])
            func made(_ name: String, in parent: String? = nil) async throws -> String {
                var params: [String: Any] = ["name": name]
                params["parentId"] = parent
                let reply = try await app.send("collections.create", params)
                return try #require(
                    (reply.result["collection"] as? [String: Any])?["id"] as? String)
            }
            func filed(_ title: String, _ picture: String, _ place: String, _ tag: String)
                async throws -> (
                    item: String, activity: String
                )
            {
                let reply = try await app.send(
                    "items.add",
                    [
                        "inputs": [
                            [
                                "kind": "data", "mime": "image/png", "base64": picture,
                                "title": title,
                            ]
                        ], "collectionId": place,
                        "tags": [tag],
                    ])
                let outcomes = reply.result["outcomes"] as? [[String: Any]]
                return (
                    try #require(outcomes?.first?["id"] as? String),
                    try #require(reply.result["activityId"] as? String)
                )
            }
            seen["col"] = try await made("Posters")
            hidden["col"] = try await made("Northlight")
            hidden["inside"] = try await made("Campaign", in: hidden["col"])
            let shown = try await filed(
                "in sight", AgentSightTests.pixels, seen["col"] ?? "", "blue")
            let secret = try await filed(
                "under wraps", AgentSightTests.pixel, hidden["col"] ?? "", "codename")
            (seen["itm"], hidden["itm"]) = (shown.item, secret.item)
            (seen["act"], hidden["act"]) = (shown.activity, secret.activity)
            let detail = try await app.send(
                "details.add",
                [
                    "itemId": secret.item, "words": "the corner",
                    "place": ["x": 0, "y": 0, "width": 0.5, "height": 0.5],
                ])
            hidden["det"] = (detail.result["detail"] as? [String: Any])?["id"] as? String
            let search = try await app.send(
                "searches.create",
                [
                    "name": "At Northlight",
                    "conditions": [["type": "collection", "id": hidden["col"] ?? ""]],
                ])
            hidden["sch"] = (search.result["search"] as? [String: Any])?["id"] as? String
            for tag in try await app.send("tags.list").result["tags"] as? [[String: Any]] ?? [] {
                if tag["name"] as? String == "codename" { hidden["tag"] = tag["id"] as? String }
            }
            let board = try await app.send(
                "boards.create", ["name": "Wall", "itemIds": [shown.item, secret.item]])
            seen["brd"] = (board.result["board"] as? [String: Any])?["id"] as? String
            #expect(try await app.send("collections.hide", ["id": hidden["col"] ?? ""]).ok)
        }

        /// What an agent could learn of it by.
        var secrets: [String] {
            hidden.values.sorted() + [
                "Northlight", "Campaign", "codename", "under wraps", "the corner",
            ]
        }
    }

    static let pixels =
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGPQsDkBRAwQCgAeXgSxZHmiFwAAAABJRU5ErkJggg=="

    private static let nothing = "01JD3R5V8Q2W6Y9Z0A1B2C3D4E"

    /// Every command an agent may send, with the ids of what is out of sight in each of its places.
    private static func requests(_ s: [String: String], _ seen: [String: String]) -> [(
        String, [String: Any]
    )] {
        let (item, place, tag) = (s["itm"] ?? "", s["col"] ?? "", s["tag"] ?? "")
        let (own, ownItem, board) = (seen["col"] ?? "", seen["itm"] ?? "", seen["brd"] ?? "")
        let box = ["x": 0, "y": 0, "width": 0.5, "height": 0.5]
        let note = ["kind": "note", "text": "new"]
        return [
            ("items.query", ["filter": ["collectionIds": [place], "scope": "all"]]),
            ("items.query", ["filter": ["tagIds": [tag], "scope": "all"]]),
            ("items.query", ["filter": ["activityIds": [s["act"] ?? ""], "scope": "all"]]),
            ("items.query", ["filter": ["text": "wraps", "scope": "all"], "closest": true]),
            ("items.runs", ["filter": ["collectionIds": [place]]]),
            ("library.colors", ["filter": ["collectionIds": [place]]]),
            ("items.get", ["ids": [item, ownItem], "boards": true]),
            ("items.media", ["ids": [item], "variant": "original"]),
            ("items.sheet", ["ids": [item]]),
            ("items.sheet", ["filter": ["collectionIds": [place]]]),
            ("items.imageText", ["ids": [item]]),
            ("items.matches", ["ids": [item], "text": "wraps"]),
            ("items.similar", ["id": item]),
            ("items.pages", ["id": item]),
            ("items.pageText", ["id": item, "pages": [1]]),
            (
                "items.partColors",
                ["parts": [["id": item, "part": ["x": 0, "y": 0, "w": 1, "h": 1]]]]
            ),
            ("items.subjects", ["id": item]),
            ("items.cutout", ["id": item]),
            ("items.update", ["id": item, "title": "Mine"]),
            ("items.trash", ["ids": [item]]),
            ("items.restore", ["ids": [item]]),
            ("items.hide", ["ids": [item]]),
            ("items.unhide", ["ids": [item]]),
            ("items.add", ["inputs": [note], "collectionId": place]),
            ("details.add", ["itemId": item, "place": box, "words": "x"]),
            ("details.update", ["id": s["det"] ?? "", "words": "x"]),
            ("details.remove", ["id": s["det"] ?? ""]),
            (
                "descriptions.write",
                ["language": "en", "descriptions": [["id": item, "words": "x"]]]
            ),
            ("collections.create", ["name": "Mine", "parentId": place]),
            ("collections.update", ["id": place, "name": "Mine"]),
            ("collections.update", ["id": own, "coverItemId": item]),
            ("collections.update", ["id": own, "parentId": place]),
            ("collections.reorder", ["ids": [own, place]]),
            ("collections.delete", ["id": place]),
            ("collections.delete", ["id": s["inside"] ?? ""]),
            ("collections.addItems", ["id": place, "itemIds": [ownItem]]),
            ("collections.addItems", ["id": own, "itemIds": [item]]),
            ("collections.removeItems", ["id": place, "itemIds": [ownItem]]),
            ("collections.removeItems", ["id": own, "itemIds": [item]]),
            ("tags.add", ["name": "mine", "itemIds": [item]]),
            ("tags.remove", ["id": tag, "itemIds": [ownItem]]),
            ("tags.rename", ["id": tag, "name": "mine"]),
            ("tags.update", ["id": tag, "color": NSNull()]),
            ("tags.delete", ["id": tag]),
            ("boards.list", ["itemIds": [item]]),
            ("boards.create", ["name": "Mine", "itemIds": [item]]),
            ("boards.create", ["name": "Mine", "collectionId": place]),
            ("boards.addItems", ["id": board, "itemIds": [item]]),
            ("items.query", ["filter": ["text": "under wraps"], "sort": "best_match"]),
            ("items.query", ["filter": ["text": "codename", "scope": "all"]]),
            ("history.list", ["batchId": "bat_\(nothing)"]),
            ("history.undo", ["target": ["kind": "activity", "id": s["act"] ?? ""]]),
            (
                "sync.upsert",
                [
                    "system": "elsewhere", "collectionId": place,
                    "records": [["externalId": "1", "input": note]],
                ]
            ),
        ]
    }

    /// An answer with the ids in it told apart only by which was asked for.
    private static func plain(_ reply: Reply, _ ids: [String: String]) throws -> String {
        let data = try JSONSerialization.data(withJSONObject: reply.json, options: [.sortedKeys])
        var text = String(decoding: data, as: UTF8.self)
        for (kind, id) in ids { text = text.replacingOccurrences(of: id, with: "<\(kind)>") }
        // What was made, and when, differs from one answer to the next.
        for made in [
            #"[a-z]{3}_[0-9A-HJKMNP-TV-Z]{26}"#, #"\d{4}-\d\d-\d\dT[0-9:.]+Z"#,
            #""(rev|previousRev|total|seq|position|bytes)":[0-9.]+"#,
            #""cursor":"[^"]*""#,
        ] {
            text = text.replacingOccurrences(of: made, with: "#", options: .regularExpression)
        }
        return text
    }

    @Test(arguments: [API.ClientKind.agent, .cli])
    func anIdOfItIsAnsweredAsOneOfNothing(_ kind: API.ClientKind) async throws {
        let setting = try await Setting(kind)
        let none = Dictionary(
            uniqueKeysWithValues: zip(setting.hidden.sorted(by: <), "ABCDEFGH").map { one, last in
                (one.key, "\(one.value.prefix(4))\(Self.nothing.dropLast())\(last)")
            })
        let known = Self.requests(setting.hidden, setting.seen)
        let unknown = Self.requests(none, setting.seen)
        for ((command, params), (_, other)) in zip(known, unknown) {
            let reply = try await setting.agent.send(command, params)
            // What it did is taken back, so that both are asked of the same library.
            if let activity = reply.result["activityId"] as? String {
                try await setting.app.send(
                    "history.undo", ["target": ["kind": "activity", "id": activity]])
            }
            let answer = try Self.plain(reply, setting.hidden)
            let expected = try Self.plain(try await setting.agent.send(command, other), none)
            #expect(answer == expected, "\(command) \(params)")
            #expect(
                reply.code != "INTERNAL" && reply.code != "INVALID", "\(command): \(reply.json)")
            for secret in setting.secrets where !"\(params)".contains(secret) {
                #expect(!"\(reply.json)".contains(secret), "\(command) tells \(secret)")
            }
        }
        // Nothing was done to it, and the person has it as it was.
        let id = try #require(setting.hidden["itm"])
        let item =
            (try await setting.app.send("items.get", ["ids": [id]]).result["items"]
            as? [[String: Any]])?.first
        #expect(
            item?["title"] as? String == "under wraps" && (item?["details"] as? [Any])?.count == 1)
        #expect(item?["outOfSight"] as? Bool == true && item?["trashedAt"] == nil)
        await setting.h.core.stop()
    }

    /// The commands that take no id tell nothing of it either.
    @Test func whatListsAndCountsLeavesItOut() async throws {
        let setting = try await Setting()
        for (command, params) in [
            ("collections.list", [:]), ("tags.list", [:]), ("searches.list", [:]),
            ("library.info", [:]), ("history.list", ["limit": 100]), ("sync.changes", [:]),
            ("boards.list", [:]), ("boards.get", ["id": setting.seen["brd"] ?? ""]),
            ("items.query", ["filter": ["scope": "all"], "limit": 5000]), ("items.runs", [:]),
            ("items.sheet", [:]), ("view.get", [:]), ("library.colors", [:]),
        ] as [(String, [String: Any])] {
            let reply = try await setting.agent.send(command, params)
            #expect(reply.ok, "\(command): \(reply.json)")
            for secret in setting.secrets {
                #expect(!"\(reply.json)".contains(secret), "\(command) tells \(secret)")
            }
        }
        await setting.h.core.stop()
    }

    /// What the window has open is a person's, also when it is a hidden collection.
    @Test func theWindowSaysNothingOfIt() async throws {
        let setting = try await Setting()
        let (item, place) = (setting.hidden["itm"] ?? "", setting.hidden["col"] ?? "")
        for selected in [
            ["kind": "items", "ids": [item]] as [String: Any],
            [
                "kind": "all", "query": ["filter": ["collectionIds": [place]]],
                "except": [String](),
            ],
        ] {
            let set = try await setting.app.send(
                "view.set", ["collectionId": place, "itemId": item, "selected": selected])
            #expect(set.ok, "\(set.json)")
            let told = try await setting.agent.send("view.get")
            #expect(told.result["total"] as? Int == 0 && told.result["collection"] == nil)
            for secret in setting.secrets { #expect(!"\(told.json)".contains(secret)) }
        }
        await setting.h.core.stop()
    }

    /// However an id is written, and whatever the request is called.
    @Test func noOtherSpellingGetsBehindIt() async throws {
        let setting = try await Setting()
        let item = try #require(setting.hidden["itm"])
        let escaped = item.replacingOccurrences(of: "itm_", with: #"\u0069tm\u005f"#)
        let request =
            #"{"v":1,"id":"\#(item)","command":"items.get","params":{"ids":["\#(escaped)"]}}"#
        let reply = try await setting.agent.raw(Data(request.utf8))
        #expect(reply.id as? String == item)
        #expect(reply.result["missing"] as? [String] == [item])
        #expect((reply.result["items"] as? [Any])?.isEmpty == true)

        // The pages of a person's query, whose cursors can be guessed.
        _ = try await setting.app.notes(["one", "two", "three"])
        try await setting.app.send(
            "collections.addItems",
            [
                "id": setting.hidden["col"] ?? "",
                "itemIds": try await setting.app.notes(["four", "five"]),
            ])
        let page = try await setting.app.send(
            "items.query",
            ["filter": ["collectionIds": [setting.hidden["col"] ?? ""]], "limit": 1])
        #expect(page.result["total"] as? Int == 3)
        let next = try await setting.agent.send(
            "items.query", ["cursor": page.result["cursor"] as? String ?? ""])
        #expect(next.code == "CURSOR_EXPIRED")
        await setting.h.core.stop()
    }

    /// A picture of a board shows an agent the place of an item that is gone, and a person the item.
    @Test func aPictureOfABoardLeavesItsPlaceEmpty() async throws {
        let setting = try await Setting()
        let artist = BoardPictureTests.Artist()
        setting.h.core.draws(with: artist)
        let item = try #require(setting.hidden["itm"])
        for (session, shows) in [(setting.agent, false), (setting.app, true)] {
            let reply = try await session.send("boards.picture", ["id": setting.seen["brd"] ?? ""])
            #expect(reply.ok, "\(reply.json)")
            let sheet = try #require(artist.last?.sheet)
            #expect(sheet.nodes.count == 2)
            #expect(sheet.nodes.contains { $0.item?.itemId?.rawValue == item } == shows)
            #expect(sheet.records.contains { $0.id.rawValue == item } == shows)
            #expect(sheet.items.contains { $0.id.rawValue == item } == shows)
        }
        await setting.h.core.stop()
    }

    /// What an agent sends again is new to it, and is there the second time. The person is told that
    /// theirs is hidden.
    @Test func theSameContentIsNewToAnAgent() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent)
        let png = h.dir.url.appending(path: "a.png")
        try Data(base64Encoded: Self.pixel)!.write(to: png)
        let inputs: [[String: Any]] = [
            ["kind": "note", "text": "the same words"],
            ["kind": "url", "url": "https://example.com/same"],
            ["kind": "data", "mime": "image/png", "base64": Self.pixel, "fileName": "a.png"],
        ]
        func add(_ session: Session) async throws -> [[String: Any]] {
            try #require(
                try await session.send("items.add", ["inputs": inputs]).result["outcomes"]
                    as? [[String: Any]])
        }
        let first = try await add(app).compactMap { $0["id"] as? String }
        #expect(first.count == 3)
        let made = try await app.send("collections.create", ["name": "Northlight"])
        let place = (made.result["collection"] as? [String: Any])?["id"] as? String ?? ""
        try await app.send("collections.addItems", ["id": place, "itemIds": first])
        try await app.send("collections.hide", ["id": place])

        let theirs = try await add(app)
        #expect(theirs.map { $0["status"] as? String } == ["duplicate", "duplicate", "duplicate"])
        #expect(theirs.allSatisfy { $0["hidden"] as? Bool == true && $0["collectionIds"] == nil })

        let new = try await add(agent)
        #expect(new.map { $0["status"] as? String } == ["added", "added", "added"], "\(new)")
        let copies = new.compactMap { $0["id"] as? String }
        #expect(Set(copies).isDisjoint(with: first))
        let again = try await add(agent)
        #expect(
            again.map { $0["id"] as? String } == copies
                && again.allSatisfy { $0["status"] as? String == "duplicate" })
        // The person too is told of the one in sight.
        #expect(try await add(app).map { $0["id"] as? String } == copies)
        let items = try #require(
            try await agent.send("items.get", ["ids": copies]).result["items"] as? [[String: Any]])
        #expect(items[1]["url"] as? String == "https://example.com/same")
        try await app.send("collections.unhide", ["id": place])
        #expect(try await app.send("items.query").result["total"] as? Int == 6)
        await h.core.stop()
    }

    static let pixel =
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGM4YaMBRAwQCgAjXgSxbgN+HAAAAABJRU5ErkJggg=="

    /// Events tell an agent nothing of it, and tell a person as ever.
    @Test func noEventTellsOfIt() async throws {
        let setting = try await Setting()
        // One that comes after it was hidden: the other heard of it while it was in sight.
        let agent = try await setting.h.session(.agent)
        let app = setting.app
        let (item, place) = (setting.hidden["itm"] ?? "", setting.hidden["col"] ?? "")
        let changed = try await app.send("items.update", ["id": item, "title": "Changed"])
        #expect(changed.result["activityId"] is String)
        _ = try await app.send("collections.update", ["id": place, "name": "Northlight 2"])
        // What an agent may know is asked when it is told, and by the next step the item is in sight.
        await setting.h.core.announcer.drain()
        _ = try await app.send("collections.delete", ["id": place])
        let last = try await app.notes(["in sight again"])
        await setting.h.core.announcer.drain()
        await setting.h.core.stop()
        func heard(_ session: Session) async -> [String] {
            var all: [String] = []
            for await data in session.events { all.append(String(decoding: data, as: UTF8.self)) }
            return all
        }
        let told = await heard(agent).filter { $0.contains(#""event":"changes""#) }
        #expect(told.contains { $0.contains(last[0]) })
        for secret in setting.secrets where secret != setting.hidden["itm"] {
            #expect(!told.contains { $0.contains(secret) }, "\(secret)")
        }
        #expect(!told.contains { $0.contains(item) && $0.contains(#""entities":["item"]"#) })
        let person = await heard(app)
        #expect(person.contains { $0.contains(item) })
    }
}
