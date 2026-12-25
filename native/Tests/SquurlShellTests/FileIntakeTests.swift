import AppKit
import Foundation
import SquurlIngest
import Testing
import UniformTypeIdentifiers
import WebKit

@testable import SquurlShell

@MainActor @Suite struct FileIntakeTests {
    func makeIntake(onQuestion: @escaping @MainActor () -> Void = {}) -> (
        FileIntake, ShellWebView, URL
    ) {
        let webView = ShellWebView(frame: .zero, configuration: WKWebViewConfiguration())
        let root = FileManager.default.temporaryDirectory.appending(
            path: "squurl-intake-\(UUID().uuidString)", directoryHint: .isDirectory)
        let intake = FileIntake(webView: webView, temporaryRoot: root, onQuestion: onQuestion)
        return (intake, webView, root)
    }

    /// The real panel is a hand check (it would reach the screen): without a window there is none.
    @Test func choosingAFolderNeedsAWindowAndAnswersAPathOrNull() async throws {
        let (intake, _, _) = makeIntake()
        await #expect(throws: BridgeError.self) { _ = try await intake.chooseFolder() }
        #expect(FileIntake.folder(nil) == #"{"path":null}"#)
        let folder = URL(filePath: "/Users/you/Shots", directoryHint: .isDirectory)
        #expect(FileIntake.folder(folder).contains(#""path":"\/Users\/you\/Shots"#))
    }

    @Test func aDropIsTakenOnceAndOnlyWhileFresh() async throws {
        let (intake, webView, _) = makeIntake()
        let board = NSPasteboard(name: NSPasteboard.Name("squurl-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        board.clearContents()
        board.writeObjects([URL(filePath: "/tmp/a picture.png") as NSURL])
        webView.dropped?(board)
        let taken = try json(await intake.takeDrop())
        #expect(taken["paths"] as? [String] == ["/tmp/a picture.png"])
        #expect(taken["links"] as? [Any] != nil && taken["source"] is NSNull)
        #expect(try json(await intake.takeDrop())["paths"] as? [String] == [])
        intake.received(board)
        intake.now = { ProcessInfo.processInfo.systemUptime + 60 }
        #expect(try json(await intake.takeDrop())["paths"] as? [String] == [])
    }

    /// A stand-in hears what brings the window forward in the app; nothing here is in front.
    @Test func onlyADropThatEndsInAQuestionBringsTheWindowForward() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "squurl-question-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        func put(_ name: String, _ bytes: [UInt8]) throws -> URL {
            let file = folder.appending(path: name)
            try Data(bytes).write(to: file)
            return file
        }
        let picture = try put("Poster.pdf", Array("%PDF-1.7".utf8))
        let refused = try put("Fonts.zip", [0x50, 0x4B, 3, 4])
        let collection = try put("Smart ring.squurl", [0x50, 0x4B, 3, 4])

        var questions = 0
        let (intake, webView, _) = makeIntake { questions += 1 }
        let board = NSPasteboard(name: NSPasteboard.Name("squurl-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        intake.pasteboard = board
        func drop(_ files: [URL]) {
            board.clearContents()
            board.writeObjects(files.map { $0 as NSURL })
            webView.dropped?(board)
        }
        // Added, or refused in a toast: the person goes on in the app they dragged from.
        drop([picture, refused])
        _ = await intake.takeDrop()
        #expect(questions == 0)
        // Dropped, and never asked about by the page.
        drop([collection])
        #expect(questions == 0)
        intake.now = { ProcessInfo.processInfo.systemUptime + 60 }
        _ = await intake.takeDrop()
        #expect(questions == 0)
        intake.now = { ProcessInfo.processInfo.systemUptime }
        // A paste is made in the window that is in front already.
        _ = try await intake.pasteFiles()
        #expect(questions == 0)

        drop([picture, collection])
        let taken = try json(await intake.takeDrop())
        #expect(taken["collections"] as? [String] == [collection.path(percentEncoded: false)])
        #expect(questions == 1)
        _ = await intake.takeDrop()
        #expect(questions == 1)

        // A folder is asked about before anything of it comes in.
        drop([folder, picture])
        let given = try json(await intake.takeDrop())
        #expect(given["folders"] as? [String] == [folder.path(percentEncoded: false)])
        #expect(questions == 2)
    }

    @Test func pastedImageDataGoesThroughATemporaryFile() async throws {
        let (intake, _, root) = makeIntake()
        defer { try? FileManager.default.removeItem(at: root) }
        let board = NSPasteboard(name: NSPasteboard.Name("squurl-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        intake.pasteboard = board
        #expect(try await json(try await intake.pasteFiles())["paths"] as? [String] == [])

        board.clearContents()
        board.setData(Data([0x89, 0x50, 0x4E, 0x47]), forType: .png)
        let reply = try json(try await intake.pasteFiles())
        let path = try #require((reply["paths"] as? [String])?.first)
        let token = try #require(reply["release"] as? String)
        #expect(path.hasPrefix(root.path(percentEncoded: false)) && path.hasSuffix(".png"))
        // Private to the user: the token folder is 0700.
        let folder = (path as NSString).deletingLastPathComponent
        let mode = try FileManager.default.attributesOfItem(atPath: folder)[.posixPermissions]
        #expect((mode as? NSNumber)?.intValue == 0o700)
        #expect(FileManager.default.contents(atPath: path) == Data([0x89, 0x50, 0x4E, 0x47]))
        try intake.releasePasted(#"{"release":"\#(token)"}"#)
        #expect(!FileManager.default.fileExists(atPath: path))

        board.clearContents()
        board.writeObjects([URL(filePath: "/tmp/copied in Finder.jpg") as NSURL])
        let files = try json(try await intake.pasteFiles())
        #expect(files["paths"] as? [String] == ["/tmp/copied in Finder.jpg"])
        #expect(files["release"] is NSNull)
    }

    /// Each running copy has its own folder; launch removes only the folders of copies that are
    /// gone, so a second copy (or the smoke check) never deletes a file another is adding.
    @Test func launchRemovesOnlyFoldersOfCopiesThatAreGone() throws {
        let parent = FileManager.default.temporaryDirectory.appending(
            path: "squurl-pasted-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: parent) }
        let running = FileIntake.defaultTemporaryRoot(parent: parent, pid: 111)
        let gone = FileIntake.defaultTemporaryRoot(parent: parent, pid: 222)
        let junk = parent.appending(path: "junk", directoryHint: .isDirectory)
        for folder in [running, gone, junk] {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try Data("x".utf8).write(to: folder.appending(path: "Pasted image.png"))
        }
        FileIntake.removeStale(in: parent) { $0 == 111 }
        #expect(FileManager.default.fileExists(atPath: running.path(percentEncoded: false)))
        #expect(!FileManager.default.fileExists(atPath: gone.path(percentEncoded: false)))
        #expect(!FileManager.default.fileExists(atPath: junk.path(percentEncoded: false)))
        #expect(FileIntake.isRunning(ProcessInfo.processInfo.processIdentifier))
        #expect(
            FileIntake.defaultTemporaryRoot().lastPathComponent
                == "\(ProcessInfo.processInfo.processIdentifier)")
    }

    /// Release goes by token; a page-supplied path never selects a file to remove.
    @Test func releaseTakesATokenNeverAPath() throws {
        let (intake, _, root) = makeIntake()
        defer { try? FileManager.default.removeItem(at: root) }
        let victim = root.appending(path: "keep.txt")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try Data("keep".utf8).write(to: victim)
        try intake.releasePasted(#"{"release":"\#(victim.path)"}"#)
        try intake.releasePasted(#"{"release":"../keep.txt"}"#)
        #expect(FileManager.default.fileExists(atPath: victim.path))
        #expect(throws: BridgeError.self) { try intake.releasePasted(#"{"path":"/x"}"#) }
        intake.removeAllPasted()
        #expect(!FileManager.default.fileExists(atPath: root.path))
    }

    /// The promises' answers as a stream: each a file inside the folder, outside it, or an
    /// error (nil); the stream then ends, as when the wait runs out.
    nonisolated static func answers(_ list: [URL?]) -> AsyncStream<URL?> {
        let (stream, continuation) = AsyncStream<URL?>.makeStream()
        for answer in list { continuation.yield(answer) }
        continuation.finish()
        return stream
    }

    /// What macOS calls a folder "Work.library" that it shows as a file, as it does where an app that
    /// has such folders is installed. Made of the ending, so the same on every Mac; Info.plist has it.
    nonisolated static let libraryType = "dyn.ah62d4qmuhk2x45dmqm3gc6x3"

    /// An Eagle library is a folder to every way in, also where the Mac shows it as one file.
    @Test(arguments: [false, true])
    func anEagleLibraryComesInByEveryWay(_ isShownAsFile: Bool) async throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "squurl-library-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: folder) }
        var library = folder.appending(path: "Work.library", directoryHint: .isDirectory)
        var other = folder.appending(path: "Code.library", directoryHint: .isDirectory)
        for one in [library.appending(path: "images"), other] {
            try FileManager.default.createDirectory(at: one, withIntermediateDirectories: true)
        }
        try Data(#"{ "folders": [] }"#.utf8).write(to: library.appending(path: "metadata.json"))
        var mark = URLResourceValues()
        mark.isPackage = isShownAsFile
        try library.setResourceValues(mark)
        try other.setResourceValues(mark)

        let seen = URL(
            filePath: library.path(percentEncoded: false), directoryHint: .isDirectory)
        let values = try seen.resourceValues(forKeys: [.isPackageKey, .contentTypeKey])
        #expect(values.isPackage == isShownAsFile)
        let type = try #require(values.contentType)
        #expect(type.conforms(to: .folder) != isShownAsFile)
        if isShownAsFile {
            if type.isDynamic { #expect(type.identifier == Self.libraryType) }
            for foldersOnly in [true, false] {
                let choosable = FileIntake.choosable(foldersOnly: foldersOnly)
                #expect(choosable.contains { type.conforms(to: $0) })
            }
        }

        // Another folder of that name that is shown as a file is one, as an app is.
        let files = [library, other]
        let (intake, webView, root) = makeIntake()
        let board = NSPasteboard(name: NSPasteboard.Name("squurl-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        board.clearContents()
        board.writeObjects(files.map { $0 as NSURL })
        webView.dropped?(board)
        let opened = OpenedFiles(temporaryRoot: root)
        opened.libraryOpened()
        opened.receive(files)
        let folders = (isShownAsFile ? [library] : files).map { $0.path(percentEncoded: false) }
        for (way, reply) in [
            ("a drop", try json(await intake.takeDrop())),
            ("the Dock icon", try json(await opened.take())),
        ] {
            #expect(reply["folders"] as? [String] == folders, "\(way)")
        }
    }

    /// Asking for folders offers nothing else that the panel calls a file.
    @Test func onlyAnEagleLibraryIsChosenBesideFolders() {
        let types = FileIntake.choosable(foldersOnly: true)
        #expect(types.count == 1)
        for ending in ["png", "pdf", "mov", "txt", "app"] {
            guard let type = UTType(filenameExtension: ending) else { continue }
            #expect(!types.contains { type.conforms(to: $0) }, "\(ending)")
        }
    }

    /// Every way in says of its files which the window does not take, by their bytes: a drop, a paste
    /// and files opened with the app. (The open panel's answer is made by the same function.)
    @Test func eachWayInSaysWhatIsNotTaken() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "squurl-given-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let zip = Data([0x50, 0x4B, 3, 4]) + Data(count: 22) + Data([11, 0, 0, 0])
        func put(_ name: String, _ bytes: Data) throws -> URL {
            let file = folder.appending(path: name)
            try bytes.write(to: file)
            return file
        }
        let picture = try #require(
            NSImage(size: NSSize(width: 4, height: 4), flipped: false) {
                NSColor.red.setFill()
                $0.fill()
                return true
            }.tiffRepresentation)
        let shown = [
            try put("Catalog.pdf", Data("%PDF-1.7".utf8)), try put("Scan.tiff", picture),
            try put("Named wrong.zip", picture),
        ]
        let others = [try put("Fonts.zip", zip), try put("Archive.png", zip)]
        let app = folder.appending(path: "Tool.app", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: app, withIntermediateDirectories: true)
        let collections = [
            try put("Smart ring.SQUURL", Data()),
            try put("Smart ring.squurl.zip", zip + Data("squurl.json".utf8)),
            try put("attachment", zip + Data("squurl.json".utf8)),
        ]
        let files = shown + others + [app, folder] + collections
        func names(_ files: [URL]) -> [String] { files.map { $0.path(percentEncoded: false) } }
        func expectSaid(_ reply: [String: Any], _ way: String) {
            #expect(reply["paths"] as? [String] == names(files), "\(way)")
            #expect(reply["unsupported"] as? [String] == names(others + [app]), "\(way)")
            #expect(reply["folders"] as? [String] == names([folder]), "\(way)")
            #expect(reply["collections"] as? [String] == names(collections), "\(way)")
        }

        let (intake, webView, root) = makeIntake()
        let board = NSPasteboard(name: NSPasteboard.Name("squurl-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        board.clearContents()
        board.writeObjects(files.map { $0 as NSURL })
        webView.dropped?(board)
        expectSaid(try json(await intake.takeDrop()), "a drop")
        intake.pasteboard = board
        expectSaid(try json(try await intake.pasteFiles()), "a paste")
        let opened = OpenedFiles(temporaryRoot: root)
        opened.libraryOpened()
        opened.receive(files)
        expectSaid(try json(await opened.take()), "opened files")

        // Nothing is said beside files that are all taken.
        #expect(Set(try json(await FileIntake.answer(shown)).keys) == ["paths", "release"])
    }

    /// AppKit writes a picture to the clipboard as TIFF data alone.
    @Test func aPictureCopiedAsTIFFIsTaken() async throws {
        let (intake, _, root) = makeIntake()
        defer { try? FileManager.default.removeItem(at: root) }
        let board = NSPasteboard(name: NSPasteboard.Name("squurl-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        intake.pasteboard = board
        board.clearContents()
        let image = NSImage(size: NSSize(width: 4, height: 4), flipped: false) {
            NSColor.red.setFill()
            $0.fill()
            return true
        }
        board.setData(try #require(image.tiffRepresentation), forType: .tiff)
        let reply = try json(try await intake.pasteFiles())
        let path = try #require((reply["paths"] as? [String])?.first)
        #expect(path.hasSuffix(".tiff") && reply["unsupported"] == nil)
        #expect(GivenFile.look(at: URL(filePath: path)) == .shown)
    }

    @Test func aDropCountsThePromisedFilesThatDidNotArrive() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "squurl-drop-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let a = folder.appending(path: "a.png")
        let b = folder.appending(path: "b.png")
        let c = folder.appending(path: "c.png")
        let outside = folder.deletingLastPathComponent().appending(path: "elsewhere.png")

        // Three expected, one arrived, then the wait ran out.
        var got = await FileIntake.gather(Self.answers([a]), expected: 3, in: folder)
        #expect(got.files == [a] && got.missing == 2)
        // All arrived.
        got = await FileIntake.gather(Self.answers([a, b, c]), expected: 3, in: folder)
        #expect(got.files == [a, b, c] && got.missing == 0)
        // An error answer and a file outside the folder each count as missing.
        got = await FileIntake.gather(Self.answers([a, nil, outside]), expected: 3, in: folder)
        #expect(got.files == [a] && got.missing == 2)
        // The wait ending early (the stream ends) with nothing answered: all count.
        let none = await FileIntake.gather(Self.answers([]), expected: 2, in: folder)
        #expect(none.files.isEmpty && none.missing == 2)

        // The answer carries `missing` only above zero; a drop with no promises never does.
        let short = FileIntake.TakenDrop(files: [a], missing: 2).json
        let whole = FileIntake.TakenDrop(files: [a]).json
        let parse = { (json: String) in
            try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] ?? [:]
        }
        #expect(try parse(short)["missing"] as? Int == 2)
        #expect(try parse(whole)["missing"] == nil)
        #expect(Set(try parse(whole).keys) == ["paths", "release", "source", "links"])
    }
}
