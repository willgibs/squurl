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
@MainActor @Suite(.serialized) struct BoardGivenUpTests {
    /// What the page is at.
    enum Stage: String, CaseIterable {
        /// It waits for something that never comes.
        case waiting = "await new Promise(() => {});"
        /// It never lets go of its thread.
        case busy = "while (true) {}"
        /// WebKit paints it, which takes seconds.
        case painted = """
            const words = "word ".repeat(400);
            document.body.innerHTML = Array.from({ length: 4000 }, (_, i) =>
              `<p style="position:absolute;margin:0;width:200px;font:21px sans-serif;transform:` +
              `translate(${(i % 70) * 22}px,${Math.floor(i / 70) * 22}px) scale(.1);` +
              `transform-origin:0 0">${words}</p>`).join("");
            """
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

    /// Waits until the page is at its stage; the view takes the page's size before it is painted.
    private func atWork(_ painter: BoardPainter, _ stage: Stage) async throws -> Easel {
        while painter.easel?.isBusy != true
            || (stage == .painted && (painter.easel?.webView.frame.width ?? 0) < 1538)
        { try await Task.sleep(for: .milliseconds(5)) }
        try await Task.sleep(for: .milliseconds(100))
        return try #require(painter.easel)
    }

    private func process(of easel: Easel) throws -> Int32 {
        let number = easel.webView.value(forKey: "_webProcessIdentifier") as? NSNumber
        let pid = try #require(number?.int32Value)
        try #require(pid > 0)
        return pid
    }

    private func sheet(_ scale: Double) -> BoardSheet {
        BoardSheet(nodes: [], items: [], records: [], scale: scale)
    }

    private func until(_ done: () -> Bool) async throws {
        while !done() { try await Task.sleep(for: .milliseconds(10)) }
    }

    /// Has a board drawn at the stage and gives it up; its asker hears at once.
    private func giveUp(_ painter: BoardPainter, _ stage: Stage, _ file: URL) async throws -> Easel
    {
        let asked = Task { try await painter.draw(sheet(1), to: file, person: false) }
        let easel = try await atWork(painter, stage)
        let from = ContinuousClock.now
        easel.fail(.tookTooLong)
        await #expect(throws: BoardArtistError.tookTooLong) { try await asked.value }
        #expect(ContinuousClock.now - from < .seconds(1))
        return easel
    }

    @Test(.timeLimit(.minutes(3)), arguments: Stage.allCases)
    func theNextBoardBeginsBesideItAndItsViewGoesOnceAllIsAnswered(_ stage: Stage) async throws {
        let folder = folder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let painter = try painter(folder, stage)
        let file = folder.appending(path: "out.png")
        weak var view: WKWebView?
        do {
            let easel = try await giveUp(painter, stage, file)
            view = easel.webView
            #expect(painter.leaving.count == 1 && easel.isBusy)
            let next = folder.appending(path: "next.png")
            #expect(try await painter.draw(sheet(2), to: next, person: false).width == 1536)
            // The next one was drawn while the first was still at work, whole as it was.
            #expect(easel.isBusy && easel.webView.navigationDelegate === easel)
            // Only the page that is painted comes to an end by itself. The end of a process is an
            // answer too.
            if stage != .painted { kill(try process(of: easel), SIGKILL) }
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
            easels.append(try await giveUp(painter, .waiting, folder.appending(path: name)))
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
        kill(try process(of: easels[0]), SIGKILL)
        try await until { painter.leaving.count == 1 }
        #expect(try await painter.draw(sheet(2), to: next, person: true).width == 1536)
        #expect(easels[1].isBusy)
        kill(try process(of: easels[1]), SIGKILL)
        try await until { painter.leaving.isEmpty }
    }

    /// The process of this test's own web view, and no other, is ended from outside.
    @Test(.timeLimit(.minutes(2)), arguments: Stage.allCases)
    func whoWaitsHearsThatTheProcessEnded(_ stage: Stage) async throws {
        let folder = folder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let painter = try painter(folder, stage)
        let asked = Task {
            try await painter.draw(sheet(1), to: folder.appending(path: "out.png"), person: false)
        }
        kill(try process(of: try await atWork(painter, stage)), SIGKILL)
        await #expect(throws: BoardArtistError.self) { try await asked.value }
        try await until { painter.leaving.isEmpty }
        let next = folder.appending(path: "next.png")
        #expect(try await painter.draw(sheet(2), to: next, person: true).width == 1536)
    }
}
