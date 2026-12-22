import Darwin
import Foundation
import SquurlCore
import SquurlModels
import Testing
import WebKit

@testable import SquurlShell

/// A board that is given up while its page is at work: the page ends at once, its web view stays until
/// WebKit has answered, and the app outlives the end of its web process, which the system may bring
/// about too, when memory is short.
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
            document.body.innerHTML = Array.from({ length: 1500 }, (_, i) =>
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
            || (stage == .painted && painter.easel?.webView.frame.width != 1538)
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

    /// The next board has its turn, and a page of its own.
    private func another(_ painter: BoardPainter, _ file: URL) async throws {
        let sheet = BoardSheet(nodes: [], items: [], records: [], scale: 2)
        #expect(try await painter.draw(sheet, to: file, person: true).width == 1536)
    }

    @Test(.timeLimit(.minutes(2)), arguments: Stage.allCases)
    func itsPageEndsAtOnce(_ stage: Stage) async throws {
        let folder = folder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let painter = try painter(folder, stage)
        let file = folder.appending(path: "out.png")
        let sheet = BoardSheet(nodes: [], items: [], records: [])
        let asked = Task { try await painter.draw(sheet, to: file, person: false) }
        let easel = try await atWork(painter, stage)
        let pid = try process(of: easel)
        easel.fail(.tookTooLong)
        await #expect(throws: BoardArtistError.tookTooLong) { try await asked.value }
        try await another(painter, folder.appending(path: "next.png"))
        #expect(!easel.isBusy && easel.webView.navigationDelegate == nil)
        #expect(kill(pid, 0) != 0, "its process is still there")
        #expect(!FileManager.default.fileExists(atPath: file.path))
    }

    /// The process of this test's own web view, and no other, is ended from outside.
    @Test(.timeLimit(.minutes(2)), arguments: Stage.allCases)
    func whoWaitsHearsThatTheProcessEnded(_ stage: Stage) async throws {
        let folder = folder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let painter = try painter(folder, stage)
        let sheet = BoardSheet(nodes: [], items: [], records: [])
        let asked = Task {
            try await painter.draw(sheet, to: folder.appending(path: "out.png"), person: false)
        }
        kill(try process(of: try await atWork(painter, stage)), SIGKILL)
        await #expect(throws: BoardArtistError.self) { try await asked.value }
        try await another(painter, folder.appending(path: "next.png"))
    }
}
