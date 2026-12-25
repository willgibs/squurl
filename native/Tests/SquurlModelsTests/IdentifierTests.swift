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
        ClientID.prefix, ActivityID.prefix, DetailID.prefix, SearchID.prefix,
    ]
    #expect(prefixes == ["itm", "col", "tag", "brd", "nod", "cli", "act", "det", "sch"])
}

@Test func idsSortByCreationTimeAndStayMonotonicWithinAMillisecond() throws {
    // Its own generator: every test target runs in this process at once, and other tests' fake
    // clocks move the shared one (SquurlIPCTests' starts in 2027).
    let generator = ULID.Generator()
    let now = Date()
    let ids = (0..<1000).map { _ in ActivityID.generate(at: now, using: generator) }
    #expect(ids == ids.sorted())
    #expect(Set(ids).count == ids.count)
    let later = ItemID.generate(at: now.addingTimeInterval(60), using: generator)
    #expect(ids[0].rawValue.dropFirst(4) < later.rawValue.dropFirst(4))
    let date = try #require(later.date)
    #expect(abs(date.timeIntervalSince(now.addingTimeInterval(60))) < 0.002)
}

/// A generator never goes backwards, so a time from a fake clock moves the generator it feeds
/// and only that one.
@Test func aFutureTimeMovesOnlyItsOwnGenerator() throws {
    let moved = ULID.Generator()
    let now = Date()
    // A year ahead of the real clock, so the test means the same on any date.
    let future = ClientID.generate(at: now.addingTimeInterval(365 * 86_400), using: moved)
    let next = ItemID.generate(at: now, using: moved)
    #expect(future.rawValue.dropFirst(4) < next.rawValue.dropFirst(4))
    #expect(next.date == future.date)
    let fresh = try #require(ItemID.generate(at: now, using: ULID.Generator()).date)
    #expect(abs(fresh.timeIntervalSince(now)) < 0.002)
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
