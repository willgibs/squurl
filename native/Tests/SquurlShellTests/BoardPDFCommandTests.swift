import AppKit
import SquurlCore
import SquurlModels
import Synchronization
import Testing
import WebKit

@testable import SquurlShell

/// A board's PDF made ahead, saved and stopped: stand-ins for the drawing and the panel, and files in
/// a temporary folder.
@MainActor @Suite(.timeLimit(.minutes(5))) struct BoardPDFCommandTests {
    let dir: TempDir
    let native: NativeCommands
    let drawer: Drawer
    let id = BoardID.generate().rawValue

    final class Drawer: Sendable {
        let asked = Mutex<[API.BoardsPdfParams]>([])
        let held = Mutex(false)
        let stopped = Mutex(0)
        let folder: URL
        init(_ folder: URL) { self.folder = folder }

        func draw(_ params: API.BoardsPdfParams) async throws -> (DrawnPages, URL) {
            asked.withLock { $0.append(params) }
            do {
                while held.withLock({ $0 }) { try await Task.sleep(for: .milliseconds(5)) }
            } catch {
                stopped.withLock { $0 += 1 }
                throw error
            }
            let file = folder.appending(path: "\(UUID().uuidString).pdf")
            try Data("a PDF".utf8).write(to: file)
            return (DrawnPages(pages: 3, bytes: 5), file)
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
        native.boardPDFs = BoardPDFDesk(root: dir.url.appending(path: "out"))
        native.boardPDFs.make = { [drawer] in try await drawer.draw($0) }
        native.askWhere = { _, _ in
            Issue.record("a panel was asked for")
            return nil
        }
    }

    private func pdf(
        _ background: String = "dark", credits: Bool = false, version: String = "1"
    ) -> String {
        #"{"id":"\#(id)","background":"\#(background)","credits":\#(credits),"name":"Kitchen","#
            + #""version":"\#(version)"}"#
    }
    private func names(_ folder: String) -> [String] {
        let url = dir.url.appending(path: folder)
        let found = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil)
        return (found?.allObjects as? [URL] ?? []).filter { !$0.hasDirectoryPath }
            .map(\.lastPathComponent).filter { $0 != "here" }.sorted()
    }

    @Test func oneThatIsMadeAheadIsTheOneThatIsSaved() async throws {
        let ready = try await native.readyBoardPDF(pdf())
        #expect(ready.contains(#""pages":3"#) && ready.contains(#""bytes":5"#))
        let place = dir.url.appending(path: "saved/Mine.pdf")
        native.askWhere = { name, _ in
            #expect(name == "Kitchen.pdf")
            return place
        }
        #expect(try await native.saveBoardPDF(pdf()) == #"{"saved":true}"#)
        #expect(try Data(contentsOf: place) == Data("a PDF".utf8))
        #expect(drawer.asked.withLock { $0.count } == 1)
        #expect(drawer.asked.withLock { $0.first?.background } == .dark)
        #expect(names("library").isEmpty)
    }

    /// The panel may be closed while the file is made: it is saved all the same.
    @Test func oneThatIsSavedOutlivesItsPanel() async throws {
        drawer.held.withLock { $0 = true }
        let place = dir.url.appending(path: "saved/Mine.pdf")
        native.askWhere = { _, _ in place }
        let save = Task { try await native.saveBoardPDF(pdf()) }
        while drawer.asked.withLock({ $0.isEmpty }) { await Task.yield() }
        _ = try await native.readyBoardPDF("null")
        drawer.held.withLock { $0 = false }
        #expect(try await save.value == #"{"saved":true}"#)
        #expect(names("saved") == ["Mine.pdf"])
    }

    @Test func stoppedItIsNotSaved() async throws {
        drawer.held.withLock { $0 = true }
        let place = dir.url.appending(path: "saved/Mine.pdf")
        native.askWhere = { _, _ in place }
        let save = Task { try await native.saveBoardPDF(pdf()) }
        while drawer.asked.withLock({ $0.isEmpty }) { await Task.yield() }
        // The place has been chosen by now, and the file is waited for.
        try await Task.sleep(for: .milliseconds(20))
        native.boardPDFs.clear(all: true)
        await #expect(throws: BridgeError.self) { _ = try await save.value }
        #expect(drawer.stopped.withLock { $0 } == 1)
        #expect(names("saved").isEmpty && names("out").isEmpty && names("library").isEmpty)
        // Asked for once more, it is made anew.
        drawer.held.withLock { $0 = false }
        #expect(try await native.readyBoardPDF(pdf()).contains("3"))
    }

    @Test func aCanceledPanelSavesNothingAndWaitsForNothing() async throws {
        drawer.held.withLock { $0 = true }
        native.askWhere = { _, _ in nil }
        #expect(try await native.saveBoardPDF(pdf()) == #"{"saved":false}"#)
        // Nobody took it, so it goes with the panel.
        _ = try await native.readyBoardPDF("null")
        while drawer.stopped.withLock({ $0 }) == 0 { try await Task.sleep(for: .milliseconds(5)) }
        #expect(names("saved").isEmpty && names("out").isEmpty)
    }

    @Test func whatNoPageOfOursSendsIsRefused() async throws {
        for bad in [pdf("none"), #"{"id":"brd_x","background":"dark","name":"a","version":"1"}"#] {
            await #expect(throws: BridgeError.self) { _ = try await native.saveBoardPDF(bad) }
        }
        #expect(drawer.asked.withLock { $0.isEmpty })
        native.boardPDFs.make = nil
        await #expect(throws: BridgeError.unavailable("no library to draw from")) {
            _ = try await native.readyBoardPDF(pdf())
        }
    }
}
