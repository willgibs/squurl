import AppKit
import Foundation
import Testing
import WebKit

@testable import SquurlShell

/// Records what the page asked for; nothing reaches the browser, the pasteboard or Finder.
@MainActor
final class FakeHostEffects: HostEffects {
    var opened: [URL] = []
    var copied: [String] = []
    var revealed: [URL] = []
    var refuse = false

    func open(_ url: URL) -> Bool {
        opened.append(url)
        return !refuse
    }

    func copy(_ text: String) -> Bool {
        copied.append(text)
        return !refuse
    }

    func reveal(_ file: URL) { revealed.append(file) }

    var copiedFiles: [[URL]] = []
    var openedFiles: [URL] = []
    var revealedTogether: [[URL]] = []
    var appName: String? = "Preview"

    func copy(files: [URL]) -> Bool {
        copiedFiles.append(files)
        return !refuse
    }

    func openFile(_ file: FileToOpen) -> Bool {
        openedFiles.append(file.url)
        return !refuse
    }

    func defaultApp(for file: URL) -> String? { appName }

    func reveal(files: [URL]) { revealedTogether.append(files) }
}

/// Answers every item with one fixed file, inside a fixed library folder.
struct FixedResolver: MediaResolver {
    let file: URL?
    let library: URL?

    func resolve(_ ref: MediaRef) async -> URL? { file }
    func libraryFolder() async -> URL? { library }
}

@MainActor
func hostCommands(_ resolver: any MediaResolver = NoMediaResolver()) -> (
    NativeCommands, FakeHostEffects
) {
    let effects = FakeHostEffects()
    let native = NativeCommands(
        webView: ShellWebView(frame: .zero, configuration: WKWebViewConfiguration()),
        resolver: resolver, effects: effects)
    return (native, effects)
}

func json(_ object: [String: Any]) -> String {
    String(decoding: try! JSONSerialization.data(withJSONObject: object), as: UTF8.self)
}

@MainActor @Suite struct OpenExternalTests {
    @Test(arguments: [
        "https://example.com", "http://example.com/a?b=c#d", "https://example.com:8443/x",
        "https://xn--bcher-kva.example/", "https://example.com/caf%C3%A9",
        "https://example.com/über", "https://[2001:db8::1]/",
        // As the contract accepts them: a host in other scripts (sent on as punycode, which
        // shows a look-alike for what it is), and invisible or direction characters in the path,
        // query or fragment, which the parser escapes.
        "https://bücher.example/", "https://ex\u{0430}mple.com/", "https://例え.jp/パス",
        "https://example.com/a\u{202E}b", "https://example.com/?q=\u{200B}#x\u{202E}",
        "https://example.com/" + String(repeating: "a", count: HostInput.maxAddress - 20),
    ])
    func opensHTTPAddresses(_ address: String) throws {
        let (native, effects) = hostCommands()
        _ = try native.openExternal(json(["url": address]))
        #expect(effects.opened.count == 1)
        #expect(effects.opened.first?.scheme?.hasPrefix("http") == true)
    }

    @Test(arguments: [
        "", "file:///etc/hosts", "javascript:alert(1)", "squurl-app://app/index.html",
        "mailto:a@example.com", "ftp://example.com/", "data:text/html,x", "HTTPS://example.com",
        " https://example.com", "https://example.com\n", "https://exa mple.com",
        "https://example.com/a\u{2028}", "https://example.com/\u{0}", "https://example.com/\u{85}",
        "https://bank.example@evil.example/", "https://user:pw@example.com/",
        "https://example.com\\@evil.example/", "https:///path", "https://", "https://:80/",
        "https://example.com:99999/", "https://exa\u{200B}mple.com/",
        "https://exa%E2%80%8Bmple.com/", "https://exa%00mple.com/",
        "https://exa\u{202E}mple.com/", "https://ex\u{AD}ample.com/",
        "https://exa\u{2066}mple.com/",
        "https://example.com/" + String(repeating: "a", count: HostInput.maxAddress),
        "not an address", "//example.com",
    ])
    func refusesAnythingElse(_ address: String) {
        let (native, effects) = hostCommands()
        #expect(throws: BridgeError.self) { try native.openExternal(json(["url": address])) }
        #expect(effects.opened.isEmpty)
    }

    @Test(arguments: [#"{}"#, #"{"url":5}"#, #"{"url":null}"#, #"[]"#, "nope"])
    func refusesPayloadsOfTheWrongShape(_ payload: String) {
        let (native, effects) = hostCommands()
        #expect(throws: BridgeError.self) { try native.openExternal(payload) }
        #expect(effects.opened.isEmpty)
    }

    @Test func aSystemRefusalIsAnError() {
        let (native, effects) = hostCommands()
        effects.refuse = true
        #expect(throws: BridgeError.failed("the address did not open")) {
            try native.openExternal(json(["url": "https://example.com"]))
        }
    }
}

/// A text given to a test. The log names a long one by how it begins and its length: at a line of
/// 100,000 characters GitHub's log leaves out the rest of the run.
private struct GivenText: ExpressibleByStringLiteral, CustomTestStringConvertible, Sendable {
    let text: String
    init(_ text: String) { self.text = text }
    init(stringLiteral text: String) { self.text = text }
    var testDescription: String {
        text.count > 100
            ? "\(String(text.prefix(20)).debugDescription)… (\(text.count) characters)"
            : text.debugDescription
    }
}

@MainActor @Suite struct CopyTextTests {
    @Test(
        arguments: [
            "a", "https://example.com/a", "line one\nline two", "tab\there", "zero\u{200B}width",
            "right\u{202E}left", "emoji 👩\u{200D}👩\u{200D}👧", "\u{0}\u{7}\u{1B}[31m",
            GivenText(String(repeating: "x", count: 5_000)),
            GivenText(String(repeating: "x", count: HostInput.maxText)),
            GivenText(String(repeating: "é", count: HostInput.maxText)),
        ] as [GivenText])
    fileprivate func copiesPlainTextAsGiven(_ given: GivenText) throws {
        let text = given.text
        let (native, effects) = hostCommands()
        _ = try native.copyText(json(["text": text]))
        #expect(effects.copied == [text])
    }

    @Test(
        arguments: [
            "", GivenText(String(repeating: "x", count: HostInput.maxText + 1)),
            // Counted in UTF-16 units, as the page counts: 50,001 two-unit characters is too long.
            GivenText(String(repeating: "😀", count: HostInput.maxText / 2 + 1)),
        ] as [GivenText])
    fileprivate func refusesEmptyOrTooLong(_ given: GivenText) {
        let text = given.text
        let (native, effects) = hostCommands()
        #expect(throws: BridgeError.self) { try native.copyText(json(["text": text])) }
        #expect(effects.copied.isEmpty)
    }

    @Test(arguments: [#"{}"#, #"{"text":5}"#, #"{"text":["a"]}"#, #"{"text":null}"#])
    func refusesPayloadsOfTheWrongShape(_ payload: String) {
        let (native, effects) = hostCommands()
        #expect(throws: BridgeError.self) { try native.copyText(payload) }
        #expect(effects.copied.isEmpty)
    }

    @Test func aRefusedWriteIsAnError() {
        let (native, effects) = hostCommands()
        effects.refuse = true
        #expect(throws: BridgeError.failed("the text was not copied")) {
            try native.copyText(json(["text": "a"]))
        }
    }
}

@MainActor @Suite struct RevealTests {
    @Test func showsTheOriginalInsideTheLibrary() async throws {
        let dir = try TempDir()
        try dir.write("itm_1/original.png", Data([1]))
        let (native, effects) = hostCommands(DirectoryMediaResolver(root: dir.url))
        _ = try await native.reveal(json(["itemId": "itm_1"]))
        #expect(effects.revealed.map(\.lastPathComponent) == ["original.png"])
    }

    @Test(arguments: [
        "", "../itm_1", "itm_1/original.png", "/etc/hosts", "~/Pictures", ".hidden",
        "file:///etc/hosts", "https://example.com/x", "itm 1", "itm\u{200B}1",
        String(repeating: "a", count: 129),
    ])
    func anIdThatIsAPathIsRefused(_ id: String) async throws {
        let dir = try TempDir()
        try dir.write("itm_1/original.png", Data([1]))
        let (native, effects) = hostCommands(DirectoryMediaResolver(root: dir.url))
        await #expect(throws: BridgeError.badRequest("an item id is a short token, not a path")) {
            _ = try await native.reveal(json(["itemId": id]))
        }
        #expect(effects.revealed.isEmpty)
    }

    @Test func aMissingFileIsAnError() async throws {
        let dir = try TempDir()
        let (native, effects) = hostCommands(DirectoryMediaResolver(root: dir.url))
        await #expect(throws: BridgeError.unavailable("no file to show for itm_2")) {
            _ = try await native.reveal(json(["itemId": "itm_2"]))
        }
        #expect(effects.revealed.isEmpty)
    }

    /// The resolver is checked, not trusted: a link inside the library that leads out of it, a
    /// folder, a file outside the library and a library with no folder are all refused.
    @Test func onlyARegularFileInsideTheLibraryIsShown() async throws {
        let library = try TempDir()
        let outside = try TempDir()
        try outside.write("secret.txt", Data([1]))
        try library.write("itm_1/folder/x", Data([1]))
        let link = library.url.appending(path: "itm_1/original.png")
        try FileManager.default.createSymbolicLink(
            at: link, withDestinationURL: outside.url.appending(path: "secret.txt"))
        for (file, folder) in [
            (link, library.url),
            (library.url.appending(path: "itm_1/folder"), library.url),
            (outside.url.appending(path: "secret.txt"), library.url),
            (library.url.appending(path: "itm_1/folder/x"), nil),
            (URL(string: "https://example.com/x.png")!, library.url),
        ] as [(URL, URL?)] {
            let (native, effects) = hostCommands(FixedResolver(file: file, library: folder))
            await #expect(throws: BridgeError.self) {
                _ = try await native.reveal(json(["itemId": "itm_1"]))
            }
            #expect(effects.revealed.isEmpty)
        }
        // A link that stays inside the library is followed to its file.
        let inside = library.url.appending(path: "itm_1/inside.png")
        try FileManager.default.createSymbolicLink(
            at: inside, withDestinationURL: library.url.appending(path: "itm_1/folder/x"))
        let (native, effects) = hostCommands(FixedResolver(file: inside, library: library.url))
        _ = try await native.reveal(json(["itemId": "itm_1"]))
        #expect(effects.revealed.map(\.lastPathComponent) == ["x"])
    }
}

/// The three commands through the bridge, as the page reaches them.
@MainActor @Suite struct HostCommandBridgeTests {
    func body(_ command: String, _ payload: [String: Any]) -> [String: Any] {
        ["v": 1, "cmd": command, "payload": json(payload)]
    }

    @Test func answersThroughTheBridge() async throws {
        let dir = try TempDir()
        try dir.write("itm_1/original.png", Data([1]))
        let (native, effects) = hostCommands(DirectoryMediaResolver(root: dir.url))
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        native.register(on: bridge)

        let open = await bridge.handle(body("shell.openExternal", ["url": "https://example.com"]))
        #expect(open.0 as? String == #"{"opened":true}"#)
        let copy = await bridge.handle(body("shell.copyText", ["text": "hello"]))
        #expect(copy.0 as? String == #"{"copied":true}"#)
        let reveal = await bridge.handle(body("shell.reveal", ["itemId": "itm_1"]))
        #expect(reveal.0 as? String == #"{"shown":true}"#)
        #expect(effects.opened.count == 1 && effects.copied == ["hello"])
        #expect(effects.revealed.count == 1)

        for (command, payload, code) in [
            ("shell.openExternal", ["url": "javascript:alert(1)"], "bad_request"),
            ("shell.copyText", ["text": ""], "bad_request"),
            ("shell.reveal", ["itemId": "../x"], "bad_request"),
            ("shell.reveal", ["itemId": "itm_9"], "unavailable"),
        ] as [(String, [String: Any], String)] {
            let refused = await bridge.handle(body(command, payload))
            #expect(refused.0 == nil)
            let error = try JSONDecoder().decode(
                BridgeError.self, from: Data(try #require(refused.1).utf8))
            #expect(error.code == code, "\(command) \(payload)")
        }
        #expect(effects.opened.count == 1 && effects.copied.count == 1)
        #expect(effects.revealed.count == 1)
    }
}

/// "Show in Finder" for the library folder and for the app: the page names neither.
@MainActor @Suite struct RevealLibraryAndAppTests {
    func body(_ command: String, _ payload: [String: Any]) -> [String: Any] {
        ["v": 1, "cmd": command, "payload": json(payload)]
    }

    @Test func showsTheLibraryFolderWhateverThePageSends() async throws {
        let dir = try TempDir()
        try dir.write("Main.squurllibrary/squurl.db", Data([1]))
        let library = dir.url.appending(path: "Main.squurllibrary", directoryHint: .isDirectory)
        let (native, effects) = hostCommands(FixedResolver(file: nil, library: library))
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        native.register(on: bridge)
        for payload in [[:], ["path": "/etc"], ["itemId": "itm_1"]] as [[String: Any]] {
            let reply = await bridge.handle(body("shell.revealLibrary", payload))
            #expect(reply.0 as? String == #"{"shown":true}"#, "\(payload)")
        }
        #expect(effects.revealed == [library, library, library])
    }

    @Test func noLibraryFolderIsUnavailable() async throws {
        let dir = try TempDir()
        for resolver in [
            NoMediaResolver() as any MediaResolver,
            FixedResolver(file: nil, library: dir.url.appending(path: "Gone.squurllibrary")),
        ] {
            let (native, effects) = hostCommands(resolver)
            await #expect(throws: BridgeError.self) { _ = try await native.revealLibrary() }
            #expect(effects.revealed.isEmpty)
        }
    }

    @Test func showsTheAppWhateverThePageSends() async throws {
        let (native, effects) = hostCommands()
        let app = URL(filePath: "/Applications/Made Up.app", directoryHint: .isDirectory)
        native.appBundle = app
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        native.register(on: bridge)
        let reply = await bridge.handle(body("shell.revealApp", ["path": "/etc/hosts"]))
        #expect(reply.0 as? String == #"{"shown":true}"#)
        #expect(effects.revealed == [app])

        native.appBundle = URL(filePath: "/usr/local/bin", directoryHint: .isDirectory)
        #expect(throws: BridgeError.self) { _ = try native.revealApp() }
        #expect(effects.revealed == [app])
    }
}

@MainActor @Suite struct RevealFolderTests {
    /// A core that answers `inbox.folders` with `folders` and records what it was asked.
    final class Core: @unchecked Sendable {
        var asked: [String] = []
        let folders: [[String: Any]]
        init(_ folders: [[String: Any]]) { self.folders = folders }
        var handler: BridgeCommandHandler {
            { [self] command, payload in
                asked.append(command + " " + payload)
                return json([
                    "v": 1, "id": "shell-reveal-folder", "status": "ok",
                    "result": ["folders": folders, "iCloudDrive": "on"],
                ])
            }
        }
    }

    @Test func showsTheFolderTheCoreListsForTheId() async throws {
        let dir = try TempDir()
        try dir.write("Shots/a.png", Data([1]))
        let shots = dir.url.appending(path: "Shots").path(percentEncoded: false)
        let core = Core([["id": "wf_1", "path": shots], ["id": "wf_2", "path": "/etc"]])
        let (native, effects) = hostCommands()
        native.core = core.handler
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        native.register(on: bridge)
        let reply = await bridge.handle([
            "v": 1, "cmd": "shell.revealFolder", "payload": json(["id": "wf_1", "path": "/etc"]),
        ])
        #expect(reply.0 as? String == #"{"shown":true}"#)
        #expect(effects.revealed.map { $0.path(percentEncoded: false) } == [shots + "/"])
        #expect(core.asked.count == 1)
        #expect(core.asked.first?.hasPrefix("core.request ") == true)
        #expect(core.asked.first?.contains(#""command":"inbox.folders""#) == true)
    }

    @Test(arguments: [#"{"id":"wf_9"}"#, #"{"id":"../etc"}"#, #"{"id":"/etc"}"#, #"{}"#, "nope"])
    func anIdTheCoreDoesNotListIsRefused(payload: String) async throws {
        let core = Core([["id": "wf_1", "path": "/etc"]])
        let (native, effects) = hostCommands()
        native.core = core.handler
        await #expect(throws: BridgeError.self) { _ = try await native.revealFolder(payload) }
        #expect(effects.revealed.isEmpty)
    }

    @Test func aFolderThatIsNotThereOrNoCoreIsRefused() async throws {
        let dir = try TempDir()
        let gone = dir.url.appending(path: "Gone").path(percentEncoded: false)
        let (native, effects) = hostCommands()
        await #expect(throws: BridgeError.self) {
            _ = try await native.revealFolder(#"{"id":"wf_1"}"#)
        }
        native.core = Core([["id": "wf_1", "path": gone]]).handler
        await #expect(throws: BridgeError.self) {
            _ = try await native.revealFolder(#"{"id":"wf_1"}"#)
        }
        #expect(effects.revealed.isEmpty)
    }

    @Test func aRefusedListIsNoPath() {
        #expect(HostInput.watchedPath(#"{"status":"error","error":{}}"#, id: "wf_1") == nil)
        #expect(
            HostInput.watchedPath(
                #"{"status":"ok","result":{"folders":[{"id":"wf_1","path":"rel"}]}}"#, id: "wf_1")
                == nil)
    }
}

/// Light, dark or the system's again for the whole app; anything else is refused and changes
/// nothing. A stand-in records the choice: no test sets the running app's appearance.
@MainActor @Suite struct SetAppearanceTests {
    func body(_ payload: String) -> [String: Any] {
        ["v": 1, "cmd": "shell.setAppearance", "payload": payload]
    }

    func commands() -> (NativeCommands, ShellBridge, Box) {
        let (native, _) = hostCommands()
        let chosen = Box()
        native.applyAppearance = { chosen.values.append($0) }
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        native.register(on: bridge)
        return (native, bridge, chosen)
    }

    @MainActor final class Box { var values: [AppAppearance] = [] }

    @Test func takesTheThreeValues() async {
        let (native, bridge, chosen) = commands()
        defer { withExtendedLifetime(native) {} }
        for value in ["dark", "light", "system"] {
            let reply = await bridge.handle(body(json(["appearance": value])))
            #expect(reply.0 as? String == "{}", "\(value)")
        }
        #expect(chosen.values == [.dark, .light, .system])
        #expect(AppAppearance.dark.appearance?.name == .darkAqua)
        #expect(AppAppearance.light.appearance?.name == .aqua)
        #expect(AppAppearance.system.appearance == nil)
    }

    @Test(
        arguments: [
            #"{"appearance":""}"#, #"{"appearance":"Dark"}"#, #"{"appearance":1}"#,
            #"{"appearance":"sepia"}"#, #"{"appearance":null}"#, "{}", "[]", "not json",
            #"{"appearance":"dark "}"#, #"{"appearance":{}}"#, #"{"appearance":[]}"#,
            #"{"appearance":"dark\u0000"}"#, #"{"appearance":"\u202edark"}"#,
            #"{"appearance":"dark\n"}"#,
            GivenText(#"{"appearance":""# + String(repeating: "d", count: 100_000) + #""}"#),
        ] as [GivenText])
    fileprivate func refusesAnyOtherAndChangesNothing(_ given: GivenText) async throws {
        let payload = given.text
        let (native, bridge, chosen) = commands()
        defer { withExtendedLifetime(native) {} }
        let reply = await bridge.handle(body(payload))
        #expect(reply.0 == nil)
        let error = try JSONDecoder().decode(
            BridgeError.self, from: Data(try #require(reply.1).utf8))
        #expect(error.code == "bad_request")
        #expect(chosen.values.isEmpty)
    }
}

/// `shell.licenses` reads the notices file of the app's own Resources and nothing else; a
/// temporary folder stands in for Resources.
@MainActor @Suite struct LicensesCommandTests {
    func ask(_ native: NativeCommands) async -> (String?, Bool) {
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        native.register(on: bridge)
        defer { withExtendedLifetime(native) {} }
        let reply = await bridge.handle(["v": 1, "cmd": "shell.licenses", "payload": "{}"])
        return (reply.0 as? String, reply.1 == nil)
    }

    func file(_ dir: TempDir, _ text: String) throws -> URL {
        let url = dir.url.appending(path: "THIRD-PARTY-NOTICES.json")
        try Data(text.utf8).write(to: url)
        return url
    }

    @Test func answersTheFilesPackagesInOrderAndNothingElse() async throws {
        let dir = try TempDir()
        let (native, _) = hostCommands()
        native.licensesFile = try file(
            dir,
            #"{"generated":"x","packages":[{"name":"b","version":"2","license":"MIT","text":"T\nU","usedBy":["x"]},{"name":"a","version":"1","license":"ISC","text":"V","usedBy":[]}]}"#
        )
        let (answer, ok) = await ask(native)
        #expect(ok)
        let object =
            try JSONSerialization.jsonObject(with: Data((answer ?? "").utf8)) as? [String: Any]
        let packages = try #require(object?["packages"] as? [[String: String]])
        #expect(packages.map { $0["name"] } == ["b", "a"])
        #expect(Set(packages[0].keys) == ["name", "version", "license", "text"])
        #expect(packages[0]["text"] == "T\nU")
    }

    @Test func aFileWithNoPackagesAnswersAnEmptyList() async throws {
        let dir = try TempDir()
        let (native, _) = hostCommands()
        native.licensesFile = try file(dir, #"{"packages":[]}"#)
        let (answer, ok) = await ask(native)
        #expect(ok && answer == #"{"packages":[]}"#)
    }

    @Test func aMissingMalformedOrOversizedFileIsAnError() async throws {
        let dir = try TempDir()
        let (native, _) = hostCommands()
        native.licensesFile = nil
        #expect(await ask(native).1 == false)
        native.licensesFile = dir.url.appending(path: "gone.json")
        #expect(await ask(native).1 == false)
        for bad in ["", "not json", #"{"packages":[{"name":"a"}]}"#, #"{"packages":{}}"#, "[]"] {
            native.licensesFile = try file(dir, bad)
            #expect(await ask(native).1 == false, "\(bad)")
        }
        let big = String(repeating: "x", count: Licenses.maxBytes)
        native.licensesFile = try file(
            dir, #"{"packages":[{"name":"a","version":"1","license":"MIT","text":"\#(big)"}]}"#)
        #expect(await ask(native).1 == false)
    }

    @Test func exactlyOneMebibyteIsReadAndOneByteMoreIsAnError() async throws {
        let dir = try TempDir()
        let (native, _) = hostCommands()
        let head = #"{"packages":[{"name":"a","version":"1","license":"MIT","text":""#
        let tail = #""}]}"#
        let fill = Licenses.maxBytes - head.utf8.count - tail.utf8.count
        native.licensesFile = try file(dir, head + String(repeating: "x", count: fill) + tail)
        #expect(await ask(native).1 == true)
        native.licensesFile = try file(dir, head + String(repeating: "x", count: fill + 1) + tail)
        #expect(await ask(native).1 == false)
    }

    @Test func oddValuesAnswerAsTheFileHasThemAndAWrongTypeIsAnError() async throws {
        let dir = try TempDir()
        let (native, _) = hostCommands()
        let long = String(repeating: "n", count: 10_000)
        let lines = Array(repeating: "line", count: 400).joined(separator: "\\n")
        native.licensesFile = try file(
            dir,
            #"{"packages":[{"name":"\#(long)","version":"1\u0007\#u{202E}","license":"\#u{200B}X","text":"\#(lines)"}]}"#
        )
        let (answer, ok) = await ask(native)
        #expect(ok)
        let object =
            try JSONSerialization.jsonObject(with: Data((answer ?? "").utf8)) as? [String: Any]
        let packages = try #require(object?["packages"] as? [[String: String]])
        #expect(packages.first?["name"]?.count == 10_000)
        #expect(packages.first?["version"] == "1\u{7}\u{202E}")
        #expect(packages.first?["text"]?.split(separator: "\n").count == 400)
        native.licensesFile = try file(
            dir, #"{"packages":[{"name":"a","version":1,"license":"MIT","text":"t"}]}"#)
        #expect(await ask(native).1 == false)
    }

    @Test func theBuildsOwnFileIsAcceptedWhenPresent() throws {
        // The repository's notices file is the one the build copies into Resources.
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appending(path: "THIRD-PARTY-NOTICES.json")
        let answer = try Licenses.read(root)
        #expect(answer.hasPrefix(#"{"packages":[{"#))
    }
}

@Suite struct MacOSVersionTests {
    @Test func majorAndMinorAndThePatchOnlyWhenItIsNotZero() {
        #expect(
            macOSVersionText(.init(majorVersion: 26, minorVersion: 7, patchVersion: 0)) == "26.7")
        #expect(
            macOSVersionText(.init(majorVersion: 26, minorVersion: 7, patchVersion: 1)) == "26.7.1")
        #expect(
            macOSVersionText(.init(majorVersion: 15, minorVersion: 0, patchVersion: 0)) == "15.0")
    }
}

/// `shell.setWindowButtons`: the page moves the window buttons' centers to the toolbar's line
/// while the rail is hidden, and gives them back to the system. The window is never shown.
@MainActor @Suite struct SetWindowButtonsTests {
    @Test(arguments: [
        #"{"centerY":-1}"#, #"{"centerY":121}"#, #"{"centerY":"32"}"#, #"{"centerY":true}"#,
        "{}", "[]", "null", "not json", #"{"centerY":1e400}"#,
    ])
    func refusesAnythingElse(_ payload: String) {
        #expect(throws: BridgeError.self) { try ShellWindowController.decodeWindowButtons(payload) }
        do { _ = try ShellWindowController.decodeWindowButtons(payload) } catch let error
            as BridgeError
        { #expect(error.code == "bad_request") } catch { Issue.record("\(error)") }
    }

    @Test func takesZeroToOneHundredTwentyAndNull() throws {
        #expect(try ShellWindowController.decodeWindowButtons(#"{"centerY":null}"#) == nil)
        #expect(try ShellWindowController.decodeWindowButtons(#"{"centerY":0}"#) == 0)
        #expect(try ShellWindowController.decodeWindowButtons(#"{"centerY":32}"#) == 32)
        #expect(try ShellWindowController.decodeWindowButtons(#"{"centerY":120}"#) == 120)
    }

    @Test func movesTheButtonsVerticallyAndBack() throws {
        let controller = ShellWindowController(
            configuration: WKWebViewConfiguration(), title: "t", vibrancy: false)
        let system = controller.trafficLightFrames()
        try #require(system.count == 3)
        controller.setWindowButtons(centerY: 32)
        let moved = controller.trafficLightFrames()
        for (before, after) in zip(system, moved) {
            #expect(after.minX == before.minX, "the horizontal place is kept")
            #expect(abs(after.midY - 32) < 0.5, "\(after)")
        }
        // AppKit lays the title bar out again on a resize; the place is applied again.
        controller.window.setContentSize(NSSize(width: 900, height: 600))
        controller.windowDidResize(Notification(name: NSWindow.didResizeNotification))
        for frame in controller.trafficLightFrames() { #expect(abs(frame.midY - 32) < 0.5) }
        controller.setWindowButtons(centerY: nil)
        let back = controller.trafficLightFrames()
        for (before, after) in zip(system, back) { #expect(after.midY == before.midY) }
        controller.window.close()
    }
}
