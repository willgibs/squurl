import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlSpool
import SquurlStore
import Synchronization
import Testing

@testable import SquurlService

/// What everybody else hears while the library is away, and that nothing they send is lost: the
/// service on a real socket over a library whose disk goes and comes.
@Suite struct LibraryAwayTests {
    private final class Rig: Sendable {
        let mac: LibrarySeatTests.Mac
        let seat: LibrarySeatTests.Seat
        let service: ServiceComposition
        let location: SocketLocation
        let top: URL

        init() async throws {
            mac = try LibrarySeatTests.Mac()
            // A name that would stand out in any answer.
            top = try mac.disks.make("Secret", name: "Tax Papers 2026")
            let url = top.appending(path: "Kept/Main.squurllibrary", directoryHint: .isDirectory)
            let id = try await mac.library(url)
            try mac.notes.save(
                .library(
                    LibraryWhereabouts(volumes: mac.disks).record(id, at: url), earlier: []))
            seat = mac.start()
            location = SocketLocation(
                supportFolder: mac.support.path(percentEncoded: false), fallbackFolder: nil)
            let (location, support, seat) = (location, mac.support, seat)
            service = try await seat.serve { stand in
                guard case .open(let library) = stand else { throw LibraryMissing.diskAway }
                return try await ServiceComposition(
                    core: library.core,
                    host: ServiceComposition.Host(
                        lock: try InstanceLock.acquire(location), socket: location,
                        service: ClientService.Configuration(folder: support),
                        interface: { _ in }))
            }
            service.service.setPlace(seat)
        }

        func stop() async {
            await service.stop()
            await seat.close()
        }

        func app(_ command: String, _ params: String = "{}") async throws -> [String: Any] {
            let request = #"{"v":1,"id":"t-1","command":"\#(command)","params":\#(params)}"#
            let answer = await service.service.handle(
                Data(request.utf8), caller: .app(id: .generate()))
            return try #require(
                try JSONSerialization.jsonObject(with: answer) as? [String: Any])
        }

        /// A client that a person has let in, and its token.
        func client(_ kind: String, _ label: String, _ scopes: String) async throws -> String {
            _ = try await app(
                "clients.create",
                #"{"kind":"\#(kind)","label":"\#(label)","name":"T","scopes":[\#(scopes)],"setup":"manual"}"#
            )
            return try String(
                contentsOf: mac.support.appending(path: "credentials/\(label).token"),
                encoding: .utf8
            ).trimmingCharacters(in: .whitespacesAndNewlines)
        }

        func connect(_ kind: API.ClientKind, _ label: String, _ token: String) async throws
            -> SocketClient
        {
            try await SocketClient.connect(
                location: location,
                hello: SocketHello(kind: kind, label: label, name: "T", token: token),
                timeout: .seconds(20))
        }

        func until(_ state: API.PlaceState) async throws {
            for _ in 0..<2000 {
                if await seat.get().place.state == state { return }
                try await Task.sleep(for: .milliseconds(5))
            }
            Issue.record("never \(state)")
        }

        /// The place says that the library is open a moment before the service has it: who comes in
        /// between is refused as before, and comes again.
        func connectOnceServed(_ kind: API.ClientKind, _ label: String, _ token: String)
            async throws -> SocketClient
        {
            for _ in 0..<2000 {
                do {
                    return try await connect(kind, label, token)
                } catch let SocketClientError.refused(no) where no.reason == "library_closed" {
                    try await Task.sleep(for: .milliseconds(5))
                }
            }
            return try await connect(kind, label, token)
        }
    }

    @Test(arguments: [
        ("agent", API.ClientKind.agent, #""read""#),
        ("agent", .agent, #""read","add","organize""#), ("cli", .cli, #""read","add""#),
    ])
    func nobodyHearsWhichDiskOrWhere(_ word: String, _ kind: API.ClientKind, _ scopes: String)
        async throws
    {
        let rig = try await Rig()
        defer { withExtendedLifetime(rig) {} }
        _ = try await rig.app("clients.setAccess", #"{"agentAccess":true}"#)
        let token = try await rig.client(word, "t-one", scopes)
        let client = try await rig.connect(kind, "t-one", token)
        // While it is open: the commands about its place are not theirs.
        let refused = String(
            decoding: try await client.request(
                Data(#"{"v":1,"id":"p","command":"place.get","params":{}}"#.utf8)), as: UTF8.self)
        #expect(refused.contains("SCOPE_DENIED") && !refused.contains("Tax"))

        try rig.mac.disks.take("Secret")
        try await rig.until(.diskAway)
        // Who was there is sent away (this ends with the connection), and nothing says where to.
        for await line in client.notices {
            #expect(!String(decoding: line, as: UTF8.self).contains("Tax"))
        }
        do {
            _ = try await rig.connect(kind, "t-one", token)
            Issue.record("let in with no library open")
        } catch let SocketClientError.refused(refusal) {
            #expect(refusal.reason == "library_closed" && refusal.why == "disk_away")
            #expect(refusal.message == LibraryMissing.diskAway.message)
        }
        for why in [LibraryMissing.diskAway, .notThere, .moving] {
            for words in [why.message, why.forAgent] {
                #expect(!words.contains("Tax") && !words.contains("/"))
            }
        }

        try rig.mac.disks.bring("Secret")
        try await rig.until(.open)
        let again = try await rig.connectOnceServed(kind, "t-one", token)
        let info = String(
            decoding: try await again.request(
                Data(#"{"v":1,"id":"i","command":"library.info","params":{}}"#.utf8)),
            as: UTF8.self)
        #expect(info.contains(#""status":"ok""#))
        await rig.stop()
    }

    /// The app's own commands about this Mac are answered while nothing is open; those that need the
    /// library say why.
    @Test func theAppIsAnswered() async throws {
        let rig = try await Rig()
        try rig.mac.disks.take("Secret")
        try await rig.until(.diskAway)
        #expect(try await rig.app("clients.list")["status"] as? String == "ok")
        #expect(try await rig.app("inbox.folders")["status"] as? String == "ok")
        let place = try await rig.app("place.get")["result"] as? [String: Any]
        let disk = (place?["place"] as? [String: Any])?["disk"] as? [String: Any]
        #expect(disk?["name"] as? String == "Tax Papers 2026")
        for command in ["library.storage", "inbox.failed"] {
            let error = try await rig.app(command)["error"] as? [String: Any]
            #expect(error?["code"] as? String == "LIBRARY_LOCKED", "\(command)")
            #expect((error?["details"] as? [String: Any])?["reason"] as? String == "disk_away")
        }
        await rig.stop()
    }

    /// The browser's saves wait in the Inbox. Turning the extension off meanwhile takes nothing from
    /// them: its client stays until they are in.
    @Test func whatTheBrowserSavedMeanwhileComesIn() async throws {
        let rig = try await Rig()
        _ = try await rig.client("extension", "extension", #""read","add""#)
        try rig.mac.disks.take("Secret")
        try await rig.until(.diskAway)
        let spool = Spool(
            root: rig.mac.support.appending(path: "Inbox", directoryHint: .isDirectory))
        for n in 0..<3 {
            _ = try spool.write(
                SpoolDraft(
                    request: "items.add",
                    params: .object([
                        "inputs": .array([
                            .object(["kind": .string("note"), "text": .string("Save \(n)")])
                        ])
                    ]), sourceApp: "T"))
        }
        // The last browser is turned off while nothing can be brought in.
        await rig.service.launchBrowsers(development: false)
        #expect(rig.service.service.activeExtension() != nil)
        try rig.mac.disks.bring("Secret")
        try await rig.until(.open)
        let core = try await rig.seat.library().core
        for _ in 0..<2000 where try spool.waitingCount() > 0 {
            try await Task.sleep(for: .milliseconds(5))
        }
        let session = try await core.openSession(
            id: .generate(), name: "T", kind: .app, scopes: API.Scope.allCases)
        let found = String(
            decoding: await session.handle(
                Data(#"{"v":1,"id":"q","command":"items.query","params":{}}"#.utf8)),
            as: UTF8.self)
        #expect(found.contains(#""total":3"#), "\(found.prefix(300))")
        for _ in 0..<2000 where rig.service.service.activeExtension() != nil {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(rig.service.service.activeExtension() == nil, "it is still let in")
        await rig.stop()
    }

    /// A folder that is added while the library is away, as Settings allows: what comes into it from
    /// then on is added when the library is back, and what lay in it before is not.
    @Test func whatComesIntoAFolderAddedMeanwhileComesIn() async throws {
        let rig = try await Rig()
        try rig.mac.disks.take("Secret")
        try await rig.until(.diskAway)
        let drop = rig.mac.root.appending(path: "drop", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: drop, withIntermediateDirectories: true)
        try Data("https://example.com/before".utf8).write(to: drop.appending(path: "before.txt"))
        let added = try await rig.app(
            "inbox.addFolder", #"{"path":"\#(drop.path(percentEncoded: false))"}"#)
        #expect(added["status"] as? String == "ok", "\(added)")
        for n in 0..<2 {
            try Data("https://example.com/after-\(n)".utf8).write(
                to: drop.appending(path: "after \(n).txt"))
        }
        // And one that is added just as the library comes back.
        let other = rig.mac.root.appending(path: "other", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: other, withIntermediateDirectories: true)
        try rig.mac.disks.bring("Secret")
        let late = try await rig.app(
            "inbox.addFolder", #"{"path":"\#(other.path(percentEncoded: false))"}"#)
        #expect(late["status"] as? String == "ok", "\(late)")
        try Data("https://example.com/late".utf8).write(to: other.appending(path: "late.txt"))
        try await rig.until(.open)
        let session = try await rig.seat.library().core.openSession(
            id: .generate(), name: "T", kind: .app, scopes: API.Scope.allCases)
        func found() async -> String {
            String(
                decoding: await session.handle(
                    Data(#"{"v":1,"id":"q","command":"items.query","params":{}}"#.utf8)),
                as: UTF8.self)
        }
        // A file is read once it has been still for two seconds.
        for _ in 0..<1000 where await !found().contains(#""total":3"#) {
            try await Task.sleep(for: .milliseconds(20))
        }
        let last = await found()
        #expect(last.contains(#""total":3"#), "\(last.prefix(300))")
        await rig.stop()
    }
}
