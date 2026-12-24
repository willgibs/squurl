import Foundation
import SquurlIPC
import SquurlLink
import Synchronization
import Testing

@testable import squurl

/// `--color` on `search` and `similar` (sent as `filter.color`) and `squurl colors`
/// (`library.colors`), lane CN3.
@Suite struct CLIColorTests {
    @Test(arguments: [["1f6feb"], ["#1f6feb"], ["1F6FEB"], ["#1F6fEb"]])
    func sixHexDigitsAreTheColor(_ value: [String]) throws {
        let search = try Search.parse(["--color"] + value)
        #expect(search.color.flatMap(Search.rgb) == 2_060_267)
        let similar = try Similar.parse(["itm_01JD3V00000000000000000001", "--color"] + value)
        #expect(similar.color.flatMap(Search.rgb) == 2_060_267)
    }

    @Test(
        arguments: [
            "1f6fe", "red", "#1f6feb0", "##1f6feb", "", "#", "1f6f g", " 1f6feb", "0x1f6f",
            "0x1f6feb", "+1f6fe", "\u{FF11}\u{FF46}\u{FF16}\u{FF46}\u{FF45}\u{FF42}",
            "1f6fe\u{FF42}", "1f6fe\u{0661}",
        ])
    func anythingElseIsAUsageError(_ value: String) {
        for arguments in [
            ["search", "--color", value],
            ["similar", "itm_01JD3V00000000000000000001", "--color", value],
        ] {
            do {
                _ = try Squurl.parseAsRoot(arguments)
                Issue.record("parsed \(arguments)")
            } catch {
                #expect(Squurl.exitCode(for: error).rawValue == 64)
                #expect(
                    Squurl.message(for: error)
                        == "--color takes six hex digits, for example 1f6feb.")
            }
        }
    }

    /// A value that starts with `-` is read as an option before `--color` sees it: still a
    /// usage error; written with `=`, it reaches the color's own sentence.
    @Test func aValueLikeAnOptionIsAUsageError() {
        for arguments in [["search", "--color", "-1f6fe"], ["search", "--color=-1f6fe"]] {
            do {
                _ = try Squurl.parseAsRoot(arguments)
                Issue.record("parsed \(arguments)")
            } catch {
                #expect(Squurl.exitCode(for: error).rawValue == 64)
            }
        }
        #expect(
            (try? Squurl.parseAsRoot(["search", "--color=-1f6fe"])) == nil
                && Search.rgb("-1f6fe") == nil)
    }

    @Test func theHelpSaysWhatItIs() {
        let help =
            "Only items whose picture has this color, six hex digits such as 1f6feb. The closest come first."
        #expect(Squurl.helpMessage(for: Search.self, columns: 300).contains(help))
        #expect(Squurl.helpMessage(for: Similar.self, columns: 300).contains(help))
        #expect(
            Squurl.helpMessage(for: Colors.self, columns: 300).contains(
                "The library’s main colors, at most 12, ordered by how much of its pictures each fills. Each line is a color and the number of pictures that have it."
            ))
    }

    /// What comes closest is asked for with `--closest` alone, and said on stderr, apart from the items.
    @Test func whatComesClosestIsAskedForAndSaid() async throws {
        #expect(try Search.parse(["grid"]).closest == false)
        #expect(try Search.parse(["grid", "--closest"]).closest)
        let app = try FakeApp { peer, _ in
            serve(peer) { command, params in
                guard command == "items.query" else { return nil }
                let closest =
                    params["closest"] as? Bool == true
                    ? #","closest":{"words":2,"most":1,"missing":["login"],"colors":[]}"# : ""
                return #""status":"ok","result":{"total":0,"cursor":null,"rows":[]\#(closest)}"#
            }
        }
        defer { app.stop() }
        let printed = Printed()
        let cli = CLI(link: cliLink(app.location), output: printed.output())
        #expect(await cli.search(CLI.SearchRequest(text: "login screen")) == 0)
        #expect(printed.err.isEmpty)
        #expect(await cli.search(CLI.SearchRequest(text: "login screen", closest: true)) == 0)
        #expect(printed.err == ["Nothing mentions “login”. These come closest."])
        #expect(printed.out.isEmpty)
        let lines: [([String: Any], String)] = [
            (
                ["words": 3, "most": 1, "missing": [], "colors": ["red"]],
                "No item has all the words. These come closest."
            ),
            (["words": 2, "most": 2, "missing": [], "colors": ["red"]], "Read as a color: “red”."),
            (
                ["words": 1, "most": 1, "missing": [], "colors": []],
                "No item has exactly these words."
            ),
        ]
        for (closest, line) in lines { #expect(CLI.closestLine(closest) == line) }
    }

    @Test func theColorIsSentAsTheFiltersColor() async throws {
        let sent = Mutex<[(String, Data)]>([])
        let app = try FakeApp { peer, _ in
            serve(peer) { command, params in
                let data = try? JSONSerialization.data(withJSONObject: params)
                sent.withLock { $0.append((command, data ?? Data())) }
                switch command {
                case "items.query":
                    return #""status":"ok","result":{"total":0,"cursor":null,"rows":[]}"#
                case "items.similar":
                    return #""status":"ok","result":{"rows":[],"distances":[],"state":"ready"}"#
                default: return nil
                }
            }
        }
        defer { app.stop() }
        let cli = CLI(link: cliLink(app.location), output: Printed().output())
        #expect(await cli.search(CLI.SearchRequest(text: "grid", color: 2_060_267)) == 0)
        #expect(await cli.search(CLI.SearchRequest(text: "grid")) == 0)
        #expect(
            await cli.similar(
                CLI.SimilarRequest(id: "itm_01JD3V00000000000000000001", color: 2_060_267)) == 0)
        #expect(await cli.similar(CLI.SimilarRequest(id: "itm_01JD3V00000000000000000001")) == 0)
        let filters = sent.withLock { $0 }.map { (object($0.1)["filter"] as? [String: Any]) }
        #expect(filters.count == 4)
        #expect(filters[0]?["color"] as? Int == 2_060_267)
        #expect(filters[0]?["text"] as? String == "grid")
        #expect(filters[1]?["color"] == nil)
        #expect(filters[2]?["color"] as? Int == 2_060_267)
        #expect(filters[3] == nil)
    }

    static func colorsApp(_ result: String) throws -> FakeApp {
        try FakeApp { peer, _ in
            serve(peer) { command, _ in
                command == "library.colors" ? #""status":"ok","result":"# + result : nil
            }
        }
    }

    @Test func colorsPrintsOneLinePerColor() async throws {
        let result = #"{"colors":[{"color":2060267,"items":128},{"color":255,"items":1}]}"#
        let app = try Self.colorsApp(result)
        defer { app.stop() }
        let plain = Printed()
        #expect(await CLI(link: cliLink(app.location), output: plain.output()).colors() == 0)
        #expect(plain.out == ["#1f6feb\t128", "#0000ff\t1"])
        #expect(plain.err.isEmpty)

        let json = Printed()
        #expect(
            await CLI(link: cliLink(app.location), output: json.output(json: true)).colors() == 0)
        let printed = try #require(
            try JSONSerialization.jsonObject(with: Data(json.out.joined().utf8)) as? NSDictionary)
        let expected = try #require(
            try JSONSerialization.jsonObject(with: Data(result.utf8)) as? NSDictionary)
        #expect(printed == expected)
    }

    @Test func anEmptyLibraryPrintsNothing() async throws {
        let app = try Self.colorsApp(#"{"colors":[]}"#)
        defer { app.stop() }
        let printed = Printed()
        #expect(await CLI(link: cliLink(app.location), output: printed.output()).colors() == 0)
        #expect(printed.out.isEmpty)
        #expect(printed.err.isEmpty)
    }
}
