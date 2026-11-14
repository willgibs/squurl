import Foundation
import SquurlModels
import Testing

@testable import SquurlIPC

@Suite struct PairingTests {
    func pending(_ f: Fixture) async -> [[String: Any]] {
        (await f.call("clients.list")).result?["pending"] as? [[String: Any]] ?? []
    }

    @Test func allowedRequestPairsTheWaitingConnection() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let ticket = try f.pair("cursor", scopes: ["read", "add", "settings", "destroy"]).get()
        #expect(ticket.current == nil)
        let list = await pending(f)
        #expect(list.count == 1)
        #expect(list.first?["label"] as? String == "cursor")
        #expect(list.first?["scopes"] as? [String] == ["read", "add"])
        #expect(list.first?["executablePath"] as? String == "/usr/local/bin/cursor")
        #expect(f.recorder.changes.contains(.pending))
        #expect(!exists(f.tokenPath("cursor")))

        let answer = await f.call(
            "clients.answerPairing",
            [
                "requestId": ticket.requestId, "allow": true, "scopes": ["read", "destroy"],
                "name": "Cursor",
            ])
        let client = try #require(answer.result?["client"] as? [String: Any], "\(answer.json)")
        #expect(client["setup"] as? String == "prompt")
        #expect(client["scopes"] as? [String] == ["read"])
        #expect(client["name"] as? String == "Cursor")

        guard case .paired(let label, .welcome(let identity)) = await ticket.outcome() else {
            Issue.record("not paired: \(String(describing: ticket.current))")
            return
        }
        #expect(label == "cursor")
        #expect(identity.scopes == [.read])
        // The token never crossed anything but the credential file.
        #expect(try f.identity("cursor") == identity)
        #expect(await pending(f).isEmpty)
        // Answered requests are gone.
        let again = await f.call(
            "clients.answerPairing", ["requestId": ticket.requestId, "allow": true])
        #expect(again.code == "NOT_FOUND")
    }

    @Test func declineRemembersTheLabelUntilTheAppClearsIt() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let ticket = try f.pair("sketchy").get()
        let answer = await f.call(
            "clients.answerPairing", ["requestId": ticket.requestId, "allow": false])
        #expect(answer.ok)
        #expect(answer.result?["client"] == nil)
        #expect(await ticket.outcome() == .refused(Refusal(.denied, Messages.denied("sketchy"))))
        #expect(f.hello("sketchy") == .unpaired(canRequest: false))
        guard case .failure(let r) = f.pair("sketchy") else {
            Issue.record("asked again")
            return
        }
        #expect(r.reason == .denied)
        #expect((await f.call("clients.list")).result?["declined"] as? [String] == ["sketchy"])
        // Remembered across a relaunch.
        f.relaunch()
        #expect(f.hello("sketchy") == .unpaired(canRequest: false))
        await f.setAccess(["clearDeclined": ["sketchy"]])
        #expect(f.hello("sketchy") == .unpaired(canRequest: true))
        _ = try f.pair("sketchy").get()
    }

    @Test func requestsExpireOnTheirOwnClock() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let ticket = try f.pair("cursor").get()
        // The connection gives up (its own 120 s timer); the request stays listed.
        ticket.cancel()
        #expect(await ticket.outcome() == .cancelled)
        f.clock.advance(599)
        f.service.sweep()
        #expect(await pending(f).count == 1)
        f.clock.advance(1)
        f.service.sweep()
        #expect(await pending(f).isEmpty)
        let answer = await f.call(
            "clients.answerPairing", ["requestId": ticket.requestId, "allow": true])
        #expect(answer.code == "NOT_FOUND")
        #expect(f.hello("cursor") == .unpaired(canRequest: true))

        // A connection still waiting when the request expires is told so.
        let waiting = try f.pair("other").get()
        f.clock.advance(600)
        f.service.sweep()
        #expect(
            await waiting.outcome() == .refused(Refusal(.pairingTimeout, Messages.pairingTimeout)))
    }

    @Test func allowingAfterTheConnectionGaveUpStillWritesTheToken() async throws {
        let f = Fixture()
        let ticket = try f.pair("cli", kind: "cli").get()
        ticket.cancel()
        let answer = await f.call(
            "clients.answerPairing", ["requestId": ticket.requestId, "allow": true])
        #expect(answer.ok)
        _ = try f.identity("cli", kind: "cli")
        #expect(await ticket.outcome() == .cancelled)
    }

    @Test func floodsAreBounded() async throws {
        var f = Fixture()
        await f.setAccess(["agentAccess": true])
        // One request per label.
        _ = try f.pair("a").get()
        #expect(f.pair("a").failure?.reason == .pairingBusy)
        // A rate over every label: three new requests a minute.
        _ = try f.pair("b").get()
        _ = try f.pair("c").get()
        #expect(f.pair("d").failure?.reason == .pairingBusy)
        f.clock.advance(60)
        _ = try f.pair("d").get()
        _ = try f.pair("e").get()
        // A cap on the list: five at once, however slowly they come.
        f.clock.advance(60)
        #expect(f.pair("f").failure?.reason == .pairingBusy)
        #expect(await pending(f).count == 5)
        // Answering frees a slot; declining keeps that label out.
        let first = try #require(await pending(f).first?["requestId"] as? String)
        #expect((await f.call("clients.answerPairing", ["requestId": first, "allow": false])).ok)
        _ = try f.pair("f").get()
        #expect(f.pair("a").failure?.reason == .denied)

        // Limits are configuration.
        f = Fixture()
        f.limits = PairingLimits(maxPending: 1, lifetime: 10, window: 1, maxNewPerWindow: 1)
        f.relaunch()
        _ = try f.pair("cli", kind: "cli").get()
        #expect(f.pair("x", kind: "cli").failure?.reason == .pairingBusy)
        f.clock.advance(10)
        _ = try f.pair("x", kind: "cli").get()
    }

    @Test func whoMayAsk() async throws {
        let f = Fixture()
        // Agents may not ask while agent access is off; the CLI may.
        #expect(f.pair("cursor").failure?.reason == .agentsOff)
        _ = try f.pair("cli", kind: "cli").get()
        // The extension and anything else never pair by prompt.
        #expect(f.pair("extension", kind: "extension").failure?.reason == .kindNotAllowed)
        #expect(f.pair("phone", kind: "phone").failure?.reason == .kindNotAllowed)
        // The claim must match the hello.
        let mismatch = f.service.requestPairing(
            hello: ClientHello(kind: "cli", label: "one"),
            claim: PairingClaim(kind: "cli", label: "two", name: "Two", scopes: []),
            executablePath: nil)
        #expect(mismatch.failure?.reason == .clientMismatch)
        let kindMismatch = f.service.requestPairing(
            hello: ClientHello(kind: "cli", label: "one"),
            claim: PairingClaim(kind: "agent", label: "one", name: "One", scopes: []),
            executablePath: nil)
        #expect(kindMismatch.failure?.reason == .clientMismatch)
        // A label already set up is taken.
        await f.setAccess(["agentAccess": true])
        try await f.create("cursor")
        #expect(f.pair("cursor").failure?.reason == .labelTaken)
    }

    @Test func claimsAreCleanedNotTrusted() async throws {
        let f = Fixture()
        let ticket = try f.service.requestPairing(
            hello: ClientHello(kind: "cli", label: "cli"),
            claim: PairingClaim(
                kind: "cli", label: "cli", name: "   ",
                scopes: ["read", "settings", "nonsense", "read", "canvas"]),
            executablePath: "relative/path"
        ).get()
        let request = try #require(await pending(f).first)
        #expect(request["requestId"] as? String == ticket.requestId)
        #expect(request["name"] as? String == "cli")
        #expect(request["scopes"] as? [String] == ["read", "canvas"])
        #expect(request["executablePath"] == nil)
    }

    @Test func turningAgentAccessOffWithdrawsAgentRequests() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let agent = try f.pair("cursor").get()
        let cli = try f.pair("cli", kind: "cli").get()
        await f.setAccess(["agentAccess": false])
        #expect(await agent.outcome() == .refused(Refusal(.agentsOff, Messages.agentsOff)))
        #expect(cli.current == nil)
        #expect(await pending(f).map { $0["label"] as? String } == ["cli"])
    }

    @Test func allowingALabelSetUpMeanwhileConflicts() async throws {
        let f = Fixture()
        let ticket = try f.pair("cli", kind: "cli").get()
        try await f.create("cli", kind: "cli")
        let answer = await f.call(
            "clients.answerPairing", ["requestId": ticket.requestId, "allow": true])
        #expect(answer.code == "CONFLICT")
        #expect(answer.reason == "label_taken")
        #expect(ticket.current == nil)
        #expect(await pending(f).count == 1)
    }

    @Test func pairingNeverTurnsAgentAccessOn() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let ticket = try f.pair("cursor").get()
        await f.setAccess(["agentAccess": false])
        #expect(await ticket.outcome() == .refused(Refusal(.agentsOff, Messages.agentsOff)))
        // The CLI pairs while agents are off, and agents stay off.
        let cli = try f.pair("cli", kind: "cli").get()
        _ = await f.call("clients.answerPairing", ["requestId": cli.requestId, "allow": true])
        #expect((await f.call("clients.list")).result?["agentAccess"] as? Bool == false)
    }

    @Test func cancellingTheWaitingTaskEndsItsWait() async throws {
        let f = Fixture()
        let ticket = try f.pair("cli", kind: "cli").get()
        let task = Task { await ticket.outcome() }
        task.cancel()
        #expect(await task.value == .cancelled)
        #expect(await pending(f).count == 1)
    }
}

extension Result {
    var failure: Failure? {
        if case .failure(let e) = self { return e }
        return nil
    }
}
