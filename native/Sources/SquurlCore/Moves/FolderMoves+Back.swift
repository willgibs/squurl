import Foundation
import SquurlModels
import SquurlStore

/// Taking a move back (`history.undo` of its batch). A small one is undone in one piece, as any batch
/// is. A large one is looked through and then goes an activity at a time, so that no other change
/// waits long; its note in the library says so from the first on, and it always comes to its end.
extension FolderMoves {
    /// Takes back what a batch brought in, in parts; nil when it is to be undone in one piece, which
    /// goes for a batch without a move too. Asked again while it runs, it answers with the same end:
    /// a client that gave up waiting starts no second one. It goes on when the client goes away.
    func takeBack(
        _ batch: BatchID, _ context: MutationContext, force: Bool,
        allows: @escaping @Sendable (_ command: String) throws -> Void
    ) async throws -> [UndoStep]? {
        try await load()
        if let running = goingBack[batch] {
            try allows(LibraryStore.moveCommand)
            return try await running.value
        }
        // Before anything is waited for, so that a second call finds it.
        let task = Task(priority: .userInitiated) {
            defer { goingBack[batch] = nil }
            return try await self.takeBackNow(batch, context, force: force, allows: allows)
        }
        goingBack[batch] = task
        return try await task.value
    }

    private func takeBackNow(
        _ batch: BatchID, _ context: MutationContext, force: Bool,
        allows: @escaping @Sendable (_ command: String) throws -> Void
    ) async throws -> [UndoStep]? {
        let coming = kept.first { $0.move.batchId == batch && $0.move.state == .moving }?.move.id
        if let id = coming {
            // It goes on coming in when the undo is refused.
            if try await store.movedSize(of: batch, upTo: 0) != nil {
                _ = try await store.lookThroughMove(batch, force: force, allows: allows)
            }
            _ = try? await stop(id)
        }
        let known = try await store.moveNotes().first { $0.batch == batch }
        // One that could not go on for a full disk, say: it was looked through then, however little
        // of it is left.
        if let known, known.state == .goingBack {
            try allows(LibraryStore.moveCommand)
            return try await goBack(known)
        }
        let most = API.Limits.moveWholeMax
        guard let size = try await store.movedSize(of: batch, upTo: most) else {
            guard coming != nil else { return nil }
            wentWhole(batch, items: 0)
            return []
        }
        guard size.touched > most else { return nil }
        lookedThrough.insert(batch)
        defer { lookedThrough.remove(batch) }

        let look = try await store.lookThroughMove(batch, force: force, allows: allows)
        var note = known ?? Self.note(without: batch, context)
        note.state = .goingBack
        note.back = .init(context, force: force, total: look.items)
        let begun = try await store.beginTakingBack(note, look)
        return try await goBack(begun.note, begun.steps, look.parts)
    }

    /// A move whose note was lost: what it was called is not known.
    private static func note(without batch: BatchID, _ context: MutationContext) -> MoveNote {
        let none = API.MoveProgress(total: 0, done: 0, added: 0, there: 0, failed: 0)
        let move = API.Move(
            id: .generate(), state: .ended, names: ["Folder"], given: 1,
            found: API.MoveFound(images: 0, videos: 0, pdfs: 0, folders: 0, bytes: 0),
            leftOut: API.MoveLeftOut(
                other: 0, cloud: 0, cloudFolders: 0, links: 0, packages: 0, unreadable: 0),
            progress: none, batchId: batch)
        return MoveNote(
            id: move.id.rawValue, batch: batch, client: context.client,
            clientKind: context.clientKind?.rawValue, clientName: context.clientName, paths: [],
            into: nil, startedAt: 0, move: encoded(move) ?? "")
    }

    /// After a start: the rest of a move that was being taken back when Squurl ended.
    func goOnTakingBack(_ note: MoveNote) {
        goingBack[note.batch] = Task(priority: .utility) {
            defer { goingBack[note.batch] = nil }
            return try await self.goBack(note)
        }
        show(note)
    }

    /// Before another move starts: one whose taking back could not go on, for a full disk say. The
    /// other would find there what is still to go, and lose it at the next start.
    func goOnWithWhatFailed() async throws {
        for note in try await store.moveNotes()
        where note.state == .goingBack && goingBack[note.batch] == nil { goOnTakingBack(note) }
    }

    /// Whether a move comes in, goes back, or is looked through for that.
    var isBusy: Bool {
        !lookedThrough.isEmpty
            || kept.contains {
                [.moving, .takingBack].contains($0.move.state) || goingBack[$0.move.batchId] != nil
            }
    }

    /// `parts`: those it takes back, when they are known.
    private func goBack(
        _ note: MoveNote, _ before: [UndoStep] = [], _ parts: [ActivityID]? = nil
    ) async throws -> [UndoStep] {
        var note = note
        var steps = before
        show(note)
        let id = API.MoveID(unchecked: note.id)
        do {
            var known = parts
            if known == nil { known = try await store.partsLeft(of: note.batch) }
            let parts = known ?? []
            if parts.isEmpty { try await store.forgetMove(note.id) }
            for (at, part) in parts.enumerated() {
                if let hook = atPart.withLock({ $0 }) { try await hook(at) }
                if isClosing {
                    throw Self.refused(
                        "taking_back",
                        "Squurl is closing; it takes the rest of the move back when it opens again")
                }
                let isLast = at == parts.count - 1
                var done: (step: UndoStep?, note: MoveNote)
                do {
                    done = try await store.takeBack(part, of: note, isLast: isLast)
                } catch let error as StoreError {
                    // Nothing it knows of; the move comes to its end all the same.
                    core.withLock { $0?.core }?.log(
                        "a part of a move stays: \(Self.words(error))")
                    done = try await store.takeBack(part, of: note, isLast: isLast, leaving: true)
                }
                note = done.note
                if let step = done.step { steps.append(step) }
                show(note, atOnce: false)
                core.withLock { $0?.core }?.announcer.requestFinished(nil)
            }
            if var back = note.back {
                back.done = back.total
                note.back = back
            }
            end(id, note, .takenBack)
            giveBack()
            return steps
        } catch {
            // The note stays, and the next start goes on.
            if !isClosing { end(id, note, .failed) }
            throw error
        }
    }

    /// Shows a move as its note has it: on its way back.
    private func show(_ note: MoveNote, atOnce: Bool = true) {
        let id = API.MoveID(unchecked: note.id)
        if index(id) == nil, let move = Self.move(of: note) {
            kept.insert(Kept(move: move, paths: []), at: 0)
        }
        guard let at = index(id) else { return }
        kept[at].move.state = .takingBack
        kept[at].move.end = nil
        kept[at].move.endedAt = nil
        kept[at].move.back = note.back.map(Self.back)
        kept[at].note = nil
        tell(id, atOnce: atOnce)
    }

    private func end(_ id: API.MoveID, _ note: MoveNote, _ end: API.MoveEnd) {
        guard let at = index(id) else { return }
        kept[at].move.back = note.back.map(Self.back)
        Self.finish(&kept[at].move, end)
        tell(id)
    }

    private static func back(_ back: MoveNote.Back) -> API.MoveBack {
        API.MoveBack(total: back.total, done: min(back.done, back.total), stayed: back.stayed)
    }

    /// The room its files took, once nobody waits.
    private func giveBack() {
        Task(priority: .utility) { [store] in _ = try? await store.giveBackUndoneMoves() }
    }

    // MARK: Undone in one piece

    /// A batch was undone in one piece, and brought `items`: the move that did, if it is listed, says
    /// that they went.
    func wentWhole(_ batch: BatchID, items: Int) {
        guard let at = kept.firstIndex(where: { $0.move.batchId == batch }),
            [.ended, .cutShort].contains(kept[at].move.state)
        else { return }
        kept[at].move.back = API.MoveBack(total: items, done: items, stayed: 0)
        kept[at].note = nil
        Self.finish(&kept[at].move, .takenBack)
        tell(kept[at].move.id)
    }

    /// What an undo had taken back is there again: the move that says it went is put away.
    func cameAgain(_ batches: [BatchID]) {
        for one in kept where batches.contains(one.move.batchId) && one.move.end == .takenBack {
            putAway(one.move.id)
        }
    }
}
