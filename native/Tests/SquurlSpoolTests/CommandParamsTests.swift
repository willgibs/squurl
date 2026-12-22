import Darwin
import Foundation
import SquurlModels
import Testing

@testable import SquurlSpool

/// How a claimed entry's `spoolFile` inputs go to the core: the `data` input a relayed save
/// sends while it fits, else a `file` input, so no entry becomes un-importable.
@Suite struct CommandParamsTests {
    private let id = "01JD3T6W2K8M4N6P8Q0R2S4T6V"

    /// `entry.json` with these inputs, parsed for `root`, and its payloads written to a folder.
    private func entry(
        _ inputs: String, files: [String: Data], root: SpoolRootKind = .local,
        command: String = "items.add"
    ) throws -> (TempDir, SpoolEntry) {
        let dir = try TempDir()
        for (name, data) in files { try data.write(to: dir.url.appending(path: name)) }
        let sizes = files.map { #""\#($0.key)":\#($0.value.count)"# }.joined(separator: ",")
        let source = root == .local ? "extension" : "phone"
        let params =
            command == "items.add"
            ? #"{"inputs":\#(inputs)}"#
            : #"{"records":[{"input":\#(inputs.dropFirst().dropLast())}]}"#
        let json =
            #"{"spool":1,"id":"\#(id)","createdAt":"2026-11-13T09:30:00.000Z","source":{"kind":"\#(source)"},"command":"\#(command)","params":\#(params),"files":{\#(sizes)}}"#
        return (dir, try SpoolEntry.parse(Data(json.utf8), folder: id, root: root).get())
    }

    private func inputs(_ params: [String: API.JSONValue]) -> [[String: API.JSONValue]] {
        var list: [API.JSONValue] = []
        if case .array(let inputs)? = params["inputs"] { list = inputs }
        if case .array(let records)? = params["records"] {
            list = records.compactMap { if case .object(let r) = $0 { r["input"] } else { nil } }
        }
        return list.compactMap { if case .object(let fields) = $0 { fields } else { nil } }
    }

    private func spoolFile(_ name: String, fileName: String? = nil) -> String {
        let named = fileName.map { #","fileName":"\#($0)""# } ?? ""
        return #"{"kind":"spoolFile","file":"\#(name)","mime":"image/png"\#(named),"title":"T"}"#
    }

    @Test(arguments: ["items.add", "sync.upsert"])
    func aPayloadComesBackAsTheDataInputTheBrowserSent(command: String) throws {
        let bytes = Data((0..<300).map { UInt8($0 % 256) })
        let (dir, entry) = try entry(
            "[\(spoolFile("0.png", fileName: "moss.png"))]", files: ["0.png": bytes],
            command: command)
        let input = try #require(inputs(entry.commandParams(folder: dir.url.path)).first)
        #expect(
            input == [
                "kind": .string("data"), "mime": .string("image/png"),
                "fileName": .string("moss.png"), "title": .string("T"),
                "base64": .string(bytes.base64EncodedString()),
                "capturedAt": .string("2026-11-13T09:30:00.000Z"),
            ])
    }

    @Test func thePayloadLimitIsTheContractsBase64Limit() throws {
        // 28,000,000 base64 characters (`AddDataInput.base64`) hold exactly this many bytes.
        #expect(SpoolLimits.dataInputBytes == 28_000_000 / 4 * 3)
        #expect(Int64(SpoolLimits.dataInputBytes) < SpoolLimits.localPayloadBytes)
        // And 2,800,000 of them (`LinkPictureInput.base64`).
        #expect(SpoolLimits.linkPictureBytes == 2_800_000 / 4 * 3)
    }

    @Test func aPayloadOverTheDataLimitStillImportsAsAFile() throws {
        let (dir, entry) = try entry(
            "[\(spoolFile("0.png", fileName: "moss.png"))]", files: ["0.png": Data(count: 12)])
        let atLimit = try #require(
            inputs(entry.commandParams(folder: dir.url.path, dataBytes: 12)).first)
        #expect(atLimit["kind"] == .string("data"))
        let over = try #require(
            inputs(entry.commandParams(folder: dir.url.path, dataBytes: 11)).first)
        #expect(
            over == [
                "kind": .string("file"), "path": .string(dir.url.path + "/0.png"),
                "title": .string("T"),
                "capturedAt": .string("2026-11-13T09:30:00.000Z"),
            ])
    }

    @Test func payloadsPastTheRequestsRoomGoAsFilesAndTheRequestFits() throws {
        let one = Data(repeating: 0xFB, count: 3000)  // base64 "+/u7" repeated: slashes escaped
        let (dir, entry) = try entry(
            "[\(spoolFile("0.png", fileName: "a.png")),\(spoolFile("1.png", fileName: "b.png"))]",
            files: ["0.png": one, "1.png": one + [1]])
        let limit = 9000
        let params = entry.commandParams(folder: dir.url.path, requestBytes: limit)
        #expect(inputs(params).map { $0["kind"] } == [.string("data"), .string("file")])
        // The envelope the importer sends stays within the limit it was given.
        let body = try JSONEncoder().encode(API.JSONValue.object(params))
        #expect(body.count + 100 <= limit)
        // With room for both, both are data.
        let roomy = entry.commandParams(folder: dir.url.path, requestBytes: 20_000)
        #expect(inputs(roomy).map { $0["kind"] } == [.string("data"), .string("data")])
    }

    @Test func aPayloadWithoutAFileNameHasNoneWhenRelayed() throws {
        let png = Data([0x89, 0x50, 0x4E, 0x47])
        // A browser save without a file name has none when relayed, so none when queued.
        let (hostDir, host) = try entry("[\(spoolFile("0.png"))]", files: ["0.png": png])
        let fromHost = try #require(inputs(host.commandParams(folder: hostDir.url.path)).first)
        #expect(fromHost["kind"] == .string("data") && fromHost["fileName"] == nil)
    }

    @Test func aPayloadSwappedForALinkIsNotFollowed() throws {
        let (dir, entry) = try entry(
            "[\(spoolFile("0.png", fileName: "moss.png"))]", files: ["0.png": Data([1, 2, 3])])
        let secret = dir.url.appending(path: "secret")
        try Data("not the payload".utf8).write(to: secret)
        try FileManager.default.removeItem(at: dir.url.appending(path: "0.png"))
        #expect(symlink(secret.path, dir.url.appending(path: "0.png").path) == 0)
        // Left to the core, which refuses a link for a file input on its own.
        let input = try #require(inputs(entry.commandParams(folder: dir.url.path)).first)
        #expect(input["kind"] == .string("file") && input["base64"] == nil)
    }

    @Test func aMissingPayloadIsAFileInputTheCoreFails() throws {
        let (dir, entry) = try entry(
            "[\(spoolFile("0.png", fileName: "moss.png"))]", files: ["0.png": Data([1])])
        try FileManager.default.removeItem(at: dir.url.appending(path: "0.png"))
        let input = try #require(inputs(entry.commandParams(folder: dir.url.path)).first)
        #expect(
            input["kind"] == .string("file") && input["path"] == .string(dir.url.path + "/0.png"))
    }

    @Test(arguments: ["items.add", "sync.upsert"])
    func aLinksPictureComesBackAsTheBrowserSentIt(command: String) throws {
        let bytes = Data((0..<300).map { UInt8($0 % 256) })
        let (dir, entry) = try entry(
            #"[{"kind":"url","url":"https://example.com/work","picture":{"file":"0.picture"}}]"#,
            files: ["0.picture": bytes], command: command)
        #expect(entry.payloads == ["0.picture"])
        let input = try #require(inputs(entry.commandParams(folder: dir.url.path)).first)
        #expect(
            input == [
                "kind": .string("url"), "url": .string("https://example.com/work"),
                "picture": .object(["base64": .string(bytes.base64EncodedString())]),
                "capturedAt": .string("2026-11-13T09:30:00.000Z"),
            ])
    }

    /// A picture larger than the contract carries would have the whole request refused.
    @Test func aPictureOverItsLimitIsLeftOut() throws {
        let link =
            #"[{"kind":"url","url":"https://example.com/work","picture":{"file":"0.picture"}}]"#
        for (bytes, carried) in [
            (SpoolLimits.linkPictureBytes, true), (SpoolLimits.linkPictureBytes + 1, false),
        ] {
            let picture = Data(count: bytes)
            let (dir, entry) = try entry(link, files: ["0.picture": picture])
            let sent = try #require(inputs(entry.commandParams(folder: dir.url.path)).first)
            #expect((sent["picture"] != nil) == carried, "\(bytes)")
            #expect(sent["url"] == .string("https://example.com/work"))
            // The writer leaves it out already.
            let draft = try SpoolDraft(
                request: "items.add",
                params: .object([
                    "inputs": .array([
                        .object([
                            "kind": .string("url"), "url": .string("https://example.com/work"),
                            "picture": .object(["base64": .string(picture.base64EncodedString())]),
                        ])
                    ])
                ]))
            #expect(draft.payloads.count == (carried ? 1 : 0))
        }
    }

    /// Where the picture does not fit the request, or cannot be read, the link goes without it.
    @Test func aLinkIsNeverHeldUpByItsPicture() throws {
        let link =
            #"[{"kind":"url","url":"https://example.com/work","picture":{"file":"0.picture"}}]"#
        let (dir, entry) = try entry(link, files: ["0.picture": Data(count: 900)])
        let bare: [[String: API.JSONValue]] = [
            [
                "kind": .string("url"), "url": .string("https://example.com/work"),
                "capturedAt": .string("2026-11-13T09:30:00.000Z"),
            ]
        ]
        #expect(inputs(entry.commandParams(folder: dir.url.path, requestBytes: 1200)) == bare)
        #expect(inputs(entry.commandParams(folder: dir.url.path, dataBytes: 899)) == bare)
        try FileManager.default.removeItem(at: dir.url.appending(path: "0.picture"))
        #expect(inputs(entry.commandParams(folder: dir.url.path)) == bare)
    }

    @Test func aPictureNamesAFileOfItsOwnEntry() {
        for name in [#""../0.picture""#, #""entry.json""#, #""1.picture""#, "7"] {
            let link =
                #"[{"kind":"url","url":"https://example.com/work","picture":{"file":\#(name)}}]"#
            #expect(throws: SpoolFailure.self, "\(name)") {
                _ = try entry(link, files: ["0.picture": Data(count: 9)])
            }
        }
    }
}
