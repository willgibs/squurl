import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization

/// A collection file to look around in before any of it is added: a library of its own, beside what
/// came out of the file and gone as soon as that is. The app reads it through the Core API as it reads the
/// person's library, and can change nothing in it. Its pictures are made by the same ingest as all others.
/// Nothing reads them for words, copies this library or watches it.
///
/// The person's library learns nothing of it: what they add comes from the file (`FolderMoves.add`).
public final class OpenedCollection: Sendable {
    /// All that may be asked of it. `items.media` is not among them: it answers with paths.
    static let commands: Set<String> = [
        API.Commands.LibraryInfo.info.name, API.Commands.ItemsQuery.info.name,
        API.Commands.ItemsGet.info.name, API.Commands.ItemsPages.info.name,
        API.Commands.CollectionsList.info.name, API.Commands.TagsList.info.name,
    ]
    static let library = "looks.squurllibrary"

    public let id: API.MoveID
    /// It reads, and no more.
    let session: Session
    private let core: Core
    private let isClosed = Mutex(false)
    private let filling = Mutex<Task<Void, Never>?>(nil)

    public var store: LibraryStore { core.store }
    public var pages: PageArtist { core.pages }

    private init(_ id: API.MoveID, _ core: Core, _ session: Session) {
        (self.id, self.core, self.session) = (id, core, session)
    }

    /// Makes the library in `folder` and returns once what stands at the top is in it; the rest follows.
    static func make(
        _ id: API.MoveID, _ contents: CollectionFileReader.Contents, in folder: URL,
        pictures: IngestConfiguration, log: @escaping @Sendable (String) -> Void
    ) async throws -> OpenedCollection {
        let store = try await FolderMoves.offPool {
            Result { try LibraryStore.create(at: folder.appending(path: library), name: "Opened") }
        }.get()
        var pictures = pictures
        let pause = pictures.pauseReason
        // Somebody waits for them, so they are made while the Mac saves power too, and not while it is hot.
        pictures.pauseReason = { pause().flatMap { $0 == .lowPower ? nil : $0 } }
        let core = Core(store: store, ingest: pictures, log: log)
        do {
            try await core.startPictures()
            let session = try await core.openSession(
                id: store.appClientID, name: "Squurl", kind: .app, scopes: [.read],
                options: SessionOptions(allowedCommands: commands))
            let opened = OpenedCollection(id, core, session)
            var note = MoveNote(
                id: id.rawValue, batch: .generate(), client: store.appClientID,
                clientKind: API.ClientKind.app.rawValue, clientName: "Squurl", paths: [], into: nil,
                startedAt: Int64(Date().timeIntervalSince1970 * 1000), move: "")
            note.sent = MoveNote.Sent(
                digest: contents.digest, name: contents.record.collection.name)
            let first = try await opened.fill(contents, from: 0, rank: 0, after: 0, note)
            if first.next < contents.record.items.count {
                let task = Task(priority: .userInitiated) {
                    await opened.fillOn(contents, first)
                }
                opened.filling.withLock { $0 = task }
            }
            return opened
        } catch {
            await core.stop()
            try? await store.close()
            throw error
        }
    }

    /// How far the library is filled.
    private struct Filled: Sendable {
        var next: Int
        var rank: Int
        var added: Int
        var note: MoveNote
    }

    private func fillOn(_ contents: CollectionFileReader.Contents, _ first: Filled) async {
        var so = first
        while so.next < contents.record.items.count, !isClosed.withLock({ $0 }) {
            do {
                so = try await fill(
                    contents, from: so.next, rank: so.rank, after: so.added, so.note)
            } catch {
                // What is in it can be looked at. All of the file can be added.
                return core.log("filling an opened collection failed: \(FolderMoves.words(error))")
            }
        }
    }

    /// Puts in one group as adding it does, each picture in the color its sender saw it in.
    private func fill(
        _ contents: CollectionFileReader.Contents, from start: Int, rank: Int, after: Int,
        _ note: MoveNote
    ) async throws -> Filled {
        let group = FolderMoves.group(contents, from: start)
        var files: [MovedFile] = []
        for at in group {
            var file = await FolderMoves.file(at, of: contents, note, isNested: false, core.ingest)
            file.standIn = contents.record.items[at].ground
            files.append(file)
        }
        let isClosed = { @Sendable [weak self] in self?.isClosed.withLock { $0 } ?? true }
        let result = try await store.bringIn(
            files, of: note, measure: core.ingest.measureAhead(makers: false), isStopped: isClosed,
            noted: { note, _ in note })
        if result.outcomes.contains(.noRoom) {
            throw FolderMoves.refused(
                "no_room", "the disk has not enough room to look around in the file")
        }
        let added = result.outcomes.compactMap { if case .added(let id) = $0 { id } else { nil } }
        await core.queueIngest(added, behind: rank, after: after)
        core.announcer.requestFinished(nil)
        return Filled(
            next: group.upperBound, rank: rank + 1, added: after + added.count, note: result.note)
    }

    /// Ends all work in it and closes its library, whose folder can go then.
    func close() async {
        let first = isClosed.withLock { done in
            defer { done = true }
            return !done
        }
        guard first else { return }
        await filling.withLock { $0 }?.value
        session.close()
        await core.stop()
        do { try await store.close() } catch {
            core.log("closing an opened collection failed: \(FolderMoves.words(error))")
        }
    }
}

// MARK: Asking for it

extension FolderMoves {
    /// What there is to look around in of a file whose originals are out; made as it is first asked for.
    func opened(_ id: API.MoveID) async throws -> OpenedCollection {
        if let made = looks[id] { return try await made.value }
        guard let at = index(id), let contents = kept[at].opened, kept[at].move.state == .ready,
            !isClosing, let core = core.withLock({ $0?.core })
        else { throw CoreError.notFound("opened collection", id.rawValue) }
        let (folder, pictures, log) = (folder(id), core.pictureMaking, core.log)
        let making = Task(priority: .userInitiated) {
            let opened = try await OpenedCollection.make(
                id, contents, in: folder, pictures: pictures, log: log)
            core.passOn(opened)
            return opened
        }
        looks[id] = making
        do { return try await making.value } catch {
            log("opening a collection to look around in failed: \(Self.words(error))")
            if index(id) != nil { looks[id] = nil }
            throw error
        }
    }

    /// The one that is looked around in, if any.
    func openedNow() async -> [OpenedCollection] {
        var all: [OpenedCollection] = []
        for one in looks.values { if let one = try? await one.value { all.append(one) } }
        return all
    }
}

extension Core {
    /// Starts what makes the pictures, and nothing else that a person's library needs.
    func startPictures() async throws { try await ingest.start() }

    /// Passes on what happens in a collection that is looked around in.
    func passOn(_ opened: OpenedCollection) {
        let (id, session) = (opened.id.rawValue, opened.session)
        Task { [weak self] in
            for await event in session.events {
                guard let self else { return }
                if session.takeDroppedEvents() { openedEvents.noteLoss() }
                openedEvents.send((id: id, event: event))
            }
        }
    }

    /// The media of an item in one of them come from its own library.
    public func openedCollection(holding id: ItemID) async -> OpenedCollection? {
        for one in await moves.openedNow() where await one.holds(id) { return one }
        return nil
    }
}

extension OpenedCollection {
    func holds(_ id: ItemID) async -> Bool { (try? await store.ingestTarget(id)) != nil }
}

extension Session {
    /// Answers a request about a collection that is looked around in, as `handle` does for the library.
    /// For the app alone: no client is told that there is such a thing.
    public func handleOpened(_ id: String, _ request: Data) async -> Data {
        guard caller.kind == .app else {
            return Self.encode(
                id: JSONGuard.topLevelID(request),
                CoreError.scopeDenied("only the app looks around in one", reason: "app_only").error)
        }
        do {
            let opened = try await core.moves.opened(API.MoveID(unchecked: id))
            return await opened.session.handle(request)
        } catch {
            return Self.encode(
                id: JSONGuard.topLevelID(request), core.apiError(error, command: "opened"))
        }
    }

    /// What happens in them, each event with the id of its file. For the app alone, as above.
    public func listenToOpened() -> EventHub<(id: String, event: Data)>.Listener {
        core.openedEvents.listen()
    }
}
