import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// The ways round `AgentSight` that go by a name, a text, a count, a place or a time instead of an id,
/// and what an act of anyone may do to what is hidden.
@Suite struct HiddenFromAgentsTests {
    private typealias J = [String: Any]

    private static func made(_ s: Session, _ name: String, in parent: String? = nil) async throws
        -> String
    {
        var params: J = ["name": name]
        params["parentId"] = parent
        let reply = try await s.send("collections.create", params)
        return try #require((reply.result["collection"] as? J)?["id"] as? String)
    }
    private static func file(_ s: Session, _ ids: [String], _ place: String) async throws {
        #expect(try await s.send("collections.addItems", ["id": place, "itemIds": ids]).ok)
    }
    private static func hide(_ s: Session, _ id: String) async throws {
        #expect(try await s.send("collections.hide", ["id": id]).ok)
    }
    private static func undo(_ s: Session, _ id: Any?) async throws -> Reply {
        try await s.send(
            "history.undo", ["target": ["kind": "activity", "id": id as? String ?? ""]])
    }
    private static func undo(_ s: Session, batch: String) async throws -> Reply {
        try await s.send("history.undo", ["target": ["kind": "batch", "id": batch]])
    }
    private static func list(_ s: Session, _ command: String, _ field: String, _ params: J = [:])
        async throws -> [J]
    {
        try #require(try await s.send(command, params).result[field] as? [J])
    }
    private static func collections(_ s: Session, _ field: String = "collections") async throws
        -> [String]
    {
        (try await s.send("collections.list").result[field] as? [J] ?? []).compactMap {
            $0["name"] as? String
        }
    }
    private static func total(_ s: Session, _ filter: J = [:]) async throws -> Int? {
        try await s.send("items.query", ["filter": filter]).result["total"] as? Int
    }

    /// A hidden collection stays one when the one around it is deleted, whoever does that.
    @Test(arguments: [API.ClientKind.app, .agent])
    func deletingWhatIsAroundItLeavesItHidden(_ kind: API.ClientKind) async throws {
        let h = try Harness()
        let app = try await h.session()
        let who = kind == .app ? app : try await h.session(kind)
        let posters = try await Self.made(app, "Posters")
        _ = try await Self.made(app, "Plain", in: posters)
        let inside = try await Self.made(app, "Northlight", in: posters)
        let secret = try await app.notes(["wraps"])
        try await Self.file(app, secret, inside)
        try await Self.hide(app, inside)
        let gone = try await who.send("collections.delete", ["id": posters])
        #expect((gone.result["deletedIds"] as? [String])?.count == 2)
        #expect(!"\(gone.json)".contains(inside))
        #expect(try await Self.collections(app, "hidden") == ["Northlight"])
        #expect(try await Self.total(app) == 0)
        #expect(try await Self.undo(who, gone.result["activityId"]).ok)
        #expect(try await Self.collections(app) == ["Posters", "Plain"])
        let hidden = try await app.send("collections.list").result["hidden"] as? [J]
        #expect(hidden?.first?["parentId"] as? String == posters)
        await h.core.stop()
    }

    /// A folder does not go into a hidden collection for having its name.
    @Test(arguments: [API.ClientKind.app, .cli])
    func aFolderDoesNotFindItByName(_ kind: API.ClientKind) async throws {
        let h = try Harness()
        let app = try await h.session()
        let who = kind == .app ? app : try await h.session(kind)
        let north = try await Self.made(app, "Northlight")
        try await Self.hide(app, north)
        let root = try FolderMovesTests.fill(h.dir, ["Northlight/a.gif", "Other/b.gif"])
        let paths = ["Northlight", "Other"].map { root.appending(path: $0).path }
        let look = try await who.send("moves.look", ["paths": paths])
        let id = (look.result["move"] as? J)?["id"] as? String ?? ""
        let move = try #require(API.MoveID(id))
        _ = try await FolderMovesTests.until(h.core.moves, move, [.ready])
        #expect(try await who.send("moves.start", ["id": id]).ok)
        _ = try await FolderMovesTests.until(h.core.moves, move, [.ended])
        #expect(try await Self.collections(who).sorted() == ["Northlight", "Other"])
        #expect(try await Self.total(who) == 2)
        #expect(try await Self.total(app, ["collectionIds": [north]]) == 0)
        await h.core.stop()
    }

    /// Nor does a collection file, whose notes are looked for by their words.
    @Test func aCollectionFileDoesNotFindIt() async throws {
        let h = try Harness()
        let (app, cli) = (try await h.session(), try await h.session(.cli))
        let sent = try await Self.made(app, "Sent")
        let note = try await app.notes(["the brief says so"])
        try await Self.file(app, note, sent)
        let file = h.dir.url.appending(path: "Sent.squurl")
        #expect(try await app.send("collections.saveFile", ["id": sent, "path": file.path]).ok)
        try await Self.hide(app, sent)
        let look = try await cli.send("moves.look", ["paths": [file.path]])
        let id = (look.result["move"] as? J)?["id"] as? String ?? ""
        let move = try #require(API.MoveID(id))
        _ = try await FolderMovesTests.until(h.core.moves, move, [.ready])
        let ready = try await Self.list(cli, "moves.list", "moves").first?["collection"] as? J
        #expect((ready?["already"] as? J)?["items"] as? Int == 0)
        #expect((ready?["sameName"] as? [Any])?.isEmpty != false)
        #expect(try await cli.send("moves.start", ["id": id]).ok)
        _ = try await FolderMovesTests.until(h.core.moves, move, [.ended])
        #expect(try await Self.collections(cli) == ["Sent"])
        #expect(try await Self.total(cli) == 1)
        #expect(
            try await cli.send("items.get", ["ids": note]).result["missing"] as? [String] == note)
        await h.core.stop()
    }

    /// A tag that only hidden items carry is new to an agent that gives it, by the name it gave; one on
    /// nothing is told only when an agent made it.
    @Test func aTagIsNotToldByName() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        let ids = try await app.notes(["one", "two", "seen"])
        let north = try await Self.made(app, "Northlight")
        try await Self.file(app, Array(ids[0...1]), north)
        let theirs = try await app.send("tags.add", ["name": "CodeName", "itemIds": [ids[0]]])
        try await app.send("tags.add", ["name": "Other", "itemIds": [ids[1]]])
        try await Self.hide(app, north)
        let given = try await agent.send("tags.add", ["name": "codename", "itemIds": [ids[2]]])
        let tag = try #require(given.result["tag"] as? J)
        let first = try #require(theirs.result["tag"] as? J)
        #expect(given.result["created"] as? Bool == true)
        #expect(tag["name"] as? String == "codename" && tag["itemCount"] as? Int == 1)
        #expect(tag["createdAt"] as? String != first["createdAt"] as? String)
        #expect(!"\(try await agent.send("history.list").json)".contains("CodeName"))
        #expect(try await Self.undo(agent, given.result["activityId"]).ok)

        // Taken off the last hidden item, and gone with it: neither tells its name.
        try await app.send("tags.remove", ["id": first["id"] ?? "", "itemIds": [ids[0]]])
        try await app.send("items.trash", ["ids": [ids[1]]])
        #expect(try await app.send("items.emptyTrash").ok)
        #expect(try await Self.list(agent, "tags.list", "tags").isEmpty)
        #expect(try await agent.send("library.info").result["tagCount"] as? Int == 0)
        #expect(try await Self.list(app, "tags.list", "tags").count == 2)
        for command in ["history.list", "sync.changes"] {
            let told = "\(try await agent.send(command).json)"
            for secret in ["CodeName", "Other", first["id"] as? String ?? "", ids[0], ids[1]] {
                #expect(!told.contains(secret), "\(command) tells \(secret)")
            }
        }
        // Its own it goes on knowing.
        let own = try await agent.send("tags.add", ["name": "mood", "itemIds": [ids[2]]])
        let mood = (own.result["tag"] as? J)?["id"] as? String ?? ""
        let off = try await agent.send("tags.remove", ["id": mood, "itemIds": [ids[2]]])
        #expect(try await Self.list(agent, "tags.list", "tags").count == 1)
        #expect(try await Self.undo(agent, off.result["activityId"]).ok)
        await h.core.stop()
    }

    /// An undo that something hidden stands in the way of is refused without a word of what.
    @Test func aRefusalSaysNotWhat() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        let posters = try await Self.made(app, "Posters")
        let north = try await Self.made(app, "Northlight")
        try await Self.hide(app, north)
        let add = try await agent.send(
            "items.add",
            ["inputs": [["kind": "note", "text": "mine"]], "collectionId": posters])
        let item = (add.result["outcomes"] as? [J])?.first?["id"] as? String ?? ""
        try await Self.file(app, [item], north)
        let refs = try await agent.send("collections.create", ["name": "Refs"])
        let refsID = (refs.result["collection"] as? J)?["id"] as? String ?? ""
        let inside = try await Self.made(app, "Inside", in: refsID)
        try await Self.hide(app, inside)
        let secret = try await app.notes(["wraps"])
        try await Self.file(app, secret, north)
        let tag = try await agent.send("tags.add", ["name": "mood", "itemIds": [item]])
        try await app.send("tags.add", ["name": "mood", "itemIds": secret])
        for made in [add, refs, tag] {
            let reply = try await Self.undo(agent, made.result["activityId"])
            #expect(reply.code == "CONFLICT")
            #expect((reply.error["details"] as? J)?["reason"] as? String == "depends_on_later")
            for one in [north, inside, secret[0], "col_", "itm_", "tag_"] {
                #expect(!"\(reply.error)".contains(one))
            }
        }
        let nested = try await agent.send(
            "collections.update", ["id": refsID, "parentId": posters])
        let plain = try await agent.send(
            "collections.update", ["id": refsID, "parentId": refsID])
        #expect(nested.code == "CONFLICT")
        #expect(nested.error["message"] as? String == plain.error["message"] as? String)
        await h.core.stop()
    }

    /// A query's pages are only for the client that asked it.
    @Test func nobodyReadsOnInAnothersQuery() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        let ids = try await app.notes(["secret one", "secret two", "shared", "own"])
        let north = try await Self.made(app, "Northlight")
        try await Self.file(app, Array(ids[0...2]), north)
        try await Self.file(app, [ids[2]], try await Self.made(app, "Posters"))
        // Its own, from before, that asked for the collection by name.
        let before = try await agent.send(
            "items.query", ["filter": ["collectionIds": [north]], "limit": 1])
        try await Self.hide(app, north)
        for sort in ["newest", "best_match"] {
            _ = try await app.send(
                "items.query",
                ["filter": ["collectionIds": [north], "text": "secret"], "sort": sort, "limit": 1])
        }
        let own = try await agent.send("items.query", ["limit": 1])
        let parts = (own.result["cursor"] as? String ?? "").split(separator: ".").map(String.init)
        for number in 2...3 {
            for keys in ["9223372036854775807", "-9223372036854775807~-9223372036854775807"] {
                let made = [
                    parts[0], parts[1], "\(number)", keys, "itm_7ZZZZZZZZZZZZZZZZZZZZZZZZZ",
                ]
                let reply = try await agent.send(
                    "items.query", ["cursor": made.joined(separator: ".")])
                #expect(reply.code == "CURSOR_EXPIRED", "\(reply.json)")
            }
        }
        let old = try await agent.send(
            "items.query", ["cursor": before.result["cursor"] as? String ?? ""])
        #expect(old.code == "CURSOR_EXPIRED")
        let next = try await agent.send(
            "items.query", ["cursor": own.result["cursor"] as? String ?? ""])
        #expect((next.result["rows"] as? [Any])?.count == 1)
        await h.core.stop()
    }

    /// An agent knows collections by their places among those it sees, and can put one between two.
    @Test func placesShowNoGap() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        var ids: [String] = []
        for name in ["A", "Northlight", "B", "C", "D"] {
            ids.append(try await Self.made(app, name))
        }
        try await Self.hide(app, ids[1])
        func places() async throws -> [String] {
            try await Self.list(agent, "collections.list", "collections").map {
                "\($0["name"] ?? "")\($0["position"] ?? "")"
            }
        }
        #expect(try await places() == ["A1", "B2", "C3", "D4"])
        let moved = try await agent.send("collections.update", ["id": ids[4], "position": 1.5])
        #expect((moved.result["collection"] as? J)?["position"] as? Int == 2)
        #expect(try await places() == ["A1", "D2", "B3", "C4"])
        #expect(
            try await agent.send("collections.reorder", ["ids": [ids[3], ids[2], ids[4], ids[0]]])
                .ok)
        #expect(try await places() == ["C1", "B2", "D3", "A4"])
        await h.core.stop()
    }

    /// What it counts is what it sees, and an "all" of it touches no more.
    @Test func countsAreOfWhatItSees() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        let ids = try await app.notes(["one", "two", "three", "four"])
        let blue = try await app.send("tags.add", ["name": "blue", "itemIds": Array(ids[0...2])])
        let north = try await Self.made(app, "Northlight")
        try await Self.file(app, Array(ids[0...1]), north)
        try await Self.hide(app, north)
        let tag = (blue.result["tag"] as? J)?["id"] as? String ?? ""
        let told = try #require(
            try await Self.list(agent, "history.list", "activities").first {
                $0["command"] as? String == "tags.add"
            })
        #expect(told["summary"] as? String == "Tagged 1 item with blue")
        #expect((told["touched"] as? J)?["items"] as? Int == 1)
        let batch = told["batchId"] as? String ?? ""
        #expect(
            try await Self.list(agent, "history.list", "activities", ["batchId": batch]).count == 1)
        let deleted = try await agent.send("tags.delete", ["id": tag])
        #expect(deleted.result["untagged"] as? Int == 1)
        #expect(try await Self.list(agent, "tags.list", "tags").isEmpty)
        // On the hidden ones it stays, for the person to find it there.
        let item = (try await app.send("items.get", ["ids": [ids[0]]]).result["items"] as? [J])?
            .first
        #expect((item?["tags"] as? [J])?.count == 1)
        await h.core.stop()
    }

    @Test func descriptionsOfWhatItDoesNotSeeStay() async throws {
        let h = try Harness()
        let (app, agent, cli) = (
            try await h.session(), try await h.session(.agent), try await h.session(.cli)
        )
        let inputs = [AgentSightTests.pixel, AgentSightTests.pixels].map {
            ["kind": "data", "mime": "image/png", "base64": $0]
        }
        let ids =
            (try await app.send("items.add", ["inputs": inputs]).result["outcomes"] as? [J] ?? [])
            .compactMap { $0["id"] as? String }
        let written = try await agent.send(
            "descriptions.write",
            ["language": "en", "descriptions": ids.map { ["id": $0, "words": "a color"] }])
        #expect(written.ok, "\(written.json)")
        let north = try await Self.made(app, "Northlight")
        try await Self.file(app, [ids[0]], north)
        try await Self.hide(app, north)
        let removed = try await cli.send("descriptions.removeAll")
        #expect(removed.result["removed"] as? Int == 1)
        let item = (try await app.send("items.get", ["ids": [ids[0]]]).result["items"] as? [J])?
            .first
        #expect("\(item ?? [:])".contains("a color"))
        await h.core.stop()
    }

    /// A sync that comes again leaves a hidden item and its tie alone, and goes on when it is in sight.
    @Test func aSyncKeepsItsTie() async throws {
        let h = try Harness()
        let (app, cli) = (try await h.session(), try await h.session(.cli))
        func sync(_ title: String) async throws -> J {
            let input: J = ["kind": "note", "text": "from there", "title": title]
            let reply = try await cli.send(
                "sync.upsert",
                ["system": "elsewhere", "records": [["externalId": "1", "input": input]]])
            return try #require((reply.result["outcomes"] as? [J])?.first)
        }
        let first = try await sync("a")
        let id = try #require(first["id"] as? String)
        let north = try await Self.made(app, "Northlight")
        try await Self.file(app, [id], north)
        try await Self.hide(app, north)
        let again = try await sync("b")
        #expect(again["status"] as? String == "unchanged" && again["id"] as? String == id)
        #expect(try await Self.total(app) == 0)
        #expect(
            try await cli.send("items.get", ["ids": [id]]).result["missing"] as? [String] == [id])
        try await app.send("collections.unhide", ["id": north])
        let after = try await sync("b")
        #expect(after["status"] as? String == "updated" && after["id"] as? String == id)
        #expect(try await Self.total(app) == 1)
        await h.core.stop()
    }

    /// The copy an agent made is found again when the first is gone.
    @Test func aCopyIsFoundWithoutTheFirst() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        let inputs: [J] = [
            ["kind": "data", "mime": "image/png", "base64": AgentSightTests.pixel],
            ["kind": "url", "url": "https://example.com/one"],
        ]
        func add(_ s: Session) async throws -> [String] {
            (try await s.send("items.add", ["inputs": inputs]).result["outcomes"] as? [J] ?? [])
                .compactMap { $0["id"] as? String }
        }
        let first = try await add(app)
        let north = try await Self.made(app, "Northlight")
        try await Self.file(app, first, north)
        try await Self.hide(app, north)
        let copies = try await add(agent)
        #expect(copies.count == 2 && Set(copies).isDisjoint(with: first))
        try await app.send("items.trash", ["ids": first])
        #expect(try await app.send("items.deleteForever", ["ids": first]).ok)
        #expect(try await add(agent) == copies)
        #expect(try await add(app) == copies)
        await h.core.stop()
    }

    /// What was deleted while it was out of sight is told neither at once nor when its activity is no
    /// longer kept.
    @Test func itsEndIsNotTold() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        let ids = try await app.notes(["one", "two"])
        let north = try await Self.made(app, "Northlight")
        try await Self.file(app, ids, north)
        try await Self.hide(app, north)
        try await app.send("items.trash", ["ids": [ids[0]]])
        #expect(try await app.send("items.emptyTrash").ok)
        try await app.send("collections.delete", ["id": north])
        func check(_ when: String) async throws {
            for command in ["history.list", "sync.changes"] {
                let told = "\(try await agent.send(command).json)"
                #expect(!told.contains(north) && !told.contains(ids[0]), "\(command), \(when)")
                #expect(!told.contains("Northlight"), "\(command), \(when)")
            }
        }
        try await check("at once")
        try await h.core.store.pool.write { db in
            _ = try LibraryStore.pruneActivity(
                db, before: Int64(Date().timeIntervalSince1970 * 1000) + 60_000)
        }
        try await check("later")
        // Its item is in sight again, and can be told of.
        #expect(try await Self.total(agent) == 1)
        await h.core.stop()
    }

    /// A batch with something hidden in it is listed for its other parts, and not undone as a whole.
    @Test func aBatchIsToldInPart() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        let batch = BatchID.generate()
        func add(_ text: String) async throws -> String {
            let reply = try await agent.send(
                "items.add", ["inputs": [["kind": "note", "text": text]]], batch: batch)
            return try #require((reply.result["outcomes"] as? [J])?.first?["id"] as? String)
        }
        let first = try await add("b1")
        _ = try await add("b2")
        let north = try await Self.made(app, "Northlight")
        try await Self.file(app, [first], north)
        try await Self.hide(app, north)
        let told = try await Self.list(
            agent, "history.list", "activities", ["batchId": batch.rawValue])
        #expect(told.count == 1)
        let whole = try await Self.undo(agent, batch: batch.rawValue)
        #expect(whole.code == "CONFLICT" && !"\(whole.error)".contains(first))
        #expect(try await Self.undo(agent, told.first?["id"]).ok)
        #expect(try await Self.total(app, ["scope": "all"]) == 1)
        await h.core.stop()
    }

    /// Paging the history goes on from an activity that was hidden meanwhile.
    @Test func historyGoesOnFromAHiddenOne() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        let ids = try await app.notes(["one", "two"])
        let own = try await app.send("items.update", ["id": ids[0], "title": "x"])
        // Among many of the same instant: none is left out or comes twice.
        for n in 0..<12 { try await app.send("items.update", ["id": ids[1], "title": "y\(n)"]) }
        let before: J = ["before": own.result["activityId"] ?? "", "limit": 1]
        let page = try await Self.list(agent, "history.list", "activities", before)
        #expect(page.count == 1)
        let north = try await Self.made(app, "Northlight")
        try await Self.file(app, [ids[0]], north)
        try await Self.hide(app, north)
        let after = try await Self.list(agent, "history.list", "activities", before)
        #expect(after.first?["id"] as? String == page.first?["id"] as? String)
        await h.core.stop()
    }

    @Test func aSearchForSomethingHiddenIsNotTold() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        let ids =
            (try await app.send(
                "items.add",
                [
                    "inputs": [
                        ["kind": "data", "mime": "image/png", "base64": AgentSightTests.pixel]
                    ]
                ]
            ).result["outcomes"] as? [J] ?? []).compactMap { $0["id"] as? String }
        let tag = try await app.send("tags.add", ["name": "codename", "itemIds": ids])
        let id = (tag.result["tag"] as? J)?["id"] as? String ?? ""
        for (name, condition) in [
            ("All codename", ["type": "tag", "id": id]),
            ("Like it", ["type": "like", "id": ids[0]]),
        ] {
            #expect(
                try await app.send("searches.create", ["name": name, "conditions": [condition]]).ok)
        }
        #expect(
            try await app.send(
                "searches.create", ["name": "Mine", "words": "poster", "conditions": [J]()]
            ).ok)
        let north = try await Self.made(app, "Northlight")
        try await Self.file(app, ids, north)
        try await Self.hide(app, north)
        let told = try await Self.list(agent, "searches.list", "searches")
        #expect(told.map { "\($0["name"] ?? "")\($0["position"] ?? "")" } == ["Mine1"])
        await h.core.stop()
    }

    /// Hiding and unhiding end what an agent reads on from, and only an agent's.
    @Test func hidingEndsAnAgentsCursors() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        let ids = try await app.notes(["one", "two"])
        let north = try await Self.made(app, "Northlight")
        try await Self.file(app, [ids[0]], north)
        func cursor(_ s: Session) async throws -> Any {
            try await s.send("library.info").result["latestCursor"] ?? [:]
        }
        func code(_ s: Session, _ at: Any) async throws -> String? {
            let reply = try await s.send("sync.changes", ["cursor": at])
            return reply.ok ? nil : reply.code
        }
        let (mine, theirs) = (try await cursor(app), try await cursor(agent))
        let hid = try await app.send("collections.hide", ["id": north])
        #expect(try await code(agent, theirs) == "CURSOR_EXPIRED")
        #expect(try await code(app, mine) == nil)
        let next = try await cursor(agent)
        #expect(try await code(agent, next) == nil)
        try await app.send("items.update", ["id": ids[0], "title": "changed while hidden"])
        #expect(try await code(agent, next) == nil)
        #expect(try await Self.undo(app, hid.result["activityId"]).ok)
        #expect(try await code(agent, next) == "CURSOR_EXPIRED")
        #expect("\(try await agent.send("sync.changes").json)".contains(ids[0]))
        // Its events say the same as its own library.info.
        let last = try await app.notes(["three"])
        await h.core.announcer.drain()
        let epoch = (try await cursor(agent) as? J)?["epoch"] as? String ?? "?"
        await h.core.stop()
        var told = false
        for await data in agent.events {
            let text = String(decoding: data, as: UTF8.self)
            if text.contains(last[0]), text.contains(#""event":"changes""#) {
                told = text.contains(epoch)
            }
        }
        #expect(told)
    }

    /// A library that deleted collections but never hid one is asked nothing more.
    @Test func historyIsNotSlowedByADeletion() async throws {
        let h = try Harness()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        try await app.send("collections.delete", ["id": try await Self.made(app, "Gone")])
        #expect(try await !h.core.store.keepsFromAgents())
        #expect(try await Self.list(agent, "history.list", "activities").count == 2)
        await h.core.stop()
    }
}
