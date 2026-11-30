import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// The app's `client.pairingResolved` events, as "requestId outcome".
func resolutions(_ f: Fixture) -> [String] {
    f.recorder.pairing.compactMap { event in
        guard case .clientPairingResolved(let r) = event else { return nil }
        return "\(r.requestId) \(r.outcome.rawValue)"
    }
}

/// A request whose asking connection closes is withdrawn as `cancelled`, once; a close and an
/// answer that race end with one outcome, whichever takes the service's lock first.
@Suite struct WithdrawTests {
    @Test func aWithdrawalEndsTheRequestOnceAndCannotBeAnsweredAfter() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let ticket = try #require(f.pair("gone").success)
        f.service.withdrawPairing(ticket)
        f.service.withdrawPairing(ticket)
        #expect(await ticket.outcome() == .cancelled)
        let r = await f.call(
            "clients.answerPairing", ["requestId": ticket.requestId, "allow": true])
        #expect(r.code == "NOT_FOUND")
        #expect(resolutions(f) == ["\(ticket.requestId) cancelled"])
        let list = (await f.call("clients.list")).result
        #expect((list?["pending"] as? [Any])?.isEmpty == true)
        #expect((list?["clients"] as? [Any])?.isEmpty == true)
        #expect(f.token("gone") == nil)
    }

    @Test func aWithdrawalAfterAnAnswerDoesNothing() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let allowed = try #require(f.pair("allowed").success)
        let denied = try #require(f.pair("denied").success)
        #expect(
            (await f.call("clients.answerPairing", ["requestId": allowed.requestId, "allow": true]))
                .ok)
        #expect(
            (await f.call("clients.answerPairing", ["requestId": denied.requestId, "allow": false]))
                .ok)
        f.service.withdrawPairing(allowed)
        f.service.withdrawPairing(denied)
        #expect(
            resolutions(f) == ["\(allowed.requestId) approved", "\(denied.requestId) denied"])
        guard case .paired = allowed.current else {
            Issue.record("the approval was undone: \(String(describing: allowed.current))")
            return
        }
        #expect(f.token("allowed") != nil)
    }

    @Test func aCloseDuringTheDenialsSaveWaitsAndThenDoesNothing() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let ticket = Mutex<PairingTicket?>(nil)
        let closing = Mutex(false)
        let done = Mutex(false)
        let box = Mutex<ClientService?>(nil)
        f.relaunch(fault: { file, step in
            // Under the service's lock, mid-save: the connection closes now, on another thread.
            guard file.hasSuffix("clients.json"), step == .written,
                let t = ticket.withLock({ $0 }), !closing.withLock({ $0 })
            else { return }
            let thread = Thread {
                box.withLock { $0 }?.withdrawPairing(t)
                done.withLock { $0 = true }
            }
            closing.withLock { $0 = true }
            thread.start()
            Thread.sleep(forTimeInterval: 0.05)
        })
        box.withLock { $0 = f.service }
        let t = try #require(f.pair("cursor").success)
        ticket.withLock { $0 = t }
        let r = await f.call("clients.answerPairing", ["requestId": t.requestId, "allow": false])
        #expect(r.ok, "\(r.json)")
        try await until { done.withLock { $0 } }
        #expect(closing.withLock { $0 }, "the save never ran")
        #expect(resolutions(f) == ["\(t.requestId) denied"])
        guard case .refused(let refusal) = t.current else {
            Issue.record("not denied: \(String(describing: t.current))")
            return
        }
        #expect(refusal.reason == .denied)
    }

    @Test func aDenialThatCannotBeSavedLeavesTheRequestForTheCloseToWithdraw() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        struct DiskFull: Error {}
        let armed = Mutex(false)
        f.relaunch(fault: { file, _ in
            if file.hasSuffix("clients.json"), armed.withLock({ $0 }) { throw DiskFull() }
        })
        let t = try #require(f.pair("cursor").success)
        armed.withLock { $0 = true }
        #expect(
            !(await f.call("clients.answerPairing", ["requestId": t.requestId, "allow": false])).ok)
        #expect(t.current == nil)
        f.service.withdrawPairing(t)
        #expect(t.current == .cancelled)
        #expect(resolutions(f) == ["\(t.requestId) cancelled"])
    }
}
