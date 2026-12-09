import Foundation
import Testing

@testable import SquurlBench

/// The bench finds the app's WebKit processes in the system's app list; the lists here are
/// modeled on what `lsappinfo list` printed for the bench's app on macOS 26.
@Suite struct BenchHelpersTests {
    /// One entry as `lsappinfo list` prints it.
    static func entry(
        _ index: Int, _ name: String, _ asn: String, pid: Int32, parent: (String, String)? = nil
    ) -> String {
        var lines = [
            "\(index)) \"\(name)\" ASN:0x0-\(asn): ",
            "    bundleID=\"com.example\"",
            "    pid = \(pid) type=\"UIElement\" flavor=3 Arch=ARM64 ",
        ]
        if let parent { lines.append("    parentASN=\"\(parent.0)\" ASN:0x0-\(parent.1): ") }
        lines.append("    checkin time = 20 seconds ago")
        return lines.joined(separator: "\n")
    }

    /// The app (pid 100) and its three helpers, as the probe saw them: only Web Content names a
    /// parent, the Networking entry.
    static func squurl(app: Int32, base: Int, from index: Int) -> [String] {
        [
            entry(index, "Squurl", "0xa\(base)0", pid: app, parent: ("Claude", "0xc1")),
            entry(index + 1, "Squurl Networking", "0xa\(base)1", pid: app + 1),
            entry(index + 2, "Squurl Graphics and Media", "0xa\(base)2", pid: app + 2),
            entry(
                index + 3, "Squurl Web Content", "0xa\(base)3", pid: app + 3,
                parent: ("Squurl Networking", "0xa\(base)1")),
        ]
    }

    static let launched = 1000.0

    func find(_ list: [String], app: Int32 = 100, started: [Int32: Double]) -> Result<
        [String], BenchHelpers.Reasons
    > {
        BenchHelpers.find(
            list: list.joined(separator: "\n"), app: app, launched: Self.launched,
            started: { started[$0] }
        ).map { $0.map { "\($0.name)=\($0.pid)" } }
    }

    static func times(_ app: Int32, _ at: Double) -> [Int32: Double] {
        Dictionary(uniqueKeysWithValues: (0...3).map { (app + Int32($0), at) })
    }

    @Test func theAppAndItsThreeHelpersAreFound() {
        let list = Self.squurl(app: 100, base: 1, from: 78)
        #expect(
            find(list, started: Self.times(100, 1000.4))
                == .success([
                    "Squurl=100", "Squurl Web Content=103", "Squurl Networking=101",
                    "Squurl Graphics and Media=102",
                ]))
    }

    @Test func aSquurlOpenBeforeTheBenchIsNotCounted() {
        let real = Self.squurl(app: 50, base: 2, from: 10)
        let list = real + Self.squurl(app: 100, base: 1, from: 78)
        let started = Self.times(50, 900).merging(Self.times(100, 1001)) { $1 }
        #expect(
            find(list, started: started)
                == .success([
                    "Squurl=100", "Squurl Web Content=103", "Squurl Networking=101",
                    "Squurl Graphics and Media=102",
                ]))
    }

    @Test func aSquurlOpenedDuringTheRunIsNotMeasured() {
        let list =
            Self.squurl(app: 100, base: 1, from: 78) + Self.squurl(app: 200, base: 3, from: 90)
        let started = Self.times(100, 1001).merging(Self.times(200, 1030)) { $1 }
        guard case .failure(let reasons) = find(list, started: started) else {
            Issue.record("measured with two sets of helpers")
            return
        }
        #expect(reasons.all.count == 3)
        #expect(reasons.all[0].hasPrefix("2 \"Squurl Web Content\" processes belong"))
        #expect(reasons.all[1].contains("(pids 101 201)"))
    }

    @Test func aWebContentOfAnotherSquurlIsNotKeptByItsStart() {
        // The other Squurl was open before; its page process was started again during the run.
        var list = Self.squurl(app: 50, base: 2, from: 10)
        list += Self.squurl(app: 100, base: 1, from: 78)
        var started = Self.times(50, 900).merging(Self.times(100, 1001)) { $1 }
        started[53] = 1040
        #expect((try? find(list, started: started).get())?[1] == "Squurl Web Content=103")
    }

    @Test func everyMissingKindIsNamedAndNothingIsSummed() {
        let app = Self.squurl(app: 100, base: 1, from: 78)
        let started = Self.times(100, 1001)
        #expect(
            find([app[0]], started: started)
                == .failure(
                    BenchHelpers.Reasons([
                        "no \"Squurl Web Content\" process belongs to the bench's app",
                        "no \"Squurl Networking\" process belongs to the bench's app",
                        "no \"Squurl Graphics and Media\" process belongs to the bench's app",
                    ])))
        // Web Content without its parent entry in the list belongs to nothing.
        #expect((try? find([app[0], app[2], app[3]], started: started).get()) == nil)
        #expect(
            find(app, app: 999, started: started)
                == .failure(
                    BenchHelpers.Reasons([
                        "the system's app list has no entry for the bench's app (pid 999)"
                    ])))
        // A helper whose start cannot be read is not the app's.
        #expect((try? find(app, started: [100: 1001, 101: 1001, 103: 1001]).get()) == nil)
    }

    @Test func craftedNamesAreParsedNeverTrusted() {
        let app = Self.squurl(app: 100, base: 1, from: 78)
        let hostile = [
            // A name holding quotes and the list's own separator.
            Self.entry(1, "Squurl Networking\" ASN:0x0-0xa11: x", "0xb1", pid: 7),
            // An entry with no pid line, then a name broken by a newline, then a pid line that
            // must not reach the entry above.
            "6) \"Squurl Graphics and Media\" ASN:0x0-0xb6: ",
            "2) \"Squurl Graphics and Media\n    pid = 8 type=\"UIElement\"",
            "    pid = 9 ",
            // A tab, a dollar sign and a back quote, and the fields in another order.
            "3) \"Squurl\tWeb $(Content) `x`\" ASN:0x0-0xb3: ",
            "    parentASN=\"Squurl\" ASN:0x0-0xa10: ",
            "    pid = 10 ",
            // Two entries naming each other as parent.
            Self.entry(4, "Squurl Networking", "0xb4", pid: 11, parent: ("x", "0xb5")),
            Self.entry(5, "Squurl Networking", "0xb5", pid: 12, parent: ("x", "0xb4")),
        ]
        let started = Self.times(100, 1001).merging([7: 1002, 8: 1002, 9: 1002, 10: 1002]) { $1 }
        #expect(
            find(hostile + app, started: started)
                == .success([
                    "Squurl=100", "Squurl Web Content=103", "Squurl Networking=101",
                    "Squurl Graphics and Media=102",
                ]))
        let entries = BenchHelpers.entries(hostile.joined(separator: "\n"))
        #expect(entries.map(\.pid) == [7, nil, 10, 11, 12])
        #expect(entries[0].name == "Squurl Networking\" ASN:0x0-0xa11: x")
    }
}
