import Foundation
import GRDB
import SquurlModels
import SquurlTestKit
import Testing

@testable import SquurlStore

/// What a search finds by a description alone, in more languages than one.
@Suite struct DescriptionSearchTests {
    private struct Pairs: Decodable {
        var finds: [Pair]

        struct Pair: Decodable {
            var words: String
            var search: String
            var isFound: Bool

            init(from decoder: any Decoder) throws {
                var parts = try decoder.unkeyedContainer()
                words = try parts.decode(String.self)
                search = try parts.decode(String.self)
                isFound = try parts.decode(Bool.self)
            }
        }
    }

    @Test func theTableBothCoresRead() async throws {
        let file = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../../packages/api/conformance/description-pairs.json")
        let pairs = try JSONDecoder().decode(Pairs.self, from: Data(contentsOf: file.standardized))
        #expect(pairs.finds.count > 20)
        let most = String(repeating: "w", count: API.Limits.descriptionMax)
        let long = [(most, most, true), (most, most + "w", false), (most, "wwwww", true)]
        let dir = try TempDir()
        let store = try makeStore(dir)
        // Called by nothing the searches ask for.
        let id = try await store.addItem(fromFile: try dir.png("0.png")).itemID
        for (words, search, isFound) in pairs.finds.map({ ($0.words, $0.search, $0.isFound) })
            + long
        {
            let outcome = try await store.writeDescriptions(
                [(id, words)], language: nil, replace: false, asPerson: true
            ).outcomes.first
            #expect(outcome?.status == .written || outcome?.status == .unchanged, "\(words)")
            for sort in [ItemSort.newest, .bestMatch] {
                let found = try await store.queryLayout(ItemFilter(text: search), sort: sort).rows
                #expect(found.map(\.id) == (isFound ? [id] : []), "\(search) in \(words)")
            }
            // Why it was found is said of the same words.
            let match = try await store.textMatches(search, ids: [id])[id]
            #expect(match?.description != nil || !isFound, "\(search) in \(words)")
        }
        let longer = try await store.writeDescriptions(
            [(id, most + "w")], language: nil, replace: false, asPerson: true
        ).outcomes.first
        #expect(longer?.status == .refused && longer?.reason == .tooLong)
    }
}
