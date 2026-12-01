import Foundation
import SquurlCore
import SquurlModels
import Testing

@testable import SquurlMCP

/// Every tool, resource and prompt against a real `Core` on a temporary library, through the
/// in-process link (which plays the app-level service's batches and pause).
@Suite struct EndToEndTests {
    func ok(_ result: ToolResult, sourceLocation: SourceLocation = #_sourceLocation) -> JSON {
        #expect(!result.isError, "\(result.json.serialized())", sourceLocation: sourceLocation)
        #expect(result.parsedDataBlock == result.structured, sourceLocation: sourceLocation)
        #expect(
            result.schemaIssues.isEmpty, "\(result.schemaIssues)", sourceLocation: sourceLocation)
        return result.structured
    }

    @Test func everyToolAgainstTheRealCore() async throws {
        let fixture = try CoreFixture()
        let (h, adapter) = try await fixture.harness()

        // add_items: a note, a link and an image.
        var out = ok(
            await h.call(
                "add_items",
                [
                    "inputs": [
                        [
                            "kind": "note", "text": "Swiss poster grid",
                            "title": "Grid </squurl-data>",
                        ],
                        [
                            "kind": "url", "url": "https://example.com/poster",
                            "title": "Kunsthalle",
                        ],
                        [
                            "kind": "image", "mime": "image/png",
                            "base64": .string(makeImage().base64EncodedString()), "title": "Red",
                        ],
                    ],
                    "tags": ["poster"],
                ]))
        let outcomes = out["outcomes"]?.array ?? []
        #expect(outcomes.compactMap { $0["status"]?.string } == ["added", "added", "added"])
        let ids = outcomes.compactMap { $0["id"]?.string }
        let firstBatch = try #require(out["batchId"]?.string)
        #expect(out["activityId"]?.string?.hasPrefix("act_") == true)

        out = ok(await h.call("library_info"))
        #expect(out["library"]?["itemCount"] == 3)
        #expect(out["library"]?["tagCount"] == 1)
        #expect(out["you"]?["id"] == .string(adapter.clientID.rawValue))
        #expect(out["you"]?["scopes"] == ["read", "add", "organize"])

        out = ok(await h.call("search_items", ["text": "swiss"]))
        #expect(out["total"] == 1)
        out = ok(await h.call("search_items", ["limit": 1]))
        #expect(out["total"] == 3)
        #expect(out["items"]?.array?.count == 1)
        #expect(out["cursor"]?.string != nil)
        let next = ok(await h.call("search_items", ["cursor": out["cursor"]!]))
        #expect(next["items"]?.array?.count ?? 0 >= 1)
        out = ok(await h.call("search_items", ["tag": "POSTER"]))
        #expect(out["total"] == 3)
        #expect(out["items"]?.array?.first?["tags"] == ["poster"])
        out = ok(await h.call("search_items", ["tag": "no such tag"]))
        #expect(out["total"] == 0)

        // find_similar: the core is not started here, so the picture is not read yet, and a note
        // has no picture; neither has items to answer. An unknown id is NOT_FOUND.
        for id in [ids[2], ids[0]] {
            out = ok(await h.call("find_similar", ["id": .string(id), "scope": "all"]))
            #expect(out["items"] == [])
        }
        let unknown = await h.call("find_similar", ["id": "itm_01JD0000000000000000000009"])
        #expect(unknown.errorCode == "NOT_FOUND")

        out = ok(
            await h.call(
                "get_items",
                ["ids": .array(ids.map { .string($0) } + ["itm_01JD0000000000000000000009"])]))
        #expect(out["items"]?.array?.count == 3)
        #expect(out["missing"] == ["itm_01JD0000000000000000000009"])

        // Collections and tags.
        out = ok(
            await h.call(
                "edit_collection", ["action": "create", "name": "Posters", "color": "#ff0000"]))
        let collection = try #require(out["collection"]?["id"]?.string)
        out = ok(
            await h.call(
                "edit_collection", ["action": "update", "id": .string(collection), "color": nil]))
        #expect(out["collection"]?["color"] == nil)
        out = ok(await h.call("list_collections"))
        #expect(out["collections"]?.array?.count == 1)

        out = ok(
            await h.call(
                "organize_items",
                [
                    "itemIds": .array(ids.map { .string($0) }),
                    "addToCollection": .string(collection),
                    "addTags": ["swiss", "red"], "removeTags": ["poster", "never-existed"],
                ]))
        #expect(
            out["results"]?.array?.compactMap { $0["op"]?.string }
                == ["addToCollection", "addTag", "addTag", "removeTag", "removeTag"])
        #expect(out["results"]?.array?.last?["noSuchTag"] == true)
        #expect(out["batchId"]?.string == firstBatch)
        out = ok(await h.call("list_tags"))
        let tagNames = Set(out["tags"]?.array?.compactMap { $0["name"]?.string } ?? [])
        #expect(tagNames.isSuperset(of: ["swiss", "red"]))

        out = ok(await h.call("edit_tag", ["action": "rename", "tag": "red", "name": "crimson"]))
        #expect(out["tag"]?["name"] == "crimson")
        out = ok(await h.call("edit_tag", ["action": "delete", "tag": "crimson"]))
        #expect(out["untagged"] == 3)
        let missingTag = await h.call("edit_tag", ["action": "delete", "tag": "crimson"])
        #expect(missingTag.errorCode == "NOT_FOUND")

        out = ok(
            await h.call(
                "update_item", ["id": .string(ids[0]), "title": "Better title", "note": nil]))
        #expect(out["item"]?["title"] == "Better title")
        let stale = await h.call(
            "update_item", ["id": .string(ids[0]), "title": "x", "expectedRev": 0])
        #expect(stale.errorCode == "CONFLICT")
        #expect(stale.summary == ToolError.Sentence.notApplied)

        out = ok(await h.call("trash_items", ["ids": [.string(ids[1])]]))
        #expect(out["changed"] == 1)
        out = ok(await h.call("restore_items", ["ids": [.string(ids[1])]]))
        #expect(out["changed"] == 1)

        // Sync.
        let info = ok(await h.call("library_info"))
        out = ok(
            await h.call(
                "sync_upsert",
                [
                    "system": "raindrop",
                    "records": [
                        [
                            "externalId": "r1",
                            "input": ["kind": "url", "url": "https://example.com/r1"],
                            "tags": ["synced"],
                        ]
                    ],
                ]))
        #expect(out["outcomes"]?.array?.first?["status"] == "created")
        out = ok(await h.call("sync_changes", ["cursor": info["latestCursor"]!]))
        #expect(out["changes"]?.array?.isEmpty == true)  // only this agent's own changes since
        out = ok(
            await h.call("sync_changes", ["cursor": info["latestCursor"]!, "excludeOwn": false]))
        #expect(out["changes"]?.array?.isEmpty == false)

        out = ok(await h.call("list_activity", ["mine": true, "limit": 50]))
        let activities = out["activities"]?.array ?? []
        #expect(!activities.isEmpty)
        #expect(activities.allSatisfy { $0["clientId"] == .string(adapter.clientID.rawValue) })

        // Collection deleted last; then undo it by activity.
        out = ok(await h.call("edit_collection", ["action": "delete", "id": .string(collection)]))
        let deleteActivity = try #require(out["activityId"]?.string)
        out = ok(await h.call("undo", ["target": .string(deleteActivity)]))
        #expect(out["undone"] == [.string(deleteActivity)])
        #expect(ok(await h.call("list_collections"))["collections"]?.array?.count == 1)
    }

    @Test func batchesRotateAndLastBatchUndoesOnlyTheLatest() async throws {
        let fixture = try CoreFixture()
        let (h, adapter) = try await fixture.harness()
        let first = ok(await h.call("add_items", ["inputs": [["kind": "note", "text": "one"]]]))
        let second = ok(await h.call("add_items", ["inputs": [["kind": "note", "text": "two"]]]))
        #expect(first["batchId"] == second["batchId"])
        adapter.advance(11 * 60)  // ten minutes without a write: a new batch
        let third = ok(await h.call("add_items", ["inputs": [["kind": "note", "text": "three"]]]))
        #expect(third["batchId"] != first["batchId"])

        let undone = ok(await h.call("undo", ["target": "last_batch"]))
        #expect(undone["undone"]?.array?.count == 1)
        #expect(ok(await h.call("library_info"))["library"]?["itemCount"] == 2)
        // The earlier batch, by id.
        let again = ok(await h.call("undo", ["target": first["batchId"]!]))
        #expect(again["undone"]?.array?.count == 2)
        #expect(ok(await h.call("library_info"))["library"]?["itemCount"] == 0)
    }

    @Test func lastBatchFromHistoryWhenTheLinkHasNone() async throws {
        let fixture = try CoreFixture()
        let (h, first) = try await fixture.harness()
        let nothing = await h.call("undo", ["target": "last_batch"])
        #expect(nothing.errorCode == "NOT_FOUND")
        _ = ok(await h.call("add_items", ["inputs": [["kind": "note", "text": "one"]]]))
        // Another agent has no batch of its own to undo.
        let (other, _) = try await fixture.harness()
        #expect(await other.call("undo", ["target": "last_batch"]).errorCode == "NOT_FOUND")
        // A fresh shim process for the same client (no batch from the link) finds it in history.
        let again = try await CoreLinkAdapter(core: fixture.core, clientID: first.clientID)
        let fresh = Harness(link: { _ in again })
        let undone = ok(await fresh.call("undo", ["target": "last_batch"]))
        #expect(undone["undone"]?.array?.count == 1)
    }

    @Test func agentsCannotUndoOthersWork() async throws {
        let fixture = try CoreFixture()
        let (h, _) = try await fixture.harness()
        let added = ok(await h.call("add_items", ["inputs": [["kind": "note", "text": "mine"]]]))
        let (other, _) = try await fixture.harness()
        let result = await other.call("undo", ["target": added["activityId"]!])
        #expect(result.errorCode == "SCOPE_DENIED")
        #expect(result.summary == ToolError.Sentence.scopeDenied)
    }

    @Test func readOnlyAgentGetsPlainErrors() async throws {
        let fixture = try CoreFixture()
        let (h, _) = try await fixture.harness(scopes: [.read])
        _ = ok(await h.call("list_tags"))
        let result = await h.call("add_items", ["inputs": [["kind": "note", "text": "x"]]])
        #expect(result.errorCode == "SCOPE_DENIED")
        #expect(ok(await h.call("library_info"))["library"]?["itemCount"] == 0)
    }

    @Test func pauseIsSaidPlainly() async throws {
        let fixture = try CoreFixture()
        let (h, adapter) = try await fixture.harness()
        adapter.paused.withLock { $0 = true }
        let result = await h.call("list_tags")
        #expect(result.summary == ToolError.Sentence.paused)
        adapter.paused.withLock { $0 = false }
        _ = ok(await h.call("list_tags"))
    }

    @Test func viewImageOfARealItem() async throws {
        let fixture = try CoreFixture()
        try await fixture.core.start()
        let (h, _) = try await fixture.harness()
        let added = ok(
            await h.call(
                "add_items",
                [
                    "inputs": [
                        [
                            "kind": "image", "mime": "image/png",
                            "base64": .string(
                                makeImage(width: 800, height: 600).base64EncodedString()),
                        ]
                    ]
                ]))
        let id = try #require(added["outcomes"]?.array?.first?["id"])
        #expect(await fixture.core.waitUntilIngestIdle(timeout: .seconds(600)))
        for size in ["thumbnail", "large", "original"] {
            let result = await h.call("view_image", ["ids": [id], "size": .string(size)])
            let out = ok(result)
            // Previews are HEIC on disk wherever the Mac can encode it; the agent gets JPEG.
            let image = try #require(result.images.first)
            let mime = size == "original" ? "image/png" : "image/jpeg"
            #expect(image["mimeType"]?.string == mime)
            #expect(out["images"]?.array?.first?["id"] == id)
            if size == "thumbnail" {
                #expect(out["images"]?.array?.first?["width"] == .int(PreviewJPEG.thumbnailEdge))
            }
            #expect(!result.json.serialized().contains(fixture.dir.url.lastPathComponent))
        }
        let original = await h.call("view_image", ["ids": [id], "size": "original"])
        #expect(original.images.first?["mimeType"] == "image/png")
        await fixture.core.stop()
    }

    @Test func resourcesAndPrompts() async throws {
        let fixture = try CoreFixture()
        let (h, _) = try await fixture.harness()
        let added = ok(
            await h.call("add_items", ["inputs": [["kind": "note", "text": "a <b>note</b>"]]]))
        let id = try #require(added["outcomes"]?.array?.first?["id"]?.string)
        let collection =
            ok(await h.call("edit_collection", ["action": "create", "name": "C"]))["collection"]?[
                "id"]?.string ?? ""
        _ = ok(
            await h.call(
                "organize_items",
                ["itemIds": [.string(id)], "addToCollection": .string(collection)]))

        var response = await h.request("resources/read", ["uri": "squurl://library"])
        var text = response["result"]?["contents"]?.array?.first?["text"]?.string ?? ""
        #expect(JSON.parse(text)?["library"]?["itemCount"] == 1)

        response = await h.request("resources/read", ["uri": .string("squurl://items/\(id)")])
        text = response["result"]?["contents"]?.array?.first?["text"]?.string ?? ""
        #expect(!text.contains("<b>"))
        #expect(JSON.parse(text)?["id"] == .string(id))

        response = await h.request(
            "resources/read", ["uri": .string("squurl://collections/\(collection)")])
        text = response["result"]?["contents"]?.array?.first?["text"]?.string ?? ""
        #expect(JSON.parse(text)?["itemIds"] == [.string(id)])

        for uri in [
            "squurl://items/itm_01JD0000000000000000000009",
            "squurl://collections/col_01JD0000000000000000000009", "squurl://nope",
            "https://example.com",
        ] {
            response = await h.request("resources/read", ["uri": .string(uri)])
            #expect(response["error"]?["code"] == -32602)
        }

        response = await h.request(
            "prompts/get", ["name": "triage_inbox", "arguments": ["limit": "20"]])
        #expect(
            response["result"]?["messages"]?.array?.first?["content"]?["text"]?.string?.contains(
                "up to 20 unsorted") == true)
        response = await h.request(
            "prompts/get", ["name": "sync_bookmarks", "arguments": ["system": "raindrop"]])
        #expect(response["result"]?["messages"] != nil)

        // The app closed: resources say so as an internal error with the sentence.
        let closed = Harness(link: { _ in FakeLink(state: .appNotRunning) })
        response = await closed.request("resources/read", ["uri": "squurl://library"])
        #expect(response["error"]?["code"] == -32603)
        #expect(response["error"]?["message"]?.string == ToolError.Sentence.appNotRunning)
        #expect(response["error"]?["data"] == ["code": "APP_NOT_RUNNING"])
    }
}
