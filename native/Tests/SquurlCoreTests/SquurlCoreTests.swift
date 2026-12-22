import Foundation
import GRDB
import SquurlIngest
import SquurlModels
import SquurlStore
import Testing

@testable import SquurlCore

@Suite struct DispatchTests {
    @Test func everyCoreLayerCommandHasARouteAndNothingElseDoes() {
        // Service-layer commands (clients, Inbox) belong to the app-level service, not the core.
        #expect(
            Set(Routes.table.keys).union(Routes.notYet)
                == Set(API.Commands.all(in: .core).map(\.name)))
        #expect(Set(Routes.table.keys).isDisjoint(with: Routes.notYet))
        for info in API.Commands.all(in: .core) where !Routes.notYet.contains(info.name) {
            #expect(Routes.table[info.name]?.info == info)
        }
        #expect(!API.Commands.all(in: .service).isEmpty)
    }

    @Test func unknownCommandsAndUnreadableRequests() async throws {
        let h = try Harness()
        let app = try await h.session()
        let unknown = try await app.send("items.explode", id: "x1")
        #expect(unknown.code == "UNKNOWN_COMMAND" && unknown.id as? String == "x1")
        let garbage = try await app.raw(Data("[1, 2".utf8))
        #expect(garbage.code == "INVALID" && garbage.id is NSNull)
        let noID = try await app.raw(Data(#"{"v":1,"command":"library.info","params":{}}"#.utf8))
        #expect(noID.code == "INVALID" && noID.id is NSNull)
        let badVersion = try await app.raw(
            Data(#"{"v":2,"id":"a","command":"library.info","params":{}}"#.utf8))
        #expect(
            badVersion.code == "INVALID" && badVersion.issues.first?["path"] as? String == "$.v")
    }

    @Test func oversizedRequestsAreInvalidAtTheRoot() async throws {
        let h = try Harness()
        let app = try await h.session()
        var data = Data(
            #"{"v":1,"id":"big","command":"items.add","params":{"inputs":[{"kind":"note","text":""#
                .utf8)
        data.append(Data(repeating: 0x61, count: API.Limits.maxRequestBytes))
        data.append(Data(#""}]}}"#.utf8))
        let reply = try await app.raw(data)
        #expect(reply.code == "INVALID" && reply.id as? String == "big")
        #expect(reply.issues.count == 1 && reply.issues.first?["path"] as? String == "$")
    }

    @Test func anOversizedRequestIsOnlyScannedForItsID() {
        func id(_ text: String) -> String? { JSONGuard.topLevelID(Data(text.utf8)) }
        #expect(id(#"{"v":1,"id":"a"}"#) == "a")
        // Only the top-level id counts, wherever it is and whatever comes before it.
        #expect(
            id(
                #" { "params" : {"id":"inner","x":[1,{"id":"deeper"}],"s":"\"id\":\"no\""}, "n": -1.5e3, "t": true, "id" : "outer" } "#
            )
                == "outer")
        #expect(id(#"{"id":"A\"b"}"#) == #"A"b"#)
        #expect(id(#"{"params":{"id":"inner"}}"#) == nil)
        #expect(id(#"{"id":7}"#) == nil)
        #expect(id(#"{"id":""}"#) == nil)
        #expect(id("{\"id\":\"\(String(repeating: "x", count: 65))\"}") == nil)
        #expect(id(#"["id","a"]"#) == nil)
        #expect(id(#"{"params":{"text":"unterminated"#) == nil)
    }

    @Test func everyValidationProblemIsReported() async throws {
        let h = try Harness()
        let app = try await h.session()
        // Three bad values: two fail decoding (an enum and an id), one fails validate().
        let reply = try await app.send(
            "items.query",
            ["limit": 0, "sort": "sideways", "filter": ["batchId": "itm_nope", "text": "x"]])
        let paths = Set(reply.issues.compactMap { $0["path"] as? String })
        #expect(paths == ["$.params.sort", "$.params.filter.batchId", "$.params.limit"])
        // A missing required value stops collecting.
        let missing = try await app.send("items.get", [:])
        #expect(
            missing.code == "INVALID" && missing.issues.first?["path"] as? String == "$.params.ids")
        // null is not a value for an optional key that is not a patch.
        let null = try await app.send("items.query", ["sort": NSNull()])
        #expect(null.code == "INVALID")
        // Unknown keys are ignored; a patch null clears.
        #expect(try await app.send("library.info", ["future": true]).ok)
    }

    @Test func urlsMustParseWithAHost() async throws {
        let h = try Harness()
        let app = try await h.session()
        let ids = try await app.notes(["n"])
        for url in ["https://[::1", "http://"] {
            let add = try await app.send("items.add", ["inputs": [["kind": "url", "url": url]]])
            #expect(add.code == "INVALID", "\(url)")
        }
        let update = try await app.send(
            "items.update", ["id": ids[0], "sourceUrl": "https://[::1"])
        #expect(update.code == "INVALID")
        let upsert = try await app.send(
            "sync.upsert",
            [
                "system": "x",
                "records": [
                    [
                        "externalId": "1", "externalUrl": "https://[::1",
                        "input": ["kind": "note", "text": "t"],
                    ]
                ],
            ])
        #expect(upsert.code == "INVALID")
        let clear = try await app.send("items.update", ["id": ids[0], "sourceUrl": NSNull()])
        #expect(clear.ok)
    }

    @Test func internalErrorsLeakNoDetail() async throws {
        let h = try Harness()
        let error = DatabaseError(
            resultCode: .SQLITE_ERROR, message: "no such column: secret",
            sql: "SELECT secret FROM /Users/someone/x")
        let api = h.core.apiError(error, command: "items.get")
        #expect(api.code == .internal)
        #expect(!api.message.contains("secret") && !api.message.contains("/Users"))
        let busy = h.core.apiError(DatabaseError(resultCode: .SQLITE_BUSY), command: "items.add")
        #expect(busy.code == .libraryLocked && busy.retryable == true)
    }
}

@Suite struct ScopeTests {
    @Test func scopesAreCheckedCentrally() async throws {
        let h = try Harness()
        let reader = try await h.session(.agent, scopes: [.read])
        let reply = try await reader.send("items.add", ["inputs": [["kind": "note", "text": "x"]]])
        #expect(reply.code == "SCOPE_DENIED")
        #expect((reply.error["details"] as? [String: Any])?["scope"] as? String == "add")
        #expect(try await reader.send("library.info").ok)
    }

    @Test func onlyTheAppMayHoldSettingsOrDestroy() async throws {
        let h = try Harness()
        for kind in [API.ClientKind.agent, .extension, .phone, .cli] {
            await #expect(throws: SessionError.scopeNotAllowed(.destroy, kind)) {
                _ = try await h.session(kind, scopes: [.read, .destroy])
            }
        }
        let app = try await h.session()
        let info = try await app.send("library.info")
        #expect((info.result["caller"] as? [String: Any])?["kind"] as? String == "app")
    }

    @Test func allowedCommandsHoldASessionToAList() async throws {
        let h = try Harness()
        let ext = try await h.session(
            .extension, scopes: [.read, .add],
            options: SessionOptions(allowedCommands: ["library.info", "items.add"]))
        #expect(try await ext.send("library.info").ok)
        let denied = try await ext.send("items.query")
        #expect(denied.code == "SCOPE_DENIED" && denied.reason == "command_not_allowed")
        // The allow-list is checked before the scope and before the params, as in the mock.
        let noScope = try await ext.send("tags.add", ["name": "x", "itemIds": []])
        #expect(noScope.code == "SCOPE_DENIED" && noScope.reason == "command_not_allowed")
        let badParams = try await ext.send("items.get", ["ids": "nope"])
        #expect(badParams.code == "SCOPE_DENIED" && badParams.reason == "command_not_allowed")
    }

    @Test func fileInputsNeedTheAppTheCLIOrAFileRoot() async throws {
        let h = try Harness()
        let root = h.dir.url.appending(path: "inbox", directoryHint: .isDirectory)
        let outside = h.dir.url.appending(path: "elsewhere", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
        let inside = root.appending(path: "a.txt")
        try Data("inside".utf8).write(to: inside)
        let secret = outside.appending(path: "secret.txt")
        try Data("secret".utf8).write(to: secret)
        // A link inside the root to a file outside it.
        let link = root.appending(path: "link.txt")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: secret)

        func add(_ session: Session, _ path: URL) async throws -> [String: Any] {
            let reply = try await session.send(
                "items.add", ["inputs": [["kind": "file", "path": path.path]]])
            return (reply.result["outcomes"] as? [[String: Any]])?.first ?? [:]
        }
        let agent = try await h.session(.agent)
        #expect(
            (try await add(agent, inside)["error"] as? [String: Any])?["code"] as? String
                == "SCOPE_DENIED")

        let importer = try await h.session(
            .agent, name: "importer", options: SessionOptions(fileRoots: [root]))
        #expect(try await add(importer, inside)["status"] as? String == "added")
        #expect(
            (try await add(importer, link)["error"] as? [String: Any])?["code"] as? String
                == "SCOPE_DENIED")
        #expect(
            (try await add(importer, secret)["error"] as? [String: Any])?["code"] as? String
                == "SCOPE_DENIED")
        // Inside the root but not a regular file.
        let folder = root.appending(path: "folder", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let notAFile = try await add(importer, folder)
        #expect((notAFile["error"] as? [String: Any])?["code"] as? String == "INVALID")

        let cli = try await h.session(.cli)
        #expect(try await add(cli, secret)["status"] as? String == "added")
    }

    @Test func otherClientsUndoOnlyTheirOwnWithoutForce() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent)
        let appAdd = try await app.send("items.add", ["inputs": [["kind": "note", "text": "a"]]])
        let appActivity = try #require(appAdd.result["activityId"] as? String)
        let denied = try await agent.send(
            "history.undo", ["target": ["kind": "activity", "id": appActivity]])
        #expect(denied.code == "SCOPE_DENIED" && denied.reason == "not_own_activity")
        let own = try await agent.send("items.add", ["inputs": [["kind": "note", "text": "b"]]])
        let ownActivity = try #require(own.result["activityId"] as? String)
        let forced = try await agent.send(
            "history.undo", ["target": ["kind": "activity", "id": ownActivity], "force": true])
        #expect(forced.code == "SCOPE_DENIED" && forced.reason == "force_not_allowed")
        #expect(
            try await agent.send(
                "history.undo", ["target": ["kind": "activity", "id": ownActivity]]
            )
            .ok)
    }
}

@Suite struct HandlerTests {
    @Test func historyListsByClientAndPages() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent, name: "Helper")
        _ = try await app.notes(["a"])
        _ = try await agent.notes(["b"])
        _ = try await agent.notes(["c"])
        let mine = try await app.send(
            "history.list", ["clientId": agent.caller.id.rawValue, "limit": 1])
        let first = try #require((mine.result["activities"] as? [[String: Any]])?.first)
        #expect(
            first["clientName"] as? String == "Helper" && mine.result["hasMore"] as? Bool == true)
        let next = try await app.send(
            "history.list",
            ["clientId": agent.caller.id.rawValue, "before": first["id"] as Any, "limit": 5])
        #expect((next.result["activities"] as? [[String: Any]])?.count == 1)
        #expect(next.result["hasMore"] as? Bool == false)
    }

    @Test func collectionAndTagEdgeCases() async throws {
        let h = try Harness()
        let app = try await h.session()
        let created = try await app.send("collections.create", ["name": "   "])
        #expect(created.code == "INVALID")
        let posters = try await app.send("collections.create", ["name": "Posters"])
        let id = try #require((posters.result["collection"] as? [String: Any])?["id"] as? String)
        let rev = try #require((posters.result["collection"] as? [String: Any])?["rev"] as? Int)
        let cover = try await app.send(
            "collections.update", ["id": id, "coverItemId": "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"])
        #expect(cover.code == "NOT_FOUND")
        _ = try await app.send("collections.update", ["id": id, "name": "Prints"])
        let stale = try await app.send(
            "collections.update", ["id": id, "name": "Late", "expectedRev": rev])
        #expect(stale.code == "CONFLICT" && stale.reason == "stale_rev")
        let missing = try await app.send(
            "collections.addItems",
            ["id": "col_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", "itemIds": ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"]])
        #expect(missing.code == "NOT_FOUND")
        let untag = try await app.send(
            "tags.remove",
            ["id": "tag_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", "itemIds": ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"]])
        #expect(untag.code == "NOT_FOUND")
        let rename = try await app.send(
            "tags.rename", ["id": "tag_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", "name": "x"])
        #expect(rename.code == "NOT_FOUND")
        let undoBatch = try await app.send(
            "history.undo", ["target": ["kind": "batch", "id": "bat_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"]])
        #expect(undoBatch.code == "NOT_FOUND")
    }

    @Test func queryCursorsCarryTheFilterAndExpireAcrossCores() async throws {
        let h = try Harness()
        let app = try await h.session()
        _ = try await app.notes((0..<5).map { "poster \($0)" } + ["other"])
        let first = try await app.send(
            "items.query", ["filter": ["text": "poster"], "sort": "oldest", "limit": 2])
        #expect(first.result["total"] as? Int == 5)
        let cursor = try #require(first.result["cursor"] as? String)
        var seen = (first.result["rows"] as? [[Any]] ?? []).count
        var next: String? = cursor
        while let current = next {
            let page = try await app.send("items.query", ["cursor": current, "limit": 2])
            seen += (page.result["rows"] as? [[Any]] ?? []).count
            next = page.result["cursor"] as? String
        }
        #expect(seen == 5)
        // Another core over the same library does not know this cursor.
        let other = Core(store: h.core.store)
        let stranger = try await other.openSession(
            id: h.core.store.appClientID, name: "app", kind: .app, scopes: Harness.allScopes)
        #expect(try await stranger.send("items.query", ["cursor": cursor]).code == "CURSOR_EXPIRED")
    }

    @Test func mutationsAnnounceChanges() async throws {
        let h = try Harness()
        let app = try await h.session()
        let agent = try await h.session(.agent)
        var events = app.events.makeAsyncIterator()
        let ids = try await agent.notes(["hello"])
        var kinds: [String] = []
        var itemIDs: [String] = []
        for _ in 0..<2 {
            guard let data = await events.next(),
                let event = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            else { break }
            kinds.append(event["event"] as? String ?? "")
            itemIDs += event["itemIds"] as? [String] ?? []
        }
        #expect(Set(kinds) == ["changes", "agent.activity"])
        #expect(itemIDs == ids)
    }

    /// A command-line tool that stays connected and only reads: no `changes` event follows a read,
    /// so the app hears of it from `agent.activity`, as it does of an agent's read.
    @Test func aCommandLineToolsReadIsAnnouncedAtOnce() async throws {
        let h = try Harness()
        let app = try await h.session()
        let cli = try await h.session(.cli, scopes: [.read])
        let events = app.events
        let heard = Task { () -> Data? in
            for await data in events {
                let event = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                if event?["event"] as? String == "agent.activity" { return data }
            }
            return nil  // cancelled: nothing was announced in time
        }
        #expect(try await cli.send("items.query", ["limit": 1]).ok)
        // Far more than it takes, so a busy machine cannot fail it; the page adds half a second.
        let deadline = Task {
            try await Task.sleep(for: .seconds(10))
            heard.cancel()
        }
        let data = try #require(await heard.value)
        deadline.cancel()
        let read = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(read["clientKind"] as? String == "cli")
        #expect(read["command"] as? String == "items.query")
        #expect(read["activityId"] is String)
        #expect(read["touched"] == nil)
    }

    @Test func concurrentRequestsFromManySessions() async throws {
        let h = try Harness()
        var sessions: [Session] = []
        for index in 0..<4 {
            sessions.append(try await h.session(.agent, name: "agent \(index)"))
        }
        let all = sessions
        try await withThrowingTaskGroup(of: Void.self) { group in
            for (index, session) in all.enumerated() {
                group.addTask {
                    for n in 0..<10 {
                        let reply = try await session.send(
                            "items.add",
                            ["inputs": [["kind": "note", "text": "s\(index) n\(n)"]]], id: "r\(n)")
                        #expect(reply.ok && reply.id as? String == "r\(n)")
                        #expect(try await session.send("items.query", ["limit": 5]).ok)
                    }
                }
            }
            try await group.waitForAll()
        }
        let app = try await h.session()
        #expect(try await app.send("library.info").result["itemCount"] as? Int == 40)
    }

    @Test func changesEventsFollowCommitOrderWithTheirOwnCursor() async throws {
        let h = try Harness()
        let watcher = try await h.session()
        var sessions: [Session] = []
        for index in 0..<4 {
            sessions.append(try await h.session(.extension, name: "writer \(index)"))
        }
        let all = sessions
        let perSession = 15
        try await withThrowingTaskGroup(of: Void.self) { group in
            for (index, session) in all.enumerated() {
                group.addTask {
                    for n in 0..<perSession {
                        let ids = try await session.notes(["s\(index) n\(n)"])
                        _ = try await session.send("tags.add", ["name": "t\(n)", "itemIds": ids])
                    }
                }
            }
            try await group.waitForAll()
        }
        // The last seq each activity wrote, from the feed itself.
        let feed = try await watcher.send("sync.changes", ["limit": 10_000])
        var lastSeq: [String: Int] = [:]
        for change in feed.result["changes"] as? [[String: Any]] ?? [] {
            if let activity = change["activityId"] as? String, let seq = change["seq"] as? Int {
                lastSeq[activity] = max(lastSeq[activity] ?? 0, seq)
            }
        }
        let expected = all.count * perSession * 2
        #expect(lastSeq.count == expected)
        var seen: [(activity: String, seq: Int)] = []
        var events = watcher.events.makeAsyncIterator()
        while seen.count < expected, let data = await events.next() {
            let event = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
            guard event["event"] as? String == "changes" else { continue }
            let cursor = try #require(event["cursor"] as? [String: Any])
            seen.append(
                (try #require(event["activityId"] as? String), try #require(cursor["seq"] as? Int)))
        }
        #expect(seen.count == expected)
        // Each activity once, in commit order, with the position right after it (never the
        // end of the feed at the time the event was built).
        #expect(Set(seen.map(\.activity)).count == expected)
        #expect(zip(seen, seen.dropFirst()).allSatisfy { $0.seq < $1.seq })
        for entry in seen { #expect(lastSeq[entry.activity] == entry.seq, "\(entry.activity)") }
    }
}

@Suite struct IngestTests {
    /// A 2 x 3 PNG (as in the add-and-get scenario).
    static let png =
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEUlEQVR4nGOwiq+xiq9hQKEAQrQGf77G3PgAAAAASUVORK5CYII="

    @Test func addsAreSizedAtOnceAndColouredByTheWorker() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        var events = h.core.ingestEvents().makeAsyncIterator()
        let add = try await app.send(
            "items.add",
            [
                "inputs": [
                    ["kind": "data", "mime": "image/png", "base64": Self.png],
                    ["kind": "note", "text": "no file, no ingest"],
                ]
            ])
        let id = try #require(
            (add.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        // The header probe sized it during the add, before the worker ran.
        let early = try await app.send("items.get", ["ids": [id]])
        let item = try #require((early.result["items"] as? [[String: Any]])?.first)
        #expect(item["width"] as? Int == 2 && item["height"] as? Int == 3)

        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        let query = try await app.send("items.query", ["filter": ["kinds": ["image"]]])
        let row = try #require((query.result["rows"] as? [[Any]])?.first)
        #expect(row[3] is Int)
        let later = try await app.send("items.get", ["ids": [id]])
        let colour = (later.result["items"] as? [[String: Any]])?.first?["color"]
        #expect(colour is Int)
        // The shell can follow progress; nothing new goes on the wire.
        var seen: [IngestEvent] = []
        while seen.count < 50, let event = await events.next() {
            seen.append(event)
            if case .appearance(let done) = event, done.rawValue == id { break }
        }
        #expect(seen.contains(.appearance(ItemID(unchecked: id))))
        await h.core.stop()
    }

    @Test func mediaReadyFollowsIngestAndItemsMediaDescribesTheFiles() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let agent = try await h.session(.agent, scopes: [.read])
        var events = app.events.makeAsyncIterator()
        let add = try await app.send(
            "items.add",
            [
                "inputs": [
                    ["kind": "data", "mime": "image/png", "base64": Self.png],
                    ["kind": "note", "text": "no media"],
                ]
            ])
        let outcomes = try #require(add.result["outcomes"] as? [[String: Any]])
        let id = try #require(outcomes.first?["id"] as? String)
        let note = try #require(outcomes.last?["id"] as? String)
        // Before ingest, the original is there and the derived variants are pending or ready.
        let original = try await agent.send(
            "items.media", ["ids": [id, note], "variant": "original"])
        let file = try #require((original.result["media"] as? [[String: Any]])?.first)
        #expect(file["mime"] as? String == "image/png" && file["width"] as? Int == 2)
        let path = try #require(file["path"] as? String)
        let root = h.core.store.package.root.resolvingSymlinksInPath().path
        #expect(path.hasPrefix(root + "/"))
        #expect(original.result["missing"] as? [String] == [note])

        var ready: [String: Any]?
        var announcedAdd = false
        while let data = await events.next() {
            guard let event = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            else { continue }
            if event["event"] as? String == "changes",
                (event["itemIds"] as? [String])?.contains(id) == true
            {
                announcedAdd = true
            }
            guard event["event"] as? String == "media.ready" else { continue }
            // Never ahead of the add's own changes event.
            #expect(announcedAdd)
            if (event["itemIds"] as? [String])?.contains(id) == true,
                (event["variants"] as? [String])?.contains("thumbnail") == true
            {
                ready = event
                break
            }
        }
        #expect(ready?["truncated"] as? Bool == false)
        let thumb = try await app.send("items.media", ["ids": [id], "variant": "thumbnail"])
        let described = try #require((thumb.result["media"] as? [[String: Any]])?.first)
        #expect(described["path"] == nil)
        #expect((described["width"] as? Int ?? 0) >= 1 && (described["byteSize"] as? Int ?? 0) > 0)
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        let large = try await agent.send("items.media", ["ids": [id], "variant": "large"])
        #expect((large.result["media"] as? [[String: Any]])?.count == 1)
        await h.core.stop()
    }

    /// A save whose original was removed from `originals/` is missing, not described or
    /// pending; its thumbnail is still described.
    @Test func itemsMediaReportsADeletedOriginalAsMissing() async throws {
        let h = try Harness()
        try await h.core.start()
        let app = try await h.session()
        let add = try await app.send(
            "items.add", ["inputs": [["kind": "data", "mime": "image/png", "base64": Self.png]]])
        let id = try #require(
            (add.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(60)))
        let file = try #require(
            await MediaLocator(store: h.core.store).locate(ItemID(unchecked: id), .original))
        try FileManager.default.removeItem(at: file)
        let original = try await app.send("items.media", ["ids": [id], "variant": "original"])
        #expect(original.result["missing"] as? [String] == [id])
        #expect((original.result["media"] as? [[String: Any]] ?? []).isEmpty)
        #expect((original.result["pending"] as? [String] ?? []).isEmpty)
        let thumb = try await app.send("items.media", ["ids": [id], "variant": "thumbnail"])
        let described = try #require((thumb.result["media"] as? [[String: Any]])?.first)
        #expect(described["id"] as? String == id)
        #expect((thumb.result["missing"] as? [String] ?? []).isEmpty)
        await h.core.stop()
    }
}

@Suite struct MediaReadyTests {
    @Test func gatheredItemsAreSentWhenTheCoreStops() async throws {
        let h = try Harness()
        let app = try await h.session()
        let id = ItemID(unchecked: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E")
        // Gathered, but the worker never went idle (it was stopped mid-queue).
        h.core.mediaAnnouncer.note(.metadata(id))
        h.core.mediaAnnouncer.note(.variant(id, .thumb256))
        await h.core.stop()
        var sent: [[String: Any]] = []
        for await data in app.events {
            if let event = try JSONSerialization.jsonObject(with: data) as? [String: Any] {
                sent.append(event)
            }
        }
        let ready = try #require(sent.first { $0["event"] as? String == "media.ready" })
        #expect(ready["itemIds"] as? [String] == [id.rawValue])
        #expect(ready["variants"] as? [String] == ["thumbnail"])
    }

    @Test func idleAndPauseSendWhatGatheredAndNothingIsSentEmpty() {
        let sent = Sent<API.MediaReadyEvent>()
        let announcer = MediaAnnouncer(time: .seconds(3600)) { sent.add($0) }
        announcer.note(.idle)
        #expect(sent.take().isEmpty)
        let a = ItemID(unchecked: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E")
        let b = ItemID(unchecked: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4F")
        announcer.note(.variant(a, .thumb256))
        announcer.note(.appearance(a))
        announcer.note(.variant(b, .thumb768))
        announcer.note(.idle)
        let first = sent.take()
        #expect(first.map(\.itemIds) == [[a, b]] && first.map(\.variants) == [[.thumbnail]])
        announcer.note(.variant(b, .thumb1536))
        announcer.note(.paused(.lowPower))
        #expect(sent.take().map(\.variants) == [[.large]])
        announcer.flush()
        #expect(sent.take().isEmpty)
    }

    /// A picture's previews are announced though ingest says nothing more: the next picture may
    /// take as long as a decode may.
    @Test func whatGatheredIsSentWithoutWaitingForTheNext() async throws {
        let sent = Sent<API.MediaReadyEvent>()
        let announcer = MediaAnnouncer { sent.add($0) }
        let id = ItemID(unchecked: "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E")
        for variant in [MediaVariant.thumb256, .thumb1536] {
            announcer.note(.variant(id, variant))
            let end = ContinuousClock.now + .seconds(60)
            var events: [API.MediaReadyEvent] = []
            while events.isEmpty, ContinuousClock.now < end {
                try await Task.sleep(for: .milliseconds(10))
                events = sent.take()
            }
            #expect(events.map(\.itemIds) == [[id]])
            #expect(events.first?.variants == [variant == .thumb256 ? .thumbnail : .large])
        }
    }
}

@Suite struct TagUpdateTests {
    @Test func tagsUpdateSetsAndClearsTheColourWithRevisionChecks() async throws {
        let h = try Harness()
        let app = try await h.session()
        _ = try await app.notes(["tagged"])
        let ids = try #require(
            (try await app.send("items.query").result["rows"] as? [[Any]])?.compactMap {
                $0.first as? String
            })
        let added = try await app.send("tags.add", ["name": "Grain", "itemIds": ids])
        let tag = try #require(added.result["tag"] as? [String: Any])
        let tagID = try #require(tag["id"] as? String)
        let rev = try #require(tag["rev"] as? Int)
        let set = try await app.send("tags.update", ["id": tagID, "color": "#ff8800"])
        #expect((set.result["tag"] as? [String: Any])?["color"] as? String == "#ff8800")
        #expect(set.result["activityId"] is String)
        let same = try await app.send("tags.update", ["id": tagID, "color": "#ff8800"])
        #expect(same.result["activityId"] is NSNull)
        let kept = try await app.send("tags.update", ["id": tagID])
        #expect((kept.result["tag"] as? [String: Any])?["color"] as? String == "#ff8800")
        let stale = try await app.send(
            "tags.update", ["id": tagID, "expectedRev": rev, "color": "#000000"])
        #expect(stale.code == "CONFLICT" && stale.reason == "stale_rev")
        let staleKeep = try await app.send("tags.update", ["id": tagID, "expectedRev": rev])
        #expect(staleKeep.code == "CONFLICT")
        let cleared = try await app.send("tags.update", ["id": tagID, "color": NSNull()])
        #expect((cleared.result["tag"] as? [String: Any])?["color"] == nil)
        let missing = try await app.send(
            "tags.update", ["id": "tag_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", "color": "#ffffff"])
        #expect(missing.code == "NOT_FOUND")
    }
}
