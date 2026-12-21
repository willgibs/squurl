import Foundation
import Testing

@testable import SquurlBench

@Suite struct BenchReportTests {
    func lines(_ text: String) -> [BenchReport.Line] {
        text.split(separator: "\n").compactMap(BenchReport.Line.init)
    }

    @Test func percentileIsNearestRank() {
        let samples = (1...200).map(Double.init).shuffled()
        #expect(BenchReport.percentile(95, of: samples) == 190)
        #expect(BenchReport.percentile(50, of: [3, 1, 2]) == 2)
        #expect(BenchReport.percentile(100, of: [3, 1, 2]) == 3)
        #expect(BenchReport.percentile(95, of: []) == nil)
    }

    @Test func tooBusyWhenTheLoadIsAboveTheCores() {
        #expect(!BenchReport.tooBusy(loads: [3, 14], cores: 14))
        #expect(BenchReport.tooBusy(loads: [3, 14.5], cores: 14))
    }

    static let measured = """
        bench\tfact\tcores\t14
        bench\tfact\tloadBefore\t2.5
        bench\tfact\tloadAfter\t3
        bench\tfigure\tdownload\t12.1\t2.5\t
        bench\tfigure\tlaunchLaidOut\t0.8\t2.6\twindow not shown
        bench\tfigure\tlaunchLaidOut.50k\t1.9\t2.7\twindow not shown
        bench\tsamples\tsearchP95\t\(((1...200).map { "\($0 / 10)" }).joined(separator: ","))\t2.7\t
        bench\tsamples\tcolorQueryP95\t30,40,61\t2.7\t16 picks
        bench\tsamples\tlibraryColors\t45\t2.7\t
        bench\tfigure\tmemory\t240\t2.8\twindow not shown
        bench\tfigure\tinitialJS\t190\t2.5\t
        bench\tfigure\tsiteLCP\t900\t2.9\t
        noise that is not a bench line
        """

    @Test func everyBudgetMetExitsZero() {
        let result = BenchReport.make(mode: .judge, lines: lines(Self.measured))
        #expect(result.exitCode == 0)
        let byKey = Dictionary(uniqueKeysWithValues: result.figures.map { ($0.key, $0) })
        #expect(byKey["searchP95"]?.value == 19)
        #expect(byKey["searchP95"]?.verdict == "met")
        #expect(byKey["launchLaidOut"]?.verdict == "not judged")
        #expect(byKey["colorQueryP95"]?.value == 61)
        #expect(byKey["colorQueryP95"]?.verdict == "not judged")
        #expect(byKey["libraryColors"]?.verdict == "not judged")
        #expect(byKey["scroll"]?.verdict == "waits for just bench window")
        #expect(byKey["launchFirstFrame"]?.verdict == "waits for just bench window")
        #expect(byKey["memory"]?.note == "window not shown")
    }

    @Test func aMissedBudgetFailsUnlessTooBusyOrReport() {
        let over = Self.measured.replacingOccurrences(of: "memory\t240", with: "memory\t251")
        #expect(BenchReport.make(mode: .judge, lines: lines(over)).exitCode == 1)
        #expect(BenchReport.make(mode: .report, lines: lines(over)).exitCode == 0)
        let busy = over.replacingOccurrences(of: "loadAfter\t3", with: "loadAfter\t15")
        let result = BenchReport.make(mode: .judge, lines: lines(busy))
        #expect(result.tooBusy && result.exitCode == 0)
        #expect(BenchReport.table(result).hasSuffix("this Mac is too busy to judge"))
    }

    @Test func theWindowModeJudgesTheFrames() {
        let frames =
            Self.measured + """

                bench\tfigure\tlaunchFirstFrame\t0.9\t2\t
                bench\tsamples\tscroll\t8.3,8.4,17.1\t2\t
                """
        let result = BenchReport.make(mode: .window, lines: lines(frames))
        #expect(result.figures.first { $0.key == "scroll" }?.value == 17.1)
        #expect(result.exitCode == 1)
        // No frames drawn: not measured, which fails the hand run.
        let none = Self.measured + "\nbench\tfigure\tlaunchFirstFrame\t\t2\tno frames were drawn"
        let blank = BenchReport.make(mode: .window, lines: lines(none))
        #expect(
            blank.figures.first { $0.key == "launchFirstFrame" }?.note == "no frames were drawn")
        #expect(blank.exitCode == 2)
    }

    @Test func eachLaunchFigureSaysTheLibraryItWasMeasuredOn() {
        let frames =
            Self.measured + """

                bench\tfigure\tlaunchFirstFrame\t0.9\t2\t
                bench\tfigure\tlaunchFirstFrame.50k\t1.6\t2\t
                """
        let result = BenchReport.make(mode: .window, lines: lines(frames))
        let byKey = Dictionary(uniqueKeysWithValues: result.figures.map { ($0.key, $0) })
        #expect(byKey["launchLaidOut"]?.value == 0.8)
        #expect(byKey["launchLaidOut"]?.name.hasSuffix(", 10k") == true)
        #expect(byKey["launchLaidOut.50k"]?.value == 1.9)
        #expect(byKey["launchLaidOut.50k"]?.name.hasSuffix(", 50k") == true)
        #expect(byKey["launchFirstFrame"]?.value == 0.9)
        #expect(byKey["launchFirstFrame"]?.verdict == "met")
        #expect(byKey["launchFirstFrame.50k"]?.value == 1.6)
        #expect(byKey["launchFirstFrame.50k"]?.name.hasSuffix(", 50k") == true)
        #expect(byKey["launchFirstFrame.50k"]?.verdict == "not judged")
    }

    @Test func theJSONHasTheMachineTheLoadsAndEveryFigure() throws {
        let result = BenchReport.make(mode: .judge, lines: lines(Self.measured))
        let object = try #require(
            try JSONSerialization.jsonObject(with: BenchReport.json(result)) as? [String: Any])
        #expect(
            Set(object.keys) == [
                "mode", "machine", "loadBefore", "loadAfter", "tooBusy", "exitCode", "figures",
            ])
        let figures = try #require(object["figures"] as? [[String: Any]])
        #expect(figures.count == BenchReport.budgets.count)
        #expect(Set(figures[0].keys).isSuperset(of: ["key", "name", "unit", "verdict", "note"]))
        #expect((object["machine"] as? [String: String])?["cores"] == "14")
        let table = BenchReport.table(result)
        let search = table.split(separator: "\n").first { $0.hasPrefix("search p95 of 200") }
        let cells = search?.split(separator: "  ").map { $0.trimmingCharacters(in: .whitespaces) }
        #expect(
            cells?.filter { !$0.isEmpty }.suffix(4) == ["19.00 ms", "<= 50.00 ms", "met", "2.70"])
        #expect(table.contains("one-minute load before 2.50, after 3.00"))
    }
}

@Suite struct BenchArtTests {
    @Test func theFixedSeedGivesTheSamePictures() throws {
        let first = (0..<3).map { BenchArt.spec($0) }
        #expect(first == (0..<3).map { BenchArt.spec($0) })
        #expect(first.allSatisfy { $0.width == 540 && $0.height > 100 && $0.height < 2200 })
        #expect(Set(first.map(\.drawSeed)).count == 3)
        let a = try #require(BenchArt.jpeg(first[0]))
        #expect(a == BenchArt.jpeg(first[0]))
        #expect(a.count > 10_000)
        #expect(BenchArt.text(5) == BenchArt.text(5))
        #expect(BenchArt.spec(0, seed: 2) != first[0])
    }
}

@Suite struct BenchWriterTests {
    /// The original and the 1536 px thumbnail are links to the 768 px one; the 256 px stands alone.
    @Test func onlyTheGridsThumbnailsTakeRoom() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "bench-\(UUID())")
        defer { try? FileManager.default.removeItem(at: folder) }
        let library = folder.appending(path: "Bench.squurllibrary")
        let added = try await BenchWriter.fill(
            library: library, count: 2, scratch: folder.appending(path: "scratch"))
        #expect(added == 2)
        func links(_ name: String) throws -> [Int] {
            let all = FileManager.default.enumerator(at: library, includingPropertiesForKeys: nil)
            return try (all?.allObjects as? [URL] ?? []).filter {
                $0.lastPathComponent.hasPrefix(name)
            }
            .map {
                try FileManager.default.attributesOfItem(atPath: $0.path)[.referenceCount] as? Int
                    ?? 0
            }
        }
        #expect(try links("thumb768") == [3, 3])
        #expect(try links("thumb1536") == [3, 3])
        #expect(try links("thumb256") == [1, 1])
    }
}
