import Foundation
import SquurlIPC
import SquurlModels
import Testing

@testable import SquurlNativeHost

/// The host names the browser that started it in its hello and in each save it queues, and
/// names none when its parent is no browser on the list.
@Suite struct BrowserTests {
    @Test func theBrowserIsInTheHelloAndInAQueuedSave() async throws {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        do {
            let app = try Running(place)
            defer { app.stop() }
            let host = place.host(browser: .chrome)
            let reply = json(
                await host.handle(add("x-1", [["kind": "url", "url": "https://e.com/"]])))
            #expect(reply["status"] as? String == "ok")
            #expect(app.app.hellos.withLock { $0 }.map(\.browser) == [.chrome])
            await host.close()
        }
        let host = place.host(browser: .chrome)
        let queued = json(
            await host.handle(add("x-2", [["kind": "url", "url": "https://e.com/"]])))
        let entry = try #require(queued["entry"] as? String, "\(queued)")
        let data = try Data(
            contentsOf: URL(fileURLWithPath: place.inbox + "/new/\(entry)/entry.json"))
        let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect((object["source"] as? [String: Any])?["browser"] as? String == "chrome")
    }

    @Test func aParentThatIsNoBrowserNamesNone() async throws {
        // The test runner started this process: a program, but no browser on the list.
        let parent = try #require(parentProgram())
        #expect(parent.hasPrefix("/"))
        #expect(KnownBrowser.running(at: parent) == nil)
        #expect(HostConfig.standard(origin: Place.origin, environment: [:]).browser == nil)
        #expect(parentProgram(of: 1) == nil)

        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let queued = json(
            await place.host().handle(add("x-3", [["kind": "url", "url": "https://e.com/"]])))
        let entry = try #require(queued["entry"] as? String, "\(queued)")
        let data = try Data(
            contentsOf: URL(fileURLWithPath: place.inbox + "/new/\(entry)/entry.json"))
        let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect((object["source"] as? [String: Any])?["browser"] == nil)
    }
}
