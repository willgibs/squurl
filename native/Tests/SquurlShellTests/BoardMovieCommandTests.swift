import AppKit
import SquurlCore
import SquurlModels
import Synchronization
import Testing
import WebKit

@testable import SquurlShell

/// A board’s movie made ahead, saved and stopped: stand-ins for the drawing and the panel, and files in
/// a temporary folder.
@MainActor @Suite(.timeLimit(.minutes(5))) struct BoardMovieCommandTests {
    let dir: TempDir
    let native: NativeCommands
    let drawer: Drawer
    let id = BoardID.generate().rawValue

    final class Drawer: Sendable {
        let asked = Mutex<[API.BoardsMovieParams]>([])
        let held = Mutex(false)
        let stopped = Mutex(0)
        let folder: URL
        init(_ folder: URL) { self.folder = folder }

        func draw(_ params: API.BoardsMovieParams) async throws -> (DrawnMovie, URL) {
            asked.withLock { $0.append(params) }
            do {
                while held.withLock({ $0 }) { try await Task.sleep(for: .milliseconds(5)) }
            } catch {
                stopped.withLock { $0 += 1 }
                throw error
            }
            let file = folder.appending(path: "\(UUID().uuidString).mp4")
            try Data("a movie".utf8).write(to: file)
            return (DrawnMovie(width: 1920, height: 1080, seconds: 9, bytes: 5), file)
        }
    }

    init() throws {
        dir = try TempDir()
        try dir.write("library/here", Data())
        try dir.write("saved/here", Data())
        drawer = Drawer(dir.url.appending(path: "library"))
        native = NativeCommands(
            webView: ShellWebView(frame: .zero, configuration: WKWebViewConfiguration()),
            resolver: MapResolver([:]), effects: FakeHostEffects())
        native.boardMovies = BoardMovieDesk(root: dir.url.appending(path: "out"))
        native.boardMovies.make = { [drawer] in try await drawer.draw($0) }
        native.askWhere = { _, _ in
            Issue.record("a panel was asked for")
            return nil
        }
    }

    private func movie(
        _ background: String = "dark", shape: String = "tall", version: String = "1"
    ) -> String {
        #"{"id":"\#(id)","background":"\#(background)","shape":"\#(shape)","pace":"quick","#
            + #""name":"Kitchen","version":"\#(version)"}"#
    }
    private func names(_ folder: String) -> [String] {
        let url = dir.url.appending(path: folder)
        let found = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil)
        return (found?.allObjects as? [URL] ?? []).filter { !$0.hasDirectoryPath }
            .map(\.lastPathComponent).filter { $0 != "here" }.sorted()
    }

    @Test func oneThatIsMadeAheadIsTheOneThatIsSaved() async throws {
        let ready = try await native.readyBoardMovie(movie())
        #expect(ready.contains(#""bytes":5"#) && ready.contains(#""stands":0"#))
        let place = dir.url.appending(path: "saved/Mine.mp4")
        native.askWhere = { name, _ in
            #expect(name == "Kitchen.mp4")
            return place
        }
        #expect(try await native.saveBoardMovie(movie()) == #"{"saved":true}"#)
        #expect(try Data(contentsOf: place) == Data("a movie".utf8))
        #expect(drawer.asked.withLock { $0.count } == 1)
        #expect(drawer.asked.withLock { $0.first?.background } == .dark)
        #expect(drawer.asked.withLock { $0.first?.shape } == .tall)
        #expect(drawer.asked.withLock { $0.first?.pace } == .quick)
        #expect(names("library").isEmpty)
    }

    /// The panel may be closed while the file is made: it is saved all the same.
    @Test func oneThatIsSavedOutlivesItsPanel() async throws {
        drawer.held.withLock { $0 = true }
        let place = dir.url.appending(path: "saved/Mine.mp4")
        native.askWhere = { _, _ in place }
        let save = Task { try await native.saveBoardMovie(movie()) }
        while drawer.asked.withLock({ $0.isEmpty }) { await Task.yield() }
        _ = try await native.readyBoardMovie("null")
        drawer.held.withLock { $0 = false }
        #expect(try await save.value == #"{"saved":true}"#)
        #expect(names("saved") == ["Mine.mp4"])
    }

    @Test func stoppedItIsNotSaved() async throws {
        drawer.held.withLock { $0 = true }
        let place = dir.url.appending(path: "saved/Mine.mp4")
        native.askWhere = { _, _ in place }
        let save = Task { try await native.saveBoardMovie(movie()) }
        while drawer.asked.withLock({ $0.isEmpty }) { await Task.yield() }
        // The place has been chosen by now, and the file is waited for.
        try await Task.sleep(for: .milliseconds(20))
        native.boardMovies.clear(all: true)
        await #expect(throws: BridgeError.self) { _ = try await save.value }
        #expect(drawer.stopped.withLock { $0 } == 1)
        #expect(names("saved").isEmpty && names("out").isEmpty && names("library").isEmpty)
        // Asked for once more, it is made anew.
        drawer.held.withLock { $0 = false }
        #expect(try await native.readyBoardMovie(movie()).contains("5"))
    }

    @Test func aCanceledPanelSavesNothingAndWaitsForNothing() async throws {
        drawer.held.withLock { $0 = true }
        native.askWhere = { _, _ in nil }
        #expect(try await native.saveBoardMovie(movie()) == #"{"saved":false}"#)
        // Nobody took it, so it goes with the panel.
        _ = try await native.readyBoardMovie("null")
        while drawer.stopped.withLock({ $0 }) == 0 { try await Task.sleep(for: .milliseconds(5)) }
        #expect(names("saved").isEmpty && names("out").isEmpty)
    }

    @Test func whatNoPageOfOursSendsIsRefused() async throws {
        for bad in [movie("none"), movie(shape: "round")] {
            await #expect(throws: BridgeError.self) { _ = try await native.saveBoardMovie(bad) }
        }
        #expect(drawer.asked.withLock { $0.isEmpty })
        native.boardMovies.make = nil
        await #expect(throws: BridgeError.unavailable("no library to draw from")) {
            _ = try await native.readyBoardMovie(movie())
        }
    }
}
