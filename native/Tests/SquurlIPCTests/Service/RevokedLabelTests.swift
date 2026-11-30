import Foundation
import SquurlModels
import Testing

@testable import SquurlIPC

/// While a revoked record exists for a label, a program with that label, with or without a
/// token, is refused as revoked and raises no prompt; `clients.remove` (or a reset) frees it.
@Suite struct RevokedLabelTests {
    /// The `client.pairingRequested` events the app has heard, as labels.
    static func prompts(_ f: Fixture) -> [String] {
        f.recorder.pairing.compactMap { event in
            guard case .clientPairingRequested(let r) = event else { return nil }
            return r.request.label
        }
    }

    static func revoke(_ f: Fixture, _ label: String, kind: String = "agent") async throws
        -> String
    {
        let id = try #require(try await f.create(label, kind: kind, name: "Twin")["id"] as? String)
        #expect((await f.call("clients.revoke", ["id": id])).ok)
        return id
    }

    static func isRevoked(_ refusal: Refusal?) -> Bool {
        refusal?.reason == .revoked && refusal?.message.contains("Twin") == true
    }

    @Test(arguments: ["agent", "cli"])
    func aRevokedLabelIsRefusedUntilItsRecordIsRemoved(_ kind: String) async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let id = try await Self.revoke(f, "twin", kind: kind)
        #expect(f.token("twin") == nil)

        // The handshake, with no token or a made-up one, and the `pair` line: revoked.
        guard case .refused(let bare) = f.hello("twin", kind: kind) else {
            Issue.record("expected refused, got \(f.hello("twin", kind: kind))")
            return
        }
        #expect(Self.isRevoked(bare))
        guard
            case .refused(let wrong) = f.hello(
                "twin", kind: kind, token: String(repeating: "a", count: 64))
        else {
            Issue.record("a made-up token was not refused")
            return
        }
        #expect(wrong.reason == .revoked)
        #expect(Self.isRevoked(f.pair("twin", kind: kind).failure))
        // Twice: a second program with the label is refused the same way.
        #expect(Self.isRevoked(f.pair("twin", kind: kind).failure))
        #expect(Self.prompts(f).isEmpty)
        let list = (await f.call("clients.list")).result
        #expect((list?["pending"] as? [Any])?.isEmpty == true)

        // Removed: the label may ask again.
        #expect((await f.call("clients.remove", ["id": id])).ok)
        #expect(f.hello("twin", kind: kind) == .unpaired(canRequest: true))
        #expect(f.pair("twin", kind: kind).success != nil)
        #expect(Self.prompts(f) == ["twin"])
    }

    @Test func anotherLabelIsNotTouched() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        _ = try await Self.revoke(f, "twin")
        #expect(f.hello("twins") == .unpaired(canRequest: true))
        #expect(f.pair("twins").success != nil)
        #expect(Self.prompts(f) == ["twins"])
    }

    @Test func revokedWinsOverDeclinedAndAgentsOff() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        // Declined first, then set up from Settings and revoked: the answer is revoked.
        let ticket = try #require(f.pair("twin").success)
        #expect(
            (await f.call("clients.answerPairing", ["requestId": ticket.requestId, "allow": false]))
                .ok)
        #expect(f.pair("twin").failure?.reason == .denied)
        _ = try await Self.revoke(f, "twin")
        #expect(Self.isRevoked(f.pair("twin").failure))
        await f.setAccess(["agentAccess": false])
        #expect(Self.isRevoked(f.pair("twin").failure))
        guard case .refused(let refusal) = f.hello("twin") else {
            Issue.record("expected refused")
            return
        }
        #expect(refusal.reason == .revoked)
        // A label only declined stays declined, not revoked.
        await f.setAccess(["agentAccess": true])
        let other = try #require(f.pair("other").success)
        _ = await f.call("clients.answerPairing", ["requestId": other.requestId, "allow": false])
        #expect(f.pair("other").failure?.reason == .denied)
    }

    @Test func anExtensionWithARevokedLabelIsRefusedAsRevoked() async throws {
        let f = Fixture()
        _ = try await Self.revoke(f, "chrome", kind: "extension")
        guard case .refused(let refusal) = f.hello("chrome", kind: "extension") else {
            Issue.record("expected refused")
            return
        }
        #expect(refusal.reason == .revoked)
    }

    @Test func aResetFreesTheLabel() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        _ = try await Self.revoke(f, "twin")
        #expect((await f.call("clients.resetRegistry")).ok)
        await f.setAccess(["agentAccess": true])
        #expect(f.hello("twin") == .unpaired(canRequest: true))
        #expect(f.pair("twin").success != nil)
    }

    /// Set up again from the app (Settings, or turning the extension on): the label is the new
    /// record's. Its token is welcome; a program without one is asked nothing new and, on
    /// `pair`, hears `label_taken`, not that access was turned off.
    @Test(arguments: ["agent", "extension"])
    func aRevokedLabelSetUpAgainBelongsToTheNewRecord(_ kind: String) async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        _ = try await Self.revoke(f, "twin", kind: kind)
        let id = try #require(try await f.create("twin", kind: kind, name: "Twin")["id"] as? String)
        let origin = kind == "extension" ? f.origins.first : nil
        #expect(try f.identity("twin", kind: kind, origin: origin).id.rawValue == id)
        if kind == "agent" {
            #expect(f.hello("twin") == .unpaired(canRequest: true))
            #expect(f.pair("twin").failure?.reason == .labelTaken)
            #expect(Self.prompts(f).isEmpty)
            // Revoked again: refused as revoked once more.
            #expect((await f.call("clients.revoke", ["id": id])).ok)
            #expect(Self.isRevoked(f.pair("twin").failure))
        }
    }
}
