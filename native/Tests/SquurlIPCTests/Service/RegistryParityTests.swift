import Foundation
import SquurlModels
import Testing

@testable import SquurlIPC

/// The registry rules both cores share (conformance scenario 38): names compared as they read,
/// one revoked record per label, and a session an approval counted that never opens.
@Suite struct RegistryParityTests {
    /// `packages/api/conformance/name-pairs.json`, which the mock's tests read too.
    static func namePairs() throws -> [(String, String, Bool)] {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appending(path: "packages/api/conformance/name-pairs.json")
        let json = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any]
        let pairs = try #require(json?["pairs"] as? [[Any]])
        return try pairs.map {
            (
                try #require($0[0] as? String), try #require($0[1] as? String),
                try #require($0[2] as? Bool)
            )
        }
    }

    @Test func namesCompareAsTheSharedTableSays() throws {
        let pairs = try Self.namePairs()
        #expect(pairs.count > 20)
        for (a, b, same) in pairs {
            #expect(
                (Names.comparable(a) == Names.comparable(b)) == same,
                "\(a.unicodeScalars.map(\.value)) vs \(b.unicodeScalars.map(\.value))")
        }
    }

    @Test func edgesOfTheNameRule() {
        // Nothing but invisible characters and spaces: nothing left.
        #expect(Names.comparable("\u{200B}\u{2060}\u{FEFF} \u{00AD}\u{180E}").isEmpty)
        #expect(Names.comparable("").isEmpty)
        // Spaces only between words, one of each.
        #expect(String(String.UnicodeScalarView(Names.comparable(" A \u{200B} B "))) == "a b")
        // The longest name, of a character NFKC makes 18 of, stays whole.
        let long = String(repeating: "\u{FDFA}", count: 120)
        #expect(Names.comparable(long).count == 120 * 18)
        #expect(Names.comparable(long) == Names.comparable(long + "\u{200B}"))
    }

    @Test func aRequestNamedOnlyInvisiblyDifferentIsFlagged() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("twin", name: "Twin")
        func ask(_ label: String, _ name: String) -> API.PairingRequest? {
            _ = f.service.requestPairing(
                hello: ClientHello(kind: "agent", label: label, name: name),
                claim: PairingClaim(kind: "agent", label: label, name: name, scopes: ["read"]),
                executablePath: nil)
            return f.recorder.pairing.lazy.compactMap { event -> API.PairingRequest? in
                guard case .clientPairingRequested(let r) = event else { return nil }
                return r.request.label == label ? r.request : nil
            }.first
        }
        #expect(ask("hidden", "T\u{200B}w\u{00AD}in\u{FE0F}")?.nameInUse == true)
        #expect(ask("cyrillic", "\u{0422}win")?.nameInUse == nil)
        // Invisible only: nothing is left to compare, and nothing is not Twin.
        #expect(ask("blank", "\u{200B}\u{2060}")?.nameInUse == nil)
    }

    @Test func revokingAgainReplacesTheOlderRevokedRecord() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let first = try #require(try await f.create("twin", name: "Twin")["id"] as? String)
        #expect((await f.call("clients.revoke", ["id": first])).ok)
        let second = try #require(try await f.create("twin", name: "Twin")["id"] as? String)
        #expect((await f.call("clients.revoke", ["id": second])).ok)
        let clients = (await f.call("clients.list")).result?["clients"] as? [[String: Any]]
        #expect(clients?.map { $0["id"] as? String } == [second])
        #expect((await f.call("clients.remove", ["id": second])).ok)
        #expect(f.hello("twin") == .unpaired(canRequest: true))
        // Removing the replaced one finds nothing.
        #expect((await f.call("clients.remove", ["id": first])).code == "NOT_FOUND")
    }

    @Test func aLibraryWithSeveralRevokedRecordsIsTidiedOnItsNextWrite() async throws {
        let f = Fixture()
        _ = f.service.status
        let files = RegistryFiles(path: f.folder.path, fault: nil)
        var old = Registry()
        let at = Date(timeIntervalSince1970: 1_800_000_000)
        let ids = (0..<3).map { _ in ClientID.generate(at: at) }
        for (i, id) in ids.enumerated() {
            old.clients.append(
                StoredClient(
                    id: id, label: i == 1 ? "other" : "twin", name: "Twin", kind: .agent,
                    scopes: [.read], state: .revoked, setup: .manual, tokenSha256: nil,
                    createdAt: at))
        }
        try files.save(old)
        _ = f.relaunch()
        let clients = (await f.call("clients.list")).result?["clients"] as? [[String: Any]]
        #expect(clients?.map { $0["id"] as? String } == [ids[1].rawValue, ids[2].rawValue])
        await f.setAccess(["agentAccess": true])
        #expect(try files.load().clients.map(\.id) == [ids[1], ids[2]])
        #expect((await f.call("clients.remove", ["id": ids[2].rawValue])).ok)
        #expect(f.hello("twin") == .unpaired(canRequest: true))
    }

    /// Revoking keeps the record it revokes, wherever an older revoked one with its label sits
    /// in the file.
    @Test func revokingKeepsTheRecordItRevokesWhateverTheFileOrder() async throws {
        let f = Fixture()
        _ = f.service.status
        let files = RegistryFiles(path: f.folder.path, fault: nil)
        var old = Registry()
        let at = Date(timeIntervalSince1970: 1_800_000_000)
        let ids = (0..<2).map { _ in ClientID.generate(at: at) }
        for (i, id) in ids.enumerated() {
            old.clients.append(
                StoredClient(
                    id: id, label: "twin", name: "Twin", kind: .agent, scopes: [.read],
                    state: i == 0 ? .active : .revoked, setup: .manual, tokenSha256: nil,
                    createdAt: at))
        }
        try files.save(old)
        _ = f.relaunch()
        let revoked = await f.call("clients.revoke", ["id": ids[0].rawValue])
        #expect((revoked.result?["client"] as? [String: Any])?["id"] as? String == ids[0].rawValue)
        #expect(try files.load().clients.map(\.id) == [ids[0]])
        #expect(try files.load().clients.map(\.state) == [.revoked])
    }

    /// An approval that wins against a closing connection counts that connection's session in
    /// its answer; when the connection turns out gone, presence sets the count right.
    @Test func aSessionCountedForAConnectionThatClosedIsTakenBack() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let ticket = try #require(f.pair("twin").success)
        let waiter = Task { await ticket.outcome() }
        while !ticket.isAwaited { await Task.yield() }
        let pending = (await f.call("clients.list")).result?["pending"] as? [[String: Any]]
        let requestId = try #require(pending?.first?["requestId"] as? String)
        let answer = await f.call(
            "clients.answerPairing", ["requestId": requestId, "allow": true])
        let client = try #require(answer.result?["client"] as? [String: Any])
        #expect(client["sessions"] as? Int == 1)
        let id = try #require(client["id"] as? String)

        // The join saw the close just after the answer took the lock: it never says welcome.
        f.service.withdrawPairing(ticket)
        _ = await waiter.value
        let last = f.recorder.presence.last { $0.clientId.rawValue == id }
        #expect(last?.sessions == 0)
        #expect(last?.connected == false)
        let listed = (await f.call("clients.list")).result?["clients"] as? [[String: Any]]
        #expect(listed?.first?["sessions"] as? Int == 0)
        // Once only.
        let before = f.recorder.presence.count
        f.service.withdrawPairing(ticket)
        #expect(f.recorder.presence.count == before)
    }
}
