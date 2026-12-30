import Foundation
import SquurlIPC
import SquurlLink
import SquurlMCP
import SquurlModels
import SquurlService
import SquurlStore
import Synchronization
import Testing

@testable import SquurlCore
@testable import squurl

/// `squurl bring-in` and the undo of what it brought, against the real service and socket server, in
/// a temporary folder.
@Suite(.timeLimit(.minutes(5))) struct CLIBringInTests {
    /// A library with its service, and the command line allowed in.
    private final class Rig: Sendable {
        let base: String
        let core: Core
        let location: SocketLocation
        private let host: ServiceComposition

        init() async throws {
            base = "/private/tmp/sqb-" + String(UInt32.random(in: 0...UInt32.max), radix: 36)
            try FileManager.default.createDirectory(
                atPath: base + "/support", withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700])
            let store = try LibraryStore.create(
                at: URL(fileURLWithPath: base + "/Test.squurllibrary"), name: "Test")
            core = Core(store: store, fetcher: MediaFetcher(transport: FakeFetchTransport()))
            host = try await ServiceHost.start(
                core, in: URL(fileURLWithPath: base + "/support"), extensionOrigin: nil,
                interface: { _ in })
            location = SocketLocation(supportFolder: base + "/support", fallbackFolder: nil)
            try await allow()
        }

        private func allow() async throws {
            let pairing = CLI(link: cliLink(location), output: Printed().output())
            let paired = Task { await pairing.pair(timeout: .seconds(30)) }
            let app = ClientIdentity.app(id: ClientID(unchecked: "cli_01JD3S000000000000000000AP"))
            var request: String?
            for _ in 0..<600 where request == nil {
                let list = await host.service.handle(
                    Data(#"{"v":1,"id":"l","command":"clients.list","params":{}}"#.utf8),
                    caller: app)
                let result = object(list)["result"] as? [String: Any]
                request = (result?["pending"] as? [[String: Any]])?.first?["requestId"] as? String
                if request == nil { try await Task.sleep(for: .milliseconds(50)) }
            }
            let id = try #require(request)
            _ = await host.service.handle(
                Data(
                    #"{"v":1,"id":"a","command":"clients.answerPairing","params":{"requestId":"\#(id)","allow":true}}"#
                        .utf8), caller: app)
            #expect(await paired.value == 0)
        }

        /// Pictures of one pixel, each another, in folders by sevens.
        func fill(_ folder: String, _ count: Int) throws {
            for n in 0..<count {
                let within = base + "/\(folder)/\(n % 7)"
                try FileManager.default.createDirectory(
                    atPath: within, withIntermediateDirectories: true)
                var bytes: [UInt8] = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x80, 0, 0]
                bytes += [UInt8(n >> 8 & 255), UInt8(n & 255), 9, 0, 0, 0, 0x2C, 0, 0, 0, 0, 1, 0]
                bytes += [1, 0, 0, 2, 2, 0x44, 1, 0, 0x3B]
                try Data(bytes).write(to: URL(fileURLWithPath: within + "/\(n).gif"))
            }
        }

        func bringIn(
            _ paths: [String], collection: String? = nil, yes: Bool = false, json: Bool = false,
            starsAsTags: Bool = false, asNew: Bool = false
        ) async -> (code: Int32, printed: Printed) {
            let printed = Printed()
            var request = CLI.BringInRequest(paths: paths, collection: collection, starts: yes)
            request.folder = base
            request.starsAsTags = starsAsTags
            request.asNew = asNew
            let cli = CLI(link: cliLink(location), output: printed.output(json: json))
            return (await cli.bringIn(request), printed)
        }

        func save(_ collection: String, _ file: String, replace: Bool = false) async -> (
            code: Int32, printed: Printed
        ) {
            let printed = Printed()
            var request = CLI.SaveRequest(collection: collection, path: file, replace: replace)
            request.folder = base
            let cli = CLI(link: cliLink(location), output: printed.output())
            return (await cli.save(request), printed)
        }

        func stop() async {
            host.stopServing()
            await core.stop()
            try? await core.store.close()
            try? FileManager.default.removeItem(atPath: base)
        }
    }

    @Test func itCountsAndWithYesItBringsThemIn() async throws {
        let rig = try await Rig()
        try rig.fill("Inspiration", 20)
        try Data("words".utf8).write(to: URL(fileURLWithPath: rig.base + "/Inspiration/a.txt"))

        let counted = await rig.bringIn(["Inspiration"])
        #expect(counted.code == 0)
        #expect(counted.printed.out.count == 2)
        #expect(counted.printed.out[0].hasPrefix("20 pictures in 7 folders, "))
        #expect(counted.printed.out[1] == "Left out: 1 other file.")
        #expect(try await rig.core.store.counts().library == 0)
        #expect(try await rig.core.moves.list().isEmpty, "nobody is to start it later")

        let brought = await rig.bringIn(["Inspiration"], yes: true)
        #expect(brought.code == 0)
        #expect(brought.printed.out.last == "added 20, already there 0, failed 0")
        #expect(try await rig.core.store.counts().library == 20)
        #expect(try await rig.core.store.collections().count == 7)

        // Again, into a collection by its name, for a program to read.
        let again = await rig.bringIn(["Inspiration/3"], collection: "3", yes: true, json: true)
        #expect(again.code == 0)
        let text = try #require(again.printed.out.first)
        #expect(!text.contains(rig.base), "no path comes out")
        let move = try #require(object(Data(text.utf8))["move"] as? [String: Any])
        #expect(move["end"] as? String == "done")
        #expect((move["progress"] as? [String: Any])?["there"] as? Int == 3)

        let undone = Printed()
        let cli = CLI(link: cliLink(rig.location), output: undone.output())
        #expect(await cli.undo(.last, force: false) == 0)
        await rig.stop()
    }

    @Test func anEagleLibraryComesInWithItsStars() async throws {
        let rig = try await Rig()
        try rig.fill("In", 3)
        let library = rig.base + "/Work.library"
        func write(_ json: [String: Any], _ path: String) throws {
            try JSONSerialization.data(withJSONObject: json)
                .write(to: URL(fileURLWithPath: library + "/" + path))
        }
        for n in 0..<3 {
            let folder = library + "/images/K\(n).info"
            try FileManager.default.createDirectory(
                atPath: folder, withIntermediateDirectories: true)
            try FileManager.default.moveItem(
                atPath: rig.base + "/In/\(n)/\(n).gif", toPath: folder + "/\(n).gif")
            let more: [String: Any] =
                [["star": 5, "tags": ["chair"]], ["annotation": "Ulm"], ["isDeleted": true]][n]
            try write(
                ["name": "\(n)", "ext": "gif"].merging(more) { a, _ in a },
                "images/K\(n).info/metadata.json")
        }
        try write(["folders": [Any](), "smartFolders": [["name": "Red"]]], "metadata.json")
        let counted = await rig.bringIn(["Work.library"])
        #expect(counted.code == 0)
        #expect(
            Array(counted.printed.out.dropFirst()) == [
                "1 with tags, 1 with a note.", "Left out: 1 in Eagle’s trash.",
                "Squurl has no place for: 1 with stars, 1 smart folder. --stars-as-tags keeps the stars as tags.",
            ])
        let brought = await rig.bringIn(["Work.library"], yes: true, starsAsTags: true)
        #expect(brought.printed.out.last == "added 2, already there 0, failed 0")
        #expect(try await rig.core.store.tagInfos().map(\.name) == ["5 stars", "chair"])

        #expect(await rig.bringIn(["Work.library", "In"]).code == 8)
        try Data().write(to: URL(fileURLWithPath: library + "/metadata.json"))
        let damaged = await rig.bringIn(["Work.library"], yes: true)
        #expect(damaged.code == 7)
        #expect(damaged.printed.out.count == 1)
        await rig.stop()
    }

    @Test func aCollectionIsSavedAsAFileAndComesBack() async throws {
        let rig = try await Rig()
        try rig.fill("Chairs", 1)
        let folder = rig.base + "/Chairs"
        #expect(await rig.bringIn(["Chairs/0"], yes: true).code == 0)
        let id = try #require(try await rig.core.store.collections().first?.id)

        let saved = await rig.save("0", "Chairs.squurl")
        #expect(saved.code == 0)
        #expect(saved.printed.out.count == 1)
        #expect(saved.printed.out[0].hasPrefix("saved 1 item, "))
        #expect(await rig.save("0", "Chairs.squurl").code == 7)
        #expect(await rig.save("0", "Chairs.squurl", replace: true).code == 0)
        #expect(await rig.save("0", "Chairs.zip").code == 8)
        #expect(await rig.save("None", "None.squurl").code == 6)

        let looked = await rig.bringIn(["Chairs.squurl"])
        #expect(looked.code == 0)
        #expect(looked.printed.out[0].hasPrefix("0: 1 picture in 1 collection, "))
        #expect(
            Array(looked.printed.out.dropFirst()) == [
                "1 in the library already.",
                "There is a collection of this name, \(id), with 1 item, 1 of these among them. --collection \(id) joins it, --as-new makes another.",
            ])
        #expect(await rig.bringIn(["Chairs.squurl"], yes: true).code == 7)
        #expect(try await rig.core.moves.list().isEmpty, "nobody is to start it later")
        let joined = await rig.bringIn(["Chairs.squurl"], collection: "0", yes: true)
        #expect(joined.printed.out.last == "added 0, already there 1, failed 0")
        #expect(try await rig.core.store.collections().count == 1)

        let page = try await rig.core.store.queryLayout()
        _ = try await rig.core.store.setItemState(.trashed, true, ids: page.rows.map(\.id))
        let own = await rig.bringIn(["Chairs.squurl"], yes: true, asNew: true)
        #expect(
            own.printed.out.last == "added 0, already there 1, 1 of them from the Trash, failed 0")
        #expect(try await rig.core.store.collections().map(\.name) == ["0", "0 2"])

        #expect(await rig.bringIn(["Chairs.squurl", folder]).code == 8)
        try Data("words".utf8).write(to: URL(fileURLWithPath: rig.base + "/Words.squurl"))
        #expect(await rig.bringIn(["Words.squurl"]).code == 8)
        await rig.stop()
    }

    /// The core records it in parts of a hundred files.
    @Test func aMoveIsOneLineOfTheHistoryAndUndoneByItsId() async throws {
        let rig = try await Rig()
        try rig.fill("Before", 3)
        try rig.fill("Inspiration", 330)
        func history(_ limit: Int) async -> [[String]] {
            let printed = Printed()
            let cli = CLI(link: cliLink(rig.location), output: printed.output())
            #expect(await cli.history(CLI.HistoryRequest(limit: limit)) == 0)
            return printed.out.map { $0.components(separatedBy: "\t") }
        }
        #expect(await rig.bringIn(["Before"], yes: true).code == 0)
        #expect(await rig.bringIn(["Inspiration"], yes: true).code == 0)
        let lines = await history(2)
        // Three of the 330 stood in these collections already: nothing was done to them.
        #expect(lines.map { $0[3] } == ["Brought in 327 items", "Brought in 3 items"])
        #expect(await history(1).count == 1)
        let id = try #require(lines.first?.last)
        #expect(Undo.target(id) == .batch(id))
        #expect(Undo.target("act_1") == .activity("act_1"))

        let cli = CLI(link: cliLink(rig.location), output: Printed().output())
        #expect(await cli.undo(Undo.target(id), force: false) == 0)
        let after = await history(50)
        #expect(
            after.map { $0[3] } == [
                "Undid: Brought in 327 items", "Brought in 327 items", "Brought in 3 items",
            ])
        #expect(Set(after.map { $0[4] }).count == 3)
        await rig.stop()
    }

    @Test func whatCannotStartSaysWhy() async throws {
        let rig = try await Rig()
        try FileManager.default.createDirectory(
            atPath: rig.base + "/Empty", withIntermediateDirectories: true)
        let looked = await rig.bringIn(["Empty"])
        #expect(looked.code == 0)
        #expect(looked.printed.out == ["No pictures, videos or PDFs."])
        #expect(await rig.bringIn(["Empty"], yes: true).code == 7)
        let gone = await rig.bringIn(["Nowhere"], yes: true)
        #expect(gone.code == 8)
        #expect(!gone.printed.err.joined().contains(rig.base))
        #expect(await rig.bringIn(["Empty"], collection: "None", yes: true).code == 6)
        #expect(try await rig.core.moves.list().isEmpty)
        await rig.stop()
    }

    /// The command line gives up waiting for the answer. The undo goes on, and the command with it: it
    /// starts no second one, and does not say that it failed.
    @Test func anUndoThatOutlastsTheWaitIsFollowedToItsEnd() async throws {
        let rig = try await Rig()
        try rig.fill("Inspiration", 330)
        #expect(await rig.bringIn(["Inspiration"], yes: true).code == 0)
        let batch = try #require(try await rig.core.moves.list().first).batchId.rawValue
        let (gate, open) = AsyncStream.makeStream(of: Void.self)
        rig.core.moves.atPart.withLock { $0 = { at in if at == 1 { for await _ in gate {} } } }
        let given = Mutex(false)
        let link = SocketCoreLink(
            identity: LinkIdentity(label: "cli", name: "Command line"),
            options: .init(
                location: rig.location, kind: .cli, credentialsFolder: nil,
                // Long enough for the undo to have begun, and for each question after it, on a busy Mac.
                handshakeTimeout: .seconds(10), requestTimeout: .seconds(10), events: [],
                log: { _ in given.withLock { $0 = true } }))
        let printed = Printed()
        let undo = Task {
            await CLI(link: link, output: printed.output()).undo(.batch(batch), force: false)
        }
        while !given.withLock({ $0 }) { try await Task.sleep(for: .milliseconds(10)) }
        #expect(await rig.core.moves.goingBack.count == 1)
        open.finish()
        #expect(await undo.value == 0)
        #expect(printed.out == ["undone 4 activities"])
        #expect(printed.err.isEmpty)
        #expect(try await rig.core.store.counts().library == 0)
        let undos = try await rig.core.store.activity(limit: 100).filter {
            $0.kind == "history.undo"
        }
        #expect(undos.count == 4)
        await rig.stop()
    }
}
