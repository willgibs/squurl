import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlSpool

/// A save the native host queues says which browser it came from (`source.browser`), and the
/// spool tells the app once that entry is imported.
@Suite struct BrowserFieldTests {
    @Test func theBrowserIsWrittenReadAndToldOnceImported() throws {
        let dir = try TempDir()
        let told = Mutex<[SpoolEntry]>([])
        let spool = Spool(
            root: dir.url.appending(path: "Inbox"), limits: testLimits(),
            imported: { entry in told.withLock { $0.append(entry) } })
        var queued = draft()
        queued.browser = .arc
        let id = try spool.write(queued)
        let written = try Data(contentsOf: spool.folder("new").appending(path: "\(id)/entry.json"))
        let object = try #require(try JSONSerialization.jsonObject(with: written) as? [String: Any])
        #expect((object["source"] as? [String: Any])?["browser"] as? String == "arc")

        #expect(try spool.claim(id) == .claimed)
        let claimed = try spool.load(id).get()
        #expect(claimed.entry.browser == .arc)
        #expect(told.withLock { $0.isEmpty })
        try spool.complete(id)
        #expect(told.withLock { $0.map(\.id) } == [id])
        #expect(told.withLock { $0.first?.browser } == .arc)
    }

    @Test func aBrowserNotOnTheListOrNoneIsAbsentAndTheEntryStillImports() throws {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        let id = try spool.write(draft())
        let file = spool.folder("new").appending(path: "\(id)/entry.json")
        let plain = try Data(contentsOf: file)
        let object = try #require(try JSONSerialization.jsonObject(with: plain) as? [String: Any])
        #expect((object["source"] as? [String: Any])?["browser"] == nil)
        for odd in [#""firefox""#, "7", "null"] {
            let text = String(decoding: plain, as: UTF8.self).replacing(
                #""kind":"extension""#, with: #""browser":\#(odd),"kind":"extension""#)
            let entry = try SpoolEntry.parse(Data(text.utf8), folder: id, root: .local).get()
            #expect(entry.browser == nil, "\(odd)")
        }
    }
}
