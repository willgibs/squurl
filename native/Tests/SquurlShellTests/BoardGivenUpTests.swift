import Darwin
import Foundation
import SquurlCore
import SquurlModels
import Testing
import WebKit

@testable import SquurlShell

/// A board that is given up while WebKit paints it: its web view stays until WebKit has answered, and
/// the app outlives the end of its web process, which the system brings about when memory is short.
@MainActor @Suite(.serialized) struct BoardGivenUpTests {
    /// A page of `count` texts that takes seconds to paint.
    private func painter(_ folder: URL, _ count: Int) throws -> BoardPainter {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try #"<!doctype html><body style="margin:0"><script type="module" src="page.js"></script>"#
            .write(to: folder.appending(path: "index.html"), atomically: true, encoding: .utf8)
        try """
        window.squurlPicture = Promise.resolve({ lay: async (json) => {
          const words = "word ".repeat(400);
          document.body.innerHTML = Array.from({ length: \(count) }, (_, i) =>
            `<p style="position:absolute;margin:0;width:200px;font:21px sans-serif;transform:` +
            `translate(${(i % 70) * 22}px,${Math.floor(i / 70) * 22}px) scale(.1);transform-origin:0 0">` +
            `${words}</p>`).join("");
          return JSON.stringify({ page: { w: 1538, h: 1538 }, density: 1, ratio: devicePixelRatio,
            width: 1536, height: 1536, scale: 0.1 });
        } });
        """.write(to: folder.appending(path: "page.js"), atomically: true, encoding: .utf8)
        return BoardPainter(interfaceRoot: folder, resolver: NoMediaResolver())
    }

    private func sheet(_ things: Int) throws -> BoardSheet {
        let node = try JSONDecoder().decode(
            API.BoardNode.self,
            from: Data(
                ##"{"id":"nod_01JD3R5V8Q2W6Y9Z0A1B2C3D4F","x":0,"y":0,"w":10,"h":10,"z":1,"color":{"color":"#112233"}}"##
                    .utf8))
        return BoardSheet(nodes: Array(repeating: node, count: things), items: [], records: [])
    }

    private func folder() -> URL {
        FileManager.default.temporaryDirectory.appending(
            path: "squurl-given-up-\(UUID().uuidString)", directoryHint: .isDirectory)
    }

    /// Waits until WebKit paints a part of the board.
    private func painting(_ painter: BoardPainter) async throws -> Easel {
        while painter.easel?.isBusy != true { try await Task.sleep(for: .milliseconds(5)) }
        return try #require(painter.easel)
    }

    @Test(.timeLimit(.minutes(3))) func itsViewStaysUntilWebKitHasAnswered() async throws {
        let folder = folder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let painter = try painter(folder, 1500)
        let file = folder.appending(path: "out.png")
        let sheet = try sheet(1500)
        let asked = Task { try await painter.draw(sheet, to: file, person: false) }
        let easel = try await painting(painter)
        easel.fail(.tookTooLong)
        await #expect(throws: BoardArtistError.tookTooLong) { try await asked.value }
        #expect(painter.easel === easel && easel.isBusy)
        while painter.easel != nil { try await Task.sleep(for: .milliseconds(20)) }
        #expect(!easel.isBusy)
        #expect(!FileManager.default.fileExists(atPath: file.path))
    }

    /// The process of this test's own web view, and no other, is ended.
    @Test(.timeLimit(.minutes(3)), arguments: [true, false])
    func theAppOutlivesItsWebProcess(_ givenUp: Bool) async throws {
        let folder = folder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let painter = try painter(folder, 1500)
        let file = folder.appending(path: "out.png")
        let sheet = try sheet(1500)
        let asked = Task { try await painter.draw(sheet, to: file, person: false) }
        let easel = try await painting(painter)
        if givenUp { easel.fail(.tookTooLong) }
        let process = easel.webView.value(forKey: "_webProcessIdentifier") as? NSNumber
        let pid = try #require(process?.int32Value)
        try #require(pid > 0)
        kill(pid, SIGKILL)
        await #expect(throws: BoardArtistError.self) { try await asked.value }
        while painter.easel != nil { try await Task.sleep(for: .milliseconds(20)) }
        #expect(!FileManager.default.fileExists(atPath: file.path))
        // The next board has its turn, and a page of its own.
        let next = try await painter.draw(try self.sheet(1), to: file, person: true)
        #expect(next.width == 1536)
    }
}
