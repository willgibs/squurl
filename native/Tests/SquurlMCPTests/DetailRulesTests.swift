import CoreGraphics
import Foundation
import SquurlModels
import SquurlStore
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlMCP

/// `edit_details` looks a call over by the core's own rules, written a second time
/// (`DetailTools.Step`, `DetailTools.Room`). Random calls against the real core hold the two equal:
/// what the tool lets through the core takes, and what it refuses the core refuses for the same.
@Suite struct DetailRulesTests {
    /// The real core, and which commands went to it.
    final class Overheard: CoreLink {
        let core: CoreLinkAdapter
        private let commands = Mutex<[String]>([])

        init(_ core: CoreLinkAdapter) { self.core = core }

        /// Those since the last time.
        func take() -> [String] {
            commands.withLock { commands in
                defer { commands = [] }
                return commands
            }
        }

        func connect() async -> LinkState { await core.connect() }
        func requestPairing(scopes: [API.Scope], timeout: Duration) async -> LinkState {
            await core.connect()
        }
        func send(_ envelope: Data) async -> Data {
            let command = JSON.parse(envelope)?["command"]?.string ?? ""
            commands.withLock { $0.append(command) }
            return await core.send(envelope)
        }
        func cancel(id: String) async {}
        func events() -> AsyncStream<Data> { core.events() }
        func close() async {}
    }

    /// The same numbers for the same seed (SplitMix64).
    struct Seeded: RandomNumberGenerator {
        var state: UInt64

        mutating func next() -> UInt64 {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            return z ^ (z >> 31)
        }

        mutating func one<T>(of options: [T]) -> T {
            options[Int.random(in: 0..<options.count, using: &self)]
        }
    }

    /// A frame at the edges of what is one: a side that ends on the picture's, or a millionth past it.
    private static func place(_ random: inout Seeded, isPDF: Bool) -> JSON {
        func side() -> (Double, Double) {
            let start = random.one(of: [
                0, 1, 0.5, 0.999_999, 0.999_999_5, 0.000_000_4, 0.123_456_7,
            ])
            let past = random.one(of: [0, 0, 0.000_000_4, 0.000_000_5, 0.000_001_5, 0.000_002])
            let long = random.one(of: [1 - start + past, (1 - start) / 3, 0.000_001])
            return (start, min(1, max(0.000_001, long)))
        }
        let ((x, width), (y, height)) = (side(), side())
        var place: [String: JSON] = [
            "x": .double(x), "y": .double(y), "width": .double(width), "height": .double(height),
        ]
        if isPDF { place["page"] = random.one(of: [nil, 1, 3, 4]) }
        if random.one(of: [0, 0, 0, 0, 0, 1]) == 1 { place["at"] = 1 }
        if !isPDF, random.one(of: [0, 0, 0, 0, 0, 1]) == 1 { place["page"] = 1 }
        return .object(place)
    }

    /// Up to the most one detail holds, in characters of one and of more code points, with white
    /// space around them that the core takes off.
    private static func words(_ random: inout Seeded) -> JSON {
        let unit = Array(
            random.one(of: ["a", "e\u{301}", "\u{1F469}\u{200D}\u{1F467}", "\r\n", "x "])
                .unicodeScalars)
        let size = random.one(of: [0, 1, 380, 400, 401, 1990, 2000])
        var words = String.UnicodeScalarView()
        words.append(
            contentsOf: random.one(of: ["", " ", "\n\t", "\u{85}", "\u{FEFF}"]).unicodeScalars)
        for at in 0..<size { words.append(unit[at % unit.count]) }
        words.append(contentsOf: random.one(of: ["", " ", "\u{2028}", "\r\n"]).unicodeScalars)
        return .string(String(String.UnicodeScalarView(words.prefix(2000))))
    }

    /// A PDF of one empty page; the core is told that it has three.
    private static func pdf(_ fixture: CoreFixture) async throws -> JSON {
        let url = fixture.dir.url.appending(path: "pages.pdf")
        var box = CGRect(x: 0, y: 0, width: 200, height: 300)
        let context = try #require(CGContext(url as CFURL, mediaBox: &box, nil))
        context.beginPDFPage(nil)
        context.endPDFPage()
        context.closePDF()
        let store = fixture.core.store
        let id = try await store.addItem(fromFile: url).itemID
        let path = try await store.ingestTarget(id)?.originalPath
        try await store.recordPDF(id, .ready(count: 3, sizes: []), of: path)
        return .string(id.rawValue)
    }

    @Test(arguments: [1, 2] as [UInt64]) func theToolAndTheCoreRefuseTheSame(_ seed: UInt64)
        async throws
    {
        let fixture = try CoreFixture()
        let link = Overheard(try await CoreLinkAdapter(core: fixture.core))
        let h = Harness(link: { _ in link }, configure: { $0.toolCallBurst = 1_000_000 })
        let added = await h.call(
            "add_items",
            [
                "inputs": [
                    [
                        "kind": "image", "mime": "image/png",
                        "base64": .string(makeImage().base64EncodedString()),
                    ], ["kind": "note", "text": "No picture"],
                ]
            ])
        let ids = added.structured["outcomes"]?.array?.compactMap { $0["id"] } ?? []
        try #require(ids.count == 2)
        let (picture, note, pdf) = (ids[0], ids[1], try await Self.pdf(fixture))
        var random = Seeded(state: seed)
        var (taken, refused) = (0, 0)
        for round in 0..<40 {
            // Mostly the one picture, so that it fills up.
            let item = random.one(of: [picture, picture, picture, pdf, pdf, note])
            let record = await h.call("get_items", ["ids": [item], "allDetails": true])
            var there = (record.structured["items"]?.array?.first?["details"]?.array ?? [])
                .compactMap { $0["id"] }.shuffled(using: &random)
            let isPlain = random.one(of: [true, true, true, false])
            func place() -> JSON {
                isPlain
                    ? DetailToolsTests.corner : Self.place(&random, isPDF: item == pdf)
            }
            func some(_ counts: [Int]) -> [JSON] {
                let some = Array(there.prefix(random.one(of: counts)))
                there.removeFirst(some.count)
                return some
            }
            var args: [String: JSON] = [:]
            args["add"] = .array(
                (0..<random.one(of: [0, 1, 4, 20])).map { _ in
                    var add: [String: JSON] = ["place": place()]
                    if Bool.random(using: &random) { add["words"] = Self.words(&random) }
                    return .object(add)
                })
            args["change"] = .array(
                some([0, 1, 3, 9]).map { id in
                    var change: [String: JSON] = [
                        "id": id, "words": random.one(of: [.null, Self.words(&random)]),
                    ]
                    if Bool.random(using: &random) { change["place"] = place() }
                    return .object(change)
                })
            args["remove"] = .array(some([0, 0, 1, 12]))
            args = args.filter { $0.value.array?.isEmpty == false }
            guard !args.isEmpty else { continue }
            args["itemId"] = item

            _ = link.take()
            let result = await h.call("edit_details", .object(args))
            let error = result.structured["error"]
            guard let error else {
                taken += 1
                let now = await h.call("get_items", ["ids": [item]])
                #expect(
                    result.structured["detailCount"]?.int
                        == now.structured["items"]?.array?.first?["detailCount"]?.int ?? 0)
                continue
            }
            refused += 1
            #expect(link.take() == ["items.get"], "round \(round): \(error.serialized())")
            // The same steps, with nobody looking them over.
            var core: JSON?
            for step in try DetailTools.Step.all(Arguments(json: .object(args))) where core == nil {
                let request: JSON = [
                    "v": 1, "id": "raw", "command": .string(step.command),
                    "params": step.params(for: item),
                ]
                core = JSON.parse(await link.core.send(request.data))?["error"]
            }
            let theirs = try #require(core, "round \(round): only the tool: \(error.serialized())")
            // One wrong in two ways: the core looks at the frame before it looks for the picture.
            guard item != note else { continue }
            #expect(theirs["code"] == error["code"], "round \(round): \(theirs.serialized())")
            #expect(theirs["details"] == error["details"], "round \(round)")
        }
        #expect(taken > 5 && refused > 5, "\(taken) taken, \(refused) refused")
    }
}
