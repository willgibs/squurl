import Foundation
import SquurlIPC
import SquurlLink
import SquurlMCP
import Synchronization
import Testing

@testable import squurl

/// What a command printed, split by stream.
final class Printed: Sendable {
    private let lines = Mutex<(out: [String], err: [String])>(([], []))
    var out: [String] { lines.withLock { $0.out } }
    var err: [String] { lines.withLock { $0.err } }

    func output(json: Bool = false) -> CLI.Output {
        CLI.Output(
            json: json, quiet: false,
            out: { [self] line in lines.withLock { $0.out.append(line) } },
            err: { [self] line in lines.withLock { $0.err.append(line) } })
    }
}

func cliLink(_ location: SocketLocation, credentials: String? = nil) -> SocketCoreLink {
    SocketCoreLink(
        identity: LinkIdentity(label: "cli", name: "Command line"),
        options: .init(
            location: location, kind: .cli, credentialsFolder: credentials,
            handshakeTimeout: .seconds(10), requestTimeout: .seconds(60), events: []))
}

/// Answers each request the script expects with `answer(command, params)`; nil hangs up.
func serve(_ peer: Peer, _ answer: (String, [String: Any]) -> String?) {
    peer.welcome()
    while let request = peer.read(within: 10), let id = request["id"] as? String {
        guard
            let result = answer(
                request["command"] as? String ?? "", request["params"] as? [String: Any] ?? [:])
        else { return }
        peer.write(#"{"v":1,"id":"\#(id)",\#(result)}"#)
    }
}

@Suite struct CLITests {
    @Test func everyCommandSaysTheAppIsNotOpen() async {
        let printed = Printed()
        let cli = CLI(link: cliLink(FakeApp.absent()), output: printed.output())
        #expect(await cli.add(CLI.AddRequest(inputs: ["a.png"])) == 3)
        #expect(await cli.search(CLI.SearchRequest()) == 3)
        #expect(await cli.pair() == 3)
        #expect(printed.out.isEmpty)
        #expect(printed.err == Array(repeating: CLI.notOpen, count: 3))
        #expect(await cli.status() == 0)
        #expect(printed.out == ["Squurl: not open"])
    }

    @Test func unpairedFailsWithFourAndNeverAsksToPair() async throws {
        let lines = Mutex<[String]>([])
        let app = try FakeApp { peer, _ in
            guard peer.read() != nil else { return }
            peer.write(#"{"control":"unpaired","canRequest":true}"#)
            if let next = peer.read(within: 2) {
                lines.withLock { $0.append(next["control"] as? String ?? "?") }
            }
        }
        defer { app.stop() }
        let printed = Printed()
        let cli = CLI(link: cliLink(app.location), output: printed.output(json: true))
        #expect(await cli.search(CLI.SearchRequest(text: "x")) == 4)
        #expect(printed.err == [CLI.notPaired])
        let error = object(Data(printed.out[0].utf8))["error"] as? [String: Any]
        #expect(error?["code"] as? String == "ACCESS_DENIED")
        #expect(lines.withLock { $0 }.isEmpty)
    }

    @Test func pairWaitsThenSaysWhatWasAllowed() async throws {
        let app = try FakeApp { peer, index in
            guard let hello = peer.read() else { return }
            peer.write(#"{"control":"unpaired","canRequest":true}"#)
            guard index == 1, peer.read()?["kind"] as? String == "cli" else { return }
            peer.write(#"{"control":"pairing","state":"pending"}"#)
            peer.write(#"{"control":"paired","label":"cli"}"#)
            let label = (hello["client"] as? [String: Any])?["label"] as? String ?? "?"
            peer.write(Peer.welcomeLine(label: label))
            _ = peer.read(within: 5)
        }
        defer { app.stop() }
        let printed = Printed()
        let code = await CLI(link: cliLink(app.location), output: printed.output()).pair()
        #expect(code == 0)
        #expect(
            printed.out == [
                "Waiting for you to allow the command line in Squurl…", "Allowed: read, add.",
            ])
    }

    @Test func pairDeclinedPrintsTheAppsMessage() async throws {
        let app = try FakeApp { peer, index in
            guard peer.read() != nil else { return }
            peer.write(#"{"control":"unpaired","canRequest":true}"#)
            guard index == 1, peer.read() != nil else { return }
            peer.write(
                #"{"control":"refused","reason":"denied","message":"Squurl didn't allow it.\u001b[2J"}"#
            )
        }
        defer { app.stop() }
        let printed = Printed()
        #expect(await CLI(link: cliLink(app.location), output: printed.output()).pair() == 4)
        #expect(printed.err == ["Squurl didn't allow it."])
    }

    @Test func addSendsPathsAndAddressesAndReportsEachInput() async throws {
        let sent = Captured()
        let app = try FakeApp { peer, _ in
            serve(peer) { command, params in
                sent.set(params)
                guard command == "items.add" else { return nil }
                return
                    #""status":"ok","result":{"activityId":"act_01JD3T00000000000000000001","outcomes":[{"status":"added","index":0,"id":"itm_01JD3V00000000000000000001"},{"status":"duplicate","index":1,"id":"itm_01JD3V00000000000000000002","trashed":true,"hidden":false},{"status":"failed","index":2,"error":{"code":"INVALID","message":"Not a file.\u001b[1A"}}]}"#
            }
        }
        defer { app.stop() }
        let printed = Printed()
        var request = CLI.AddRequest(
            inputs: ["pics/a.png", "https://example.com/work", "/etc/../tmp/x"], tags: ["swiss"])
        request.workingDirectory = "/private/tmp/work"
        let code = await CLI(link: cliLink(app.location), output: printed.output()).add(request)
        #expect(code == 11)
        #expect(
            printed.out == [
                "added itm_01JD3V00000000000000000001",
                "duplicate itm_01JD3V00000000000000000002 (in trash)",
            ])
        #expect(printed.err == ["failed /etc/../tmp/x: Not a file."])
        let inputs = sent.value?["inputs"] as? [[String: Any]] ?? []
        #expect(inputs.map { $0["kind"] as? String } == ["file", "url", "file"])
        #expect(inputs[0]["path"] as? String == "/private/tmp/work/pics/a.png")
        #expect(inputs[2]["path"] as? String == "/tmp/x")
        #expect(sent.value?["tags"] as? [String] == ["swiss"])
    }

    @Test func aDroppedAddIsReportedOnceAndNeverResent() async throws {
        let requests = Mutex(0)
        let app = try FakeApp { peer, _ in
            serve(peer) { _, _ in
                requests.withLock { $0 += 1 }
                return nil
            }
        }
        defer { app.stop() }
        let printed = Printed()
        let code = await CLI(link: cliLink(app.location), output: printed.output())
            .add(CLI.AddRequest(texts: ["hello"]))
        #expect(code == 3)
        #expect(requests.withLock { $0 } == 1)
        #expect(app.connectionCount == 1)
        #expect(printed.err.first?.contains("may or may not have run") == true)
    }

    @Test func anUnknownCollectionIsNotFound() async throws {
        let app = try FakeApp { peer, _ in
            serve(peer) { command, _ in
                command == "collections.list"
                    ? #""status":"ok","result":{"collections":[]}"# : nil
            }
        }
        defer { app.stop() }
        let printed = Printed()
        let code = await CLI(link: cliLink(app.location), output: printed.output())
            .add(CLI.AddRequest(texts: ["x"], collection: "Posters"))
        #expect(code == 6)
        #expect(printed.err == ["No collection named Posters."])
    }

    @Test func searchPrintsAHostileTitleAsInertText() async throws {
        let hostile = #"Nice\u001b[2A\u001b]0;pwned\u0007\r\u009b31mRed‮\u0008\nEnd\tTab"#
        let app = try FakeApp { peer, _ in
            serve(peer) { command, params in
                switch command {
                case "items.query":
                    return
                        #""status":"ok","result":{"total":1,"cursor":null,"rows":[["itm_01JD3V00000000000000000001",2,3,null]]}"#
                case "items.get":
                    #expect(params["ids"] as? [String] == ["itm_01JD3V00000000000000000001"])
                    return
                        #""status":"ok","result":{"missing":[],"items":[{"id":"itm_01JD3V00000000000000000001","kind":"image","title":"\#(hostile)"}]}"#
                default: return nil
                }
            }
        }
        defer { app.stop() }
        let printed = Printed()
        let code = await CLI(link: cliLink(app.location), output: printed.output())
            .search(CLI.SearchRequest(text: "nice"))
        #expect(code == 0)
        #expect(printed.out == ["itm_01JD3V00000000000000000001\timage\tNice Red  End Tab"])
        let json = Printed()
        let jsonCode = await CLI(link: cliLink(app.location), output: json.output(json: true))
            .search(CLI.SearchRequest())
        #expect(jsonCode == 0)
        let text = json.out.joined()
        #expect(
            !text.unicodeScalars.contains {
                $0.value < 0x20 || (0x7F...0x9F).contains($0.value) || $0 == "\u{202E}"
            })
        let items = object(Data(text.utf8))["items"] as? [[String: Any]]
        #expect((items?.first?["title"] as? String)?.hasPrefix("Nice\u{1B}[2A") == true)
    }

    @Test func libraryLockedIsTriedTwiceMoreAsNewRequests() async throws {
        let ids = Mutex<[String]>([])
        let app = try FakeApp { peer, _ in
            peer.welcome()
            while let request = peer.read(within: 10), let id = request["id"] as? String {
                ids.withLock { $0.append(id) }
                peer.write(
                    #"{"v":1,"id":"\#(id)","status":"error","error":{"code":"LIBRARY_LOCKED","message":"Busy.","retryable":true}}"#
                )
            }
        }
        defer { app.stop() }
        let printed = Printed()
        var cli = CLI(link: cliLink(app.location), output: printed.output())
        cli.lockedRetries = [.zero, .zero]
        #expect(await cli.search(CLI.SearchRequest()) == 9)
        #expect(Set(ids.withLock { $0 }).count == 3)
    }

    @Test(arguments: [
        ["add", "a.png", "b.png", "--title", "T"], ["add"], ["search", "--kind", "poster"],
        ["search", "--limit", "0"], ["search", "--in", "everywhere"],
        ["status", "--client", "Bad"],
    ])
    func badArgumentsAreUsageErrors(_ arguments: [String]) {
        do {
            _ = try Squurl.parseAsRoot(arguments)
            Issue.record("parsed \(arguments)")
        } catch {
            #expect(Squurl.exitCode(for: error).rawValue == 64)
        }
    }

    @Test(arguments: [
        ("plain", "plain"), ("a\u{1B}[31mb", "ab"), ("a\u{1B}]8;;http://x\u{1B}\\b", "ab"),
        ("a\u{9B}2Jb", "ab"), ("line\nnext", "line next"), ("a\u{1B}Pdcs\u{9C}b", "ab"),
        ("\u{2067}rtl\u{2069}", "rtl"), ("bell\u{07}", "bell "), ("é 漢字 👍", "é 漢字 👍"),
    ])
    func cleanRemovesControlsAndSequences(_ input: String, _ expected: String) {
        #expect(Terminal.clean(input) == expected)
    }
}
