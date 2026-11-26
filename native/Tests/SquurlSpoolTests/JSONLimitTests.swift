import Foundation
import SquurlModels
import Testing

@testable import SquurlSpool

/// `depth` arrays (or objects) around a 0.
private func nested(_ depth: Int, objects: Bool) -> String {
    String(repeating: objects ? #"{"a":"# : "[", count: depth) + "0"
        + String(repeating: objects ? "}" : "]", count: depth)
}

/// Any process of this user, and anything syncing to its iCloud Drive, can write an entry; it is
/// counted with the shared guard (at the spool's own 32) before it is decoded.
@Suite struct SpoolJSONLimitTests {
    private func entry(_ value: String) -> Data {
        Data(#"{"spool":1,"command":"items.add","params":{"inputs":[]},"x":\#(value)}"#.utf8)
    }

    @Test(arguments: [100, 500, 5_000, 100_000], [false, true])
    func anEntryNestedTooDeepFailsWithoutDecoding(depth: Int, objects: Bool) {
        let result = SpoolEntry.parse(
            entry(nested(depth, objects: objects)), folder: "abcdefgh1", root: .local)
        guard case .failure(let failure) = result else {
            Issue.record("a \(depth)-deep entry parsed")
            return
        }
        #expect("\(failure)".contains("nested more than 32 deep"))
    }

    @Test func theSpoolKeepsItsOwnLimitOf32() {
        #expect(SpoolLimits.jsonDepth == 32)
        let at = SpoolEntry.parse(
            entry(nested(31, objects: false)), folder: "abcdefgh1", root: .local)
        let over = SpoolEntry.parse(
            entry(nested(32, objects: false)), folder: "abcdefgh1", root: .local)
        if case .failure(let failure) = at {
            #expect(!"\(failure)".contains("nested more than"))
        }
        guard case .failure(let failure) = over else {
            Issue.record("a 33-deep entry parsed")
            return
        }
        #expect("\(failure)".contains("nested more than 32 deep"))
    }
}
