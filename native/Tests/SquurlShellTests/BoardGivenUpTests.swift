import Darwin
import Foundation
import SquurlCore
import SquurlModels
import Testing
import WebKit

@testable import SquurlShell

/// A board that is given up while its page is at work: its asker hears at once, the next board begins
/// beside it, a third waits, and its web view is let go of once WebKit has answered and not before.
/// The app outlives the end of a web process, which the system brings about when memory is short.
@MainActor @Suite(.serialized, .timeLimit(.minutes(5))) struct BoardGivenUpTests {
    /// What the page is at.
    enum Stage: String, CaseIterable {
        /// It waits for something that never comes. The page holds the promise: WebKit ends the wait
        /// for one that nothing holds, with an error, when it next collects garbage.
        case waiting = "await (window.never = new Promise(() => {}));"
        /// It never lets go of its thread.
        case busy = "while (true) {}"
        /// WebKit was asked for the picture and has yet to paint it (`Hold`).
        case painted = ""
    }

    /// Keeps the painted stage for as long as a test needs: the page's own process is held still from
    /// just before WebKit is asked for the picture, when the view takes the page's size.
    @MainActor private final class Hold: NSObject {
        private(set) var process: Int32 = 0

        func watch(_ view: WKWebView) {
            NotificationCenter.default.addObserver(
                self, selector: #selector(stop), name: NSView.frameDidChangeNotification,
                object: view)
        }
        @objc private func stop(_ note: Notification) {
            guard process == 0, let view = note.object as? WKWebView,
                let id = BoardGivenUpTests.process(of: view), kill(id, SIGSTOP) == 0
            else { return }
            process = id
        }
        /// It goes on from where it was. Does nothing to one that has ended.
        func letGo() {
            if process > 0 { kill(process, SIGCONT) }
            process = 0
        }
    }

    /// Lays a board of nothing out at once, and any other as `stage` has it.
    private func painter(_ folder: URL, _ stage: Stage) throws -> BoardPainter {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try #"<!doctype html><body style="margin:0"><script type="module" src="page.js"></script>"#
            .write(to: folder.appending(path: "index.html"), atomically: true, encoding: .utf8)
        try """
        window.squurlPicture = Promise.resolve({ lay: async (json) => {
          if (JSON.parse(json).scale === 1) { \(stage.rawValue) }
          return JSON.stringify({ page: { w: 1538, h: 1538 }, density: 1, ratio: devicePixelRatio,
            width: 1536, height: 1536, scale: 0.1 });
        } });
        """.write(to: folder.appending(path: "page.js"), atomically: true, encoding: .utf8)
        return BoardPainter(interfaceRoot: folder, resolver: NoMediaResolver())
    }

    private func folder() -> URL {
        FileManager.default.temporaryDirectory.appending(
            path: "squurl-given-up-\(UUID().uuidString)", directoryHint: .isDirectory)
    }

    /// Has a board drawn, and waits until its page is at the stage. The boards after it are not held.
    private func begin(_ painter: BoardPainter, _ stage: Stage, _ file: URL, _ hold: Hold)
        async throws -> (asked: Task<DrawnBoard, any Error>, easel: Easel)
    {
        if stage == .painted { painter.prepare = { hold.watch($0) } }
        let asked = Task { try await painter.draw(sheet(1), to: file, person: false) }
        while painter.easel?.isBusy != true || (stage == .painted && hold.process == 0) {
            try await Task.sleep(for: .milliseconds(5))
        }
        painter.prepare = { _ in }
        // The other two stages never end by themselves: time for the page to come to them.
        if stage != .painted { try await Task.sleep(for: .milliseconds(100)) }
        return (asked, try #require(painter.easel))
    }

    private static func process(of view: WKWebView) -> Int32? {
        let id = (view.value(forKey: "_webProcessIdentifier") as? NSNumber)?.int32Value
        return id.flatMap { $0 > 0 ? $0 : nil }
    }

    /// Ends the page's process, as the system may.
    static func end(_ easel: Easel) throws {
        #expect(kill(try #require(process(of: easel.webView)), SIGKILL) == 0)
    }

    private func sheet(_ scale: Double) -> BoardSheet {
        BoardSheet(nodes: [], items: [], records: [], scale: scale)
    }

    private func until(_ done: () -> Bool) async throws {
        while !done() { try await Task.sleep(for: .milliseconds(10)) }
    }

    /// Has a board drawn at the stage and gives it up. Its asker hears while the page is at work still.
    private func giveUp(_ painter: BoardPainter, _ stage: Stage, _ file: URL, _ hold: Hold)
        async throws -> Easel
    {
        let (asked, easel) = try await begin(painter, stage, file, hold)
        easel.fail(.tookTooLong)
        await #expect(throws: BoardArtistError.tookTooLong) { try await asked.value }
        #expect(easel.isBusy)
        return easel
    }

    @Test(.timeLimit(.minutes(3)), arguments: Stage.allCases)
    func theNextBoardBeginsBesideItAndItsViewGoesOnceAllIsAnswered(_ stage: Stage) async throws {
        let folder = folder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let painter = try painter(folder, stage)
        let file = folder.appending(path: "out.png")
        let hold = Hold()
        defer { hold.letGo() }
        weak var view: WKWebView?
        do {
            let easel = try await giveUp(painter, stage, file, hold)
            view = easel.webView
            #expect(painter.leaving.count == 1 && easel.isBusy)
            let next = folder.appending(path: "next.png")
            #expect(try await painter.draw(sheet(2), to: next, person: false).width == 1536)
            // The next one was drawn while the first was still at work, whole as it was.
            #expect(easel.isBusy && easel.webView.navigationDelegate === easel)
            // Only the page that is painted comes to an end by itself. The end of a process is an
            // answer too.
            if stage == .painted { hold.letGo() } else { try Self.end(easel) }
        }
        try await until { painter.leaving.isEmpty && view == nil }
        #expect(!FileManager.default.fileExists(atPath: file.path))
    }

    /// Two that finish are all there may be. A third board waits, is refused in the end, and so is
    /// everyone after it, until an answer comes, however late.
    @Test(.timeLimit(.minutes(3))) func aThirdWaitsAndALateAnswerMakesRoomAgain() async throws {
        let folder = folder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let painter = try painter(folder, .waiting)
        painter.patience = .milliseconds(500)
        var easels: [Easel] = []
        for name in ["1.png", "2.png"] {
            easels.append(try await giveUp(painter, .waiting, folder.appending(path: name), Hold()))
        }
        #expect(painter.leaving.count == 2)
        let next = folder.appending(path: "next.png")
        let third = Task { try await painter.draw(sheet(2), to: next, person: true) }
        try await Task.sleep(for: .milliseconds(100))
        #expect(painter.easel == nil)
        await #expect(throws: BoardArtistError.busy) { try await third.value }
        await #expect(throws: BoardArtistError.busy) {
            try await painter.draw(sheet(2), to: next, person: true)
        }
        #expect(painter.leaving.count == 2 && easels.allSatisfy(\.isBusy))
        try Self.end(easels[0])
        try await until { painter.leaving.count == 1 }
        #expect(try await painter.draw(sheet(2), to: next, person: true).width == 1536)
        #expect(easels[1].isBusy)
        try Self.end(easels[1])
        try await until { painter.leaving.isEmpty }
    }

    /// The process of this test's own web view, and no other, is ended from outside.
    @Test(.timeLimit(.minutes(2)), arguments: Stage.allCases)
    func whoWaitsHearsThatTheProcessEnded(_ stage: Stage) async throws {
        let folder = folder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let painter = try painter(folder, stage)
        let hold = Hold()
        defer { hold.letGo() }
        let (asked, easel) = try await begin(
            painter, stage, folder.appending(path: "out.png"), hold)
        try Self.end(easel)
        await #expect(throws: BoardArtistError.self) { try await asked.value }
        try await until { painter.leaving.isEmpty }
        let next = folder.appending(path: "next.png")
        #expect(try await painter.draw(sheet(2), to: next, person: true).width == 1536)
    }
}
