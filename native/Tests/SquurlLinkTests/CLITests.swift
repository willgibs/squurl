import Foundation
import SquurlIPC
import SquurlLink
import SquurlMCP
import SquurlModels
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
        #expect(await cli.similar(CLI.SimilarRequest(id: "itm_01JD3V00000000000000000001")) == 3)
        #expect(await cli.pair() == 3)
        #expect(printed.out.isEmpty)
        #expect(printed.err == Array(repeating: CLI.notOpen, count: 4))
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
        try #require(printed.out.count == 1)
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
                #"{"control":"refused","reason":"denied","message":"Squurl did not allow it.\u001b[2J"}"#
            )
        }
        defer { app.stop() }
        let printed = Printed()
        #expect(await CLI(link: cliLink(app.location), output: printed.output()).pair() == 4)
        #expect(printed.err == ["Squurl did not allow it."])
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
            inputs: ["link/../a.png", "https://example.com/work", "/etc/../tmp/x"], tags: ["swiss"])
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
        try #require(inputs.map { $0["kind"] as? String } == ["file", "url", "file"])
        // Never normalised by text: `link/..` is the file system's to resolve (link may be a
        // symbolic link to another folder), as the person's shell would.
        #expect(inputs[0]["path"] as? String == "/private/tmp/work/link/../a.png")
        #expect(inputs[2]["path"] as? String == "/etc/../tmp/x")
        #expect(sent.value?["tags"] as? [String] == ["swiss"])
    }

    @Test func anAppThatIsTooBusyToAnswerIsNotToBeOpened() async throws {
        let app = try FakeApp { peer, _ in
            // Its hello, and then nothing for as long as the connection is there.
            _ = peer.read()
            _ = peer.read(within: 5)
        }
        defer { app.stop() }
        let link = SocketCoreLink(
            identity: LinkIdentity(label: "cli", name: "Command line"),
            options: .init(
                location: app.location, kind: .cli, handshakeTimeout: .milliseconds(200)))
        let printed = Printed()
        let code = await CLI(link: link, output: printed.output())
            .add(CLI.AddRequest(texts: ["hello"]))
        #expect(code == 9)
        #expect(printed.err == [CLI.busy])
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

    /// Call 2 of a 201-input add drops: the first call's items, its activity and the batch that
    /// undoes them all are still reported, in one JSON document, and nothing is sent again.
    @Test func aMultiCallAddThatDropsHalfwayKeepsWhatWasAdded() async throws {
        let calls = Mutex(0)
        let app = try FakeApp { peer, _ in
            peer.welcome()
            while let request = peer.read(within: 10), let id = request["id"] as? String {
                let count = calls.withLock {
                    $0 += 1
                    return $0
                }
                guard count == 1 else { return }
                let outcomes = (0..<200).map {
                    #"{"status":"added","index":\#($0),"id":"itm_01JD3V\#(String(format: "%020d", $0))"}"#
                }
                peer.write(#"{"control":"batch","batchId":"bat_01JD3T00000000000000000001"}"#)
                peer.write(
                    #"{"v":1,"id":"\#(id)","status":"ok","result":{"activityId":"act_01JD3T00000000000000000001","outcomes":[\#(outcomes.joined(separator: ","))]}}"#
                )
            }
        }
        defer { app.stop() }
        let printed = Printed()
        let code = await CLI(link: cliLink(app.location), output: printed.output(json: true))
            .add(CLI.AddRequest(texts: (0..<201).map { "note \($0)" }))
        #expect(code == 11)
        #expect(calls.withLock { $0 } == 2)
        #expect(printed.out.count == 1)
        let result = object(Data(printed.out.joined().utf8))
        #expect((result["outcomes"] as? [Any])?.count == 200)
        #expect(result["activityIds"] as? [String] == ["act_01JD3T00000000000000000001"])
        #expect(result["batchId"] as? String == "bat_01JD3T00000000000000000001")
        #expect((result["error"] as? [String: Any])?["code"] as? String == "APP_NOT_RUNNING")
        #expect(printed.err.first?.contains("may or may not have run") == true)
        #expect(printed.err.last?.contains("bat_01JD3T00000000000000000001") == true)
    }

    /// A write the link gave up waiting for may still have run in the app.
    @Test func aWriteThatTimesOutMayHaveRun() async throws {
        let app = try FakeApp { peer, _ in
            peer.welcome()
            while peer.read(within: 10) != nil {}
        }
        defer { app.stop() }
        let link = SocketCoreLink(
            identity: LinkIdentity(label: "cli", name: "Command line"),
            options: .init(
                location: app.location, kind: .cli, requestTimeout: .milliseconds(200), events: []))
        let printed = Printed()
        let code = await CLI(link: link, output: printed.output())
            .add(CLI.AddRequest(texts: ["hello"]))
        #expect(code == 1)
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
        let hostile = #"Nice\u001b[2A\u001b]0;pwned\u0007\r\u009b31mRed\#u{202E}\u0008\nEnd\tTab"#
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
        #expect(printed.out == ["itm_01JD3V00000000000000000001\timage\tNice Red  End Tab\t"])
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

    /// `search`'s four fields, then the distance; an item gone since the core answered is
    /// left out. With `--json`, the core's result as it is, and no records are fetched.
    /// Five fields on every line whatever a title holds (a tab, a newline, a carriage return,
    /// escape sequences, other control and direction characters), nothing raw reaches the
    /// terminal, and a refused id ends as `search` ends on the same refusal: the core's sentence
    /// made inert, and the same exit code.
    @Test func similarKeepsFiveFieldsAndEndsAsSearchDoes() async throws {
        let (start, near, far) = (
            "itm_01JD3V00000000000000000001", "itm_01JD3V00000000000000000002",
            "itm_01JD3V00000000000000000003"
        )
        let title = #"A\tB\nC\rD\u001b[2AE\u0007F\u0085G\u2028H\u202eI\u009b31mJ"#
        let app = try FakeApp { peer, _ in
            serve(peer) { command, _ in
                switch command {
                case "items.similar":
                    return
                        #""status":"ok","result":{"rows":[["\#(near)",2,3,null],["\#(far)",2,3,null]],"distances":[0.25,1],"state":"ready"}"#
                case "items.get":
                    return
                        #""status":"ok","result":{"missing":[],"items":[{"id":"\#(near)","kind":"image","title":"\#(title)"},{"id":"\#(far)","kind":"url","title":"\#(title)","url":"https://example.com/\#(title)"}]}"#
                default: return nil
                }
            }
        }
        defer { app.stop() }
        let printed = Printed()
        #expect(
            await CLI(link: cliLink(app.location), output: printed.output())
                .similar(CLI.SimilarRequest(id: start)) == 0)
        #expect(printed.out.count == 2)
        for line in printed.out {
            #expect(
                line.split(separator: "\t", omittingEmptySubsequences: false).count == 5, "\(line)")
            #expect(
                !line.unicodeScalars.contains {
                    $0.value != 9
                        && ($0.value < 0x20 || (0x7F...0x9F).contains($0.value)
                            || [0x2028, 0x202E].contains($0.value))
                }, "\(line)")
        }
        #expect(printed.out.first?.hasSuffix("\t0.2500") == true)

        for (code, exit) in [("NOT_FOUND", Int32(6)), ("INVALID", 8)] {
            let refusing = try FakeApp { peer, _ in
                serve(peer) { _, _ in
                    #""status":"error","error":{"code":"\#(code)","message":"no item \u001b[31m\u202eitm_x\u0007"}"#
                }
            }
            defer { refusing.stop() }
            let similar = Printed()
            let search = Printed()
            #expect(
                await CLI(link: cliLink(refusing.location), output: similar.output())
                    .similar(CLI.SimilarRequest(id: "itm_x\u{7}")) == exit)
            #expect(
                await CLI(link: cliLink(refusing.location), output: search.output())
                    .search(CLI.SearchRequest(text: "x")) == exit)
            #expect(similar.err == search.err && similar.out.isEmpty)
            #expect(similar.err.count == 1 && similar.err.first?.contains("itm_x") == true)
            #expect(
                similar.err.joined().unicodeScalars.allSatisfy {
                    $0.value >= 0x20 && $0.value != 0x202E
                })
        }
    }

    @Test func similarPrintsSearchsFieldsWithTheDistanceLast() async throws {
        let (start, near, gone, far) = (
            "itm_01JD3V00000000000000000001", "itm_01JD3V00000000000000000002",
            "itm_01JD3V00000000000000000003", "itm_01JD3V00000000000000000004"
        )
        let asked = Mutex<[Data]>([])
        let app = try FakeApp { peer, _ in
            serve(peer) { command, params in
                switch command {
                case "tags.list":
                    return
                        #""status":"ok","result":{"tags":[{"id":"tag_01JD3T00000000000000000001","name":"Poster"}]}"#
                case "items.similar":
                    let data = try? JSONSerialization.data(withJSONObject: params)
                    asked.withLock { $0.append(data ?? Data()) }
                    return
                        #""status":"ok","result":{"rows":[["\#(near)",2,3,null],["\#(gone)",2,3,null],["\#(far)",4,5,null]],"distances":[0,0.25,0.5123],"state":"pending"}"#
                case "items.get":
                    return
                        #""status":"ok","result":{"missing":["\#(gone)"],"items":[{"id":"\#(far)","kind":"url","title":"Far\tAway","url":"https://example.com/far"},{"id":"\#(near)","kind":"image","fileName":"near.png"}]}"#
                default: return nil
                }
            }
        }
        defer { app.stop() }
        let printed = Printed()
        let code = await CLI(link: cliLink(app.location), output: printed.output())
            .similar(
                CLI.SimilarRequest(id: start, tags: ["poster"], kinds: ["image", "url"], limit: 3))
        #expect(code == 0)
        #expect(
            printed.out == [
                "\(near)\timage\tnear.png\t\t0.0000",
                "\(far)\turl\tFar Away\thttps://example.com/far\t0.5123",
            ])
        #expect(printed.err.isEmpty)
        let params = object(try #require(asked.withLock { $0.first }))
        #expect(params["id"] as? String == start)
        #expect(params["limit"] as? Int == 3)
        let filter = params["filter"] as? [String: Any]
        #expect(filter?["tagIds"] as? [String] == ["tag_01JD3T00000000000000000001"])
        #expect(filter?["kinds"] as? [String] == ["image", "url"])

        let json = Printed()
        let jsonCode = await CLI(link: cliLink(app.location), output: json.output(json: true))
            .similar(CLI.SimilarRequest(id: start))
        #expect(jsonCode == 0)
        let result = object(Data(json.out.joined().utf8))
        #expect(Set(result.keys) == ["rows", "distances", "state"])
        #expect(result["state"] as? String == "pending")
        #expect(object(try #require(asked.withLock { $0.last }))["filter"] == nil)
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

    /// A library that is missing has the same code, and does not come back for waiting. One that is
    /// about to open at another place does.
    @Test(arguments: [("disk_away", 1), ("not_there", 1), ("moving", 3)])
    func aMissingLibraryIsNotWaitedFor(_ reason: String, _ tries: Int) async throws {
        let ids = Mutex<[String]>([])
        let app = try FakeApp { peer, _ in
            peer.welcome()
            while let request = peer.read(within: 10), let id = request["id"] as? String {
                ids.withLock { $0.append(id) }
                peer.write(
                    #"{"v":1,"id":"\#(id)","status":"error","error":{"code":"LIBRARY_LOCKED","message":"No.","retryable":true,"details":{"reason":"\#(reason)"}}}"#
                )
            }
        }
        defer { app.stop() }
        let printed = Printed()
        var cli = CLI(link: cliLink(app.location), output: printed.output())
        cli.lockedRetries = [.zero, .zero]
        #expect(await cli.search(CLI.SearchRequest()) == 3)
        #expect(ids.withLock { $0 }.count == tries)
    }

    /// RATE_LIMITED: wait `retryAfterMs` and send again as a new request, writes too, for at
    /// most 30 seconds in all; then exit 9 with the app's message (cli.md).
    @Test(arguments: [2, 99])
    func rateLimitedIsWaitedOutForThirtySeconds(refusals: Int) async throws {
        let ids = Mutex<[String]>([])
        let app = try FakeApp { peer, _ in
            peer.welcome()
            while let request = peer.read(within: 10), let id = request["id"] as? String {
                let n = ids.withLock {
                    $0.append(id)
                    return $0.count
                }
                peer.write(
                    n > refusals
                        ? #"{"v":1,"id":"\#(id)","status":"ok","result":{}}"#
                        : #"{"v":1,"id":"\#(id)","status":"error","error":{"code":"RATE_LIMITED","message":"Too many requests; wait 12000 ms.","retryable":true,"details":{"retryAfterMs":12000}}}"#
                )
            }
        }
        defer { app.stop() }
        let printed = Printed()
        let slept = Mutex<[Duration]>([])
        var cli = CLI(link: cliLink(app.location), output: printed.output())
        cli.sleep = { d in slept.withLock { $0.append(d) } }
        if refusals == 2 {
            _ = try await cli.connect()
            _ = try await cli.call(
                "tags.rename", ["id": "tag_01JD0000000000000000000001", "name": "Moss"])
            #expect(Set(ids.withLock { $0 }).count == 3)
        } else {
            #expect(await cli.search(CLI.SearchRequest()) == 9)
            #expect(printed.err.joined().contains("Too many requests; wait 12000 ms."))
            #expect(ids.withLock { $0 }.count == 3)
        }
        #expect(slept.withLock { $0 } == [.seconds(12), .seconds(12)])
    }

    @Test(arguments: [
        ["add", "a.png", "b.png", "--title", "T"], ["add"], ["search", "--kind", "poster"],
        ["search", "--limit", "0"], ["search", "--in", "everywhere"], ["similar"],
        ["similar", "itm_01JD3V00000000000000000001", "--limit", "201"],
        ["similar", "itm_01JD3V00000000000000000001", "--limit", "0"],
        ["similar", "itm_01JD3V00000000000000000001", "--kind", "poster"],
        ["similar", "itm_01JD3V00000000000000000001", "--in", "everywhere"],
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
        ("a\u{1B}]0;title\u{07}b", "ab"), ("a\u{1B}_apc\u{1B}\\b", "ab"),
        ("a\u{1B}^pm\u{9C}b", "ab"),
        ("a\u{1B}Xsos\u{07}b", "ab"), ("a\u{1B}", "a"), ("a\u{1B}\u{1B}[2Jb", "a[2Jb"),
        ("a\u{1B}7b\u{1B}(Bc", "abc"), ("a\u{9D}0;t\u{9C}b", "ab"), ("a\u{90}q\u{1B}\\b", "ab"),
        ("x\u{85}y\u{9C}z", "x y z"), ("over\rwrite", "over write"), ("a\tb", "a b"),
        ("a\u{2028}b\u{2029}c", "a b c"), ("\u{202E}a\u{202A}\u{202B}\u{202C}\u{202D}b", "ab"),
        ("\u{2066}a\u{2068}b\u{061C}\u{200E}\u{200F}", "ab"), ("\u{1B}\u{1B}]0;x\u{07}", "]0;x "),
        ("a\u{1B}[\u{1B}[31mb", "a[31mb"), ("del\u{7F}", "del "),
    ])
    func cleanRemovesControlsAndSequences(_ input: String, _ expected: String) {
        #expect(Terminal.clean(input) == expected)
    }

    /// `packages/api/conformance/invisible-pairs.json`, which the interface's tests read too.
    static func invisibleTable() throws -> [String: Any] {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent()
            .appending(path: "packages/api/conformance/invisible-pairs.json")
        return try #require(
            try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    }

    static func ranges(_ list: Any?) throws -> [ClosedRange<UInt32>] {
        try #require(list as? [[String]]).map {
            try #require(UInt32($0[0], radix: 16))...#require(UInt32($0[1], radix: 16))
        }
    }

    @Test func invisibleRangesAreTheSharedFiles() throws {
        let table = try Self.invisibleTable()
        #expect(InvisibleText.invisibleRemoved == (try Self.ranges(table["removed"])))
        let scripts = try #require(table["joinerScripts"] as? [[Any]])
        #expect(scripts.map { $0[0] as? String } == InvisibleText.joinerScripts.map(\.0))
        for (row, (_, ranges)) in zip(scripts, InvisibleText.joinerScripts) {
            #expect(try Self.ranges(row[1]) == ranges)
        }
        let selectors = try #require(table["selectorsAfter"] as? [[Any]])
        #expect(selectors.count == InvisibleText.selectorsAfter.count)
        for (row, (selector, base)) in zip(selectors, InvisibleText.selectorsAfter) {
            #expect(try Self.ranges(row[0]) == selector)
            #expect(try Self.ranges(row[1]) == base)
        }
        #expect(InvisibleText.joinerEnds == (try Self.ranges(table["joinerEnds"])))
        #expect(InvisibleText.tagFlags == table["tagFlags"] as? [String])
    }

    /// Each character is harmless alone; a long run of them holds a text that nobody sees.
    @Test func oneInvisibleCharacterIsLeftInAPlaceAndNoneAmongLatinLetters() {
        func isUnseen(_ scalar: Unicode.Scalar) -> Bool {
            scalar.properties.isDefaultIgnorableCodePoint
        }
        let all = (UInt32(0)..<0xE1000).compactMap(Unicode.Scalar.init).filter(isUnseen)
        #expect(all.count > 4000)
        for scalar in all {
            let run = String(repeating: Character(scalar), count: 60)
            #expect(InvisibleText.removeInvisible("a\(run)b") == "ab", "\(scalar.value)")
            for at in [
                "\u{1F600}", "\u{1F3F4}", "\u{4E00}", "\u{1820}", "\u{628}", "\u{915}\u{94D}", "1",
            ] {
                let left = InvisibleText.removeInvisible(at + run + at).unicodeScalars
                #expect(left.count(where: isUnseen) <= 1, "\(at) \(scalar.value)")
            }
        }
    }

    @Test func invisiblePairsLeaveWhatTheSharedFileSays() throws {
        let pairs = try #require(Self.invisibleTable()["pairs"] as? [[String]])
        #expect(pairs.count > 40)
        for pair in pairs {
            let left = InvisibleText.removeInvisible(pair[0])
            #expect(
                Array(left.unicodeScalars) == Array(pair[1].unicodeScalars),
                "\(pair[0].unicodeScalars.map { String($0.value, radix: 16) })")
        }
    }

    @Test(arguments: [
        (
            "\u{645}\u{6CC}\u{200C}\u{62E}\u{648}\u{627}\u{647}\u{645}",
            "\u{645}\u{6CC}\u{200C}\u{62E}\u{648}\u{627}\u{647}\u{645}"
        ),
        (
            "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}",
            "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}"
        ),
        (
            "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
            "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}"
        ),
        ("a\u{200B}b", "ab"),
    ])
    func cleanPrintsWhatTheInvisibleRuleLeaves(_ input: String, _ expected: String) {
        #expect(Array(Terminal.clean(input).unicodeScalars) == Array(expected.unicodeScalars))
    }
}
