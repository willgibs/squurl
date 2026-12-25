import Foundation
import SquurlModels
import Testing

@testable import SquurlStore

/// Squurl ends while folders come in. What is in the library is whole, and the move's note counts
/// just that: each end is a child process that stops itself with a signal nothing can catch.
@Suite struct EndedMoveTests {
    private static let clock = Date(timeIntervalSince1970: 1_794_000_000)

    private static func folder(_ name: String, of process: pid_t) -> URL {
        FileManager.default.temporaryDirectory.appending(
            path: "squurl-ended-move-\(process)-\(name)", directoryHint: .isDirectory)
    }

    /// Brings in two groups of two files and ends at `step` of the second.
    private static func end(at step: AddStep, _ name: String) async throws {
        let folder = try real(folder(name, of: getppid()))
        let store = try LibraryStore.open(
            at: folder.appending(path: "Test.squurllibrary"), options: TestClock(clock).options)
        var note = MoveNote(
            id: "mov_1", batch: .generate(), client: store.appClientID, clientKind: "app",
            clientName: "Squurl", paths: [folder.path], into: nil, startedAt: clock.millis,
            move: "0")
        try await store.keep(note)
        let given = folder.appending(path: "Given", directoryHint: .isDirectory)
        for group in 0..<2 {
            if group == 1 {
                store.atAddStep.withLock {
                    $0 = { reached in
                        guard reached == step else { return }
                        kill(getpid(), SIGKILL)
                        while true { pause() }
                    }
                }
            }
            let files = (0..<2).map { n in
                MovedFile(
                    url: given.appending(path: "\(group)\(n).png"), date: nil,
                    addedAt: clock,
                    places: [MovePlace(steps: [.init(name: "Group \(group)", rank: group)])])
            }
            note = try await store.bringIn(
                files, of: note,
                noted: { note, _ in
                    var note = note
                    note.move = "\(group + 1)"
                    return note
                }
            ).note
        }
    }

    /// Files that were found are at paths without a link, as those of a folder a person gives are.
    private static func real(_ url: URL) throws -> URL {
        URL(fileURLWithPath: try #require(LibraryStore.realPath(url.path)), isDirectory: true)
    }

    private static func begin(_ name: String) async throws -> URL {
        let folder = folder(name, of: getpid())
        try? FileManager.default.removeItem(at: folder)
        let given = folder.appending(path: "Given", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: given, withIntermediateDirectories: true)
        for name in ["00", "01", "10", "11"] {
            try Data("picture \(name)".utf8).write(to: given.appending(path: "\(name).png"))
        }
        let store = try LibraryStore.create(
            at: folder.appending(path: "Test.squurllibrary"), name: "Test",
            options: TestClock(clock).options)
        try await store.close()
        return folder
    }

    /// The groups that are in, as the items, the collections, the files and the note have them.
    private static func check(_ folder: URL, groups: Int) async throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let library = folder.appending(path: "Test.squurllibrary")
        let store = try LibraryStore.open(at: library, options: TestClock(clock).options)
        await store.removeUnfinishedAdds()
        #expect(try await store.counts().library == groups * 2)
        #expect(
            try await store.collections().map(\.itemCount) == Array(repeating: 2, count: groups))
        #expect(try await store.moveNotes().map(\.move) == ["\(groups)"])
        let files = try FileManager.default.subpathsOfDirectory(
            atPath: library.appending(path: "originals").path)
        #expect(files.filter { $0.hasSuffix(".png") }.count == groups * 2)
        try await store.close()
    }

    // MARK: Taken back

    /// Brings two groups in, takes the first of them back, and ends at `step` of the other.
    private static func endTakingBack(at step: AddStep, _ name: String) async throws {
        let folder = try real(folder(name, of: getppid()))
        let store = try LibraryStore.open(
            at: folder.appending(path: "Test.squurllibrary"), options: TestClock(clock).options)
        var note = MoveNote(
            id: "mov_1", batch: .generate(), client: store.appClientID, clientKind: "app",
            clientName: "Squurl", paths: [], into: nil, startedAt: clock.millis, move: "")
        for group in 0..<2 {
            let files = (0..<2).map { n in
                MovedFile(
                    url: folder.appending(path: "Given/\(group)\(n).png"), date: nil,
                    addedAt: clock,
                    places: [MovePlace(steps: [.init(name: "Group \(group)", rank: group)])])
            }
            note = try await store.bringIn(files, of: note, noted: { note, _ in note }).note
        }
        let look = try await store.lookThroughMove(note.batch, force: false)
        note.state = .goingBack
        note.back = .init(
            MutationContext(client: store.appClientID), force: false, total: look.items)
        note = try await store.beginTakingBack(note, look).note
        for (at, part) in look.parts.enumerated() {
            if at == 1 {
                store.atAddStep.withLock {
                    $0 = { reached in
                        guard reached == step else { return }
                        kill(getpid(), SIGKILL)
                        while true { pause() }
                    }
                }
            }
            note = try await store.takeBack(part, of: note, isLast: at == 1).note
        }
        // After the commit of the last one.
        kill(getpid(), SIGKILL)
        while true { pause() }
    }

    @Test func endedInAPartOfTheWayBack() async throws {
        let folder = try await Self.begin("back")
        defer { try? FileManager.default.removeItem(at: folder) }
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.endTakingBack(at: .inserted, "back")
        }
        let store = try LibraryStore.open(
            at: folder.appending(path: "Test.squurllibrary"), options: TestClock(Self.clock).options
        )
        #expect(try await store.counts().library == 2)
        #expect(try await store.collections().map(\.name) == ["Group 0"])
        let note = try #require(try await store.moveNotes().first)
        #expect(note.state == .goingBack)
        #expect(note.back?.done == 2, "the count is that of what is gone")
        let left = try await store.partsLeft(of: note.batch)
        #expect(left.count == 1)
        for part in left { _ = try await store.takeBack(part, of: note, isLast: true) }
        #expect(try await store.counts().library == 0)
        #expect(try await store.collections().isEmpty)
        #expect(try await store.moveNotes().isEmpty)
        #expect(try await store.giveBackUndoneMoves() == 2)
        try await store.close()
    }

    @Test func endedRightAfterTheLastPartOfTheWayBack() async throws {
        let folder = try await Self.begin("gone")
        defer { try? FileManager.default.removeItem(at: folder) }
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.endTakingBack(at: .committed, "gone")
        }
        let store = try LibraryStore.open(
            at: folder.appending(path: "Test.squurllibrary"), options: TestClock(Self.clock).options
        )
        #expect(try await store.counts().library == 0)
        #expect(try await store.moveNotes().isEmpty)
        try await store.close()
    }

    // MARK: Coming in

    @Test func endedWithTheFilesInPlace() async throws {
        let folder = try await Self.begin("placed")
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .placed, "placed")
        }
        try await Self.check(folder, groups: 1)
    }

    @Test func endedInTheTransaction() async throws {
        let folder = try await Self.begin("inserted")
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .inserted, "inserted")
        }
        try await Self.check(folder, groups: 1)
    }

    @Test func endedRightAfterTheCommit() async throws {
        let folder = try await Self.begin("committed")
        await #expect(processExitsWith: .signal(SIGKILL)) {
            try await Self.end(at: .committed, "committed")
        }
        try await Self.check(folder, groups: 2)
    }
}
