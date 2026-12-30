import Foundation
import SquurlModels
import SquurlSpool
import SquurlStore
import SquurlTestKit
import Synchronization
import Testing

@testable import SquurlCore

/// The extension's client, as the host's registry would give it.
private let extensionClient = InboxClient(
    id: .generate(), name: "Browser extension", kind: .extension, scopes: [.read, .add])

private let png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0])

/// Spool limits that never depend on this machine's free space.
private func limits() -> Spool.Limits {
    var limits = Spool.Limits()
    limits.minimumFreeBytes = 0
    return limits
}

/// An importer over the harness's core, with a spool in the harness's folder. No watch and no
/// timer unless asked: tests drive scans themselves.
private func importer(
    _ h: Harness, root: URL? = nil, watch: Bool = false, concurrency: Int = 2,
    paired: Flag? = nil, rescan: Duration = .seconds(3600),
    beforeCommand: (@Sendable (String) async -> Void)? = nil,
    now: @escaping @Sendable () -> Date = { Date() }
) -> InboxImporter {
    var configuration = InboxImporter.Configuration()
    configuration.watch = watch
    configuration.rescanInterval = rescan
    configuration.now = now
    configuration.concurrency = concurrency
    configuration.beforeCommand = beforeCommand
    let spool = Spool(root: root ?? h.dir.url.appending(path: "Inbox"), limits: limits())
    return InboxImporter(
        core: h.core, spool: spool, configuration: configuration,
        clients: { source in
            guard source == .extension, paired?.value ?? true else { return nil }
            return extensionClient
        })
}

private func noteDraft(_ text: String, collection: String? = nil) -> SpoolDraft {
    var params: [String: API.JSONValue] = [
        "inputs": .array([.object(["kind": .string("note"), "text": .string(text)])])
    ]
    if let collection { params["collectionId"] = .string(collection) }
    return SpoolDraft(command: .itemsAdd, params: params)
}

private func imageDraft(_ bytes: Data, note: String) -> SpoolDraft {
    SpoolDraft(
        command: .itemsAdd,
        params: [
            "inputs": .array([
                .object([
                    "kind": .string("spoolFile"), "file": .string("0.png"),
                    "mime": .string("image/png"),
                    "sourceUrl": .string("https://example.com/work"),
                    "sourceTitle": .string("Work"),
                ]),
                .object(["kind": .string("note"), "text": .string(note)]),
            ]),
            "tags": .array([.string("from-browser")]),
        ],
        payloads: ["0.png": bytes], sourceApp: "Google Chrome")
}

private func names(_ spool: Spool, _ folder: String) -> [String] {
    ((try? FileManager.default.contentsOfDirectory(atPath: spool.root.appending(path: folder).path))
        ?? [])
        .filter { !$0.hasPrefix(".") }.sorted()
}

private func itemCount(_ app: Session) async throws -> Int {
    try await app.send("items.query", [:]).result["total"] as? Int ?? -1
}

/// A switch tests flip while an importer reads it.
private final class Flag: Sendable {
    private let state: Mutex<Bool>
    init(_ value: Bool) { state = Mutex(value) }
    var value: Bool {
        get { state.withLock { $0 } }
        set { state.withLock { $0 = newValue } }
    }
}

/// A one-shot signal a test can wait on.
private final class Signal: Sendable {
    private let state = Mutex<(fired: Bool, waiters: [CheckedContinuation<Void, Never>])>(
        (false, []))

    func fire() {
        let waiters = state.withLock { state in
            state.fired = true
            defer { state.waiters = [] }
            return state.waiters
        }
        for waiter in waiters { waiter.resume() }
    }

    func wait() async {
        await withCheckedContinuation { continuation in
            let ready = state.withLock { state in
                if !state.fired { state.waiters.append(continuation) }
                return state.fired
            }
            if ready { continuation.resume() }
        }
    }
}

@Suite struct InboxImporterTests {
    /// The library's disk goes, or its folder is moved, before Squurl has heard of it. That is no
    /// fault of what is being brought in: it waits, and comes in once, when the library is back.
    @Test func anEntryWaitsWhenItsLibraryIsNotThereAnyMore() async throws {
        let h = try Harness()
        let place = h.core.store.package.root
        let aside = h.dir.url.appending(path: "Elsewhere.squurllibrary")
        let gone = Flag(false)
        let inbox = importer(
            h,
            beforeCommand: { _ in
                guard !gone.value else { return }
                gone.value = true
                try? FileManager.default.moveItem(at: place, to: aside)
            })
        let id = try inbox.spool.write(imageDraft(png, note: "kept"))
        try await inbox.start()
        await inbox.scan()
        #expect(gone.value)
        #expect(names(inbox.spool, "failed").isEmpty, "a person has to find it and try again")
        #expect(names(inbox.spool, "processing") == [id])
        #expect(!FileManager.default.fileExists(atPath: place.path), "folders at the old place")
        await inbox.stop()

        try? FileManager.default.removeItem(at: place)
        try FileManager.default.moveItem(at: aside, to: place)
        let next = importer(h)
        try await next.start()
        await next.scan()
        #expect(names(next.spool, "processing").isEmpty && names(next.spool, "failed").isEmpty)
        let app = try await h.session()
        let rows = try await app.send("items.query", [:])
        #expect(rows.result["total"] as? Int == 2)
        await next.stop()
    }

    @Test func anEntryImportsAsTheExtensionClientWithItsSource() async throws {
        let h = try Harness()
        let inbox = importer(h)
        let id = try inbox.spool.write(imageDraft(png, note: "kept"))
        try await inbox.start()
        await inbox.scan()
        #expect(names(inbox.spool, "new").isEmpty && names(inbox.spool, "processing").isEmpty)
        #expect(names(inbox.spool, "failed").isEmpty)
        let log = try String(
            contentsOf: inbox.spool.root.appending(path: "imported.log"), encoding: .utf8)
        #expect(log == id + "\n")

        let app = try await h.session()
        #expect(try await itemCount(app) == 2)
        let history = try await app.send("history.list", [:])
        let activity = try #require((history.result["activities"] as? [[String: Any]])?.first)
        #expect(activity["clientName"] as? String == "Browser extension")
        #expect(activity["clientId"] as? String == extensionClient.id.rawValue)
        let rows = try await app.send("items.query", [:]).result["rows"] as? [[Any]] ?? []
        let got = try await app.send("items.get", ["ids": rows.compactMap { $0.first as? String }])
        let items = got.result["items"] as? [[String: Any]] ?? []
        let image = try #require(items.first { $0["sourceUrl"] != nil })
        #expect(image["sourceUrl"] as? String == "https://example.com/work")
        #expect(image["sourceTitle"] as? String == "Work" && image["capturedAt"] != nil)
        await h.core.stop()
    }

    /// A place that was picked and is gone by now does not turn into another collection.
    @Test func anEntryWhosePlaceIsGoneGoesToTheInbox() async throws {
        let h = try Harness()
        let app = try await h.session()
        let store = h.core.store
        let show = try await store.createCollection(named: "Trade Show", parent: nil, color: nil).0
        _ = try await store.saveHere(show)
        let inbox = importer(h)
        _ = try inbox.spool.write(
            noteDraft("a place", collection: CollectionID.generate().rawValue))
        try await inbox.start()
        await inbox.scan()
        let unsorted = try await app.send("items.query", ["filter": ["scope": "unsorted"]])
        #expect(unsorted.result["total"] as? Int == 1)
        #expect(try await store.collectionInfos([show]).first?.itemCount == 0)
        await h.core.stop()
    }

    /// What was saved while Squurl was closed goes where new saves go when it opens, unless the entry
    /// names a place; the browser may still say why.
    @Test func anEntryGoesWhereNewSavesGo() async throws {
        let h = try Harness()
        let app = try await h.session()
        let store = h.core.store
        let show = try await store.createCollection(named: "Trade Show", parent: nil, color: nil).0
        let posters = try await store.createCollection(named: "Posters", parent: nil, color: nil).0
        _ = try await store.saveHere(show)
        let inbox = importer(h)
        _ = try inbox.spool.write(noteDraft("no place"))
        _ = try inbox.spool.write(noteDraft("a place", collection: posters.rawValue))
        try await inbox.start()
        await inbox.scan()
        func only(_ id: CollectionID) async throws -> [String] {
            let found = try await app.send(
                "items.query", ["filter": ["collectionIds": [id.rawValue]]])
            return (found.result["rows"] as? [[Any]] ?? []).compactMap { $0.first as? String }
        }
        let saved = try await only(show)
        #expect(saved.count == 1)
        #expect(try await only(posters).count == 1)
        let chrome = try await h.core.openSession(
            id: extensionClient.id, name: extensionClient.name, kind: extensionClient.kind,
            scopes: extensionClient.scopes)
        #expect(
            try await chrome.send(
                "items.amendSave", ["ids": saved, "note": "the serifs", "noteWas": "no place"]
            ).ok)
        #expect(
            try await app.send(
                "items.amendSave", ["ids": saved, "note": "mine", "noteWas": "the serifs"]
            ).reason
                == "not_own_save")
        await h.core.stop()
    }

    /// The importer leaves an entry written in a newer format where it is: in `new/`, not in
    /// `failed/`, logged once, and still there after a second pass.
    @Test func anEntryInANewerFormatIsLeftWhereItIs() async throws {
        let h = try Harness()
        let lines = Mutex<[String]>([])
        var configuration = InboxImporter.Configuration()
        configuration.watch = false
        configuration.rescanInterval = .seconds(3600)
        let inbox = InboxImporter(
            core: h.core, spool: Spool(root: h.dir.url.appending(path: "Inbox"), limits: limits()),
            configuration: configuration, clients: { _ in extensionClient },
            log: { line in lines.withLock { $0.append(line) } })
        let id = try inbox.spool.write(noteDraft("from a newer Squurl"))
        let file = inbox.spool.root.appending(path: "new/\(id)/entry.json")
        let json = try String(contentsOf: file, encoding: .utf8)
        #expect(json.contains(#""spool":1"#))
        try json.replacingOccurrences(of: #""spool":1"#, with: #""spool":2"#)
            .write(to: file, atomically: true, encoding: .utf8)
        try await inbox.start()
        await inbox.scan()
        await inbox.scan()
        #expect(names(inbox.spool, "new") == [id])
        #expect(names(inbox.spool, "failed").isEmpty && names(inbox.spool, "processing").isEmpty)
        #expect(lines.withLock { $0 }.filter { $0.contains("needs a newer Squurl") }.count == 1)
        let app = try await h.session()
        #expect(try await itemCount(app) == 0)
        await h.core.stop()
    }

    @Test func aFailureLandsInFailedAndARetrySucceeds() async throws {
        let h = try Harness()
        let paired = Flag(false)
        let inbox = importer(h, paired: paired)
        let id = try inbox.spool.write(noteDraft("later"))
        try await inbox.start()
        await inbox.scan()
        let failed = try inbox.failed()
        #expect(failed.entries.map(\.id) == [id])
        #expect(
            failed.entries.first?.reason == "not_paired"
                && failed.entries.first?.source == .extension)
        let app = try await h.session()
        #expect(try await itemCount(app) == 0)

        paired.value = true
        #expect(try inbox.retry(API.InboxEntryParams(id: id)).status == "queued")
        await inbox.scan()
        #expect(try inbox.failed().entries.isEmpty)
        #expect(try await itemCount(app) == 1)
        #expect(throws: InboxCommandError.self) { try inbox.retry(API.InboxEntryParams(id: id)) }
        await h.core.stop()
    }

    /// A picture saved while Squurl was closed, whose server was too slow at the first look: that will
    /// pass, so it is tried again as for a library that is busy, and only then given up on.
    @Test func inputsThatMayWorkLaterAreTriedAgain() async throws {
        let isSlow = Flag(true)
        let web = ScriptedTransport { _, sink in
            if isSlow.value { throw FetchFailure.timedOut }
            _ = sink.append(FakeFetchTransport.png)
            return FetchExchange(status: 200, connectedAddresses: [publicAddress])
        }
        let h = try Harness(fetcher: MediaFetcher(transport: web))
        let app = try await h.session()
        let time = Mutex(Date())
        let inbox = importer(h, now: { time.withLock { $0 } })
        let draft = SpoolDraft(
            command: .itemsAdd,
            params: [
                "inputs": .array([
                    .object([
                        "kind": .string("url"), "expect": .string("media"),
                        "url": .string("https://media.squurl.test/a.png"),
                    ]), .object(["kind": .string("note"), "text": .string("beside it")]),
                ])
            ])
        let id = try inbox.spool.write(draft)
        await inbox.scan()
        #expect(names(inbox.spool, "processing") == [id])
        #expect(names(inbox.spool, "failed").isEmpty)
        #expect(try await itemCount(app) == 1)
        isSlow.value = false
        time.withLock { $0 += 61 }
        await inbox.scan()
        #expect(names(inbox.spool, "processing").isEmpty)
        #expect(names(inbox.spool, "failed").isEmpty)
        #expect(try await itemCount(app) == 2)

        // Slow for more than an hour: it says so, with the input it was.
        isSlow.value = true
        let other = try inbox.spool.write(draft)
        for _ in 0..<2 {
            await inbox.scan()
            time.withLock { $0 += 3601 }
        }
        #expect(names(inbox.spool, "failed") == [other])
        let failed = try #require(try inbox.failed(API.InboxFailedParams()).entries.first)
        #expect(failed.reason == "inputs_failed" && failed.inputs.map(\.index) == [0])
        await inbox.stop()
    }

    /// Of three inputs the second runs out of time. The others are in the library by then, and are not
    /// added again with it: not where a server sends other bytes each time, and not when the person
    /// took one away or wrote on in one meanwhile. A start in between makes no difference.
    @Test(arguments: [false, true])
    func onlyWhatRanOutOfTimeIsAddedLater(_ startsAnew: Bool) async throws {
        let isSlow = Flag(true)
        let sent = Mutex(0)
        let web = ScriptedTransport { url, sink in
            if url.path == "/slow.png", isSlow.value { throw FetchFailure.timedOut }
            let n = sent.withLock { sent in
                sent += 1
                return sent
            }
            _ = sink.append(FakeFetchTransport.png + Data("\(url.path) \(n)".utf8))
            return FetchExchange(status: 200, connectedAddresses: [publicAddress])
        }
        let h = try Harness(fetcher: MediaFetcher(transport: web))
        let app = try await h.session()
        let time = Mutex(Date())
        var inbox = importer(h, now: { time.withLock { $0 } })
        func media(_ name: String) -> API.JSONValue {
            .object([
                "kind": .string("url"), "expect": .string("media"),
                "url": .string("https://media.squurl.test/\(name).png"),
            ])
        }
        let id = try inbox.spool.write(
            SpoolDraft(
                command: .itemsAdd,
                params: [
                    "inputs": .array([
                        media("first"), media("slow"),
                        .object(["kind": .string("note"), "text": .string("beside them")]),
                    ])
                ]))
        await inbox.scan()
        #expect(names(inbox.spool, "processing") == [id])
        let rows = try await app.send("items.query", [:]).result["rows"] as? [[Any]] ?? []
        let ids = rows.compactMap { $0.first as? String }
        #expect(ids.count == 2)
        let items = try await app.send("items.get", ["ids": ids]).result["items"]
        let note = try #require(
            (items as? [[String: Any]])?.first { $0["kind"] as? String == "note" }?["id"] as? String
        )
        _ = try await app.send("items.trash", ["ids": [note]])
        _ = try await app.send("items.deleteForever", ["ids": [note]])
        #expect(try await itemCount(app) == 1)

        if startsAnew {
            await inbox.stop()
            inbox = importer(h, now: { time.withLock { $0 } })
        }
        // Still slow at the next look, then not any more.
        time.withLock { $0 += 61 }
        await inbox.scan()
        #expect(try await itemCount(app) == 1)
        isSlow.value = false
        time.withLock { $0 += 601 }
        await inbox.scan()
        #expect(names(inbox.spool, "processing").isEmpty && names(inbox.spool, "failed").isEmpty)
        #expect(try await itemCount(app) == 2)
        #expect(sent.withLock { $0 } == 2)
        await inbox.stop()
        await h.core.stop()
    }

    /// Given up on after its hour, it says which of the inputs as they were sent did not come.
    @Test func anInputGivenUpOnLaterIsNamedByItsPlace() async throws {
        let web = ScriptedTransport { _, _ in throw FetchFailure.timedOut }
        let h = try Harness(fetcher: MediaFetcher(transport: web))
        let time = Mutex(Date())
        let inbox = importer(h, now: { time.withLock { $0 } })
        let slow: API.JSONValue = .object([
            "kind": .string("url"), "expect": .string("media"),
            "url": .string("https://media.squurl.test/slow.png"),
        ])
        let id = try inbox.spool.write(
            SpoolDraft(
                command: .itemsAdd,
                params: [
                    "inputs": .array([
                        .object(["kind": .string("note"), "text": .string("one")]),
                        .object(["kind": .string("note"), "text": .string("two")]), slow,
                    ])
                ]))
        for _ in 0..<3 {
            await inbox.scan()
            time.withLock { $0 += 1801 }
        }
        #expect(names(inbox.spool, "failed") == [id])
        let failed = try #require(try inbox.failed().entries.first)
        #expect(failed.inputs.map(\.index) == [2])
        #expect(failed.message == "1 of 3 inputs failed")
        await inbox.stop()
        await h.core.stop()
    }

    @Test func failedInputsKeepTheEntryAndTheRestImports() async throws {
        let h = try Harness()
        let root = h.dir.url.appending(path: "Inbox")
        // The payload vanishes after the checks: the core reports that input as failed.
        let inbox = importer(h, root: root) { id in
            try? FileManager.default.removeItem(at: root.appending(path: "processing/\(id)/0.png"))
        }
        let id = try inbox.spool.write(imageDraft(png, note: "survivor"))
        try await inbox.start()
        await inbox.scan()
        let entry = try #require(try inbox.failed().entries.first)
        #expect(
            entry.id == id && entry.reason == "inputs_failed" && entry.inputs.map(\.index) == [0])
        #expect(entry.message == "1 of 2 inputs failed" && entry.sourceApp == "Google Chrome")
        let app = try await h.session()
        #expect(try await itemCount(app) == 1)
        // The entry is kept whole, so a retry has everything; the note de-duplicates.
        #expect(names(inbox.spool, "failed/\(id)").sorted() == ["entry.json", "failure.json"])
        await h.core.stop()
    }

    @Test func aPoisonedEntryNeverBlocksTheOnesBehindIt() async throws {
        let h = try Harness()
        let inbox = importer(h, concurrency: 1)
        try inbox.spool.prepare()
        // Oldest first: a malformed entry, then one the core refuses whole, then good ones.
        let poisoned = "00000000000000000000000001"
        let folder = inbox.spool.root.appending(path: "new/\(poisoned)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("{not json".utf8).write(to: folder.appending(path: "entry.json"))
        let refused = try inbox.spool.write(
            SpoolDraft(
                command: .itemsAdd,
                params: [
                    "inputs": .array([
                        .object(["kind": .string("url"), "url": .string("javascript:alert(1)")])
                    ])
                ]))
        var good: [String] = []
        for index in 0..<3 { good.append(try inbox.spool.write(noteDraft("good \(index)"))) }
        try await inbox.start()
        await inbox.scan()
        let failed = try inbox.failed().entries
        #expect(Set(failed.map(\.id)) == [poisoned, refused])
        #expect(failed.first { $0.id == poisoned }?.reason == "bad_entry")
        #expect(failed.first { $0.id == refused }?.reason == "INVALID")
        let app = try await h.session()
        #expect(try await itemCount(app) == 3)
        await h.core.stop()
    }

    @Test func discardDeletesExactlyTheFailedEntry() async throws {
        let h = try Harness()
        let inbox = importer(h, paired: Flag(false))
        let first = try inbox.spool.write(noteDraft("one"))
        let second = try inbox.spool.write(noteDraft("two"))
        try await inbox.start()
        await inbox.scan()
        #expect(Set(try inbox.failed().entries.map(\.id)) == [first, second])
        _ = try inbox.discard(API.InboxEntryParams(id: first))
        #expect(try inbox.failed().entries.map(\.id) == [second])
        #expect(names(inbox.spool, "failed") == [second])
        do {
            _ = try inbox.discard(API.InboxEntryParams(id: first))
            Issue.record("discarded twice")
        } catch {
            #expect(error.error.code == .notFound)
        }
        await h.core.stop()
    }

    @Test func stoppingTheCoreDuringAnImportLosesNothingAndRepeatsNothing() async throws {
        let h = try Harness()
        let root = h.dir.url.appending(path: "Inbox")
        let reached = Signal()
        let release = Signal()
        let inbox = importer(h, root: root, concurrency: 1) { _ in
            reached.fire()
            await release.wait()
        }
        var ids: [String] = []
        for index in 0..<3 { ids.append(try inbox.spool.write(noteDraft("entry \(index)"))) }
        try await inbox.start()
        await reached.wait()
        // The first entry is claimed and waiting to send; stop the core meanwhile.
        let stopping = Task { await h.core.stop() }
        while !(await isStopping(inbox)) { await Task.yield() }
        release.fire()
        await stopping.value
        #expect(names(inbox.spool, "processing") == [ids[0]])
        #expect(names(inbox.spool, "new") == [ids[1], ids[2]])
        #expect(try await itemCount(h.session()) == 0)

        // The next run imports all three, once each.
        let libraryURL = h.dir.url.appending(path: "Test.squurllibrary")
        try await h.core.store.close()
        let store = try LibraryStore.open(at: libraryURL)
        let core = Core(store: store)
        var configuration = InboxImporter.Configuration()
        configuration.watch = false
        let next = InboxImporter(
            core: core, spool: Spool(root: root, limits: limits()), configuration: configuration,
            clients: { _ in extensionClient })
        try await next.start()
        await next.scan()
        await next.scan()
        #expect(names(next.spool, "processing").isEmpty && names(next.spool, "new").isEmpty)
        let reader = try await core.openSession(
            id: store.appClientID, name: "app", kind: .app, scopes: [.read])
        #expect(try await itemCount(reader) == 3)
        await core.stop()
        try await store.close()
    }

    private func isStopping(_ inbox: InboxImporter) async -> Bool {
        // `scan()` returns at once when stopped, and stop() is waiting on the running scan.
        inbox.isStoppedForTests
    }

    @Test func entriesLeftInProcessingRunAgainOnceAtStart() async throws {
        let h = try Harness()
        let inbox = importer(h)
        let app = try await h.session()
        // Claimed, imported, then a crash before the log line: the re-run de-duplicates.
        let ran = try inbox.spool.write(noteDraft("already in"))
        #expect(try inbox.spool.claim(ran) == .claimed)
        _ = try await app.send("items.add", ["inputs": [["kind": "note", "text": "already in"]]])
        // Claimed, then a crash while it was being failed: its failure record is dropped.
        let interrupted = try inbox.spool.write(noteDraft("interrupted"))
        #expect(try inbox.spool.claim(interrupted) == .claimed)
        try Data(#"{"reason":"bad_entry"}"#.utf8).write(
            to: inbox.spool.root.appending(path: "processing/\(interrupted)/failure.json"))
        try await inbox.start()
        await inbox.scan()
        #expect(names(inbox.spool, "processing").isEmpty && names(inbox.spool, "failed").isEmpty)
        #expect(try await itemCount(app) == 2)
        await h.core.stop()
    }

    @Test func aMissingCollectionIsDroppedAndTheEntryImports() async throws {
        let h = try Harness()
        let inbox = importer(h)
        _ = try inbox.spool.write(noteDraft("orphan", collection: CollectionID.generate().rawValue))
        try await inbox.start()
        await inbox.scan()
        #expect(try inbox.failed().entries.isEmpty)
        let app = try await h.session()
        #expect(try await itemCount(app) == 1)
        await h.core.stop()
    }

    @Test func newEntriesAreNoticedWhileTheAppIsOpen() async throws {
        let h = try Harness()
        let inbox = importer(h, watch: true)
        try await inbox.start()
        let app = try await h.session()
        _ = try inbox.spool.write(noteDraft("arrives later"))
        // A ceiling, not a speed requirement: the watch fires on the rename into new/.
        let deadline = ContinuousClock.now + .seconds(120)
        while try await itemCount(app) == 0, ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(try await itemCount(app) == 1)
        await h.core.stop()
    }

    /// With nothing left to import nothing runs, also beside an entry only a newer Squurl can
    /// take. An importer that cannot watch `new/` keeps looking.
    @Test(arguments: [true, false])
    func itScansAgainOnlyWhileSomethingIsLeftOrUnseen(watched: Bool) async throws {
        let h = try Harness()
        let scans = Doings()
        let inbox = importer(
            h, watch: watched, rescan: .milliseconds(50),
            now: {
                scans.note()
                return Date()
            })
        let newer = try inbox.spool.write(noteDraft("from a newer Squurl"))
        let file = inbox.spool.root.appending(path: "new/\(newer)/entry.json")
        try String(contentsOf: file, encoding: .utf8)
            .replacingOccurrences(of: #""spool":1"#, with: #""spool":2"#)
            .write(to: file, atomically: true, encoding: .utf8)
        _ = try inbox.spool.write(noteDraft("waiting"))
        try await inbox.start()
        let app = try await h.session()
        let deadline = ContinuousClock.now + .seconds(60)
        while try await itemCount(app) == 0, ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(20))
        }
        if watched {
            #expect(try await scans.cease(for: .seconds(1)))
        } else {
            let enough = scans.count + 3
            while scans.count < enough, ContinuousClock.now < deadline {
                try await Task.sleep(for: .milliseconds(20))
            }
            #expect(scans.count >= enough)
        }
        #expect(names(inbox.spool, "new") == [newer])
        await h.core.stop()
    }

    @Test func lockedLibrariesAreRetriedAndOtherErrorsFail() {
        func outcome(_ json: String) -> InboxImporter.Outcome {
            InboxImporter.outcome(of: Data(json.utf8), .itemsAdd)
        }
        guard
            case .retry = outcome(
                #"{"status":"error","id":"x","error":{"code":"LIBRARY_LOCKED","message":"busy","retryable":true}}"#
            )
        else {
            Issue.record("not retried")
            return
        }
        guard
            case .failed(let failure) = outcome(
                #"{"status":"error","id":"x","error":{"code":"NOT_FOUND","message":"gone"}}"#)
        else {
            Issue.record("not failed")
            return
        }
        #expect(failure.reason == "NOT_FOUND")
        guard
            case .imported = outcome(
                #"{"status":"ok","id":"x","result":{"outcomes":[{"status":"duplicate","index":0,"id":"itm_01JD3V0000000000000000000A","trashed":true,"hidden":false}],"activityId":null}}"#
            )
        else {
            Issue.record("a duplicate is not a success")
            return
        }
        guard case .failed = outcome("garbage") else {
            Issue.record("garbage accepted")
            return
        }
    }

    /// Refused in the queue as it is live, and its entry stays where the Inbox shows it.
    @Test func aCollectionSavedAsAFileFailsAndTheRestImports() async throws {
        let h = try Harness()
        let inbox = importer(h)
        let id = try inbox.spool.write(imageDraft(Pictures.collectionFile, note: "survivor"))
        try await inbox.start()
        await inbox.scan()
        let entry = try #require(try inbox.failed().entries.first)
        #expect(entry.id == id && entry.inputs.map(\.index) == [0])
        #expect(entry.inputs.first?.error.details?["reason"] == .string("collection_file"))
        #expect(try await itemCount(try await h.session()) == 1)
        await h.core.stop()
    }

    /// By path, as the app and the command line add: by the ending, also of what a link leads to,
    /// by the bytes, and nothing is said of a file the caller may not read.
    @Test func aCollectionSavedAsAFileIsRefusedByPath() async throws {
        let h = try Harness()
        let inside = h.dir.url.appending(path: "inside")
        try FileManager.default.createDirectory(at: inside, withIntermediateDirectories: true)
        func put(_ name: String, _ bytes: Data) throws -> String {
            let file = inside.appending(path: name)
            try bytes.write(to: file)
            return file.path
        }
        let named = try put("Smart ring.Squurl", Data("anything".utf8))
        let asPicture = try put("ring.png", Pictures.collectionFile)
        let zip = try put("Fonts.zip", Data([0x50, 0x4B, 3, 4]) + Data(count: 100))
        let link = inside.appending(path: "ring").path
        try FileManager.default.createSymbolicLink(atPath: link, withDestinationPath: named)
        let outside = h.dir.url.appending(path: "outside.squurl")
        try Pictures.collectionFile.write(to: outside)
        let session = try await h.core.openSession(
            id: .generate(), name: "terminal", kind: .cli, scopes: [.read, .add],
            options: SessionOptions(fileRoots: [inside]))
        let paths = [named, asPicture, link, outside.path, zip]
        let reply = try await session.send(
            "items.add", ["inputs": paths.map { ["kind": "file", "path": $0] }])
        let errors = (reply.result["outcomes"] as? [[String: Any]] ?? []).map {
            $0["error"] as? [String: Any]
        }
        let reasons = errors.map { ($0?["details"] as? [String: Any])?["reason"] as? String }
        let refused = "collection_file"
        #expect(reasons == [refused, refused, refused, nil, nil])
        #expect(
            errors.map { $0?["code"] as? String }
                == ["INVALID", "INVALID", "INVALID", "SCOPE_DENIED", nil])
        #expect(try await itemCount(try await h.session()) == 1)
        await h.core.stop()
    }

    @Test func fileRootsBindEvenAppKindSessions() async throws {
        let h = try Harness()
        let inside = h.dir.url.appending(path: "watched")
        try FileManager.default.createDirectory(at: inside, withIntermediateDirectories: true)
        let outside = h.dir.url.appending(path: "outside.png")
        try png.write(to: outside)
        try png.write(to: inside.appending(path: "in.png"))
        let session = try await h.core.openSession(
            id: .generate(), name: "watch-1", kind: .app, scopes: [.add],
            options: SessionOptions(allowedCommands: ["items.add"], fileRoots: [inside]))
        let reply = try await session.send(
            "items.add",
            [
                "inputs": [
                    ["kind": "file", "path": outside.path],
                    ["kind": "file", "path": inside.appending(path: "in.png").path],
                ]
            ])
        let outcomes = reply.result["outcomes"] as? [[String: Any]] ?? []
        #expect(outcomes.first?["status"] as? String == "failed")
        #expect((outcomes.first?["error"] as? [String: Any])?["code"] as? String == "SCOPE_DENIED")
        #expect(outcomes.last?["status"] as? String == "added")
        await h.core.stop()
    }
}

extension InboxImporterTests {
    /// The rule: a save that waited in the queue ends as the item a relayed save would be.
    @Test func aQueuedSaveIsTheItemARelayedSaveWould() async throws {
        let h = try Harness()
        let inbox = importer(h)
        func inputs(_ last: UInt8) -> [[String: Any]] {
            let bytes = (png.dropLast() + [last]).base64EncodedString()
            return [
                [
                    "kind": "data", "mime": "image/png", "base64": bytes, "fileName": "moss.png",
                    "title": "Moss", "note": "close up", "sourceUrl": "https://example.com/m",
                    "sourceTitle": "Moss page", "author": "Ada",
                    "capturedAt": "2026-11-01T10:00:00.000Z",
                ],
                [
                    "kind": "data", "mime": "image/png", "fileName": "x.png",
                    "base64": (png.dropLast(2) + [9, last]).base64EncodedString(),
                ],
                [
                    "kind": "url", "url": "https://example.com/l\(last)", "title": "Link",
                    "note": "n",
                ],
                ["kind": "note", "text": "a thought \(last)", "title": "T"],
            ]
        }
        let app = try await h.session()
        let made = try await app.send("collections.create", ["name": "Moss"])
        let collection = try #require(
            (made.result["collection"] as? [String: Any])?["id"] as? String)
        let params: (UInt8) -> [String: Any] = {
            ["inputs": inputs($0), "tags": ["a", "b"], "collectionId": collection]
        }
        // Relayed: as the extension client, at once.
        let relay = try await h.core.openSession(
            id: extensionClient.id, name: extensionClient.name, kind: .extension,
            scopes: extensionClient.scopes)
        let relayed = try await relay.send("items.add", params(1))
        // Queued: through the writer's own conversion, then imported.
        let data = try JSONSerialization.data(withJSONObject: params(2))
        let json = try JSONDecoder().decode(API.JSONValue.self, from: data)
        _ = try inbox.spool.write(
            try SpoolDraft(request: "items.add", params: json, sourceApp: "Google Chrome"))
        try await inbox.start()
        await inbox.scan()
        #expect(names(inbox.spool, "failed").isEmpty)

        func items(_ reply: Reply?) async throws -> [[String: Any]] {
            let rows = try await app.send("items.query", [:]).result["rows"] as? [[Any]] ?? []
            let got = try await app.send(
                "items.get", ["ids": rows.compactMap { $0.first as? String }])
            return got.result["items"] as? [[String: Any]] ?? []
        }
        let all = try await items(nil)
        let relayedIds = (relayed.result["outcomes"] as? [[String: Any]] ?? [])
            .compactMap { $0["id"] as? String }
        try #require(
            relayedIds.count == 4 && all.count == 8,
            "\(all.map { "\($0["kind"] ?? "") \($0["title"] ?? "") \($0["fileName"] ?? "")" })")
        let drop: Set = [
            "id", "createdAt", "updatedAt", "capturedAt", "addedAt", "hash", "contentHash",
            "file", "path", "rev", "tags",
        ]
        func view(_ item: [String: Any]) -> [String: String] {
            item.filter { !drop.contains($0.key) }.mapValues {
                // Links and notes de-duplicate, so the two sides differ by one digit.
                "\($0)".replacingOccurrences(of: "l2", with: "l1")
                    .replacingOccurrences(of: "thought 2", with: "thought 1")
            }
        }
        func key(_ item: [String: Any]) -> String {
            "\(item["kind"] ?? "") \(item["title"] ?? "") \(item["fileName"] ?? "")"
        }
        let mine = all.filter { relayedIds.contains($0["id"] as? String ?? "") }
        let queued = all.filter { !relayedIds.contains($0["id"] as? String ?? "") }
        for (a, b) in zip(
            mine.sorted {
                key($0) < key($1)
            },
            queued.sorted {
                key($0) < key($1)
            })
        {
            #expect(view(a) == view(b))
            // Tags and collections, which the view leaves out (their order is not fixed).
            func tags(_ item: [String: Any]) -> [String] {
                ((item["tags"] as? [[String: Any]]) ?? []).compactMap { $0["name"] as? String }
                    .sorted()
            }
            #expect(tags(a) == ["a", "b"] && tags(b) == tags(a))
            #expect(a["collectionIds"] as? [String] == [collection])
            #expect(b["collectionIds"] as? [String] == [collection])
        }
        #expect(queued.contains { $0["fileName"] as? String == "moss.png" })
        // A time the browser gave is kept on both sides (the rest default to their own times).
        #expect(
            all.filter { $0["title"] as? String == "Moss" }.map { $0["capturedAt"] as? String }
                == ["2026-11-01T10:00:00.000Z", "2026-11-01T10:00:00.000Z"])
        await h.core.stop()
    }
}

extension InboxImporterTests {
    /// The queue takes payloads larger than a `data` input may carry: one at the `data` limit
    /// keeps its name, one past it still imports (as a `file` input, named after the payload).
    @Test func payloadsAtAndPastTheDataLimitBothImport() async throws {
        let h = try Harness()
        let inbox = importer(h)
        func draft(_ size: Int, _ fill: UInt8) -> SpoolDraft {
            SpoolDraft(
                command: .itemsAdd,
                params: [
                    "inputs": .array([
                        .object([
                            "kind": .string("spoolFile"), "file": .string("0.png"),
                            "mime": .string("image/png"), "fileName": .string("big.png"),
                        ])
                    ])
                ],
                payloads: ["0.png": png + Data(repeating: fill, count: size - png.count)],
                sourceApp: "Google Chrome")
        }
        _ = try inbox.spool.write(draft(SpoolLimits.dataInputBytes, 1))
        _ = try inbox.spool.write(draft(SpoolLimits.dataInputBytes + 1, 2))
        try await inbox.start()
        await inbox.scan()
        #expect(names(inbox.spool, "failed").isEmpty && names(inbox.spool, "processing").isEmpty)
        let app = try await h.session()
        let rows = try await app.send("items.query", [:]).result["rows"] as? [[Any]] ?? []
        let got = try await app.send("items.get", ["ids": rows.compactMap { $0.first as? String }])
        let items = got.result["items"] as? [[String: Any]] ?? []
        #expect(
            items.compactMap { $0["fileName"] as? String }.sorted() == ["0.png", "big.png"],
            "\(items.map { "\($0["fileName"] ?? "-") \($0["byteSize"] ?? "-")" })")
        await h.core.stop()
    }
}

extension InboxImporterTests {
    /// The watch follows `new/` when it is removed and made again: arrivals are still noticed
    /// at once, not at the next rescan (an hour here).
    @Test func theWatchSurvivesNewBeingRemovedAndRecreated() async throws {
        let h = try Harness()
        let inbox = importer(h, watch: true)
        try await inbox.start()
        let app = try await h.session()
        let new = inbox.spool.root.appending(path: "new")
        try FileManager.default.removeItem(at: new)
        // The removal wakes a scan, which makes the folder again.
        var deadline = ContinuousClock.now + .seconds(60)
        while !FileManager.default.fileExists(atPath: new.path), ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(20))
        }
        // Let that scan finish, so only the watch can notice what comes next.
        try await Task.sleep(for: .milliseconds(500))
        _ = try inbox.spool.write(noteDraft("after the folder came back"))
        deadline = ContinuousClock.now + .seconds(60)
        while try await itemCount(app) == 0, ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(try await itemCount(app) == 1)
        await h.core.stop()
    }

    // MARK: Exactly once across a quit

    /// Where the app can stop while an entry is imported. Each stop is reached by the real
    /// importer (a claim, or a file-system call that fails at that point), so the spool is
    /// left exactly as the code leaves it; then a fresh importer starts on the same folders.
    private enum Stop: CaseIterable {
        /// Claimed into `processing/`, command not sent.
        case afterClaim
        /// Command done, `imported.log` cannot be written: the entry stays in `processing/`.
        case afterCommand
        /// `imported.log` written, `processing/<id>` cannot be moved aside to be deleted.
        case afterLog
        /// `imported.log` written, `processing/<id>` moved aside as `.trash-…`, one file in it
        /// refusing to go: the delete stops half way.
        case duringDelete
    }

    /// Clears the immutable flag on everything under `url` (so a test's folder can go).
    private func thaw(_ url: URL) {
        _ = chflags(url.path, 0)
        let all = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil)
        while let inner = all?.nextObject() as? URL { _ = chflags(inner.path, 0) }
    }

    private func importsOnceAcrossAQuit(at stop: Stop) async throws {
        let h = try Harness()
        let files = FileManager.default
        let processing = h.dir.url.appending(path: "Inbox/processing")
        let log = h.dir.url.appending(path: "Inbox/imported.log")
        defer { thaw(processing) }
        let hook: (@Sendable (String) async -> Void)? =
            switch stop {
            case .afterClaim, .afterCommand: nil
            // The entry's folder cannot be moved (nor its mode changed); the log can be written.
            case .afterLog:
                { id in
                    _ = chflags(processing.appending(path: id).path, UInt32(UF_IMMUTABLE))
                }
            // The folder still moves aside; its entry.json then cannot be unlinked.
            case .duringDelete:
                { id in
                    _ = chflags(
                        processing.appending(path: "\(id)/entry.json").path, UInt32(UF_IMMUTABLE))
                }
            }
        let first = importer(h, beforeCommand: hook)
        let id = try first.spool.write(imageDraft(png, note: "once \(stop)"))
        let app = try await h.session()
        let logged = {
            (try? String(contentsOf: log, encoding: .utf8))?.split(separator: "\n") ?? []
        }

        if stop == .afterClaim {
            #expect(try first.spool.claim(id) == .claimed)
        } else {
            // A folder where the log should be: the importer cannot open it to append.
            if stop == .afterCommand {
                try files.createDirectory(at: log, withIntermediateDirectories: false)
            }
            try await first.start()
            await first.scan()
            // One that is not in the log is still there however often it is looked at.
            if stop == .afterCommand { await first.scan() }
            await first.stop()
            if stop == .afterCommand { try files.removeItem(at: log) }
        }
        // What the first run left: checked, not assumed.
        let left = (try? files.contentsOfDirectory(atPath: processing.path)) ?? []
        switch stop {
        case .afterClaim:
            #expect(left == [id])
            #expect(logged().isEmpty)
            #expect(try await itemCount(app) == 0)
        case .afterCommand:
            #expect(left == [id])
            #expect(logged().isEmpty)
            #expect(try await itemCount(app) == 2)
        case .afterLog:
            #expect(left == [id])
            #expect(logged() == [Substring(id)])
            #expect(try await itemCount(app) == 2)
        case .duringDelete:
            #expect(left.count == 1 && left[0].hasPrefix(".trash-"))
            #expect(logged() == [Substring(id)])
            #expect(try await itemCount(app) == 2)
        }
        // The crash: whatever stopped the first importer is gone at the next launch.
        thaw(processing)

        // The next launch, on the same folders.
        let sent = Mutex(0)
        let next = importer(h, beforeCommand: { _ in sent.withLock { $0 += 1 } })
        try await next.start()
        await next.scan()
        await next.scan()
        // Sent again only if the log does not show it imported (the core then finds the
        // items it already has); never sent again once logged.
        let resend = stop == .afterClaim || stop == .afterCommand ? 1 : 0
        #expect(sent.withLock { $0 } == resend, "the command is sent again only when unlogged")
        #expect(try await itemCount(app) == 2, "the entry's items exist once")
        #expect(
            ((try? files.contentsOfDirectory(atPath: processing.path)) ?? ["?"]).isEmpty,
            "nothing stays claimed or half deleted")
        #expect(names(next.spool, "new").isEmpty && names(next.spool, "failed").isEmpty)
        #expect(logged() == [Substring(id)], "the id is logged once")
        await next.stop()
        await h.core.stop()
    }

    @Test func aQuitAfterTheClaimImportsTheEntryOnce() async throws {
        try await importsOnceAcrossAQuit(at: .afterClaim)
    }

    @Test func aQuitAfterTheCommandBeforeTheLogImportsTheEntryOnce() async throws {
        try await importsOnceAcrossAQuit(at: .afterCommand)
    }

    @Test func aQuitAfterTheLogBeforeTheDeleteImportsTheEntryOnce() async throws {
        try await importsOnceAcrossAQuit(at: .afterLog)
    }

    @Test func aQuitDuringTheDeleteImportsTheEntryOnce() async throws {
        try await importsOnceAcrossAQuit(at: .duringDelete)
    }
}
