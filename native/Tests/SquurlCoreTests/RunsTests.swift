import Foundation
import SquurlModels
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// Runs of screenshots (packages/api/README.md, "Runs of screenshots"). What both cores answer is in
/// the conformance scenario 173; the mock's unit tests are packages/core-mock/src/runs.test.ts.
@Suite struct RunsTests {
    private struct Names: Decodable {
        struct Pair: Decodable {
            var name: String
            var taken: String?
            init(from decoder: any Decoder) throws {
                var pair = try decoder.unkeyedContainer()
                name = try pair.decode(String.self)
                taken = try pair.decodeNil() ? nil : try pair.decode(String.self)
            }
        }
        var names: [Pair]
    }

    @Test("a name says when its screenshot was taken, and is told from the name of anything else")
    func names() throws {
        let file = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../../packages/api/conformance/screenshot-names.json").standardized
        let names = try JSONDecoder().decode(Names.self, from: Data(contentsOf: file)).names
        #expect(names.count >= 30)
        for pair in names {
            let taken = try pair.taken.map { try Date($0 + "Z", strategy: .iso8601) }
            #expect(
                Runs.takenAt(pair.name) == taken.map { Int($0.timeIntervalSince1970) },
                "\(pair.name)")
        }
    }

    private func shot(_ n: Int, at time: String, of app: String? = nil, added: Int64 = 0)
        -> DatedPicture
    {
        DatedPicture(
            row: LayoutRow(
                id: ItemID(unchecked: "itm_\(1000 + n)"), width: 4, height: 3, placeholder: nil),
            fileName: "Screenshot 2026-12-22 at \(time).png", source: app, addedAt: added)
    }

    /// The numbers of the shots in each run, with its app.
    private func runs(_ shots: [DatedPicture]) -> [String] {
        Runs.of(shots).map { run in
            let ids = run.shots.map {
                String((Int($0.picture.row.id.rawValue.dropFirst(4)) ?? 0) - 1000)
            }
            return "\(run.app ?? "-"): \(ids.joined(separator: " "))"
        }
    }

    @Test("five minutes from one to the next are one run, a second more are two")
    func gap() {
        #expect(
            runs([
                shot(3, at: "15.10.00"), shot(1, at: "15.00.00"), shot(2, at: "15.05.00"),
            ]) == ["-: 1 2 3"])
        #expect(
            runs([
                shot(1, at: "15.00.00"), shot(2, at: "15.05.00"), shot(3, at: "15.10.01"),
                shot(4, at: "15.10.02"),
            ]) == ["-: 3 4", "-: 1 2"])
        #expect(runs([shot(1, at: "15.00.00"), shot(2, at: "15.05.01")]).isEmpty)
    }

    @Test("a run is of one app, others between do not end it, and the nameless are by themselves")
    func apps() {
        #expect(
            runs([
                shot(1, at: "15.00.00", of: "Linear"), shot(2, at: "15.01.00", of: "Figma"),
                shot(3, at: "15.02.00", of: " Linear "), shot(4, at: "15.03.00"),
                shot(5, at: "15.04.00", of: ""), shot(6, at: "15.04.30", of: "Linear"),
            ]) == ["Linear: 1 3 6", "-: 4 5"])
    }

    @Test("of one second, the one that was added first comes first, then the lower id")
    func ties() {
        #expect(
            runs([
                shot(1, at: "15.00.00", added: 2), shot(3, at: "15.00.00", added: 1),
                shot(2, at: "15.00.00", added: 1),
            ]) == ["-: 2 3 1"])
    }

    @Test("past the most items in one answer the older runs are left out")
    func most() {
        let half = API.Limits.runItemsMax / 2
        let time = { (hour: Int, n: Int) in
            String(format: "%d.%02d.%02d", hour, n / 60 % 60, n % 60)
        }
        let long = [9, 12, 20].flatMap { hour in
            (0..<half).map { shot(hour * 100_000 + $0, at: time(hour, $0 % 600)) }
        }
        #expect(Runs.of(long).map(\.shots.count) == [half, half])
        #expect(
            Runs.of(long).first?.shots.first?.at.quotientAndRemainder(dividingBy: 86400).remainder
                == 20 * 3600)
    }

    @Test("the images of a filter whose names hold a date are read, with a source that is no page")
    func read() async throws {
        let h = try Harness()
        let app = try await h.session()
        #expect(try await app.send("items.runs").result as NSDictionary == ["runs": [Any]()])
        let agent = try await h.session(.agent, scopes: [.add])
        #expect(try await agent.send("items.runs").code == "SCOPE_DENIED")
    }
}
