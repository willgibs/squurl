import Foundation
import SquurlModels
import SquurlStore
import Testing

@testable import SquurlCore

/// Where a save goes and what is said of it, beyond what the conformance scenarios
/// where-saves-go and amending-a-save hold both cores to.
@Suite struct SavesHereTests {
    private func collection(_ app: Session, _ name: String) async throws -> String {
        let made = try await app.send("collections.create", ["name": name])
        return try #require((made.result["collection"] as? [String: Any])?["id"] as? String)
    }

    private func places(_ app: Session, _ item: String) async throws -> [String] {
        let got = try await app.send("items.get", ["ids": [item]])
        return (got.result["items"] as? [[String: Any]])?.first?["collectionIds"] as? [String] ?? []
    }

    private func savesTo(_ app: Session) async throws -> String? {
        try await app.send("collections.list").result["savesTo"] as? String
    }

    @Test func itIsTheLibrarysAndOutlastsTheApp() async throws {
        let h = try Harness()
        let app = try await h.session()
        let show = try await collection(app, "Trade Show")
        #expect(try await app.send("collections.saveHere", ["id": show]).ok)
        await h.core.stop()
        try await h.core.store.close()

        let again = try Harness(reopening: h.dir)
        let next = try await again.session()
        #expect(try await savesTo(next) == show)
        let note = try #require(try await next.notes(["after a launch"]).first)
        #expect(try await places(next, note) == [show])
        // What was said before the launch is not remembered: the item is one like any other.
        await again.core.stop()
    }

    /// The deletion takes the place away and its undo gives it back, unless another was named since.
    @Test func aDeletedCollectionTakesNothingUntilItIsBack() async throws {
        let h = try Harness()
        let app = try await h.session()
        let show = try await collection(app, "Trade Show")
        let posters = try await collection(app, "Posters")
        try await app.send("collections.saveHere", ["id": show])
        let deleted = try await app.send("collections.delete", ["id": show])
        let activity = try #require(deleted.result["activityId"] as? String)
        #expect(try await savesTo(app) == nil)
        let note = try #require(try await app.notes(["meanwhile"]).first)
        #expect(try await places(app, note) == [])

        try await app.send("history.undo", ["target": ["kind": "activity", "id": activity]])
        #expect(try await savesTo(app) == show)
        let off = try await app.send("collections.saveHere", ["id": posters])
        #expect(try await savesTo(app) == posters)
        let offActivity = try #require(off.result["activityId"] as? String)
        #expect(
            try await app.send("history.undo", ["target": ["kind": "activity", "id": offActivity]])
                .ok)
        #expect(try await savesTo(app) == show)
        await h.core.stop()
    }

    /// A picture that is there already goes to the collection too; one in the Trash stays there.
    @Test func whatIsThereGoesThereToo() async throws {
        let h = try Harness()
        let app = try await h.session()
        let picture = Pictures.png(bands: [(0x336699, 1)]).base64EncodedString()
        let input: [String: Any] = [
            "inputs": [["kind": "data", "mime": "image/png", "base64": picture]]
        ]
        let added = try await app.send("items.add", input)
        let id = try #require(
            (added.result["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        let show = try await collection(app, "Trade Show")
        try await app.send("collections.saveHere", ["id": show])

        let phone = try await h.session(.phone, scopes: [.add])
        let again = try await phone.send("items.add", input)
        let outcome = try #require((again.result["outcomes"] as? [[String: Any]])?.first)
        #expect(outcome["status"] as? String == "duplicate" && outcome["filed"] as? Bool == true)
        #expect(outcome["collectionIds"] == nil && outcome["note"] == nil, "it may not read")
        #expect(try await places(app, id) == [show])
        let activity = try #require(again.result["activityId"] as? String)
        try await app.send("history.undo", ["target": ["kind": "activity", "id": activity]])
        #expect(try await places(app, id) == [])

        try await app.send("items.trash", ["ids": [id]])
        let trashed = try await phone.send("items.add", input)
        let last = try #require((trashed.result["outcomes"] as? [[String: Any]])?.first)
        #expect(last["trashed"] as? Bool == true && last["filed"] == nil)
        #expect(trashed.result["activityId"] is NSNull)
        await h.core.stop()
    }

    @Test func aSaveSaidOfTogetherIsAllOrNothing() async throws {
        let h = try Harness()
        let app = try await h.session()
        let show = try await collection(app, "Trade Show")
        try await app.send("collections.saveHere", ["id": show])
        let ids = try await app.notes(["one", "two"])
        try await app.send("items.trash", ["ids": [ids[1]]])
        try await app.send("items.deleteForever", ["ids": [ids[1]]])
        let refused = try await app.send(
            "items.amendSave",
            ["ids": ids, "note": "why", "noteWas": "one", "collectionId": NSNull()])
        #expect(refused.code == "NOT_FOUND")
        #expect(try await places(app, ids[0]) == [show], "half of it was done")
        await h.core.stop()
    }

    @Test func onlySoManyAreRemembered() {
        let saves = LatestSaves(limit: 3)
        let (one, other) = (ClientID.generate(), ClientID.generate())
        let ids = (0..<4).map { _ in ItemID.generate() }
        let show = CollectionID.generate()
        let batch = BatchID.generate()
        let placed = SaveMark(places: [show: 7], made: show, activity: .generate())
        saves.keep(ids.prefix(3).map { ($0, placed) }, of: one, batch: batch)
        // Saved again it is the newest, and the place that the first save made is still its own.
        saves.keep([(ids[0], SaveMark(places: [show: 7]))], of: one, batch: .generate())
        saves.keep([(ids[3], SaveMark())], of: one, batch: batch)
        #expect(saves.of(ids[1], by: one) == nil)
        #expect(saves.of(ids[0], by: one)?.mark.made == show)
        #expect(saves.of(ids[0], by: one)?.batch == batch, "it wrote nothing")
        #expect(saves.of(ids[2], by: one) != nil && saves.of(ids[3], by: one) != nil)
        #expect(saves.of(ids[0], by: other) == nil)
        // Put there anew by hand, it is not.
        saves.keep([(ids[0], SaveMark(places: [show: 9]))], of: one, batch: batch)
        #expect(saves.of(ids[0], by: one)?.mark.made == nil)
    }
}
