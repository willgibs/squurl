import AppKit
import Foundation
import ImageIO
import SquurlModels
import Testing
import UniformTypeIdentifiers

@testable import SquurlShell

/// Keep in Sight on a real library. No window is made: the stand-in keeps what one would be told.
@MainActor @Suite struct SightControllerTests {
    let dir: TempDir
    init() throws { dir = try TempDir() }

    struct Set {
        let library: LibraryHost
        let sights: SightController
        let stage: UnseenSights

        @MainActor @discardableResult
        func ask(_ command: String, _ params: [String: Any]) async throws -> [String: Any] {
            let app = try await library.openAppSession()
            defer { app.close() }
            let answer = await app.handle(
                Data(
                    json(["v": 1, "id": "a", "command": command, "params": params]).utf8))
            let object = try JSONSerialization.jsonObject(with: answer) as? [String: Any]
            return try #require(object?["result"] as? [String: Any], "\(object ?? [:])")
        }

        @MainActor func add(_ files: [URL]) async throws -> [String] {
            let inputs = files.map {
                ["kind": "file", "path": $0.path(percentEncoded: false)]
            }
            let result = try await ask("items.add", ["inputs": inputs])
            let outcomes = try #require(result["outcomes"] as? [[String: Any]])
            #expect(await library.waitUntilIngestIdle())
            return outcomes.compactMap { $0["id"] as? String }
        }

        /// Until `is` holds; what the core tells comes a moment later.
        @MainActor func until(_ holds: () -> Bool) async throws {
            let end = ContinuousClock.now + .seconds(20)
            while !holds(), ContinuousClock.now < end {
                try await Task.sleep(for: .milliseconds(10))
            }
            #expect(holds())
        }
    }

    func with(_ body: (Set) async throws -> Void) async throws {
        let library = try await LibraryHost.open(at: dir.url.appending(path: "T.squurllibrary"))
        let stage = UnseenSights()
        let sights = SightController(
            open: { try await library.openAppSession() }, resolver: library.mediaResolver,
            stage: stage)
        do { try await body(Set(library: library, sights: sights, stage: stage)) } catch {
            sights.tearDown()
            await library.close()
            throw error
        }
        sights.tearDown()
        await library.close()
    }

    /// A picture of its own color in each frame.
    func picture(_ name: String, _ width: Int, _ height: Int, frames: Int = 1) throws -> URL {
        let url = dir.url.appending(path: name)
        let type = try #require(UTType(filenameExtension: url.pathExtension))
        let file = try #require(
            CGImageDestinationCreateWithURL(
                url as CFURL, type.identifier as CFString, frames, nil))
        for frame in 0..<frames {
            let context = try #require(
                CGContext(
                    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                    space: CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
            context.setFillColor(
                CGColor(
                    red: Double(width % 7) / 7, green: Double(frame) / 4,
                    blue: Double(height % 11) / 11, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            CGImageDestinationAddImage(file, try #require(context.makeImage()), nil)
        }
        try #require(CGImageDestinationFinalize(file))
        return url
    }

    var video: URL {
        URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(
            path:
                "Fixtures/libraries/main-2026-12/Fixture.squurllibrary/originals/2026/12/dusk--itm_01M9C2SPN96SH5FGRRSSX48V2M.mp4"
        )
    }

    @Test func aPictureAGIFAndAVideoAreKept() async throws {
        try await with { set in
            let ids = try await set.add([
                try picture("wide.png", 1800, 600), try picture("round.gif", 40, 40, frames: 3),
                video,
            ])
            try #require(ids.count == 3)
            #expect(try await set.sights.keep(ids) == .kept(3))
            let windows = set.stage.windows
            #expect(windows.map(\.picture.moves) == [.no, .frames, .video])
            #expect(windows.map(\.moves) == Array(repeating: set.sights.mayMove(), count: 3))
            #expect(windows.first?.sight.ratio == 3)
            for window in windows {
                let drawn = try #require(await window.picture.drawn(edge: 32))
                #expect(max(drawn.width, drawn.height) <= 32)
            }
            // Asked for again it is the one there is, whole again for the pointer.
            set.sights.act(.letClicksThrough, on: ids[0])
            #expect(windows[0].sight.letsClicksThrough)
            #expect(try await set.sights.keep([ids[0], ids[0]]) == .kept(1))
            #expect(set.stage.windows.count == 3 && windows[0].cameForward == 1)
            #expect(!windows[0].sight.letsClicksThrough)
        }
    }

    @Test func fiveAtMostAndThenNone() async throws {
        try await with { set in
            let ids = try await set.add(
                (1...6).map { try picture("p\($0).png", 100 + $0, 80) })
            try #require(ids.count == 6)
            #expect(try await set.sights.keep(ids) == .tooMany(already: 0))
            #expect(set.stage.windows.isEmpty)
            #expect(try await set.sights.keep(Array(ids[..<4])) == .kept(4))
            #expect(try await set.sights.keep(Array(ids[4...])) == .tooMany(already: 4))
            #expect(set.stage.windows.count == 4)
            #expect(try await set.sights.keep([ids[0], ids[4]]) == .kept(2))
            #expect(set.sights.sights.all.count == 5)
            set.sights.closeAll()
            #expect(set.sights.sights.all.isEmpty && set.stage.windows.allSatisfy(\.isClosed))
        }
    }

    @Test func itGoesWhenItsItemIsHiddenOrMovedToTheTrash() async throws {
        try await with { set in
            let ids = try await set.add(
                (1...3).map { try picture("p\($0).png", 100 + $0, 80) })
            try #require(ids.count == 3)
            #expect(try await set.sights.keep(ids) == .kept(3))
            try await set.ask("items.hide", ["ids": [ids[0]]])
            try await set.until { set.stage.windows[0].isClosed }
            try await set.ask("items.trash", ["ids": [ids[1]]])
            try await set.until { set.stage.windows[1].isClosed }
            #expect(set.sights.sights.all.map(\.id) == [ids[2]])
            // What is hidden or in the Trash is not kept at all.
            for id in ids[..<2] {
                await #expect(throws: BridgeError.self) { try await set.sights.keep([id]) }
            }
            #expect(!set.stage.windows[2].isClosed)
        }
    }

    @Test func itGoesWhenItsItemIsDeleted() async throws {
        try await with { set in
            let ids = try await set.add([try picture("p.png", 100, 80)])
            #expect(try await set.sights.keep(ids) == .kept(1))
            try await set.ask("items.trash", ["ids": ids])
            try await set.ask("items.deleteForever", ["ids": ids])
            try await set.until { set.stage.windows[0].isClosed }
        }
    }

    @Test func aNoteIsNoPictureAndNothingComesWhileSquurlQuits() async throws {
        try await with { set in
            let added = try await set.ask(
                "items.add", ["inputs": [["kind": "note", "text": "only words"]]])
            let note = try #require(
                (added["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
            await #expect(throws: BridgeError.self) { try await set.sights.keep([note]) }
            #expect(set.stage.windows.isEmpty)

            let ids = try await set.add([try picture("p.png", 100, 80)])
            // The library goes while the picture is read.
            async let kept = set.sights.keep(ids)
            // It begins on another thread: closed before that, the picture would be a new one, and come.
            while set.sights.coming.isEmpty, set.stage.windows.isEmpty { await Task.yield() }
            set.sights.closeAll()
            _ = try? await kept
            #expect(set.stage.windows.allSatisfy(\.isClosed) && set.sights.sights.all.isEmpty)
            set.sights.tearDown()
            await #expect(throws: BridgeError.self) { try await set.sights.keep(ids) }
        }
    }

    /// The one that must never fail: a copy that no person started has no way to a window, which is made
    /// in one place, behind that question.
    @Test func onlyAPersonsCopyHasWindows() throws {
        #expect(PersonsSights.ofPersonsCopy() == nil)
        let sources = URL(filePath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().appending(path: "Sources")
        var made: [String: Int] = [:]
        let files = FileManager.default.enumerator(at: sources, includingPropertiesForKeys: nil)
        while let file = files?.nextObject() as? URL {
            guard file.pathExtension == "swift" else { continue }
            let text = try String(contentsOf: file, encoding: .utf8)
            for call in ["PersonsSights()", " SightPanel(", " SightControlsPanel("] {
                let n = text.components(separatedBy: call).count - 1
                if n > 0 { made["\(file.lastPathComponent) \(call)", default: 0] += n }
            }
        }
        #expect(
            made == [
                "SightPanel.swift PersonsSights()": 1, "SightPanel.swift  SightPanel(": 1,
                "SightPanel.swift  SightControlsPanel(": 1,
            ])
    }
}
