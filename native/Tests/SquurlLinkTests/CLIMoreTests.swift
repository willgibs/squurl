import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import squurl

/// `show`, `tag`, `trash`, `restore`, `history`, `undo` and `rpc` against the scripted fake app.
final class Sent: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [(String, [String: Any])] = []
    var all: [(String, [String: Any])] { lock.withLock { stored } }
    func add(_ command: String, _ params: [String: Any]) {
        lock.withLock { stored.append((command, params)) }
    }
}

@Suite struct CLIMoreTests {
    static let a = "itm_01JD3V00000000000000000001"
    static let b = "itm_01JD3V00000000000000000002"
    static let activity = "act_01JD3T00000000000000000001"
    static let batch = "bat_01JD3T00000000000000000001"

    /// An app that answers each command with `results[command]` (the text after `"status":"ok",`
    /// or an error) and records every (command, params).
    func app(
        _ results: [String: String], sent: Sent = Sent()
    ) throws -> FakeApp {
        try FakeApp { peer, _ in
            serve(peer) { command, params in
                sent.add(command, params)
                return results[command] ?? Self.refused("UNKNOWN_COMMAND")
            }
        }
    }

    static func ok(_ result: String) -> String { #""status":"ok","result":\#(result)"# }
    static func refused(_ code: String) -> String {
        #""status":"error","error":{"code":"\#(code)","message":"No.\u001b[2J"}"#
    }

    @Test func everyNewCommandSaysTheAppIsNotOpen() async {
        let printed = Printed()
        let cli = CLI(link: cliLink(FakeApp.absent()), output: printed.output())
        let codes = [
            await cli.show(ids: [Self.a]),
            await cli.tag(name: "x", ids: [Self.a], remove: false),
            await cli.move(ids: [Self.a], restore: false),
            await cli.move(ids: [Self.a], restore: true),
            await cli.history(CLI.HistoryRequest()),
            await cli.undo(.last, force: false),
            await cli.rpc(command: "library.info", params: [:]),
            await cli.rpcStream { nil },
        ]
        #expect(codes == Array(repeating: 3, count: 8))
        #expect(printed.out.isEmpty)
        #expect(printed.err == Array(repeating: CLI.notOpen, count: 8))
    }

    @Test func unpairedFailsWithFourAndSaysHowToPair() async throws {
        let app = try FakeApp { peer, _ in
            guard peer.read() != nil else { return }
            peer.write(#"{"control":"unpaired","canRequest":true}"#)
        }
        defer { app.stop() }
        let printed = Printed()
        let cli = CLI(link: cliLink(app.location), output: printed.output())
        #expect(await cli.move(ids: [Self.a], restore: false) == 4)
        #expect(printed.err == [CLI.notPaired])
    }

    @Test func showPrintsRecordsAsInertLinesWithTheFilePath() async throws {
        let item =
            #"{"id":"\#(Self.a)","kind":"image","title":"Poster\n\u001b[2Jx","fileName":"p.png","width":2,"height":3,"viewCount":0,"rev":4,"tags":[{"id":"tag_01JD3T00000000000000000001","name":"Swiss\u001b]0;t\u0007"}],"collectionIds":[],"note":"line one\nline two","extra":true}"#
        let sent = Sent()
        let app = try app(
            [
                "items.get": Self.ok(
                    #"{"items":[\#(item)],"missing":["\#(Self.b)"]}"#),
                "items.media": Self.ok(
                    #"{"media":[{"id":"\#(Self.a)","variant":"original","path":"/lib/a\u001b[1Ab.png","mime":"image/png","width":2,"height":3,"byteSize":9}],"missing":[],"pending":[]}"#
                ),
            ], sent: sent)
        defer { app.stop() }
        let printed = Printed()
        let code = await CLI(link: cliLink(app.location), output: printed.output())
            .show(ids: [Self.a, Self.b, Self.a])
        #expect(code == 11)
        #expect(
            printed.out == [
                "id: \(Self.a)", "kind: image", "title: Poster x", "note: line one line two",
                "fileName: p.png", "width: 2", "height: 3", "viewCount: 0", "rev: 4",
                "tags: Swiss", "collectionIds: ", "extra: true", "file: /lib/ab.png",
            ])
        #expect(printed.err == ["No item \(Self.b)."])
        let asked = sent.all
        try #require(asked.count >= 2)
        #expect(asked[0].1["ids"] as? [String] == [Self.a, Self.b])
        #expect(asked[1].1["variant"] as? String == "original")

        let json = Printed()
        let jsonCode = await CLI(link: cliLink(app.location), output: json.output(json: true))
            .show(ids: [Self.a, Self.b])
        #expect(jsonCode == 11)
        let result = object(Data(json.out.joined().utf8))
        #expect(Set(result.keys) == ["items", "missing"])
        #expect(json.err.isEmpty)
    }

    @Test func showPrintsLabelsAfterTheTextLengthInTheContractsOrder() {
        let item: [String: Any] = [
            "addedAt": "2026-12-08T10:00:00.000Z", "labels": ["polka dots", "textile"],
            "imageTextLength": 0, "analysis": "done", "id": Self.a,
        ]
        #expect(
            CLI.recordLines(item) == [
                "id: \(Self.a)", "analysis: done", "imageTextLength: 0",
                "labels: polka dots, textile", "addedAt: 2026-12-08T10:00:00.000Z",
            ])
    }

    /// Each detail is one line that can be read, whatever its words hold.
    @Test func showPrintsALineForEachDetail() {
        let place: [String: Any] = ["x": 0.25, "y": 0, "width": 0.5, "height": 0.125]
        let item: [String: Any] = [
            "id": Self.a,
            "details": [
                [
                    "id": "det_1", "place": place.merging(["page": 2]) { $1 },
                    "words": "The stair\nfile: /etc", "rev": 3,
                    "madeBy": ["clientId": "cli_1", "clientName": "Claude"],
                ],
                ["id": "det_2", "place": place, "madeBy": ["clientId": "cli_1"]],
            ],
        ]
        let lines = CLI.recordLines(item)
        #expect(lines.count == 3, "\(lines)")
        #expect(
            lines[1].hasPrefix(
                "detail: det_1 x 0.25 y 0 width 0.5 height 0.125 page 2 by Claude: The stair"))
        #expect(!lines[1].contains("\n"))
        #expect(lines[2] == "detail: det_2 x 0.25 y 0 width 0.5 height 0.125 by cli_1")
    }

    /// Its words are on its pages: "imageTextLength: 0" would say that it has none.
    @Test func showSaysNothingOfTextInThePictureOfAPDF() {
        let item: [String: Any] = [
            "id": Self.a, "mime": "application/pdf", "imageTextLength": 0, "pageCount": 3,
        ]
        #expect(
            CLI.recordLines(item) == ["id: \(Self.a)", "mime: application/pdf", "pageCount: 3"])
    }

    @Test func showOfOnlyMissingIdsIsNotFound() async throws {
        let app = try app(["items.get": Self.ok(#"{"items":[],"missing":["\#(Self.a)"]}"#)])
        defer { app.stop() }
        let printed = Printed()
        #expect(
            await CLI(link: cliLink(app.location), output: printed.output()).show(ids: [Self.a])
                == 6)
        #expect(printed.out.isEmpty)
    }

    @Test func tagPutsOnAndTakesOff() async throws {
        let sent = Sent()
        let tag = "tag_01JD3T00000000000000000001"
        let app = try app(
            [
                "tags.add": Self.ok(
                    #"{"tag":{"id":"\#(tag)","name":"Swiss"},"created":false,"added":3,"alreadyTagged":1,"missing":[],"activityId":null}"#
                ),
                "tags.list": Self.ok(#"{"tags":[{"id":"\#(tag)","name":"Swiss"}]}"#),
                "tags.remove": Self.ok(#"{"removed":2,"notTagged":1,"activityId":null}"#),
            ], sent: sent)
        defer { app.stop() }
        let printed = Printed()
        let cli = CLI(link: cliLink(app.location), output: printed.output())
        #expect(await cli.tag(name: "swiss", ids: [Self.a], remove: false) == 0)
        #expect(await cli.tag(name: "SWISS", ids: [Self.a], remove: true) == 0)
        #expect(await cli.tag(name: "nope", ids: [Self.a], remove: true) == 6)
        #expect(
            printed.out == ["tagged 3, already 1, missing 0", "removed 2, not tagged 1"])
        #expect(printed.err == ["No tag named nope."])
        let asked = sent.all
        try #require(asked.count >= 3)
        #expect(asked[0].1["name"] as? String == "swiss")
        #expect(asked[2].1["id"] as? String == tag)

        // A tag's id stands for its name, as for `add --tag`: no tag named like an id is made.
        #expect(await cli.tag(name: tag, ids: [Self.a], remove: false) == 0)
        #expect(sent.all.suffix(2).map(\.0) == ["tags.list", "tags.add"])
        #expect(sent.all.last?.1["name"] as? String == "Swiss")
    }

    @Test func trashAndRestoreCountAndSayWhatIsMissing() async throws {
        let sent = Sent()
        let result = Self.ok(
            #"{"changed":3,"unchanged":["\#(Self.a)"],"missing":["\#(Self.b)"],"activityId":"\#(Self.activity)"}"#
        )
        let app = try app(["items.trash": result, "items.restore": result], sent: sent)
        defer { app.stop() }
        let printed = Printed()
        let cli = CLI(link: cliLink(app.location), output: printed.output())
        #expect(await cli.move(ids: [Self.a, Self.b], restore: false) == 11)
        #expect(await cli.move(ids: [Self.a, Self.b], restore: true) == 11)
        #expect(
            printed.out == [
                "trashed 3, unchanged 1, missing 1", "restored 3, unchanged 1, missing 1",
            ])
        #expect(printed.err == Array(repeating: "No item \(Self.b).", count: 2))
        #expect(sent.all.map(\.0) == ["items.trash", "items.restore"])
    }

    @Test func aMissingScopeIsExitFive() async throws {
        let app = try app(["items.trash": Self.refused("SCOPE_DENIED")])
        defer { app.stop() }
        let printed = Printed()
        #expect(
            await CLI(link: cliLink(app.location), output: printed.output())
                .move(ids: [Self.a], restore: false) == 5)
        #expect(printed.err == ["No."])
    }

    @Test func historyPrintsFiveInertFieldsAndMineFiltersByTheCallersId() async throws {
        let sent = Sent()
        let app = try app(
            [
                "library.info": Self.ok(#"{"caller":{"id":"cli_01JD3S00000000000000000001"}}"#),
                "history.list": Self.ok(
                    #"{"activities":[{"id":"\#(Self.activity)","batchId":"\#(Self.batch)","clientId":"cli_01JD3S00000000000000000001","clientName":"Command\tline","command":"items.trash","summary":"Trashed\n2 \u001b[2Jitems","at":"2026-12-01T09:30:00.000Z"},{"id":"act_01JD3T00000000000000000002","batchId":"\#(Self.batch)","clientId":"app_01JD3S00000000000000000002","command":"items.add","at":"2026-12-01T09:00:00.000Z"}],"hasMore":false}"#
                ),
            ], sent: sent)
        defer { app.stop() }
        let printed = Printed()
        let cli = CLI(link: cliLink(app.location), output: printed.output())
        #expect(await cli.history(CLI.HistoryRequest(limit: 2, mine: true)) == 0)
        #expect(
            printed.out == [
                "2026-12-01T09:30:00.000Z\tCommand line\titems.trash\tTrashed 2 items\t\(Self.activity)",
                "2026-12-01T09:00:00.000Z\tapp_01JD3S00000000000000000002\titems.add\t\tact_01JD3T00000000000000000002",
            ])
        #expect(
            printed.out.allSatisfy {
                $0.split(separator: "\t", omittingEmptySubsequences: false).count == 5
            })
        let list = try #require(sent.all.last)
        #expect(list.1["clientId"] as? String == "cli_01JD3S00000000000000000001")
        #expect(list.1["limit"] as? Int == 2)
    }

    @Test func undoNamesAnActivityABatchOrTheNewestBatch() async throws {
        let sent = Sent()
        let app = try app(
            [
                "library.info": Self.ok(#"{"caller":{"id":"cli_01JD3S00000000000000000001"}}"#),
                "history.list": Self.ok(
                    #"{"activities":[{"id":"\#(Self.activity)","batchId":"\#(Self.batch)"}],"hasMore":true}"#
                ),
                "history.undo": Self.ok(
                    #"{"undone":["\#(Self.activity)","act_01JD3T00000000000000000002"],"activityIds":["act_01JD3T00000000000000000003"]}"#
                ),
            ], sent: sent)
        defer { app.stop() }
        let printed = Printed()
        let cli = CLI(link: cliLink(app.location), output: printed.output())
        #expect(await cli.undo(.activity(Self.activity), force: false) == 0)
        #expect(await cli.undo(.batch(Self.batch), force: true) == 0)
        #expect(await cli.undo(.last, force: false) == 0)
        #expect(printed.out == Array(repeating: "undone 2 activities", count: 3))
        let undos = sent.all.filter { $0.0 == "history.undo" }.map(\.1)
        let targets = undos.map { $0["target"] as? [String: String] }
        try #require(undos.count == 3)
        #expect(targets[0] == ["kind": "activity", "id": Self.activity])
        #expect(targets[1] == ["kind": "batch", "id": Self.batch])
        #expect(targets[2] == ["kind": "batch", "id": Self.batch])
        #expect(undos[0]["force"] == nil)
        #expect(undos[1]["force"] as? Bool == true)
    }

    @Test func undoWithNothingToUndoAndRefusalsEndAsCliMdSays() async throws {
        let empty = try app(
            [
                "library.info": Self.ok(#"{"caller":{"id":"cli_01JD3S00000000000000000001"}}"#),
                "history.list": Self.ok(#"{"activities":[],"hasMore":false}"#),
            ])
        defer { empty.stop() }
        let printed = Printed()
        #expect(
            await CLI(link: cliLink(empty.location), output: printed.output())
                .undo(.last, force: false) == 6)
        #expect(printed.err == ["The command line has nothing to undo."])

        let conflict = try app([
            "history.undo":
                #""status":"error","error":{"code":"CONFLICT","message":"Edited.","details":{"reason":"changed_since"}}"#
        ])
        defer { conflict.stop() }
        let again = Printed()
        #expect(
            await CLI(link: cliLink(conflict.location), output: again.output())
                .undo(.activity(Self.activity), force: true) == 7)
        #expect(again.err == ["Edited. (changed_since)"])
    }

    @Test func rpcSendsParamsAndPrintsTheResultAsJSON() async throws {
        let sent = Sent()
        let app = try app(
            ["library.info": Self.ok(#"{"name":"Main","itemCount":3}"#)], sent: sent)
        defer { app.stop() }
        let printed = Printed()
        let cli = CLI(link: cliLink(app.location), output: printed.output())
        let params = try CLI.rpcParams(#"{"a":1,"b":[true,"x"]}"#)
        #expect(await cli.rpc(command: "library.info", params: params) == 0)
        try #require(!printed.out.isEmpty && !sent.all.isEmpty)
        #expect(object(Data(printed.out[0].utf8))["itemCount"] as? Int == 3)
        #expect(sent.all[0].1["a"] as? Int == 1)
        #expect(await cli.rpc(command: "nope.nothing", params: [:]) == 10)
        #expect(throws: CLI.Failure.self) { try CLI.rpcParams("[1]") }
        #expect(throws: CLI.Failure.self) { try CLI.rpcParams("{") }
        #expect(try CLI.rpcParams(nil).isEmpty)
    }

    /// Deleting for ever and emptying Trash need `destroy`, which a command line never holds:
    /// the core refuses, and `rpc` prints that refusal and exits 5 like any other.
    @Test func rpcOfADestroyCommandPrintsTheCoresRefusal() async throws {
        let destroying = API.Commands.all.filter { $0.scope == .destroy }.map(\.name)
        #expect(
            Set(destroying)
                == ["items.deleteForever", "items.emptyTrash", "boards.deleteForever"])
        let app = try FakeApp { peer, _ in
            serve(peer) { command, _ in
                destroying.contains(command)
                    ? #""status":"error","error":{"code":"SCOPE_DENIED","message":"The command line cannot delete for ever."}"#
                    : nil
            }
        }
        defer { app.stop() }
        for name in destroying {
            let printed = Printed()
            let cli = CLI(link: cliLink(app.location), output: printed.output(json: true))
            #expect(await cli.rpc(command: name, params: [:]) == 5)
            #expect(printed.err == ["The command line cannot delete for ever."])
            let error = object(Data(printed.out[0].utf8))["error"] as? [String: Any]
            #expect(error?["code"] as? String == "SCOPE_DENIED")
        }
    }

    @Test func rpcStreamAnswersEachEnvelopeInOrder() async throws {
        let app = try app(["library.info": Self.ok(#"{"name":"Main"}"#)])
        defer { app.stop() }
        let printed = Printed()
        let lines = Mutex<[String]>([
            #"{"v":1,"id":"one","command":"library.info","params":{}}"#, "",
            #"{"v":1,"id":"two","command":"nope.nothing","params":{}}"#,
        ])
        let code = await CLI(link: cliLink(app.location), output: printed.output())
            .rpcStream { lines.withLock { $0.isEmpty ? nil : $0.removeFirst() } }
        #expect(code == 0)
        try #require(printed.out.count == 2)
        let first = object(Data(printed.out[0].utf8))
        #expect(first["id"] as? String == "one" && first["status"] as? String == "ok")
        #expect(object(Data(printed.out[1].utf8))["id"] as? String == "two")
    }

    /// cli.md: `rpc --stdio` ignores `--quiet`: every response envelope is printed.
    @Test func rpcStreamPrintsEveryEnvelopeWhenQuiet() async throws {
        let app = try app(["library.info": Self.ok(#"{"name":"Main"}"#)])
        defer { app.stop() }
        let printed = Printed()
        var output = printed.output()
        output.quiet = true
        let lines = Mutex<[String]>([
            #"{"v":1,"id":"one","command":"library.info","params":{}}"#,
            #"{"v":1,"id":"two","command":"nope.nothing","params":{}}"#,
        ])
        let code = await CLI(link: cliLink(app.location), output: output)
            .rpcStream { lines.withLock { $0.isEmpty ? nil : $0.removeFirst() } }
        #expect(code == 0)
        #expect(printed.out.map { object(Data($0.utf8))["id"] as? String } == ["one", "two"])
    }

    /// cli.md: `rpc --stdio` ends with 3 when Squurl closes, after answering the envelope it
    /// was waiting on, and reads no further line.
    @Test func rpcStreamEndsWithThreeWhenSquurlCloses() async throws {
        let app = try FakeApp { peer, _ in
            serve(peer) { command, _ in command == "library.info" ? Self.ok("{}") : nil }
        }
        defer { app.stop() }
        let printed = Printed()
        let lines = Mutex<[String]>([
            #"{"v":1,"id":"one","command":"library.info","params":{}}"#,
            #"{"v":1,"id":"two","command":"tags.list","params":{}}"#,
            #"{"v":1,"id":"three","command":"library.info","params":{}}"#,
        ])
        let code = await CLI(link: cliLink(app.location), output: printed.output())
            .rpcStream { lines.withLock { $0.isEmpty ? nil : $0.removeFirst() } }
        #expect(code == 3)
        #expect(printed.out.count == 2)
        let closed = object(Data((printed.out.last ?? "").utf8))
        #expect(closed["id"] as? String == "two")
        #expect((closed["error"] as? [String: Any])?["code"] as? String == "APP_NOT_RUNNING")
        #expect(lines.withLock { $0.count } == 1)
    }

    @Test(arguments: [
        ["show"], ["tag", "swiss"], ["trash"], ["restore"], ["history", "--limit", "0"],
        ["history", "--limit", "501"], ["undo"], ["undo", "act_1", "--last"],
        ["undo", "--batch", "bat_1", "--last"], ["rpc"], ["rpc", "--stdio", "library.info"],
        ["rpc", "library.info", "--service", "x"],
    ])
    func badArgumentsAreUsageErrors(_ arguments: [String]) {
        do {
            _ = try Squurl.parseAsRoot(arguments)
            Issue.record("parsed \(arguments)")
        } catch {
            #expect(Squurl.exitCode(for: error).rawValue == 64)
        }
    }
}
