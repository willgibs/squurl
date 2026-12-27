import AppKit
import Foundation
import SquurlIPC
import SquurlIngest
import Synchronization
import Testing
import UniformTypeIdentifiers

@testable import SquurlShell

@MainActor @Suite struct OpenedFilesTests {
    func makeOpened() -> (OpenedFiles, URL) {
        let root = FileManager.default.temporaryDirectory.appending(
            path: "squurl-opened-\(UUID().uuidString)", directoryHint: .isDirectory)
        return (OpenedFiles(temporaryRoot: root), root)
    }

    func paths(_ opened: OpenedFiles) async throws -> [String]? {
        try json(await opened.take())["paths"] as? [String]
    }

    @Test func filesGivenBeforeThePageAsksAreHeldAndAnsweredOnce() async throws {
        let (opened, _) = makeOpened()
        var arrivals = 0
        var available = 0
        opened.onArrival = { arrivals += 1 }
        opened.onAvailable = { available += 1 }
        #expect(opened.receive([URL(filePath: "/tmp/a.png"), URL(filePath: "/tmp/b.mov")]))
        #expect(arrivals == 1 && available == 0)
        // Nothing is answered while the library opens.
        #expect(try await paths(opened) == [])
        opened.libraryOpened()
        #expect(available == 1)
        let reply = try json(await opened.take())
        #expect(reply["paths"] as? [String] == ["/tmp/a.png", "/tmp/b.mov"])
        #expect(reply["release"] is NSNull)
        #expect(try await paths(opened) == [])
        // Once open, an arrival says at once that there is something to take.
        opened.receive([URL(filePath: "/tmp/c.jpg")])
        #expect(available == 2)
        #expect(try await paths(opened) == ["/tmp/c.jpg"])
        #expect(try await paths(opened) == [])
    }

    /// A double click on a library while Squurl is closed comes before there is a page, and is held for
    /// it. It is never added, and waits for no library: the open one may be the one that is missing.
    @Test func aLibraryIsHeldForThePageThatAsksAboutIt() async throws {
        let (opened, _) = makeOpened()
        var (arrivals, libraries) = (0, 0)
        opened.onArrival = { arrivals += 1 }
        opened.onLibrary = { libraries += 1 }
        let first = URL(filePath: "/tmp/One.squurllibrary", directoryHint: .isDirectory)
        let last = URL(filePath: "/tmp/Two.SquurlLibrary", directoryHint: .isDirectory)
        #expect(opened.receive([first]))
        #expect(opened.receive([URL(filePath: "/tmp/a.png"), last]))
        #expect(arrivals == 3 && libraries == 2)
        #expect(opened.takeLibrary() == last)
        #expect(opened.takeLibrary() == nil)
        opened.libraryOpened()
        #expect(try await paths(opened) == ["/tmp/a.png"])
        #expect(try await paths(opened) == [])
        // Also with a library that did not open.
        opened.libraryUnavailable()
        #expect(opened.receive([first]))
        #expect(opened.takeLibrary() == first)
    }

    /// While the library's disk is away, whoever asks gets nothing: the window begins anew with the
    /// library, and it is that one which gets what was given meanwhile.
    @Test func whatIsGivenWhileTheLibraryIsAwayWaitsForTheNextWindow() async throws {
        let (opened, _) = makeOpened()
        let asked = Task { try json(await opened.ask())["paths"] as? [String] }
        for _ in 0..<100 where opened.askingCount == 0 { await Task.yield() }
        opened.libraryWent()
        #expect(try await asked.value == [])
        #expect(opened.receive([URL(filePath: "/tmp/a.png")]))
        #expect(try await paths(opened) == [])
        opened.libraryOpened()
        #expect(try await paths(opened) == ["/tmp/a.png"])
        // And again, once it has been open.
        opened.libraryWent()
        #expect(opened.receive([URL(filePath: "/tmp/b.png")]))
        #expect(try await paths(opened) == [])
        opened.libraryOpened()
        #expect(try await paths(opened) == ["/tmp/b.png"])
    }

    // The page's start ask can come before the library opens (smoke-debug.sh saw it): it waits,
    // since the event that would tell the page later never reaches a window that has not drawn.
    @Test func anAskWhileTheLibraryOpensWaitsForIt() async throws {
        let (opened, _) = makeOpened()
        var available = 0
        opened.onAvailable = { available += 1 }
        opened.receive([URL(filePath: "/tmp/a.png")])
        let asked = Task { try json(await opened.ask())["paths"] as? [String] }
        for _ in 0..<100 where opened.askingCount == 0 { await Task.yield() }
        #expect(opened.askingCount == 1)
        opened.libraryOpened()
        #expect(try await asked.value == ["/tmp/a.png"])
        // The waiting ask took the hold: no event, and nothing left.
        #expect(available == 0)
        #expect(try await json(await opened.ask())["paths"] as? [String] == [])

        let (failed, _) = makeOpened()
        failed.receive([URL(filePath: "/tmp/b.png")])
        let refused = Task { try json(await failed.ask())["paths"] as? [String] }
        for _ in 0..<100 where failed.askingCount == 0 { await Task.yield() }
        #expect(failed.askingCount == 1)
        failed.libraryUnavailable()
        #expect(try await refused.value == [])
    }

    @Test func theHoldIsBoundedAndKeepsOnlyFileURLs() throws {
        let (opened, _) = makeOpened()
        let many = (0..<(FileIntake.maxFiles + 5)).map { URL(filePath: "/tmp/\($0).png") }
        opened.receive(many + [URL(string: "https://example.com/a.png")!])
        opened.receive([URL(filePath: "/tmp/late.png")])
        #expect(opened.heldCount == FileIntake.maxFiles)
        #expect(!opened.receive([URL(string: "https://example.com/b.png")!]))
    }

    @Test func filesArrivingWhenTheLibraryFailedAreDropped() async throws {
        let (opened, root) = makeOpened()
        defer { try? FileManager.default.removeItem(at: root) }
        opened.receive([URL(filePath: "/tmp/a.png")])
        #expect(opened.receive(picture: Data([0x89, 0x50]), ext: "png"))
        let kept = try #require(
            try? FileManager.default.contentsOfDirectory(atPath: root.path(percentEncoded: false)))
        #expect(kept.count == 1)
        opened.libraryUnavailable()
        #expect(opened.heldCount == 0)
        // The picture's temporary file went with the hold.
        #expect(
            (try? FileManager.default.contentsOfDirectory(atPath: root.path(percentEncoded: false)))
                == [])
        #expect(!opened.receive([URL(filePath: "/tmp/b.png")]))
        #expect(!opened.receive(picture: Data([0x89]), ext: "png"))
        opened.libraryOpened()
        #expect(try await paths(opened) == [])
    }

    @Test func theServicesItemTakesFilesAndPicturesButNoText() async throws {
        let (opened, root) = makeOpened()
        defer { try? FileManager.default.removeItem(at: root) }
        let services = SquurlServices(opened: opened)
        let board = NSPasteboard(name: NSPasteboard.Name("squurl-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        var error: NSString?
        opened.libraryOpened()

        board.clearContents()
        board.writeObjects([URL(filePath: "/tmp/from Finder.heic") as NSURL])
        services.addToSquurl(board, userData: nil, error: &error)
        #expect(try await paths(opened) == ["/tmp/from Finder.heic"])

        board.clearContents()
        board.setString("https://example.com", forType: .string)
        services.addToSquurl(board, userData: nil, error: &error)
        #expect(opened.heldCount == 0)

        board.clearContents()
        board.setData(Data([0x89, 0x50, 0x4E, 0x47]), forType: .png)
        services.addToSquurl(board, userData: nil, error: &error)
        let reply = try json(await opened.take())
        let path = try #require((reply["paths"] as? [String])?.first)
        let token = try #require(reply["release"] as? String)
        #expect(path.hasPrefix(root.path(percentEncoded: false)) && path.hasSuffix(".png"))
        #expect(FileManager.default.contents(atPath: path) == Data([0x89, 0x50, 0x4E, 0x47]))
        #expect(error == nil)

        // Released as a paste is: by the intake's `shell.releasePasted` on the same folder.
        let intake = FileIntake(
            webView: ShellWebView(frame: .zero, configuration: .init()), temporaryRoot: root,
            onQuestion: {})
        try intake.releasePasted(#"{"release":"\#(token)"}"#)
        #expect(!FileManager.default.fileExists(atPath: path))
    }

    @Test func picturesAndFilesAreAnsweredInTurn() async throws {
        let (opened, root) = makeOpened()
        defer { try? FileManager.default.removeItem(at: root) }
        var available = 0
        opened.onAvailable = { available += 1 }
        opened.receive([URL(filePath: "/tmp/a.png")])
        opened.receive(picture: Data([1]), ext: "tiff")
        opened.receive([URL(filePath: "/tmp/b.png")])
        opened.libraryOpened()
        #expect(try await paths(opened) == ["/tmp/a.png"])
        #expect(try await json(await opened.take())["release"] is String)
        #expect(try await paths(opened) == ["/tmp/b.png"])
        #expect(try await paths(opened) == [])
        // Once on opening, then once after each take that left something behind.
        #expect(available == 3)
    }

    /// Odd names, a missing file and a symbolic link are held and answered exactly as a drop
    /// answers them (`items.add` then takes or refuses each as it does a drop's); nothing crashes.
    @Test func oddPathsAreAnsweredAsADropAnswersThem() async throws {
        let (opened, root) = makeOpened()
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "squurl-odd-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.removeItem(at: folder)
            try? FileManager.default.removeItem(at: root)
        }
        let names = [
            "with space.png", "Ünïcødé 写真.png", "new\nline.png", "\u{202E}gnp.exe",
            String(repeating: "a", count: 250) + ".png", "missing.png", "link.png",
        ]
        let urls = names.map { folder.appending(path: $0) }
        let picture = try #require(
            NSBitmapImageRep(
                bitmapDataPlanes: nil, pixelsWide: 2, pixelsHigh: 2, bitsPerSample: 8,
                samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                bytesPerRow: 0, bitsPerPixel: 0)?.representation(using: .png, properties: [:]))
        for url in urls.dropLast(2) { try picture.write(to: url) }
        try FileManager.default.createSymbolicLink(at: urls[6], withDestinationURL: urls[0])
        let board = NSPasteboard(name: NSPasteboard.Name("squurl-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        opened.libraryOpened()

        #expect(opened.receive(urls))
        #expect(await opened.take() == FileIntake.paths(urls))

        board.clearContents()
        board.writeObjects(urls.map { $0 as NSURL })
        var error: NSString?
        SquurlServices(opened: opened).addToSquurl(board, userData: nil, error: &error)
        #expect(try await paths(opened) == urls.map { $0.path(percentEncoded: false) })
        #expect(error == nil)
    }

    /// A paste and a Services picture share the temporary folder; each token releases its own
    /// file only.
    @Test func aPasteAndAServicesPictureAreReleasedApart() async throws {
        let (opened, root) = makeOpened()
        defer { try? FileManager.default.removeItem(at: root) }
        let intake = FileIntake(
            webView: ShellWebView(frame: .zero, configuration: .init()), temporaryRoot: root,
            onQuestion: {})
        let board = NSPasteboard(name: NSPasteboard.Name("squurl-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        intake.pasteboard = board
        opened.libraryOpened()

        board.clearContents()
        board.setData(Data([1, 2]), forType: .png)
        let paste = try json(try await intake.pasteFiles())
        let pastePath = try #require((paste["paths"] as? [String])?.first)
        let pasteToken = try #require(paste["release"] as? String)
        #expect(opened.receive(picture: Data([3, 4]), ext: "png"))
        let sent = try json(await opened.take())
        let sentPath = try #require((sent["paths"] as? [String])?.first)
        let sentToken = try #require(sent["release"] as? String)
        #expect(pastePath != sentPath && pasteToken != sentToken)

        try intake.releasePasted(#"{"release":"\#(pasteToken)"}"#)
        #expect(!FileManager.default.fileExists(atPath: pastePath))
        #expect(FileManager.default.contents(atPath: sentPath) == Data([3, 4]))
        try intake.releasePasted(#"{"release":"\#(sentToken)"}"#)
        #expect(!FileManager.default.fileExists(atPath: sentPath))
    }

    /// A copy that hands over quits before it reads anything the system gave it; the running
    /// copy hears only "show the window", whatever a notification carries.
    @Test func aCopyHandingOverPassesNoFiles() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "squurl-hand-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let location = SocketLocation(
            supportFolder: folder.path(percentEncoded: false), fallbackFolder: nil)
        let bundleID = "com.squurl.test.\(UUID().uuidString)"
        let (opened, _) = makeOpened()
        opened.libraryOpened()
        let shown = Mutex(0)
        let token = SingleInstance.listen(location, bundleID: bundleID, queue: OperationQueue()) {
            shown.withLock { $0 += 1 }
        }
        defer { DistributedNotificationCenter.default().removeObserver(token) }
        DistributedNotificationCenter.default().postNotificationName(
            SingleInstance.showWindowName(bundleID: bundleID),
            object: SingleInstance.canonical(location.supportFolder),
            userInfo: ["paths": ["/tmp/a.png"]], deliverImmediately: true)
        for _ in 0..<500 where shown.withLock({ $0 == 0 }) {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(shown.withLock { $0 } == 1)
        #expect(opened.heldCount == 0)
    }

    /// What the Dock icon, Open With and the Services item take. macOS reads the list before Squurl
    /// runs, so it is written out: each a type that the window takes (`GivenFile.types`), and one that
    /// an app of macOS's own opens, or a double click might come to Squurl for want of another.
    static let mediaTypes = [
        "public.png", "public.jpeg", "public.heic", "public.heif", "public.avif",
        "org.webmproject.webp", "com.compuserve.gif", "com.microsoft.bmp", "public.tiff",
        "public.camera-raw-image", "public.jpeg-xl", "public.jpeg-2000",
        "com.adobe.photoshop-image", "com.adobe.illustrator.ai-image", "com.microsoft.ico",
        "com.apple.icns", "com.truevision.tga-image", "com.ilm.openexr-image", "public.radiance",
        "com.sgi.sgi-image", "public.pbm", "com.microsoft.dds", "com.apple.pict", "com.adobe.pdf",
        "public.movie",
    ]

    @Test func whatTheSystemOffersIsWhatTheWindowTakes() throws {
        let raw = try #require(UTType("public.camera-raw-image"))
        for name in Self.mediaTypes {
            let type = try #require(UTType(name), "\(name)")
            #expect(
                GivenFile.types.contains {
                    type.conforms(to: $0) || type == raw && $0.conforms(to: raw)
                },
                "\(name)")
        }
    }

    /// Info.plist: never the default app for a type, a Services item, the library package.
    @Test func infoPlistDeclaresTypesAsAViewerOnly() throws {
        let url = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../App/Info.plist").standardizedFileURL
        let plist = try #require(
            try PropertyListSerialization.propertyList(from: Data(contentsOf: url), format: nil)
                as? [String: Any])
        let documents = try #require(plist["CFBundleDocumentTypes"] as? [[String: Any]])
        #expect(!documents.isEmpty)
        // Its own type first: a collection saved as a file, which no other app opens.
        let own = documents[0]
        #expect(own["LSItemContentTypes"] as? [String] == ["com.squurl.collection"])
        #expect(own["LSHandlerRank"] as? String == "Owner")
        #expect(own["CFBundleTypeRole"] as? String == "Viewer")
        #expect(own["CFBundleTypeIconFile"] as? String == "CollectionFile")
        // And its library, which a double click opens: a package, so that Finder does not look into it.
        let library = documents[1]
        #expect(library["LSItemContentTypes"] as? [String] == ["com.squurl.library"])
        #expect(library["LSHandlerRank"] as? String == "Owner")
        #expect(library["CFBundleTypeRole"] as? String == "Editor")
        #expect(library["LSTypeIsPackage"] as? Bool == true)
        let others = documents.dropFirst(2)
        for document in others { #expect(document["CFBundleTypeRole"] as? String == "Viewer") }
        // Then what shows as a picture, and folders, which the Dock icon takes. An Eagle library is
        // taken there alone: a double click on one is never Squurl's, whatever else is installed.
        let given = others.map { $0["LSItemContentTypes"] as? [String] }
        #expect(given == [Self.mediaTypes, ["public.folder"], [FileIntakeTests.libraryType]])
        let ranks = others.map { $0["LSHandlerRank"] as? String }
        #expect(ranks == ["Alternate", "Alternate", "None"])
        #expect(plist["CFBundleURLTypes"] == nil)
        let service = try #require((plist["NSServices"] as? [[String: Any]])?.first)
        #expect(service["NSMessage"] as? String == "addToSquurl")
        #expect(service["NSSendFileTypes"] as? [String] == Self.mediaTypes)
        #expect((service["NSMenuItem"] as? [String: String])?["default"] == "Add to Squurl")
        let sendTypes = try #require(service["NSSendTypes"] as? [String])
        #expect(Set(sendTypes) == ["public.png", "public.jpeg", "public.tiff"])
        #expect(
            SquurlServices.instancesRespond(to: NSSelectorFromString("addToSquurl:userData:error:"))
        )
        let exported = try #require(
            (plist["UTExportedTypeDeclarations"] as? [[String: Any]])?.first)
        #expect(exported["UTTypeIdentifier"] as? String == "com.squurl.library")
        #expect(exported["UTTypeDescription"] as? String == "Squurl Library")
        #expect((exported["UTTypeConformsTo"] as? [String])?.contains("com.apple.package") == true)
        let tags = exported["UTTypeTagSpecification"] as? [String: [String]]
        #expect(tags?["public.filename-extension"] == ["squurllibrary"])
        let collection = try #require(
            (plist["UTExportedTypeDeclarations"] as? [[String: Any]])?.last)
        #expect(collection["UTTypeIdentifier"] as? String == "com.squurl.collection")
        #expect(collection["UTTypeIconFile"] as? String == "CollectionFile")
        // Never a ZIP to macOS, or a browser might unpack what it has just downloaded.
        #expect(
            collection["UTTypeConformsTo"] as? [String] == ["public.data", "public.content"])
        let ending = collection["UTTypeTagSpecification"] as? [String: [String]]
        #expect(ending?["public.filename-extension"] == ["squurl"])
    }
}
