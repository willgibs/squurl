import Foundation
import SquurlIPC
import SquurlModels
import SquurlService
import Testing

@testable import SquurlShell

/// The page's one connection while the library's disk goes and comes: it says why it is refused, and
/// goes on with the library that opens, which has a session and events of its own.
@Suite(.serialized) struct LibraryComesAndGoesTests {
    @Test func thePageGoesOnWithTheLibraryThatOpens() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let disk = try GoingDisk(root.appending(path: "T7", directoryHint: .isDirectory))
        let library = AppLibrary.ofApp(
            usual: disk.top.appending(path: "Main.squurllibrary", directoryHint: .isDirectory),
            support: nil, volumes: disk)
        let connection = CoreConnection(library: library)
        let received = await EventSink()
        let missed = await EventSink()
        let forwarding = await connection.forwardEvents(
            { name, payload in received.append(name, payload) },
            missed: { missed.append("missed", "") })

        func ask(_ command: String, _ params: String = "{}") async throws -> [String: Any] {
            try json(
                await connection.handle(
                    #"{"v":1,"id":"p-1","command":"\#(command)","params":\#(params)}"#))
        }
        func add(_ text: String) async throws {
            let reply = try await ask(
                "items.add", #"{"inputs":[{"kind":"note","text":"\#(text)"}]}"#)
            #expect(reply["status"] as? String == "ok", "\(reply)")
        }
        func count(_ sink: EventSink, is wanted: Int) async throws {
            for _ in 0..<2000 {
                if await sink.count >= wanted { break }
                try await Task.sleep(for: .milliseconds(5))
            }
            let count = await sink.count
            #expect(count >= wanted, "\(count)")
        }
        func until(_ state: API.PlaceState) async throws {
            for _ in 0..<2000 {
                if await library.get().place.state == state { return }
                try await Task.sleep(for: .milliseconds(5))
            }
            Issue.record("never \(state)")
        }

        try await add("one")
        try await count(received, is: 1)
        #expect(await missed.count == 0)
        let first = library.now

        for round in 1...2 {
            try disk.go()
            try await until(.diskAway)
            let refused = try await ask("library.info")["error"] as? [String: Any]
            #expect(refused?["code"] as? String == "LIBRARY_LOCKED")
            #expect(refused?["retryable"] as? Bool == true)
            #expect((refused?["details"] as? [String: Any])?["reason"] as? String == "disk_away")
            #expect(await OpeningLibraryMediaResolver(library: library).libraryFolder() == nil)

            try disk.come()
            try await until(.open)
            #expect(library.now !== first)
            let before = await received.count
            // What was missed is read again, once, and the new library's events arrive.
            try await count(missed, is: round)
            try await add("more \(round)")
            try await count(received, is: before + 1)
            #expect(await missed.count == round)
        }
        let info = try await ask("library.info")["result"] as? [String: Any]
        #expect(info?["itemCount"] as? Int == 3)
        forwarding.cancel()
        await library.close()
    }

    /// A library that opens can lie at the address of the last one, which is long gone by then.
    @Test func whatWasMadeForTheLastOneIsNeverHandedToTheNext() {
        final class Library: Sendable {}
        let last = LastMade<Library, Int>()
        var addresses: Set<ObjectIdentifier> = []
        var (reused, wrong) = (0, 0)
        for number in 1...20_000 {
            let library = Library()
            if !addresses.insert(ObjectIdentifier(library)).inserted { reused += 1 }
            if last.made(for: library, { number }) != number { wrong += 1 }
            // For as long as it is there, it keeps what was made for it.
            if last.made(for: library, { -1 }) != number { wrong += 1 }
        }
        #expect(reused > 0, "no address came again, so this has shown nothing")
        #expect(wrong == 0)
    }
}
