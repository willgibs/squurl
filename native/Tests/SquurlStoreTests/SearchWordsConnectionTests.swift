import Foundation
import Testing

/// A connection that MATCHes or writes `item_search`, or runs `PRAGMA quick_check`, needs the
/// `squurl` tokenizer, else "no such tokenizer" or "SQL logic error", and only on the path that
/// touches the index. So every connection native/Sources opens takes `.searchWords`, or a
/// configuration that calls `registerSearchWords()` just before it is used.
@Suite struct SearchWordsConnectionTests {
    @Test func everyConnectionTheAppOpensRegistersTheTokenizer() throws {
        let sources = URL(filePath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().appending(path: "Sources")
        let files = try #require(
            FileManager.default.enumerator(at: sources, includingPropertiesForKeys: nil))
        var opened = 0
        for case let url as URL in files where url.pathExtension == "swift" {
            let lines = try String(contentsOf: url, encoding: .utf8).components(separatedBy: "\n")
            for (i, line) in lines.enumerated()
            where line.contains("DatabaseQueue(") || line.contains("DatabasePool(") {
                opened += 1
                let place = "\(url.lastPathComponent):\(i + 1)"
                // The call, which may wrap onto the next lines.
                let call = lines[i..<min(i + 3, lines.count)].joined(separator: " ")
                if call.contains("configuration: .searchWords") { continue }
                guard let name = call.firstMatch(of: #/configuration: (\w+)/#)?.1 else {
                    Issue.record("\(place) opens a connection with no configuration")
                    continue
                }
                let before = lines[max(0, i - 30)..<i].joined(separator: "\n")
                #expect(
                    before.contains("\(name).registerSearchWords()"),
                    "\(place) opens a connection whose \(name) never calls registerSearchWords()")
            }
        }
        // A moved folder must not pass by finding nothing.
        #expect(opened >= 5)
    }
}
