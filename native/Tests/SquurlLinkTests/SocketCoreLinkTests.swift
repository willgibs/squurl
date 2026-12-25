import Darwin
import Foundation
import SquurlMCP
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC
@testable import SquurlLink

/// Every link state and every way a request can fail, against a scripted fake app.
@Suite struct SocketCoreLinkTests {
    let identity = LinkIdentity(label: "test-agent", name: "Test Agent")

    func link(_ app: FakeApp, requestTimeout: Duration = .seconds(30)) -> SocketCoreLink {
        SocketCoreLink(
            identity: identity,
            options: .init(location: app.location, requestTimeout: requestTimeout))
    }

    @Test func noSocketIsAppNotRunningAndSendAnswersAtOnce() async {
        let link = SocketCoreLink(identity: identity, options: .init(location: FakeApp.absent()))
        #expect(await link.connect() == .appNotRunning)
        let answer = await link.send(request("r1"))
        #expect(object(answer)["id"] as? String == "r1")
        #expect(errorOf(answer).code == "APP_NOT_RUNNING" && errorOf(answer).retryable == true)
    }

    /// Squurl took the connection and the Mac gives it no time to answer: it is open, and nobody is to
    /// be asked to open it.
    @Test func anAppThatDoesNotAnswerInTimeIsBusyAndNotClosed() async throws {
        let app = try FakeApp { peer, _ in
            // Its hello, and then nothing for as long as the connection is there.
            _ = peer.read()
            _ = peer.read(within: 5)
        }
        defer { app.stop() }
        let link = SocketCoreLink(
            identity: identity,
            options: .init(location: app.location, handshakeTimeout: .milliseconds(200)))
        #expect(await link.connect() == .busy)
        let late = try FakeApp { peer, _ in
            peer.write(#"{"control":"bye","reason":"hello_expected","message":"No hello."}"#)
        }
        defer { late.stop() }
        #expect(await self.link(late).connect() == .busy)
        // One that ends is not there any more.
        let ending = try FakeApp { peer, _ in
            peer.write(#"{"control":"bye","reason":"quitting"}"#)
        }
        defer { ending.stop() }
        #expect(await self.link(ending).connect() == .appNotRunning)
    }

    @Test func welcomeIsConnectedWithTheTokenFromTheCredentialFile() async throws {
        let hello = Captured()
        let app = try FakeApp { peer, _ in
            hello.set(peer.welcome(batch: "bat_01JD3T00000000000000000000"))
            _ = peer.read(within: 5)
        }
        defer { app.stop() }
        app.writeToken("test-agent", "sqt_secret")
        let link = link(app)
        guard case .connected(let session) = await link.connect() else {
            Issue.record("not connected")
            return
        }
        #expect(session.clientID.rawValue == "cli_01JD3S00000000000000000000")
        #expect(session.scopes == [.read, .add])
        #expect(session.libraryRoot == "/private/tmp/lib")
        #expect(session.batchID?.rawValue == "bat_01JD3T00000000000000000000")
        #expect(!session.paused)
        let client = hello.value?["client"] as? [String: Any]
        #expect(client?["token"] as? String == "sqt_secret")
        #expect(client?["kind"] as? String == "agent")
        // A second connect reuses the connection.
        #expect(await link.connect() == .connected(session))
        #expect(app.connectionCount == 1)
        await link.close()
    }

    @Test func controlLinesAreAppliedBeforeTheResponseThatFollows() async throws {
        let app = try FakeApp { peer, _ in
            peer.welcome()
            guard let req = peer.read(), let id = req["id"] as? String else { return }
            peer.write(#"{"control":"batch","batchId":"bat_01JD3T00000000000000000001"}"#)
            peer.write(#"{"control":"scopes","scopes":["read"]}"#)
            peer.write(#"{"control":"state","state":"paused"}"#)
            peer.write(#"{"v":1,"status":"ok","id":"\#(id)","result":{}}"#)
            _ = peer.read(within: 5)
        }
        defer { app.stop() }
        let link = link(app)
        _ = await link.connect()
        let answer = await link.send(request("r1", "items.add"))
        #expect(object(answer)["status"] as? String == "ok")
        guard case .connected(let session) = await link.connect() else {
            Issue.record("not connected")
            return
        }
        #expect(session.batchID?.rawValue == "bat_01JD3T00000000000000000001")
        #expect(session.scopes == [.read])
        #expect(session.paused)
        await link.close()
    }

    /// What the first connection was told is old; the service says it anew to a second one, which closes.
    @Test func theLevelOfThisMomentIsAskedOverAConnectionOfItsOwn() async throws {
        let app = try FakeApp { peer, _ in
            peer.welcome()
            peer.write(#"{"control":"scopes","scopes":["read"]}"#)
            while let asked = peer.read(within: 5), let id = asked["id"] as? String {
                peer.write(#"{"v":1,"status":"ok","id":"\#(id)","result":{}}"#)
            }
        }
        defer { app.stop() }
        let link = link(app)
        _ = await link.connect()
        _ = await link.send(request("r1"))
        guard case .connected(let session) = await link.connect() else {
            Issue.record("not connected")
            return
        }
        #expect(session.scopes == [.read])
        #expect(await link.scopesNow() == [.read, .add])
        #expect(app.connectionCount == 2)
        // The first goes on.
        #expect(object(await link.send(request("r2")))["status"] as? String == "ok")
        #expect(app.connectionCount == 2)
        await link.close()
    }

    @Test(arguments: [true, false]) func unpairedSaysWhetherItMayAsk(_ canRequest: Bool)
        async throws
    {
        let app = try FakeApp { peer, _ in
            _ = peer.read()
            peer.write(#"{"control":"unpaired","canRequest":\#(canRequest)}"#)
        }
        defer { app.stop() }
        #expect(await link(app).connect() == .unpaired(canRequest: canRequest))
    }

    @Test func pairingSendsPairAndEndsConnected() async throws {
        let pair = Captured()
        let app = try FakeApp { peer, index in
            guard let hello = peer.read(), index < 2 else { return }
            peer.write(#"{"control":"unpaired","canRequest":true}"#)
            guard index == 1 else { return }
            pair.set(peer.read())
            peer.write(#"{"control":"pairing","state":"pending"}"#)
            peer.write(#"{"control":"paired","label":"test-agent"}"#)
            let label = (hello["client"] as? [String: Any])?["label"] as? String ?? "?"
            peer.write(Peer.welcomeLine(label: label))
            _ = peer.read(within: 5)
        }
        defer { app.stop() }
        let link = link(app)
        #expect(await link.connect() == .unpaired(canRequest: true))
        let state = await link.requestPairing(scopes: [.read, .add], timeout: .seconds(20))
        guard case .connected = state else {
            Issue.record("not connected: \(state)")
            return
        }
        let asked = pair.value
        #expect(asked?["control"] as? String == "pair")
        #expect(asked?["kind"] as? String == "agent")
        #expect(asked?["label"] as? String == "test-agent")
        #expect(asked?["scopes"] as? [String] == ["read", "add"])
        await link.close()
    }

    @Test func pairingThatGetsNoAnswerIsStillUnpaired() async throws {
        let app = try FakeApp { peer, _ in
            _ = peer.read()
            peer.write(#"{"control":"unpaired","canRequest":true}"#)
            _ = peer.read()
            peer.write(#"{"control":"pairing","state":"pending"}"#)
            _ = peer.read(within: 10)
        }
        defer { app.stop() }
        let state = await link(app).requestPairing(scopes: [.read], timeout: .milliseconds(300))
        #expect(state == .unpaired(canRequest: true))
    }

    @Test(arguments: ["revoked", "denied", "agents_off"]) func refusedCarriesItsReason(
        _ reason: String
    ) async throws {
        let app = try FakeApp { peer, _ in
            _ = peer.read()
            peer.write(#"{"control":"refused","reason":"\#(reason)","message":"No."}"#)
        }
        defer { app.stop() }
        #expect(await link(app).connect() == .refused(reason: reason, message: "No."))
    }

    @Test func aPeerThatStopsAnsweringTimesOutAndIsCancelled() async throws {
        let cancel = Captured()
        let app = try FakeApp { peer, _ in
            peer.welcome()
            _ = peer.read()
            cancel.set(peer.read())
        }
        defer { app.stop() }
        let link = link(app, requestTimeout: .milliseconds(300))
        _ = await link.connect()
        let answer = await link.send(request("r1"))
        #expect(object(answer)["id"] as? String == "r1")
        #expect(errorOf(answer).code == "INTERNAL" && errorOf(answer).reason == "timeout")
        // The app is told to stop it.
        for _ in 0..<200 where cancel.value == nil {
            try await Task.sleep(for: .milliseconds(50))
        }
        let line = cancel.value
        #expect(line?["control"] as? String == "cancel" && line?["id"] as? String == "r1")
        await link.close()
    }

    @Test func aPeerThatClosesMidRequestAnswersAndTheNextConnectReconnects() async throws {
        let app = try FakeApp { peer, index in
            peer.welcome()
            if index == 0 {
                _ = peer.read()
            } else {
                _ = peer.read(within: 5)
            }
        }
        defer { app.stop() }
        let link = link(app)
        _ = await link.connect()
        let answer = await link.send(request("r1", "items.add"))
        #expect(object(answer)["id"] as? String == "r1")
        #expect(errorOf(answer).code == "APP_NOT_RUNNING" && errorOf(answer).retryable == true)
        guard case .connected = await link.connect() else {
            Issue.record("did not reconnect")
            return
        }
        #expect(app.connectionCount == 2)
        await link.close()
    }

    @Test func byeRevokedMidRequestIsAccessDenied() async throws {
        let app = try FakeApp { peer, _ in
            peer.welcome()
            _ = peer.read()
            peer.write(#"{"control":"bye","reason":"revoked","message":"Revoked."}"#)
        }
        defer { app.stop() }
        let link = link(app)
        _ = await link.connect()
        let answer = await link.send(request("r1"))
        #expect(errorOf(answer).code == "ACCESS_DENIED" && errorOf(answer).reason == "revoked")
    }

    /// A tool that makes two calls can be revoked between them: the second says so, whether or not
    /// another call has tried to connect again meanwhile.
    @Test(arguments: ["revoked", "agents_off"]) func aCallAfterTheGoodbyeSaysWhy(_ reason: String)
        async throws
    {
        let app = try FakeApp { peer, index in
            if index > 0 {
                _ = peer.read()
                peer.write(#"{"control":"refused","reason":"\#(reason)","message":"No."}"#)
                return
            }
            peer.welcome()
            _ = peer.read()
            peer.write(#"{"status":"ok","id":"r1","result":{}}"#)
            peer.write(#"{"control":"bye","reason":"\#(reason)","message":"No."}"#)
        }
        defer { app.stop() }
        let link = link(app)
        _ = await link.connect()
        #expect(object(await link.send(request("r1")))["status"] as? String == "ok")
        for call in ["r2", "r3"] {
            // The goodbye may still be on its way when the answer is here.
            var answer = await link.send(request(call))
            for _ in 0..<100 where errorOf(answer).code != "ACCESS_DENIED" {
                try await Task.sleep(for: .milliseconds(10))
                answer = await link.send(request(call))
            }
            #expect(errorOf(answer).code == "ACCESS_DENIED" && errorOf(answer).reason == reason)
            #expect(errorOf(answer).retryable != true)
            #expect(await link.connect() == .refused(reason: reason, message: "No."))
        }
    }

    @Test func eventsReachEverySubscriber() async throws {
        let app = try FakeApp { peer, _ in
            peer.welcome()
            _ = peer.read()
            peer.write(#"{"v":1,"event":"changes","data":{"rev":1}}"#)
            _ = peer.read(within: 5)
        }
        defer { app.stop() }
        let link = link(app)
        let events = link.events()
        _ = await link.connect()
        await link.cancel(id: "nothing")
        // The request nudges the script on; the event follows.
        let sent = Task { await link.send(request("r1")) }
        var iterator = events.makeAsyncIterator()
        let event = await iterator.next()
        #expect(event.map(object)?["event"] as? String == "changes")
        await link.close()
        _ = await sent.value
    }

    /// The time limit counts from before the write: an app that never reads the request
    /// times it out like one that never answers it.
    @Test func aRequestTheAppNeverReadsTimesOutFromBeforeTheWrite() async throws {
        let release = DispatchSemaphore(value: 0)
        let app = try FakeApp { peer, _ in
            peer.welcome()
            release.wait()
        }
        defer {
            release.signal()
            app.stop()
        }
        let link = link(app, requestTimeout: .milliseconds(300))
        _ = await link.connect()
        let padding = String(repeating: "a", count: 16 << 20)
        let big = Data(
            #"{"v":1,"id":"r1","command":"library.info","params":{"pad":"\#(padding)"}}"#.utf8)
        let answer = await link.send(big)
        #expect(object(answer)["id"] as? String == "r1")
        #expect(errorOf(answer).code == "INTERNAL" && errorOf(answer).reason == "timeout")
        await link.close()
    }

    @Test func aTokenBehindASymbolicLinkIsNoToken() throws {
        let name = String(UInt32.random(in: 0...UInt32.max), radix: 36)
        let folder = "/private/tmp/sql-tok-" + name
        mkdir(folder, 0o700)
        defer { try? FileManager.default.removeItem(atPath: folder) }
        FileManager.default.createFile(atPath: folder + "/real", contents: Data("sqt_x\n".utf8))
        symlink(folder + "/real", folder + "/linked.token")
        #expect(SocketCoreLink.readToken(label: "linked", folder: folder) == nil)
        FileManager.default.createFile(
            atPath: folder + "/plain.token", contents: Data("sqt_y\n".utf8))
        #expect(SocketCoreLink.readToken(label: "plain", folder: folder) == "sqt_y")
        #expect(SocketCoreLink.readToken(label: "../plain", folder: folder) == nil)
    }

    /// socket.md, Credentials: a token is read only through a real folder and a real file, both
    /// the user's and neither writable by group or others. Anything else is no token, logged.
    @Test(arguments: [
        "linked folder", "linked folder/", "group folder", "other folder", "group file",
        "other file",
    ])
    func aTokenOthersCouldPlantIsNoToken(_ case: String) throws {
        let name = String(UInt32.random(in: 0...UInt32.max), radix: 36)
        let base = "/private/tmp/sql-cred-" + name
        mkdir(base, 0o700)
        defer { try? FileManager.default.removeItem(atPath: base) }
        let real = base + "/real"
        mkdir(real, 0o700)
        let token = real + "/agent.token"
        FileManager.default.createFile(atPath: token, contents: Data("sqt_z\n".utf8))
        chmod(token, 0o600)
        var folder = real
        switch `case` {
        case "linked folder", "linked folder/":
            folder = base + "/credentials"
            symlink(real, folder)
            // A trailing slash would make the open follow the link; it must not slip through.
            if `case`.hasSuffix("/") { folder += "/" }
        case "group folder": chmod(real, 0o770)
        case "other folder": chmod(real, 0o703)
        case "group file": chmod(token, 0o620)
        default: chmod(token, 0o602)
        }
        let lines = Mutex<[String]>([])
        let read = SocketCoreLink.readToken(label: "agent", folder: folder) { line in
            lines.withLock { $0.append(line) }
        }
        #expect(read == nil)
        #expect(lines.withLock { $0.count } == 1)
        #expect(lines.withLock { $0.first?.contains("sqt_") } == false)
        // The same token through the real folder, modes restored, is read, silently.
        chmod(real, 0o700)
        chmod(token, 0o600)
        let good = SocketCoreLink.readToken(label: "agent", folder: real) { line in
            Issue.record("logged \(line)")
        }
        #expect(good == "sqt_z")
        #expect(
            SocketCoreLink.readToken(label: "absent", folder: real) { line in
                Issue.record("a missing token logged \(line)")
            } == nil)
    }

    /// The support folder follows the app's rule (socket.md, Folders): one that is itself a
    /// symbolic link is no token, logged without a path, with or without a trailing slash. A real
    /// support folder under a linked parent (`/tmp` is one) still serves its tokens.
    @Test func aLinkedSupportFolderIsNoTokenButALinkedParentIsFine() throws {
        let name = String(UInt32.random(in: 0...UInt32.max), radix: 36)
        let base = "/private/tmp/sql-sup-" + name
        mkdir(base, 0o700)
        defer { try? FileManager.default.removeItem(atPath: base) }
        mkdir(base + "/real", 0o700)
        mkdir(base + "/real/credentials", 0o700)
        FileManager.default.createFile(
            atPath: base + "/real/credentials/agent.token", contents: Data("sqt_s\n".utf8))
        chmod(base + "/real/credentials/agent.token", 0o600)
        symlink(base + "/real", base + "/moved")
        for folder in [base + "/moved/credentials", base + "/moved//credentials/"] {
            var lines: [String] = []
            #expect(
                SocketCoreLink.readToken(label: "agent", folder: folder) { lines.append($0) } == nil
            )
            #expect(lines.count == 1 && lines.first?.contains(base) == false)
        }
        symlink(base, base + "/up")
        let token = SocketCoreLink.readToken(label: "agent", folder: base + "/up/real/credentials")
        {
            Issue.record("logged \($0)")
        }
        #expect(token == "sqt_s")
    }

    @Test func aFIFOInPlaceOfTheTokenIsNoTokenAndDoesNotBlock() throws {
        let name = String(UInt32.random(in: 0...UInt32.max), radix: 36)
        let folder = "/private/tmp/sql-fifo-" + name
        mkdir(folder, 0o700)
        defer { try? FileManager.default.removeItem(atPath: folder) }
        #expect(mkfifo(folder + "/piped.token", 0o600) == 0)
        let done = DispatchSemaphore(value: 0)
        let token = Mutex<String?>("unset")
        Thread.detachNewThread {
            token.withLock { $0 = SocketCoreLink.readToken(label: "piped", folder: folder) }
            done.signal()
        }
        let finished = done.wait(timeout: .now() + 3) == .success
        if !finished {
            // Free the blocked reader so the test process can end.
            let fd = Darwin.open(folder + "/piped.token", O_WRONLY | O_NONBLOCK)
            if fd >= 0 { Darwin.close(fd) }
        }
        #expect(finished)
        #expect(token.withLock { $0 } == nil)
    }

    @Test func aCallerCancelledMidRequestIsCancelledNotTimedOut() async throws {
        let app = try FakeApp { peer, _ in
            peer.welcome()
            while peer.read() != nil {}
        }
        defer { app.stop() }
        let logged = Mutex<[String]>([])
        let link = SocketCoreLink(
            identity: identity,
            options: .init(
                location: app.location, requestTimeout: .seconds(30),
                log: { line in logged.withLock { $0.append(line) } }))
        _ = await link.connect()
        for round in 0..<20 {
            let task = Task { await link.send(request("c\(round)")) }
            try await Task.sleep(for: .milliseconds(20))
            task.cancel()
            let answer = await task.value
            #expect(object(answer)["id"] as? String == "c\(round)")
            #expect(errorOf(answer).reason != "timeout")
        }
        #expect(logged.withLock { $0 }.isEmpty)
        await link.close()
    }
}
