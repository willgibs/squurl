import Foundation
import Testing

@testable import SquurlModels

@Test func generatedIDsCarryTheirPrefixAndParseBack() {
    let id = ItemID.generate()
    #expect(id.rawValue.hasPrefix("itm_"))
    #expect(id.rawValue.count == 4 + 26)
    #expect(ItemID(id.rawValue) == id)
    #expect(CollectionID(id.rawValue) == nil)
    #expect(ItemID("itm_not-a-ulid") == nil)
    #expect(ItemID("itm_") == nil)
    let prefixes = [
        ItemID.prefix, CollectionID.prefix, TagID.prefix, BoardID.prefix, NodeID.prefix,
        ClientID.prefix, ActivityID.prefix,
    ]
    #expect(prefixes == ["itm", "col", "tag", "brd", "nod", "cli", "act"])
}

@Test func idsSortByCreationTimeAndStayMonotonicWithinAMillisecond() throws {
    let now = Date()
    let ids = (0..<1000).map { _ in ActivityID.generate(at: now) }
    #expect(ids == ids.sorted())
    #expect(Set(ids).count == ids.count)
    let later = ItemID.generate(at: now.addingTimeInterval(60))
    #expect(ids[0].rawValue.dropFirst(4) < later.rawValue.dropFirst(4))
    let date = try #require(later.date)
    #expect(abs(date.timeIntervalSince(now.addingTimeInterval(60))) < 0.002)
}

@Test func idsEncodeAsPlainJSONStrings() throws {
    let id = TagID.generate()
    let data = try JSONEncoder().encode([id])
    #expect(String(decoding: data, as: UTF8.self) == "[\"\(id.rawValue)\"]")
    #expect(try JSONDecoder().decode([TagID].self, from: data) == [id])
    #expect(throws: DecodingError.self) {
        try JSONDecoder().decode([ItemID].self, from: data)
    }
}
