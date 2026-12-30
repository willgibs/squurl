import Foundation
import SquurlIPC
import Testing

@testable import SquurlShell

/// The app's service on temporary folders only: never the real support folder or browsers.
@Suite(.serialized) struct AppServiceTests {
    static func folder() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appending(
            path: "sqt\(UUID().uuidString.prefix(6))", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    @Test func servesOnceAndAnswersThePageThroughTheSameService() async throws {
        let root = try Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        var paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        // The app sits in a temporary folder here, where manifests are otherwise never written.
        paths.judgesAppPlace = false
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: true)

        // A second copy does not take the socket.
        await #expect(throws: (any Error).self) {
            _ = try await AppService(
                library: library, paths: paths, developmentExtension: false)
        }

        // The page's clients.list reaches the service and shows the extension client it made.
        let connection = CoreConnection(
            session: Task { try await library.openAppSession() }, service: Task { service })
        let reply = await connection.handle(
            #"{"v":1,"id":"t-1","command":"clients.list","params":{}}"#)
        let object = try #require(
            try JSONSerialization.jsonObject(with: Data(reply.utf8)) as? [String: Any])
        let clients = (object["result"] as? [String: Any])?["clients"] as? [[String: Any]]
        #expect(clients?.map { $0["label"] as? String } == ["extension"])
        #expect(
            FileManager.default.fileExists(
                atPath: paths.supportFolder.appending(path: "credentials/extension.token").path))

        // The manifest points at the bundled host and lists exactly the allowed origins.
        let manifest = try #require(
            try JSONSerialization.jsonObject(
                with: Data(
                    contentsOf: paths.browserRoot.appending(
                        path: "Google/Chrome/NativeMessagingHosts/com.squurl.host.json")))
                as? [String: Any])
        #expect(manifest["path"] as? String == paths.nativeHost.path(percentEncoded: false))
        #expect(
            manifest["allowed_origins"] as? [String]
                == ["chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"])
        // No manifest for a browser that is not installed.
        #expect(
            !FileManager.default.fileExists(
                atPath: paths.browserRoot.appending(path: "Chromium").path))

        await service.stop()
        #expect(!FileManager.default.fileExists(atPath: paths.socket.primarySocket))
        await library.close()
    }

    /// A pairing request reaches the page's event stream, then its resolution, in that order;
    /// the page approves through the same service; the setup text names the bundled helper.
    static func object(_ data: Data?) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: data ?? Data()) as? [String: Any])
    }

    @Test func pairingEventsReachThePageInOrder() async throws {
        let root = try Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: false)
        let connection = CoreConnection(
            session: Task { try await library.openAppSession() }, service: Task { service })
        var events = service.events.listen().stream.makeAsyncIterator()

        let connecting = Task { () -> Bool in
            let pair = Data(
                #"{"control":"pair","kind":"cli","label":"t-cli","name":"T","scopes":["read"]}"#
                    .utf8)
            return
                (try? await SocketClient.connect(
                    location: paths.socket,
                    hello: SocketHello(kind: .cli, label: "t-cli", name: "T"),
                    timeout: .seconds(10), pair: pair, pairingTimeout: .seconds(20))) != nil
        }
        let requested = try Self.object(await events.next())
        #expect(requested["event"] as? String == "client.pairingRequested")
        let requestId = try #require(
            (requested["request"] as? [String: Any])?["requestId"] as? String)
        let answer = await connection.handle(
            #"{"v":1,"id":"t-2","command":"clients.answerPairing","params":{"requestId":"\#(requestId)","allow":true}}"#
        )
        #expect(answer.contains(#""status":"ok""#))
        let resolved = try Self.object(await events.next())
        #expect(resolved["event"] as? String == "client.pairingResolved")
        #expect(resolved["outcome"] as? String == "approved")
        #expect(await connecting.value)

        let setup = await connection.handle(
            #"{"v":1,"id":"t-3","command":"clients.setupText","params":{"setup":"claude_code"}}"#)
        #expect(setup.contains(paths.helper.path(percentEncoded: false)))

        await service.stop()
        await library.close()
    }

    @Test func theDevelopmentOriginComesOffWhenTheSwitchIsUnset() async throws {
        let root = try Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let paths = ServicePaths.temporary(in: root)
        let browser = BrowserExtension(paths: paths)
        let dev = BrowserExtension.origin(BrowserExtension.developmentID)
        try browser.writeList([dev])
        #expect(BrowserExtension.readList(paths.originsFile) == [dev])
        let mode =
            try FileManager.default.attributesOfItem(atPath: paths.originsFile.path)[
                .posixPermissions] as? Int
        #expect(mode == 0o600)
        try browser.writeList([])
        #expect(!FileManager.default.fileExists(atPath: paths.originsFile.path))
    }

    /// One line out and one line back over the raw socket, as a client that has no token would.
    /// It blocks, so it has a thread of its own: the service answers on Swift's cooperative pool,
    /// which on a Mac with few cores may have no thread but the one a test would hold.
    static func exchange(_ socket: String, _ lines: [String]) async throws -> [String] {
        try await withCheckedThrowingContinuation { done in
            DispatchQueue.global().async {
                done.resume(with: Result { try blockingExchange(socket, lines) })
            }
        }
    }

    private static func blockingExchange(_ socket: String, _ lines: [String]) throws -> [String] {
        let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        try #require(fd >= 0)
        defer { close(fd) }
        var timeout = timeval(tv_sec: 10, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        withUnsafeMutableBytes(of: &address.sun_path) { raw in
            for (index, byte) in socket.utf8.enumerated() { raw[index] = byte }
        }
        let connected = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        try #require(connected == 0)
        var replies: [String] = []
        var buffer: [UInt8] = []
        for line in lines {
            let bytes = Array((line + "\n").utf8)
            try #require(write(fd, bytes, bytes.count) == bytes.count)
            while !buffer.contains(0x0A) {
                var chunk = [UInt8](repeating: 0, count: 4096)
                let count = read(fd, &chunk, chunk.count)
                guard count > 0 else { return replies }
                buffer += chunk[0..<count]
            }
            let end = buffer.firstIndex(of: 0x0A)!
            replies.append(String(decoding: buffer[..<end], as: UTF8.self))
            buffer.removeSubrange(...end)
        }
        return replies
    }

    /// On a fresh support folder agent access is off, nothing is paired, nothing is written for
    /// the browsers, and a client with no token gets only the unpaired path (socket.md).
    @Test func offByDefault() async throws {
        let root = try Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: false)

        let list = try Self.object(
            await service.handleAppRequest(
                Data(#"{"v":1,"id":"t-1","command":"clients.list","params":{}}"#.utf8)))
        let result = try #require(list["result"] as? [String: Any])
        #expect(result["agentAccess"] as? Bool == false)
        #expect((result["clients"] as? [Any])?.isEmpty == true)
        #expect((result["pending"] as? [Any])?.isEmpty == true)
        let support = paths.supportFolder
        for file in [
            "credentials/extension.token", "credentials/extension-origins.json",
            "credentials/browsers.json",
        ] {
            #expect(!FileManager.default.fileExists(atPath: support.appending(path: file).path))
        }
        #expect(
            !FileManager.default.fileExists(
                atPath: paths.browserRoot.appending(path: "Google/Chrome/NativeMessagingHosts")
                    .path))
        let mode = { (path: String) in
            (try? FileManager.default.attributesOfItem(atPath: path)[.posixPermissions]) as? Int
        }
        #expect(mode(paths.socket.runFolder) == 0o700)
        #expect(mode(paths.socket.primarySocket) == 0o600)

        // An agent may not even ask while agent access is off.
        await #expect(throws: SocketClientError.unpaired(canRequest: false)) {
            _ = try await SocketClient.connect(
                location: paths.socket,
                hello: SocketHello(kind: .agent, label: "t-agent", name: "T"),
                timeout: .seconds(10))
        }
        // A cli with no token may ask, and nothing else: its request is refused `not_paired`.
        let replies = try await Self.exchange(
            paths.socket.primarySocket,
            [
                #"{"control":"hello","protocol":1,"apiVersion":"0.4.0","client":{"kind":"cli","label":"t-cli","name":"T"},"events":[]}"#,
                #"{"v":1,"id":"r-1","command":"items.query","params":{}}"#,
            ])
        #expect(replies.first?.contains(#""canRequest":true"#) == true)
        let refused = try Self.object(Data((replies.last ?? "").utf8))
        let error = refused["error"] as? [String: Any]
        #expect(error?["code"] as? String == "ACCESS_DENIED")
        #expect((error?["details"] as? [String: Any])?["reason"] as? String == "not_paired")
        #expect(replies.count == 2)

        await service.stop()
        await library.close()
    }

    /// Cancelling the page's forwarder (at quit) ends it even while both streams stay open, and
    /// a later service event reaches nothing: while the session still opens, and once it is there.
    @MainActor @Test(arguments: [false, true])
    func theForwarderEndsWhenCancelled(isOpen: Bool) async throws {
        let root = try Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: false)
        let session = Task { try await library.openAppSession() }
        if isOpen { _ = try await session.value }
        let connection = CoreConnection(session: session, service: Task { service })
        var received: [String] = []
        let forwarder = connection.forwardEvents { _, payload in received.append(payload) }
        service.events.send(Data("{}".utf8))
        while received.isEmpty { await Task.yield() }
        if isOpen { try await Task.sleep(for: .milliseconds(200)) }
        forwarder.cancel()
        // Not waited for without an end: one that never comes would hold up every other test.
        var hasEnded = false
        Task {
            await forwarder.value
            hasEnded = true
        }
        let end = ContinuousClock.now + .seconds(10)
        while !hasEnded, ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(hasEnded)
        service.events.send(Data("{}".utf8))
        for _ in 0..<50 { await Task.yield() }
        #expect(received.count == 1)
        await service.stop()
        await library.close()
    }

    /// A second page that listened and is gone takes nothing from the one that stays.
    @MainActor @Test func aPageThatIsGoneLeavesTheOthersListening() async throws {
        let root = try Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: false)
        func page() -> CoreConnection {
            CoreConnection(
                session: Task { try await library.openAppSession() }, service: Task { service })
        }
        let (gone, stays) = (page(), page())
        var heard: [String] = []
        let leaving = gone.forwardEvents { _, _ in }
        let staying = stays.forwardEvents { _, payload in heard.append(payload) }
        leaving.cancel()
        await leaving.value

        let asking = Task {
            let pair = Data(
                #"{"control":"pair","kind":"cli","label":"t-cli","name":"T","scopes":["read"]}"#
                    .utf8)
            return try? await SocketClient.connect(
                location: paths.socket, hello: SocketHello(kind: .cli, label: "t-cli", name: "T"),
                timeout: .seconds(10), pair: pair, pairingTimeout: .seconds(20))
        }
        func isAsked() -> Bool { heard.contains { $0.contains("client.pairingRequested") } }
        let end = ContinuousClock.now + .seconds(10)
        while !isAsked(), ContinuousClock.now < end {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(isAsked(), "\(heard)")
        staying.cancel()
        await service.stop()
        _ = await asking.value
        await library.close()
    }

    /// A path with a space and a quote survives into the manifest; a link planted at the target
    /// is replaced, never written through.
    @Test func theManifestIsExactAndNeverFollowsALink() throws {
        let root = try Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let host = root.appending(path: #"My "Apps"/Squurl.app/Contents/Helpers/SquurlNativeHost"#)
        let data = try BrowserSwitch.manifest(host: host, origins: ["chrome-extension://a/"])
        let object = try Self.object(data)
        #expect(object["path"] as? String == host.path(percentEncoded: false))
        #expect(Set(object.keys) == ["name", "description", "path", "type", "allowed_origins"])
        let elsewhere = root.appending(path: "elsewhere.json")
        try Data("keep".utf8).write(to: elsewhere)
        let target = root.appending(path: BrowserSwitch.manifestName)
        try FileManager.default.createSymbolicLink(at: target, withDestinationURL: elsewhere)
        try BrowserSwitch.writeAtomically(data, to: target, mode: 0o644)
        #expect(try String(contentsOf: elsewhere, encoding: .utf8) == "keep")
        #expect(try Data(contentsOf: target) == data)
        #expect(
            (try FileManager.default.attributesOfItem(atPath: target.path)[.type]
                as? FileAttributeType) == .typeRegular)
    }

    @Test func aMalformedListCountsAsEmpty() throws {
        let root = try Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let file = root.appending(path: "list.json")
        for body in [
            #"{"v":1,"origins":["chrome-extension://KGEIAKILGOJLHOHFECJOFDODMHPGBMAF/"]}"#,
            #"{"v":2,"origins":[]}"#,
            #"{"v":true,"origins":["chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"]}"#,
            #"{"v":1,"origins":[],"x":1}"#,
            #"{"v":1,"origins":["https://example.com/"]}"#,
        ] {
            try Data(body.utf8).write(to: file)
            #expect(BrowserExtension.readList(file).isEmpty, "\(body)")
        }
    }
}
