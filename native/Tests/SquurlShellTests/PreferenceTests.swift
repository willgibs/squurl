import Darwin
import Foundation
import Testing

@testable import SquurlShell

/// A support folder of its own inside a temporary root, beside a file that is not the store's.
struct PreferenceRig {
    let root: TempDir
    let support: URL
    let outside: URL
    let store: PreferenceFile

    init() throws {
        root = try TempDir()
        support = root.url.appending(path: "support", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: support, withIntermediateDirectories: true)
        outside = root.url.appending(path: "outside.json")
        try Data("outside".utf8).write(to: outside)
        store = PreferenceFile(url: PreferenceFile.file(in: support))
    }

    var bytes: Data? { try? Data(contentsOf: store.url) }

    func refusal(_ key: String, _ value: String?) -> String? {
        do { try store.set(key, to: value) } catch { return (error as? BridgeError)?.code }
        return nil
    }
}

@Suite struct PreferenceFileTests {
    @Test func aRoundTrip() throws {
        let rig = try PreferenceRig()
        #expect(rig.store.load() == [:])
        try rig.store.set("grid.cardSize", to: #""large""#)
        try rig.store.set("b", to: "")
        try rig.store.set("grid.cardSize", to: #""small""#)
        #expect(rig.store.load() == ["grid.cardSize": #""small""#, "b": ""])
        #expect(rig.store.url == rig.support.appending(path: "preferences.json"))
        let mode = try FileManager.default.attributesOfItem(
            atPath: rig.store.url.path(percentEncoded: false))[.posixPermissions]
        #expect(mode as? Int == 0o600)
    }

    @Test func aNullValueRemovesTheKey() throws {
        let rig = try PreferenceRig()
        try rig.store.set("a", to: "1")
        try rig.store.set("b", to: "2")
        try rig.store.set("a", to: nil)
        try rig.store.set("never", to: nil)
        #expect(rig.store.load() == ["b": "2"])
    }

    @Test func aKeyOrValueOutOfBoundsIsRefusedAndChangesNothing() throws {
        let rig = try PreferenceRig()
        try rig.store.set("kept", to: "1")
        let before = rig.bytes
        for (key, value) in [
            (String(repeating: "k", count: 81), "v"), ("a/b", "v"), ("a/b", nil), ("", "v"),
            ("Upper", "v"), ("1st", "v"), (".a", "v"), ("a b", "v"), ("café", "v"), ("a\n", "v"),
            ("a\r\n", "v"), ("a\t", "v"), ("a\u{0}b", "v"), ("a\u{200B}b", "v"),
            ("a\u{202E}b", "v"), ("\u{430}b", "v"), ("grid.cardSiz\u{435}", "v"), ("\u{FF41}", "v"),
            (String(repeating: "k", count: 100_000), "v"),
            ("kept", String(repeating: "x", count: 16_385)),
            ("kept", String(repeating: "é", count: 8_193)),
            ("kept", "x" + String(repeating: "é", count: 8_192)),
            ("kept", String(repeating: "😀", count: 4_096) + "x"),
        ] as [(String, String?)] {
            #expect(
                rig.refusal(key, value) == "bad_request", "\(key.prefix(9)) \(value?.count ?? 0)")
            #expect(rig.bytes == before)
        }
        // At the bounds, kept whole: a key of 1 and of 80 characters, 16,384 bytes in 1, 2 and 4.
        let edges = [
            "k": "", String(repeating: "k", count: 80): String(repeating: "x", count: 16_384),
            "a.B_9:-z": String(repeating: "é", count: 8_192),
            "emoji": String(repeating: "😀", count: 4_096),
        ]
        for (key, value) in edges { try rig.store.set(key, to: value) }
        #expect(rig.store.load() == edges.merging(["kept": "1"]) { $1 })
    }

    /// Values are text the host never looks inside: control, direction and invisible characters
    /// and a value made only of characters JSON escapes come back as they were sent.
    @Test func hostileValuesComeBackWhole() throws {
        let rig = try PreferenceRig()
        let values = [
            "a": "\u{0}\u{1}\u{1F}\u{7F}\r\n\t\u{202E}\u{200B}\u{2028}\u{FEFF}\"\\/",
            "escaped": String(repeating: "\u{1}", count: 16_384),
            "constructor": "{}",
        ]
        for (key, value) in values { try rig.store.set(key, to: value) }
        #expect(rig.store.load() == values)
        #expect((rig.bytes?.count ?? 0) > 6 * 16_384)
    }

    @Test func the129thKeyIsRefused() throws {
        let rig = try PreferenceRig()
        for i in 0..<128 { try rig.store.set("k\(i)", to: "v") }
        let full = rig.bytes
        #expect(rig.refusal("k128", "v") == "bad_request")
        #expect(rig.bytes == full)
        // A key already there may change or go, and then there is room again.
        try rig.store.set("k0", to: "w")
        try rig.store.set("k1", to: nil)
        try rig.store.set("k128", to: "v")
        #expect(rig.store.load().count == 128)
    }

    /// A change that would make the file pass 1 MiB is refused, and the file is unchanged byte
    /// for byte; a removal is never refused for size.
    @Test func aChangePastTheFileLimitIsRefused() throws {
        let rig = try PreferenceRig()
        let value = String(repeating: "\u{1}", count: 16_384)  // 98,304 bytes in the file
        for i in 0..<10 { #expect(rig.refusal("k\(i)", value) == nil) }
        let before = try #require(rig.bytes)
        #expect(before.count <= PreferenceFile.maxFileBytes)
        #expect(rig.refusal("k10", value) == "bad_request")
        #expect(rig.bytes == before)
        #expect(rig.store.load().count == 10)
        #expect(rig.refusal("k0", nil) == nil)
        #expect(rig.store.load().count == 9)
        #expect(rig.refusal("k10", value) == nil)
    }

    /// A file of exactly 1 MiB is written; one byte more is refused.
    @Test func aFileOfExactlyTheLimitIsKept() throws {
        let rig = try PreferenceRig()
        let limit = PreferenceFile.maxFileBytes
        var size: Int { rig.bytes?.count ?? 0 }
        var i = 0
        try rig.store.set("a", to: "")
        // Adding `"z":"…"` before the closing brace adds seven bytes and the value.
        while limit - size - 7 >= PreferenceFile.maxValueBytes {
            try rig.store.set("m\(i)", to: String(repeating: "\u{1}", count: 2_000))
            i += 1
        }
        let fits = limit - size - 7
        let before = try #require(rig.bytes)
        #expect(rig.refusal("z", String(repeating: "a", count: fits + 1)) == "bad_request")
        #expect(rig.bytes == before)
        #expect(rig.refusal("z", String(repeating: "a", count: fits)) == nil)
        #expect(size == limit)
        #expect(rig.store.load()["z"]?.utf8.count == fits)
    }

    static let damaged: [String] = [
        "not json", #"["a","b"]"#, #"{"a":1}"#, #"{"Bad":"v"}"#, #"{"a":null}"#, "\"text\"", "",
        "{" + (0..<129).map { #""k\#($0)":"v""# }.joined(separator: ",") + "}",
        #"{"a":""# + String(repeating: "x", count: 1 << 20) + #""}"#,
        #"{"a":""# + String(repeating: "x", count: 16_385) + #""}"#, #"{"a":"\ud800"}"#,
        #"{"a":"1","b":2}"#,
    ]

    @Test(arguments: damaged.indices)
    func damageReadsAsEmptyAndTheNextWriteMovesItAside(_ index: Int) throws {
        let rig = try PreferenceRig()
        let bytes = Data(Self.damaged[index].utf8)
        try bytes.write(to: rig.store.url)
        #expect(rig.store.load() == [:])
        #expect(!FileManager.default.fileExists(atPath: rig.store.asideURL.path))
        try rig.store.set("fresh", to: "1")
        #expect(rig.store.load() == ["fresh": "1"])
        #expect(try Data(contentsOf: rig.store.asideURL) == bytes)
    }

    /// A key a newer page wrote, which this build's page does not know, is kept by every write.
    @Test func aKeyThisBuildDoesNotKnowIsKept() throws {
        let rig = try PreferenceRig()
        try Data(#"{"later.feature":"{\"on\":true}"}"#.utf8).write(to: rig.store.url)
        try rig.store.set("grid.size", to: "3")
        #expect(rig.store.load() == ["later.feature": #"{"on":true}"#, "grid.size": "3"])
    }

    /// One file is kept aside: a later unusable file replaces an older one.
    @Test func anOlderFileAsideIsReplaced() throws {
        let rig = try PreferenceRig()
        try Data("first".utf8).write(to: rig.store.url)
        try rig.store.set("a", to: "1")
        try Data("second".utf8).write(to: rig.store.url)
        try rig.store.set("b", to: "2")
        #expect(try Data(contentsOf: rig.store.asideURL) == Data("second".utf8))
        #expect(rig.store.load() == ["b": "2"])
        #expect(
            try FileManager.default.contentsOfDirectory(atPath: rig.support.path).sorted() == [
                "preferences.json", "preferences.json.unreadable",
            ])
    }

    /// Nothing is moved aside when there is nothing to keep, or nothing wrong with the file.
    @Test func aMissingOrGoodFileIsNotMoved() throws {
        let rig = try PreferenceRig()
        try rig.store.set("a", to: "1")
        try rig.store.set("b", to: "2")
        #expect(rig.store.load() == ["a": "1", "b": "2"])
        #expect(
            try FileManager.default.contentsOfDirectory(atPath: rig.support.path) == [
                "preferences.json"
            ])
    }

    /// A hand-edited file that names a key twice: the first value is the one read.
    @Test func aKeyNamedTwiceReadsAsItsFirstValue() throws {
        let rig = try PreferenceRig()
        try Data(#"{"a":"1","a":"2"}"#.utf8).write(to: rig.store.url)
        #expect(rig.store.load() == ["a": "1"])
    }

    @Test func anUnreadableFileReadsAsEmptyAndTheNextWriteMovesItAside() throws {
        let rig = try PreferenceRig()
        try rig.store.set("a", to: "1")
        let path = rig.store.url.path(percentEncoded: false)
        for mode in [0o000, 0o222, 0o622] {
            #expect(chmod(path, mode_t(mode)) == 0)
            #expect(rig.store.load() == [:])
        }
        try rig.store.set("fresh", to: "1")
        #expect(rig.store.load() == ["fresh": "1"])
        let aside = rig.store.asideURL.path(percentEncoded: false)
        #expect(chmod(aside, 0o600) == 0)
        #expect(try Data(contentsOf: rig.store.asideURL) == Data(#"{"a":"1"}"#.utf8))
    }

    @Test func aFIFOInItsPlaceNeitherBlocksNorStays() throws {
        let rig = try PreferenceRig()
        #expect(mkfifo(rig.store.url.path(percentEncoded: false), 0o600) == 0)
        #expect(rig.store.load() == [:])
        try rig.store.set("fresh", to: "1")
        #expect(rig.store.load() == ["fresh": "1"])
    }

    /// A new file is renamed over the old one: a reader holding the old file sees it whole.
    @Test func theWriteIsAtomic() throws {
        let rig = try PreferenceRig()
        try rig.store.set("a", to: "1")
        let held = rig.root.url.appending(path: "held.json")
        try FileManager.default.linkItem(at: rig.store.url, to: held)
        let old = try Data(contentsOf: held)
        try rig.store.set("a", to: String(repeating: "2", count: 4096))
        #expect(try Data(contentsOf: held) == old)
        #expect(rig.store.load() == ["a": String(repeating: "2", count: 4096)])
    }

    @Test func nothingOutsideTheSupportFolderIsTouched() throws {
        let rig = try PreferenceRig()
        // A link planted in the file's place is never read or written through.
        try FileManager.default.createSymbolicLink(
            at: rig.store.url, withDestinationURL: rig.outside)
        #expect(rig.store.load() == [:])
        try rig.store.set("a", to: "1")
        try rig.store.set("b", to: "2")
        try rig.store.set("a", to: nil)
        #expect(try Data(contentsOf: rig.outside) == Data("outside".utf8))
        let kind = try FileManager.default.attributesOfItem(
            atPath: rig.store.url.path(percentEncoded: false))[.type]
        #expect(kind as? FileAttributeType == .typeRegular)
        let fm = FileManager.default
        #expect(
            try fm.contentsOfDirectory(atPath: rig.root.url.path).sorted() == [
                "outside.json", "support",
            ])
        #expect(try fm.contentsOfDirectory(atPath: rig.support.path) == ["preferences.json"])
    }

    @Test func theFileSitsBesideTheWindowsFile() {
        var configuration = ShellConfiguration(
            interfaceRoot: URL(filePath: "/ui"), mediaResolver: NoMediaResolver(),
            commandHandler: { _, _ in "null" }, isDebugBuild: false)
        #expect(configuration.preferencesFile == nil)
        let folder = URL(filePath: "/support", directoryHint: .isDirectory)
        configuration.windowPlacementFile = WindowPlacement.file(in: folder)
        #expect(configuration.preferencesFile == folder.appending(path: "preferences.json"))
    }
}

/// The two commands through the bridge, as the page reaches them.
@MainActor @Suite struct PreferenceBridgeTests {
    @Test func answersThroughTheBridge() async throws {
        let rig = try PreferenceRig()
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        rig.store.register(on: bridge)
        func ask(_ command: String, _ payload: String) async -> (String?, String?) {
            let answer = await bridge.handle(["v": 1, "cmd": command, "payload": payload])
            return (answer.0 as? String, answer.1)
        }

        #expect(await ask("shell.loadPreferences", "{}").0 == #"{"values":{}}"#)
        #expect(
            await ask("shell.setPreference", #"{"key":"grid.cardSize","value":"\"small\""}"#).0
                == "{}")
        #expect(await ask("shell.setPreference", #"{"key":"b","value":"x"}"#).0 == "{}")
        #expect(await ask("shell.setPreference", #"{"key":"b","value":null}"#).0 == "{}")
        let loaded = try #require(await ask("shell.loadPreferences", "{}").0)
        let values = try JSONDecoder().decode(
            [String: [String: String]].self, from: Data(loaded.utf8))
        #expect(values == ["values": ["grid.cardSize": #""small""#]])

        // Fields beyond the two are not looked at.
        #expect(await ask("shell.setPreference", #"{"key":"c","value":"1","more":2}"#).0 == "{}")
        #expect(rig.store.load()["c"] == "1")

        let before = rig.bytes
        for payload in [
            #"{"key":"a/b","value":"v"}"#, #"{"key":"a"}"#, #"{"key":"a","value":5}"#,
            #"{"value":"v"}"#, #"{"key":"a","value":["v"]}"#, "[]", "nope",
            #"{"key":"a","value":"\ud800"}"#, #"{"key":5,"value":"v"}"#,
            #"{"key":null,"value":null}"#,
        ] {
            let refused = await ask("shell.setPreference", payload)
            #expect(refused.0 == nil)
            let error = try JSONDecoder().decode(
                BridgeError.self, from: Data(try #require(refused.1).utf8))
            #expect(error.code == "bad_request", "\(payload)")
        }
        #expect(rig.bytes == before)
    }
}
