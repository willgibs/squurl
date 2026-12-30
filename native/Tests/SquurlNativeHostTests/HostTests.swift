import Darwin
import Foundation
import SquurlIPC
import SquurlModels
import SquurlSpool
import Testing

@testable import SquurlNativeHost

@Suite struct GuardTests {
    @Test(arguments: [100, 1000, 100_000])
    func deepNestingIsRefusedBeforeDecoding(levels: Int) async {
        let place = Place()
        defer { place.remove() }
        let body =
            #"{"v":1,"id":"x-1","command":"items.add","params":"#
            + String(repeating: "[", count: levels) + String(repeating: "]", count: levels) + "}"
        let reply = failure(await place.host().handle(Data(body.utf8)))
        #expect(reply.code == "INVALID")
        #expect(reply.reason == "too_deep")
        #expect(reply.id as? String == "x-1")
    }

    @Test func deepUTF16IsRefusedUnread() async {
        let place = Place()
        defer { place.remove() }
        let text = String(repeating: "[", count: 100_000) + String(repeating: "]", count: 100_000)
        let reply = failure(await place.host().handle(text.data(using: .utf16LittleEndian)!))
        #expect(reply.code == "INVALID")
        #expect(reply.reason == "too_deep")
        #expect(reply.id is NSNull)
    }

    @Test func overTheEnvelopeLimitIsTooLargeWithItsId() async {
        let place = Place()
        defer { place.remove() }
        var body = Data(#"{"v":1,"id":"x-big","command":"items.add","params":{"pad":""#.utf8)
        body.append(Data(repeating: 0x61, count: API.Limits.maxRequestBytes))
        body.append(Data(#""}}"#.utf8))
        let reply = failure(await place.host().handle(body))
        #expect(reply.code == "INVALID")
        #expect(reply.reason == "too_large")
        #expect(reply.id as? String == "x-big")
    }

    @Test(arguments: ["garbage", "[1,2]", #"{"host":"other"}"#, #"{"v":1,"command":"x"}"#])
    func malformedMessagesGetInvalidWithNullId(_ text: String) async {
        let place = Place()
        defer { place.remove() }
        let reply = failure(await place.host().handle(Data(text.utf8)))
        #expect(reply.code == "INVALID")
        #expect(reply.id is NSNull)
    }

    @Test(arguments: [
        #"{"v":1,"id":"x-1","command":"items.add","params":{"x":"\ud83d"}}"#,
        #"{"v":1,"id":"x-1","command":"items.add","params":{"x":"cut"#,
    ])
    func aMessageThatCannotBeReadIsRefusedUnderItsId(_ text: String) async {
        let place = Place()
        defer { place.remove() }
        let host = place.host()
        let reply = failure(await host.handle(Data(text.utf8)))
        #expect(reply.code == "INVALID")
        #expect(reply.id as? String == "x-1")
        // The id was given back with the answer.
        #expect(failure(await host.handle(Data(text.utf8))).id as? String == "x-1")
    }

    /// Two messages with one id: the refusal of the second must not pass for the first's answer.
    @Test func aRefusalNeverNamesAMessageThatIsStillWaiting() async {
        let place = Place()
        defer { place.remove() }
        let host = place.host()
        let waiting = host.take(add("x-1", [["kind": "url", "url": "https://e.com/"]]))
        let deep = String(repeating: "[", count: 70)
        for text in [
            #"{"id":"x-1","x":"\ud83d"}"#, #"{"id":"x-1","x":"cut"#, #"{"id":"x-1","x":\#(deep)"#,
        ] {
            #expect(failure(await host.handle(Data(text.utf8))).id is NSNull)
        }
        host.finish(waiting)
        #expect(
            failure(await host.handle(Data(#"{"id":"x-1","x":"cut"#.utf8))).id as? String == "x-1")
    }

    @Test func answersOverOneMegabyteAreReplaced() {
        let big = Data(repeating: 0x20, count: Framing.maxOutboundBytes + 1)
        let reply = failure(Reply.capped(big, id: "x-1"))
        #expect(reply.code == "INTERNAL")
        #expect(reply.reason == "too_large_for_browser")
        #expect(reply.id as? String == "x-1")
        #expect(Reply.capped(Data("{}".utf8), id: nil) == Data("{}".utf8))
    }

    @Test func aStatusTooLargeForTheBrowserIsReplaced() {
        let big = Reply.status(
            running: true, paired: true,
            library: ("lib", String(repeating: "x", count: 1_100_000)), spooled: 0)
        #expect(json(Reply.capped(big, id: nil))["status"] as? String == "error")
    }
}

/// Which callers the host serves: the release ids, or the app's own list beside the token.
@Suite struct OriginTests {
    static let listed =
        #"{"v":1,"origins":["chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"]}"#

    @Test func withNoListOnlyReleaseIdsAreServed() {
        let place = Place()
        defer { place.remove() }
        #expect(ExtensionOrigins.allowed(supportFolder: place.support) == [])
    }

    @Test func theAppsListAddsItsOrigins() {
        let place = Place()
        defer { place.remove() }
        place.writeOrigins(Self.listed)
        #expect(ExtensionOrigins.allowed(supportFolder: place.support) == [Place.origin])
    }

    @Test(arguments: [
        "", "{}", "[]", "null", #"{"v":2,"origins":[]}"#, #"{"v":true,"origins":[]}"#,
        #"{"v":1,"origins":"chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"}"#,
        #"{"v":1,"origins":["chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/",1]}"#,
        #"{"v":1,"origins":["chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"],"x":1}"#,
        #"{"v":1,"origins":[["chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"]]}"#,
        #"{"v":1,"origins":["chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/""#,
        "{\"v\":1,\"origins\":[" + String(repeating: "\"a\",", count: 1200) + "]}",
        "\u{FEFF}" + listed,
    ])
    func aBadListMeansOnlyReleaseIds(text: String) {
        let place = Place()
        defer { place.remove() }
        place.writeOrigins(text)
        #expect(ExtensionOrigins.allowed(supportFolder: place.support) == [])
    }

    @Test func aListInUTF16IsRefusedUnread() {
        let place = Place()
        defer { place.remove() }
        mkdir(place.support + "/credentials", 0o700)
        FileManager.default.createFile(
            atPath: place.support + "/credentials/extension-origins.json",
            contents: Self.listed.data(using: .utf16LittleEndian))
        #expect(ExtensionOrigins.allowed(supportFolder: place.support) == [])
    }

    @Test func aListThatIsALinkOrInALinkedFolderIsIgnored() {
        let place = Place()
        defer { place.remove() }
        place.writeOrigins(Self.listed)
        let file = place.support + "/credentials/extension-origins.json"
        rename(file, place.base + "/elsewhere.json")
        symlink(place.base + "/elsewhere.json", file)
        #expect(ExtensionOrigins.allowed(supportFolder: place.support) == [])
        unlink(file)
        rename(place.support + "/credentials", place.base + "/creds")
        rename(place.base + "/elsewhere.json", place.base + "/creds/extension-origins.json")
        symlink(place.base + "/creds", place.support + "/credentials")
        #expect(ExtensionOrigins.allowed(supportFolder: place.support) == [])
    }

    @Test(arguments: [
        "chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"
    ])
    func anExactOriginIsOne(origin: String) { #expect(ExtensionOrigins.isOrigin(origin)) }

    @Test(arguments: [
        "", "chrome-extension://KGEIAKILGOJLHOHFECJOFDODMHPGBMAF/",
        "chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf",
        "chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf//",
        "chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/x",
        "chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaz/",
        "moz-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/",
        "Chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/",
        " chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/",
        "chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/\u{0}",
    ])
    func lookAlikesAreNot(origin: String) {
        #expect(!ExtensionOrigins.isOrigin(origin))
        let place = Place()
        defer { place.remove() }
        place.writeOrigins(Self.listed)
        #expect(!ExtensionOrigins.allowed(supportFolder: place.support).contains(origin))
    }
}

@Suite struct ClosedAppTests {
    @Test func statusWithNoAppAndNoToken() async {
        let place = Place()
        defer { place.remove() }
        let reply = json(await place.host().handle(Data(#"{"host":"status"}"#.utf8)))
        #expect(reply["host"] as? String == "status")
        #expect(reply["app"] as? String == "closed")
        #expect(reply["paired"] as? Bool == false)
        #expect(reply["spooled"] as? Int == 0)
    }

    @Test func withoutATokenEveryRequestIsNotPaired() async {
        let place = Place()
        defer { place.remove() }
        let host = place.host()
        for message in [
            add("x-1", [["kind": "url", "url": "https://example.com/"]]),
            bytes(["v": 1, "id": "x-2", "command": "library.info", "params": [:]]),
        ] {
            let reply = failure(await host.handle(message))
            #expect(reply.code == "ACCESS_DENIED")
            #expect(reply.reason == "not_paired")
        }
        #expect(place.entries().isEmpty)
    }

    @Test func aTokenThatIsALinkCountsAsNone() async {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let path = place.support + "/credentials/extension.token"
        rename(path, path + ".real")
        symlink(path + ".real", path)
        #expect(TokenFile.read(supportFolder: place.support) == nil)
        unlink(path)
        rename(path + ".real", path)
        #expect(TokenFile.read(supportFolder: place.support) == "sqt_extension")
    }

    @Test func aTokenInALinkedCredentialsFolderCountsAsNone() async {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        rename(place.support + "/credentials", place.base + "/elsewhere")
        symlink(place.base + "/elsewhere", place.support + "/credentials")
        #expect(TokenFile.read(supportFolder: place.support) == nil)
        let reply = failure(
            await place.host().handle(add("x-1", [["kind": "url", "url": "https://e.com/"]])))
        #expect(reply.reason == "not_paired")
    }

    /// The token and the origin list follow the clients' token rule (socket.md): a folder or file
    /// below the support folder that a group or other users may write counts as none, logged.
    @Test(arguments: ["group folder", "other folder", "group token", "other list"])
    func aFileOthersCouldWriteCountsAsNone(_ case: String) {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        place.writeOrigins(Self.listedOrigins)
        let credentials = place.support + "/credentials"
        switch `case` {
        case "group folder": chmod(credentials, 0o770)
        case "other folder": chmod(credentials, 0o703)
        case "group token": chmod(credentials + "/extension.token", 0o660)
        default: chmod(credentials + "/extension-origins.json", 0o606)
        }
        var lines: [String] = []
        let token = TokenFile.read(supportFolder: place.support)
        let list = SupportFile.read(
            supportFolder: place.support, ExtensionOrigins.listFile, maxBytes: 4096
        ) { lines.append($0) }
        if `case` == "group token" {
            #expect(token == nil)
            #expect(list != nil && lines.isEmpty)
        } else {
            #expect(list == nil && lines.count == 1)
            #expect(lines.first?.contains(place.base) == false)
            #expect(token == (`case` == "other list" ? "sqt_extension" : nil))
        }
    }

    /// The support folder follows the app's rule (socket.md, Folders): one that is itself a
    /// symbolic link gives no token and no origin list, with a trailing slash too. A real support
    /// folder under a linked parent (`/tmp` is one) still serves both.
    @Test func aLinkedSupportFolderServesNothingButALinkedParentIsFine() {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        place.writeOrigins(Self.listedOrigins)
        symlink(place.support, place.base + "/L")
        for support in [place.base + "/L", place.base + "/L/"] {
            var lines: [String] = []
            #expect(TokenFile.read(supportFolder: support) == nil)
            #expect(
                SupportFile.read(supportFolder: support, ExtensionOrigins.listFile, maxBytes: 4096)
                {
                    lines.append($0)
                } == nil)
            #expect(lines.count == 1 && lines.first?.contains(place.base) == false)
            #expect(ExtensionOrigins.allowed(supportFolder: support) == [])
        }
        symlink(place.base, place.base + "/up")
        let support = place.base + "/up/S"
        #expect(TokenFile.read(supportFolder: support) == "sqt_extension")
        #expect(ExtensionOrigins.allowed(supportFolder: support) == [Place.origin])
    }

    static let listedOrigins =
        #"{"v":1,"origins":["chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"]}"#

    @Test(arguments: ["", "  \n", "sqt_\u{1}x", "sqt_é", String(repeating: "a", count: 257)])
    func aTokenThatIsNotOneCountsAsNone(text: String) {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        FileManager.default.createFile(
            atPath: place.support + "/credentials/extension.token", contents: Data(text.utf8))
        #expect(TokenFile.read(supportFolder: place.support) == nil)
    }

    @Test func capturesAreQueuedAndCounted() async {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let host = place.host()
        let png = Data([0x89, 0x50, 0x4E, 0x47]).base64EncodedString()
        let reply = json(
            await host.handle(
                add(
                    "x-41",
                    [
                        ["kind": "url", "url": "https://example.com/work"],
                        ["kind": "data", "mime": "image/png", "base64": png],
                        [
                            "kind": "data", "mime": "application/x-squurl-unknown",
                            "fileName": "shot.jpg",
                            "base64": png,
                        ],
                        ["kind": "data", "mime": "application/x-squurl-unknown", "base64": png],
                    ])))
        #expect(reply["host"] as? String == "queued")
        #expect(reply["id"] as? String == "x-41")
        let entry = reply["entry"] as? String
        #expect(entry != nil)
        #expect(place.entries()[entry ?? ""] == ["1.png", "2.jpg", "3.bin", "entry.json"])

        let upsert = bytes([
            "v": 1, "id": "x-42", "command": "sync.upsert",
            "params": [
                "system": "chrome",
                "records": [
                    [
                        "externalId": "a",
                        "input": ["kind": "data", "mime": "image/jpeg", "base64": png],
                    ]
                ],
            ],
        ])
        let second = json(await host.handle(upsert))
        #expect(second["host"] as? String == "queued")
        #expect(place.entries()[second["entry"] as? String ?? ""] == ["entry.json", "r0.jpeg"])
        let status = json(await host.handle(Data(#"{"host":"status"}"#.utf8)))
        #expect(status["paired"] as? Bool == true)
        #expect(status["app"] as? String == "closed")
        #expect(status["spooled"] as? Int == place.entries().count)
    }

    @Test func otherCommandsAskForTheApp() async {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let reply = json(
            await place.host().handle(
                bytes(["v": 1, "id": "x-3", "command": "collections.list", "params": [:]])))
        let error = reply["error"] as? [String: Any]
        #expect(error?["code"] as? String == "APP_NOT_RUNNING")
        #expect(error?["message"] as? String == "Open Squurl to continue.")
        #expect(error?["retryable"] as? Bool == true)
    }

    @Test func fileInputsAreRefusedAsTheCoreWould() async {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let reply = failure(
            await place.host().handle(add("x-4", [["kind": "file", "path": "/etc/hosts"]])))
        #expect(reply.code == "SCOPE_DENIED")
        #expect(reply.reason == "file_input")
        #expect(place.entries().isEmpty)
    }

    @Test func aFullSpoolSaysSo() async {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        var limits = Spool.Limits()
        limits.spoolBytes = 10
        let data = Data(repeating: 1, count: 100).base64EncodedString()
        let reply = json(
            await place.host(limits: limits).handle(
                add("x-5", [["kind": "data", "mime": "image/png", "base64": data]])))
        let error = reply["error"] as? [String: Any]
        #expect(error?["code"] as? String == "APP_NOT_RUNNING")
        #expect((error?["details"] as? [String: Any])?["reason"] as? String == "spool_full")
        #expect(error?["message"] as? String == Reply.spoolMessage)
    }

    @Test func anInboxThatIsALinkIsUnwritable() async {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        mkdir(place.base + "/elsewhere", 0o700)
        symlink(place.base + "/elsewhere", place.inbox)
        let reply = failure(
            await place.host().handle(add("x-6", [["kind": "url", "url": "https://e.com/"]])))
        #expect(reply.code == "APP_NOT_RUNNING")
        #expect(reply.reason == "spool_unwritable")
        #expect(
            (try? FileManager.default.contentsOfDirectory(atPath: place.base + "/elsewhere"))
                == [])
    }
}

/// Where the host looks: one support folder for the socket, the token, the list and the spool.
@Suite struct HostPathTests {
    @Test func aDebugSessionFolderHoldsEverythingTheHostReads() {
        let config = HostConfig.standard(
            origin: Place.origin, environment: ["SQUURL_SUPPORT": "/tmp/sq-dev"])
        #if DEBUG
            #expect(config.supportFolder == "/tmp/sq-dev")
            #expect(config.socket.candidates == ["/tmp/sq-dev/run/core.sock"])
            #expect(config.spool.root.path(percentEncoded: false).hasPrefix("/tmp/sq-dev/Inbox"))
        #else
            #expect(config.supportFolder.hasSuffix("/Library/Application Support/Squurl"))
        #endif
    }

    /// A debug host started without the variable (a manifest a person wrote by hand, say) relays
    /// to and spools into the debug build's own folder, never the person's.
    @Test func aDebugHostWithoutTheVariableUsesTheDebugFolder() {
        let config = HostConfig.standard(origin: Place.origin, environment: [:])
        #if DEBUG
            #expect(config.supportFolder.hasSuffix("/Library/Application Support/Squurl Debug"))
            #expect(config.socket.fallbackFolder == nil)
            #expect(
                config.spool.root.path(percentEncoded: false).contains("/Squurl Debug/Inbox"))
        #else
            #expect(config.supportFolder.hasSuffix("/Library/Application Support/Squurl"))
        #endif
    }
}
