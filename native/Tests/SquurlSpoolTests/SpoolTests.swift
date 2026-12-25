import Darwin
import Foundation
import SquurlModels
import Testing

@testable import SquurlSpool

private let png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3])

/// A hand-written entry.json.
private func entry(
    _ id: String, inputs: String = #"[{"kind":"note","text":"hi"}]"#, files: String = "{}",
    source: String = "extension", spool: Int = 1, command: String = "items.add"
) -> String {
    #"{"spool":\#(spool),"id":"\#(id)","createdAt":"2026-11-13T09:30:00.000Z","source":{"kind":"\#(source)"},"command":"\#(command)","params":{"inputs":\#(inputs)},"files":\#(files)}"#
}

private func mode(_ url: URL) -> mode_t {
    var info = stat()
    lstat(url.path, &info)
    return info.st_mode & 0o7777
}

private func isLink(_ url: URL) -> Bool {
    var info = stat()
    return lstat(url.path, &info) == 0 && info.st_mode & S_IFMT == S_IFLNK
}

@Suite struct SpoolWriteTests {
    @Test func anEntryIsWrittenWithPrivateModesAndReadBack() throws {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        let id = try spool.write(draft(png: png))
        #expect(SpoolNames.isEntryID(id) && id.count == 26)
        for folder in ["", "tmp", "new", "processing", "failed"] {
            #expect(mode(spool.folder(folder)) == 0o700)
        }
        let folder = spool.folder("new").appending(path: id)
        #expect(mode(folder) == 0o700)
        #expect(mode(folder.appending(path: "entry.json")) == 0o600)
        #expect(mode(folder.appending(path: "0.png")) == 0o600)
        #expect(spool.names("tmp").isEmpty)
        #expect(try spool.waiting() == [id])
        #expect(try spool.waitingCount() == 1)

        #expect(try spool.claim(id) == .claimed)
        #expect(spool.names("new").isEmpty && spool.names("processing") == [id])
        let claimed = try spool.load(id).get()
        #expect(claimed.entry.source == .extension && claimed.entry.sourceApp == "Google Chrome")
        #expect(claimed.folder.path == spool.folder("processing").appending(path: id).path)
        guard case .array(let inputs)? = claimed.commandParams["inputs"],
            case .object(let file) = inputs[0], case .object(let note) = inputs[1]
        else {
            Issue.record("no inputs")
            return
        }
        // spoolFile becomes the data input it was before queueing.
        #expect(file["kind"] == .string("data") && file["file"] == nil)
        #expect(
            file["mime"] == .string("image/png")
                && file["base64"] == .string(png.base64EncodedString()))
        #expect(file["sourceUrl"] == .string("https://example.com/work"))
        #expect(file["capturedAt"] == note["capturedAt"] && note["capturedAt"] != nil)
    }

    @Test func aRequestBecomesADraftWithPayloadFiles() throws {
        let params: API.JSONValue = .object([
            "inputs": .array([
                .object([
                    "kind": .string("data"), "mime": .string("image/png"),
                    "base64": .string(png.base64EncodedString()),
                ]),
                .object([
                    "kind": .string("data"), "mime": .string("application/x-unknown"),
                    "base64": .string("AAAA"), "fileName": .string("shot.JPG"),
                ]),
                .object(["kind": .string("url"), "url": .string("https://example.com/")]),
            ]),
            "force": .bool(true),
        ])
        let draft = try SpoolDraft(request: "items.add", params: params)
        #expect(draft.payloads == ["0.png": png, "1.jpg": Data([0, 0, 0])])
        guard case .array(let inputs)? = draft.params["inputs"], case .object(let first) = inputs[0]
        else {
            Issue.record("no inputs")
            return
        }
        #expect(first["kind"] == .string("spoolFile") && first["file"] == .string("0.png"))
        #expect(first["base64"] == nil)

        let fileInput: API.JSONValue = .object([
            "inputs": .array([.object(["kind": .string("file"), "path": .string("/etc/hosts")])])
        ])
        #expect(throws: SpoolWriteError.fileInput(index: 0)) {
            try SpoolDraft(request: "items.add", params: fileInput)
        }
        #expect(throws: SpoolWriteError.self) {
            try SpoolDraft(request: "items.delete", params: .object([:]))
        }
        // An upsert's record inputs are converted too.
        let upsert = try SpoolDraft(
            request: "sync.upsert",
            params: .object([
                "system": .string("pins"),
                "records": .array([
                    .object([
                        "externalId": .string("1"),
                        "input": .object([
                            "kind": .string("data"), "mime": .string("image/png"),
                            "base64": .string(png.base64EncodedString()),
                        ]),
                    ])
                ]),
            ]))
        #expect(upsert.payloads.keys.sorted() == ["r0.png"])
        let dir = try TempDir()
        let spool = makeSpool(dir)
        let id = try spool.write(upsert)
        #expect(try spool.claimAndLoad(id) == nil)
    }

    @Test func concurrentWritersNeverCollide() async throws {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        let ids = try await withThrowingTaskGroup(of: String.self) { group in
            for index in 0..<40 {
                group.addTask {
                    try spool.write(draft(note: "n\(index)", png: png + Data([UInt8(index)])))
                }
            }
            return try await group.reduce(into: [String]()) { $0.append($1) }
        }
        #expect(Set(ids).count == 40)
        #expect(Set(try spool.waiting()) == Set(ids))
        #expect(spool.names("tmp").isEmpty)
        for id in ids { #expect(try spool.claimAndLoad(id) == nil) }
    }

    @Test func aReaderNeverSeesAnEntryBeingWritten() throws {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        var seen: [WriteStep: [String]] = [:]
        let id = try spool.write(draft(png: png)) { step in
            seen[step] = try? spool.waiting()
            return .proceed
        }
        #expect(seen[.createdFolder] == [] && seen[.wrotePayload("0.png")] == [])
        #expect(seen[.wroteEntry] == [] && seen[.synced] == [])
        #expect(seen[.renamed] == [id])
    }

    @Test(arguments: [WriteStep.createdFolder, .wrotePayload("0.png"), .wroteEntry, .synced])
    func aCrashBeforeTheRenameLeavesNothingToImport(at crash: WriteStep) throws {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        #expect(throws: SimulatedCrash.self) {
            try spool.write(draft(png: png)) { $0 == crash ? .crash : .proceed }
        }
        #expect(try spool.waiting().isEmpty)
        #expect(spool.names("tmp").count == 1)
        // A writer's leftover is deleted after 24 hours, not before.
        try Spool(root: spool.root, now: { Date() + 3600 }).cleanUp()
        #expect(spool.names("tmp").count == 1)
        try Spool(root: spool.root, now: { Date() + 25 * 3600 }).cleanUp()
        #expect(spool.names("tmp").isEmpty)
    }

    @Test func aCrashAfterTheRenameLeavesACompleteEntry() throws {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        let id = try spool.write(draft(png: png)) { $0 == .renamed ? .crash : .proceed }
        #expect(try spool.claimAndLoad(id) == nil)
    }

    @Test func aFullDiskIsSpoolFullAndLeavesNothing() throws {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        #expect(throws: SpoolWriteError.self) {
            try spool.write(draft(png: png)) {
                $0 == .wrotePayload("0.png") ? .fail(ENOSPC) : .proceed
            }
        }
        do {
            _ = try spool.write(draft(png: png)) { $0 == .wroteEntry ? .fail(ENOSPC) : .proceed }
        } catch let error as SpoolWriteError {
            #expect(error.reason == "spool_full")
        }
        #expect(spool.names("tmp").isEmpty && spool.names("new").isEmpty)

        // Too little free space, or the spool's own limit: refused before writing anything.
        var tight = testLimits()
        tight.minimumFreeBytes = .max / 2
        let noRoom = Spool(root: spool.root, limits: tight)
        #expect(throws: SpoolWriteError.self) { try noRoom.write(draft()) }
        var small = testLimits()
        small.spoolBytes = 2000
        let capped = Spool(root: spool.root, limits: small)
        _ = try capped.write(draft(png: png))
        do {
            _ = try capped.write(draft(png: Data(count: 1500)))
            Issue.record("wrote past the spool limit")
        } catch {
            #expect(error.reason == "spool_full")
        }
        #expect(spool.names("tmp").isEmpty && spool.names("new").count == 1)
    }

    /// A link's picture is lifted out of the request as a payload; without room for it, on the disk
    /// or in the spool, the link is queued alone.
    @Test func aLinkIsQueuedWithoutItsPictureWhereThereIsNoRoomForIt() throws {
        let dir = try TempDir()
        let link: [String: API.JSONValue] = [
            "kind": .string("url"), "url": .string("https://example.com/work"),
        ]
        func request(_ base64: String) throws -> SpoolDraft {
            var input = link
            input["picture"] = .object(["base64": .string(base64)])
            return try SpoolDraft(
                request: "items.add", params: .object(["inputs": .array([.object(input)])]))
        }
        let picture = Data(count: 1500)
        let sent = try request(picture.base64EncodedString())
        #expect(sent.payloads == ["0.picture": picture])

        let spool = makeSpool(dir)
        func written(_ id: String) throws -> SpoolEntry {
            let folder = spool.folder("new").appending(path: id)
            let entry = try SpoolEntry.parse(
                Data(contentsOf: folder.appending(path: "entry.json")), folder: id, root: .local
            ).get()
            let files = try FileManager.default.contentsOfDirectory(atPath: folder.path)
            #expect(Set(files) == entry.payloads.union(["entry.json"]))
            return entry
        }
        #expect(try written(spool.write(sent)).payloads == ["0.picture"])
        let bare: [String: API.JSONValue] = ["inputs": .array([.object(link)])]
        let full = try spool.write(sent) {
            $0 == .wrotePayload("0.picture") ? .fail(ENOSPC) : .proceed
        }
        #expect(try written(full).params == bare)
        var small = testLimits()
        small.spoolBytes =
            Int64(
                try spool.usage(
                    of: Directory.open(
                        path: spool.folder("new").path, create: false, fixMode: false))) + 900
        #expect(
            try written(Spool(root: spool.root, limits: small).write(sent)).params == bare)
        // One that does not decode was never a picture.
        for base64 in ["", "not base64"] { #expect(try request(base64).params == bare) }
        #expect(spool.names("tmp").isEmpty)
    }

    @Test func oversizedOrMismatchedDraftsAreRefused() throws {
        let dir = try TempDir()
        var limits = testLimits()
        limits.payloadBytes = 8
        let spool = Spool(root: dir.url.appending(path: "Inbox"), limits: limits)
        #expect(throws: SpoolWriteError.self) { try spool.write(draft(png: png)) }
        // An input naming a payload the draft does not carry.
        var missing = draft(png: Data([1]))
        missing.payloads = [:]
        #expect(throws: SpoolWriteError.self) { try spool.write(missing) }
        var escape = draft()
        escape.payloads["../x"] = Data([1])
        #expect(throws: SpoolWriteError.self) { try spool.write(escape) }
        #expect(spool.names("new").isEmpty)
    }

    @Test func wrongModesAreRepairedAndLinksRefused() throws {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        try FileManager.default.createDirectory(
            at: spool.folder("new"), withIntermediateDirectories: true)
        chmod(spool.root.path, 0o755)
        chmod(spool.folder("new").path, 0o777)
        _ = try spool.write(draft())
        #expect(mode(spool.root) == 0o700 && mode(spool.folder("new")) == 0o700)

        // new/ replaced by a link elsewhere: nothing is written through it.
        let elsewhere = dir.url.appending(path: "elsewhere")
        try FileManager.default.createDirectory(at: elsewhere, withIntermediateDirectories: true)
        try FileManager.default.moveItem(
            at: spool.folder("new"), to: dir.url.appending(path: "old-new"))
        try FileManager.default.createSymbolicLink(
            at: spool.folder("new"), withDestinationURL: elsewhere)
        do {
            _ = try spool.write(draft())
            Issue.record("wrote through a link")
        } catch {
            #expect(error.reason == "spool_unwritable")
        }
        #expect(try FileManager.default.contentsOfDirectory(atPath: elsewhere.path).isEmpty)
        #expect(throws: SpoolIOError.self) { try spool.waiting() }

        // The root itself a link.
        let other = TempDirLink(dir)
        #expect(throws: SpoolWriteError.self) { try other.spool.write(draft()) }
    }
}

/// A spool whose root is a link to a real folder.
private struct TempDirLink {
    let spool: Spool
    init(_ dir: TempDir) {
        let target = dir.url.appending(path: "real-root")
        try? FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
        let link = dir.url.appending(path: "LinkedInbox")
        try? FileManager.default.createSymbolicLink(at: link, withDestinationURL: target)
        spool = Spool(root: link, limits: testLimits())
    }
}

@Suite struct SpoolReadTests {
    let id = "01JD3T6W2K8M4N6P8Q0R2S4T6V"

    private func prepared() throws -> (TempDir, Spool) {
        let dir = try TempDir()
        let spool = makeSpool(dir)
        try spool.prepare()
        return (dir, spool)
    }

    @Test func malformedEntriesAreBad() throws {
        let cases: [(String, [String: Data])] = [
            ("not json", [:]),
            ("[1,2]", [:]),
            (entry(id, files: "null"), [:]),
            (entry("01JD3T6W2K8M4N6P8Q0R2S4T6W"), [:]),  // id is not the folder's name
            (entry(id, command: "items.delete"), [:]),
            (
                entry(id).replacingOccurrences(of: "2026-11-13T09:30:00.000Z", with: "yesterday"),
                [:]
            ),
            (entry(id, inputs: #"[{"kind":"file","path":"/etc/hosts"}]"#), [:]),
            (
                entry(
                    id,
                    inputs: "["
                        + Array(repeating: #"{"kind":"note","text":"x"}"#, count: 201).joined(
                            separator: ",") + "]"), [:]
            ),
            (
                entry(
                    id, inputs: #"[{"kind":"spoolFile","file":"../escape","mime":"image/png"}]"#,
                    files: #"{"../escape":3}"#), [:]
            ),
            // Not in files.
            (entry(id, inputs: #"[{"kind":"spoolFile","file":"0.png","mime":"image/png"}]"#), [:]),
            (
                entry(
                    id, inputs: #"[{"kind":"spoolFile","file":"0.png","mime":"image/png"}]"#,
                    files: #"{"0.png":3}"#), [:]
            ),  // missing
            (
                entry(
                    id, inputs: #"[{"kind":"spoolFile","file":"0.png","mime":"image/png"}]"#,
                    files: #"{"0.png":3}"#), ["0.png": Data([1, 2])]
            ),  // size differs
            (entry(id), ["stray.txt": Data([1])]),
            (entry(id, files: #"{"entry.json":10}"#), [:]),
            (String(repeating: " ", count: SpoolLimits.entryJSONBytes) + entry(id), [:]),
        ]
        for (json, files) in cases {
            let (dir, spool) = try prepared()
            defer { withExtendedLifetime(dir) {} }
            try spool.plant(id, json: json, files: files)
            #expect(try spool.claimAndLoad(id) == "bad_entry", "\(json.prefix(120))")
        }
    }

    @Test func sourceRootAndVersionRules() throws {
        let (dir, spool) = try prepared()
        defer { withExtendedLifetime(dir) {} }
        try spool.plant(id, json: entry(id, source: "phone"))
        #expect(try spool.claimAndLoad(id) == "wrong_root")

        let (newerDir, newer) = try prepared()
        defer { withExtendedLifetime(newerDir) {} }
        try newer.plant(id, json: entry(id, spool: 2))
        #expect(try newer.claimAndLoad(id) == "newer_format")
        try newer.unclaim(id)
        #expect(try newer.waiting() == [id])
    }

    @Test func linksAndHardLinksAreRefusedWithoutFollowingThem() throws {
        let (dir, spool) = try prepared()
        let secret = dir.url.appending(path: "secret.png")
        try png.write(to: secret)
        let json = entry(
            id, inputs: #"[{"kind":"spoolFile","file":"0.png","mime":"image/png"}]"#,
            files: #"{"0.png":\#(png.count)}"#)
        try spool.plant(id, json: json)
        let payload = spool.folder("new").appending(path: "\(id)/0.png")
        try FileManager.default.createSymbolicLink(at: payload, withDestinationURL: secret)
        #expect(try spool.claimAndLoad(id) == "bad_entry")
        try spool.fail(id, SpoolFailure("bad_entry", "link"))
        #expect(isLink(spool.folder("failed").appending(path: "\(id)/0.png")))
        try spool.discard(id)
        #expect(spool.names("failed").isEmpty)
        #expect(try Data(contentsOf: secret) == png)

        try spool.plant(id, json: json)
        try FileManager.default.linkItem(at: secret, to: payload)
        #expect(try spool.claimAndLoad(id) == "bad_entry")

        // entry.json itself a link.
        let other = "01JD3T6W2K8M4N6P8Q0R2S4T7A"
        let fake = dir.url.appending(path: "fake.json")
        try Data(entry(other).utf8).write(to: fake)
        let folder = spool.folder("new").appending(path: other)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(
            at: folder.appending(path: "entry.json"), withDestinationURL: fake)
        #expect(try spool.claimAndLoad(other) == "bad_entry")
    }

    @Test func anEntryThatIsALinkIsMovedNotFollowed() throws {
        let (dir, spool) = try prepared()
        let target = dir.url.appending(path: "target")
        try FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
        try Data(entry(id).utf8).write(to: target.appending(path: "entry.json"))
        try FileManager.default.createSymbolicLink(
            at: spool.folder("new").appending(path: id), withDestinationURL: target)
        #expect(try spool.claimAndLoad(id) == "bad_entry")
        try spool.fail(id, SpoolFailure("bad_entry", "a link"))
        #expect(spool.names("processing").isEmpty)
        #expect(isLink(spool.folder("failed").appending(path: "\(id)/entry")))
        #expect(try spool.failedEntries().map(\.id) == [id])
        try spool.discard(id)
        #expect(spool.names("failed").isEmpty)
        #expect(FileManager.default.fileExists(atPath: target.appending(path: "entry.json").path))
    }

    @Test func strangeNamesInNewAreQuarantined() throws {
        let (dir, spool) = try prepared()
        defer { withExtendedLifetime(dir) {} }
        try FileManager.default.createDirectory(
            at: spool.folder("new").appending(path: "not an id!"), withIntermediateDirectories: true
        )
        try Data([1]).write(to: spool.folder("new").appending(path: "short"))
        try Data([1]).write(to: spool.folder("new").appending(path: ".DS_Store"))
        #expect(try spool.waiting().isEmpty)
        #expect(spool.names("new") == [".DS_Store"])
        let failed = try spool.failedEntries()
        #expect(
            failed.count == 2
                && failed.allSatisfy { $0.reason == "bad_entry" && $0.id.hasPrefix("bad-") })
    }

    @Test func oversizedPayloadsAreTooLarge() throws {
        let (dir, spool) = try prepared()
        defer { withExtendedLifetime(dir) {} }
        let size = SpoolLimits.localPayloadBytes + 1
        try spool.plant(
            id,
            json: entry(
                id, inputs: #"[{"kind":"spoolFile","file":"big.mov","mime":"video/quicktime"}]"#,
                files: #"{"big.mov":\#(size)}"#))
        // Sparse: no disk space is used.
        let big = spool.folder("new").appending(path: "\(id)/big.mov")
        FileManager.default.createFile(atPath: big.path, contents: nil)
        let handle = try FileHandle(forWritingTo: big)
        try handle.truncate(atOffset: UInt64(size))
        try handle.close()
        #expect(try spool.claimAndLoad(id) == "too_large")
    }

    @Test func duplicateIDs() throws {
        let (dir, spool) = try prepared()
        defer { withExtendedLifetime(dir) {} }
        try spool.plant(id, json: entry(id))
        #expect(try spool.claimAndLoad(id) == nil)
        // The same id again while the first is still in processing waits its turn.
        try spool.plant(id, json: entry(id))
        #expect(try spool.claim(id) == .busy)
        try spool.complete(id)
        // Once imported, a replay is deleted unread.
        #expect(try spool.claim(id) == .duplicate)
        #expect(spool.names("new").isEmpty && spool.names("processing").isEmpty)
        // A crash after the log line but before the delete is caught at recovery.
        try spool.plant(id, json: entry(id))
        try FileManager.default.moveItem(
            at: spool.folder("new").appending(path: id),
            to: spool.folder("processing").appending(path: id))
        #expect(try spool.dropIfImported(id))
        #expect(spool.names("processing").isEmpty)
    }

    @Test func failingRetryingAndDiscarding() throws {
        let (dir, spool) = try prepared()
        defer { withExtendedLifetime(dir) {} }
        try spool.plant(id, json: entry(id))
        #expect(try spool.claimAndLoad(id) == nil)
        let error = API.ApiError(code: .invalid, message: "nope")
        try spool.fail(
            id,
            SpoolFailure(
                "inputs_failed", "1 of 1 inputs failed", inputs: [.init(index: 0, error: error)]),
            entry: try spool.load(id).get().entry)
        let listed = try #require(try spool.failedEntries().first)
        #expect(
            listed.id == id && listed.reason == "inputs_failed" && listed.inputs.first?.index == 0)
        #expect(
            listed.source == .extension
                && listed.createdAt == APITimestamp.parse("2026-11-13T09:30:00.000Z"))

        try spool.retry(id)
        #expect(try spool.waiting() == [id] && spool.names("failed").isEmpty)
        // The failure record goes with it and is dropped when the entry is checked again.
        #expect(try spool.claimAndLoad(id) == nil)
        #expect(
            !FileManager.default.fileExists(
                atPath: spool.folder("processing").appending(path: "\(id)/failure.json").path))

        try spool.fail(id, SpoolFailure("bad_entry", "again"))
        #expect(throws: SpoolIOError.self) { try spool.discard("../new") }
        #expect(throws: SpoolIOError.self) { try spool.discard("01JD3T6W2K8M4N6P8Q0R2S4T6Z") }
        #expect(throws: SpoolIOError.self) { try spool.retry("01JD3T6W2K8M4N6P8Q0R2S4T6Z") }
        try spool.discard(id)
        #expect(try spool.failedEntries().isEmpty && spool.names("failed").isEmpty)
    }

    @Test func aTamperedFailureRecordIsClipped() throws {
        let (dir, spool) = try prepared()
        defer { withExtendedLifetime(dir) {} }
        let folder = spool.folder("failed").appending(path: id)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let long = String(repeating: "x", count: 5000)
        try Data(
            #"{"reason":"../evil","message":"\#(long)","at":"2026-11-13T09:30:00.000Z","sourceApp":"\#(long)"}"#
                .utf8
        ).write(to: folder.appending(path: "failure.json"))
        let listed = try #require(try spool.failedEntries().first)
        var issues: [API.ValidationIssue] = []
        listed.validate(at: "$", into: &issues)
        #expect(issues.isEmpty && listed.reason == "bad_entry")
    }

    @Test func oldFailuresExpireAfterThirtyDays() throws {
        let (dir, spool) = try prepared()
        defer { withExtendedLifetime(dir) {} }
        try spool.plant(id, json: entry(id))
        _ = try spool.claim(id)
        try spool.fail(id, SpoolFailure("bad_entry", "x"))
        try Spool(root: spool.root, now: { Date() + 29 * 86400 }).cleanUp()
        #expect(spool.names("failed") == [id])
        let later = Spool(root: spool.root, now: { Date() + 31 * 86400 })
        try later.cleanUp(countingDays: false)
        #expect(spool.names("failed") == [id])
        try later.cleanUp()
        #expect(spool.names("failed").isEmpty)
    }

    /// What cannot be saved may be the only one there is: no days are counted from a date that cannot be true.
    @Test func aFailureFromBeforeSquurlStays() throws {
        let (dir, spool) = try prepared()
        defer { withExtendedLifetime(dir) {} }
        try spool.plant(id, json: entry(id))
        _ = try spool.claim(id)
        try spool.fail(id, SpoolFailure("bad_entry", "x"))
        try Data(
            #"{"reason":"bad_entry","message":"x","at":"1970-01-01T00:00:00.000Z"}"#.utf8
        ).write(to: spool.folder("failed").appending(path: "\(id)/failure.json"))
        #expect(try spool.failedEntries().first?.failedAt == Date(timeIntervalSince1970: 0))
        try Spool(root: spool.root, now: { Date() + 31 * 86400 }).cleanUp()
        #expect(spool.names("failed") == [id])
    }

    @Test func theImportedLogKeepsTheNewestTenThousand() throws {
        let (dir, spool) = try prepared()
        defer { withExtendedLifetime(dir) {} }
        let ids = (0...(2 * Spool.logKeep)).map { String(format: "entry-%08d", $0) }
        let rootDirectory = try spool.openRoot(create: false)
        for id in ids { try spool.appendToLog(id, rootDirectory) }
        let log = try String(
            contentsOf: spool.root.appending(path: "imported.log"), encoding: .utf8)
        let lines = log.split(separator: "\n")
        #expect(lines.count == Spool.logKeep && lines.last.map(String.init) == ids.last)
        // A fresh reader sees the same log.
        let reread = Spool(root: spool.root)
        try reread.plant(ids.last!, json: entry(ids.last!))
        #expect(try reread.claim(ids.last!) == .duplicate)
        try reread.plant(ids.first!, json: entry(ids.first!))
        #expect(try reread.claim(ids.first!) == .claimed)
    }
}
