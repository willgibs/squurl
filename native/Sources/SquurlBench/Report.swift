import Foundation

/// The plan's budgets (docs/plan.md section 7), the lines the bench's steps print, and the table
/// and JSON made from them. Pure, so the arithmetic and the exit code are tested.
public enum BenchReport {
    public enum Mode: String, Codable, Sendable {
        /// `just bench`: no window; exits non-zero on a missed budget.
        case judge
        /// `just bench report`: the same numbers, never fails.
        case report
        /// `just bench window`: run by hand; also the two figures that need drawn frames.
        case window
    }

    public struct Budget: Sendable {
        public var key: String
        public var name: String
        public var unit: String
        /// Nil: printed, never judged.
        public var limit: Double?
        /// Measured only with the window shown.
        public var needsWindow = false
    }

    public static let budgets: [Budget] = [
        Budget(key: "download", name: "app zipped", unit: "MB", limit: 45),
        Budget(
            key: "launchLaidOut", name: "launch to the grid laid out (not painted), 10k", unit: "s",
            limit: nil),
        Budget(
            key: "launchFirstFrame", name: "cold launch to the grid's first frame, 10k", unit: "s",
            limit: 1.0, needsWindow: true),
        // The second launch, on the 50k library: bench.sh gives its launch figures their own keys,
        // or the reduction (one line per key) would put them under the 10k names.
        Budget(
            key: "launchLaidOut.50k", name: "launch to the grid laid out (not painted), 50k",
            unit: "s", limit: nil),
        Budget(
            key: "launchFirstFrame.50k", name: "launch to the grid's first frame, 50k", unit: "s",
            limit: nil, needsWindow: true),
        Budget(
            key: "scroll", name: "longest frame in a 5 s scroll, 50k", unit: "ms", limit: 16,
            needsWindow: true),
        Budget(
            key: "searchP95", name: "search p95 of 200 through the socket, 50k", unit: "ms",
            limit: 50),
        Budget(
            key: "colorQueryP95", name: "color query p95 of 16 picks through the socket, 50k",
            unit: "ms", limit: nil),
        Budget(
            key: "libraryColors", name: "library.colors through the socket, 50k", unit: "ms",
            limit: nil),
        Budget(key: "memory", name: "memory after 60 idle seconds, 50k", unit: "MB", limit: 250),
        Budget(
            key: "initialJS", name: "interface first JavaScript, gzipped", unit: "KB", limit: 300),
        Budget(key: "siteLCP", name: "site LCP, unthrottled median", unit: "ms", limit: 1500),
    ]

    /// One step's result: `bench<TAB>figure|samples|fact<TAB>key<TAB>value<TAB>load<TAB>note`.
    /// `samples` values are comma separated: search times give their 95th percentile, frame
    /// times their longest. An empty value is "not measured" (the note says why).
    public struct Line: Sendable, Hashable {
        public var kind: String
        public var key: String
        public var value: String
        public var load: Double?
        public var note: String

        public init?(_ text: Substring) {
            let parts = text.split(separator: "\t", omittingEmptySubsequences: false).map(
                String.init)
            guard parts.count >= 3, parts[0] == "bench" else { return nil }
            kind = parts[1]
            key = parts[2]
            value = parts.count > 3 ? parts[3] : ""
            load = parts.count > 4 ? Double(parts[4]) : nil
            note = parts.count > 5 ? parts[5...].joined(separator: " ") : ""
        }
    }

    /// The nearest-rank percentile (`p` in 0...100) of `samples`; nil when there are none.
    public static func percentile(_ p: Double, of samples: [Double]) -> Double? {
        guard !samples.isEmpty else { return nil }
        let sorted = samples.sorted()
        let rank = Int((p / 100 * Double(sorted.count)).rounded(.up))
        return sorted[min(max(rank, 1), sorted.count) - 1]
    }

    /// The Mac is too busy to judge when its one-minute load, before or after, is above its cores.
    public static func tooBusy(loads: [Double], cores: Int) -> Bool {
        loads.contains { $0 > Double(cores) }
    }

    public struct Figure: Codable, Sendable, Hashable {
        public var key: String
        public var name: String
        public var value: Double?
        public var unit: String
        public var budget: Double?
        public var load: Double?
        /// met, MISSED, not judged, waits for just bench window, not measured.
        public var verdict: String
        public var note: String
    }

    public struct Result: Codable, Sendable {
        public var mode: Mode
        public var machine: [String: String]
        public var loadBefore: Double?
        public var loadAfter: Double?
        public var tooBusy: Bool
        public var exitCode: Int32
        public var figures: [Figure]
    }

    /// Reduces the lines to one figure per budget (a key's last line) and decides the exit code:
    /// 0 when every judged budget is met, when the Mac is too busy, or in `report` mode; 1 when
    /// one is missed; 2 when a figure this mode must judge was not measured.
    public static func make(mode: Mode, lines: [Line]) -> Result {
        var machine: [String: String] = [:]
        var values: [String: Line] = [:]
        for line in lines {
            if line.kind == "fact" {
                machine[line.key] = line.value
            } else {
                values[line.key] = line
            }
        }
        let loadBefore = machine["loadBefore"].flatMap(Double.init)
        let loadAfter = machine["loadAfter"].flatMap(Double.init)
        let busy = tooBusy(
            loads: [loadBefore, loadAfter].compactMap { $0 },
            cores: machine["cores"].flatMap(Int.init) ?? Int.max)
        var missed = false
        var unmeasured = false
        let figures = budgets.map { budget -> Figure in
            let line = values[budget.key]
            let value = line.flatMap { reduce($0) }
            var verdict: String
            if budget.needsWindow, mode != .window {
                verdict = "waits for just bench window"
            } else if value == nil {
                verdict = "not measured"
                unmeasured = true
            } else if let limit = budget.limit, let value {
                verdict = value <= limit ? "met" : "MISSED"
                if value > limit { missed = true }
            } else {
                verdict = "not judged"
            }
            return Figure(
                key: budget.key, name: budget.name, value: value, unit: budget.unit,
                budget: budget.limit, load: line?.load, verdict: verdict, note: line?.note ?? "")
        }
        let code: Int32 = mode == .report || busy ? 0 : missed ? 1 : unmeasured ? 2 : 0
        return Result(
            mode: mode, machine: machine, loadBefore: loadBefore, loadAfter: loadAfter,
            tooBusy: busy, exitCode: code, figures: figures)
    }

    static func reduce(_ line: Line) -> Double? {
        guard line.kind == "samples" else { return Double(line.value) }
        let samples = line.value.split(separator: ",").compactMap { Double($0) }
        return line.key == "scroll" ? samples.max() : percentile(95, of: samples)
    }

    /// The table a person reads; every number with the load it was measured at.
    public static func table(_ result: Result) -> String {
        func number(_ v: Double?) -> String {
            guard let v else { return "-" }
            return v >= 100 ? String(format: "%.0f", v) : String(format: "%.2f", v)
        }
        var rows = [["figure", "value", "budget", "verdict", "load", "note"]]
        for f in result.figures {
            rows.append([
                f.name, f.value.map { "\(number($0)) \(f.unit)" } ?? "-",
                f.budget.map { "<= \(number($0)) \(f.unit)" } ?? "-", f.verdict,
                number(f.load), f.note,
            ])
        }
        let widths = (0..<5).map { c in rows.map { $0[c].count }.max() ?? 0 }
        var text = rows.map { row in
            (0..<6).map { c in
                c < 5 ? row[c].padding(toLength: widths[c], withPad: " ", startingAt: 0) : row[c]
            }
            .joined(separator: "  ").trimmingCharacters(in: .whitespaces)
        }.joined(separator: "\n")
        let facts = ["model", "chip", "cores", "memory", "macOS", "refreshHz", "commit"]
            .compactMap { k in result.machine[k].map { "\(k) \($0)" } }
        text += "\n\(facts.joined(separator: ", "))"
        text +=
            "\none-minute load before \(number(result.loadBefore)), after \(number(result.loadAfter))"
        if result.tooBusy { text += "\nthis Mac is too busy to judge" }
        return text
    }

    public static func json(_ result: Result) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        return try encoder.encode(result)
    }
}
