import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// A made-up folder tree, removed afterwards.
final class Tree {
    let root: URL

    init() throws {
        root = FileManager.default.temporaryDirectory
            .appending(path: "squurl-facts-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    deinit { try? FileManager.default.removeItem(at: root) }

    @discardableResult
    func file(_ path: String, bytes: Int) throws -> URL {
        let url = root.appending(path: path)
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(repeating: 7, count: bytes).write(to: url)
        return url
    }

    func link(_ path: String, to target: URL) throws {
        let url = root.appending(path: path)
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(at: url, withDestinationURL: target)
    }
}

@Suite struct AppPlaceTests {
    @Test(
        arguments: [
            ("/private/var/folders/ab/cdef/T/AppTranslocation/0A1B/d/Squurl.app", "translocated"),
            ("/Applications/AppTranslocation/Squurl.app", "translocated"),
            ("/var/folders/ab/cdef/T/Squurl.app/Contents/Helpers", "temporary"),
            ("/tmp/Squurl.app", "temporary"),
            ("/private/tmp/x/Squurl.app", "temporary"),
            ("/Volumes/Squurl 1.0/Squurl.app", "disk_image"),
            ("/Applications/Squurl.app", nil),
            ("/Users/Shared/Apps/Squurl.app/Contents/Helpers", nil),
        ] as [(String, String?)])
    func eachPlaceOnAMadeUpPath(_ path: String, _ place: String?) {
        // Every volume counts as read-only here; only a path under /Volumes is a disk image.
        let judged = AppPlace.transient(URL(filePath: path), readOnly: { _ in true })
        #expect(judged?.rawValue == place, "\(path)")
    }

    @Test func aWritableVolumeOrOneThatIsNotThereStaysPut() {
        let mounted = URL(filePath: "/Volumes/Squurl 1.0/Squurl.app")
        #expect(AppPlace.transient(mounted, readOnly: { _ in false }) == nil)
        #expect(AppPlace.transient(URL(filePath: "/Volumes/NoSuchVolume/Squurl.app")) == nil)
        let temporary = FileManager.default.temporaryDirectory.appending(path: "x/Squurl.app")
        #expect(AppPlace.transient(temporary) == .temporary)
    }

    @Test func theBuildIsTheBundlesOwn() throws {
        let tree = try Tree()
        let plist = try PropertyListSerialization.data(
            fromPropertyList: ["CFBundleVersion": "42", "CFBundleIdentifier": "com.example.facts"],
            format: .xml, options: 0)
        try plist.write(to: tree.file("Made Up.app/Contents/Info.plist", bytes: 0))
        #expect(AppPlace.build(of: tree.root.appending(path: "Made Up.app")) == "42")
        try tree.file("Bare.app/Contents/MacOS/Bare", bytes: 1)
        #expect(AppPlace.build(of: tree.root.appending(path: "Bare.app")) == nil)
    }
}

@Suite struct LibrarySizeTests {
    @Test(arguments: [
        (
            "/Users/someone/Pictures/Squurl/Main.squurllibrary/",
            "~/Pictures/Squurl/Main.squurllibrary"
        ),
        ("/Users/someone", "~"),
        ("/Users/someone2/Main.squurllibrary", "/Users/someone2/Main.squurllibrary"),
        ("/Volumes/Disk/Main.squurllibrary", "/Volumes/Disk/Main.squurllibrary"),
    ])
    func theHomeFolderIsWrittenAsATilde(_ folder: String, _ shown: String) {
        let home = URL(filePath: "/Users/someone/", directoryHint: .isDirectory)
        #expect(LibrarySize.display(URL(filePath: folder), home: home) == shown)
        #expect(
            !LibrarySize.display(URL(filePath: folder), home: home).hasPrefix("/Users/someone/"))
    }

    @Test func measuredOffTheRequestPathAndAgainOnceTheSizeIsOld() async throws {
        let tree = try Tree()
        let library = tree.root.appending(path: "Main.squurllibrary", directoryHint: .isDirectory)
        try tree.file("Main.squurllibrary/squurl.db", bytes: 100)
        try tree.file("Main.squurllibrary/originals/ab/itm_1.png", bytes: 250)
        try tree.file("Main.squurllibrary/derived/itm_1/.thumb", bytes: 50)
        let clock = TestClock()
        let size = LibrarySize(folder: library, home: tree.root, now: { clock.now })

        #expect(size.bytes() == nil, "answered before the first measurement ends")
        await size.settle()
        #expect(size.bytes() == 400)

        // Asked again at once: the newest value, and no new measurement.
        try tree.file("Main.squurllibrary/originals/cd/itm_2.png", bytes: 1000)
        clock.advance(LibrarySize.maxAge)
        #expect(size.bytes() == 400)
        await size.settle()
        #expect(size.bytes() == 400)

        // Older than that: answered at once with the old value, measured again behind it.
        clock.advance(1)
        #expect(size.bytes() == 400)
        await size.settle()
        #expect(size.bytes() == 1400)
    }

    @Test func linksAreNotFollowedOutOfTheLibrary() throws {
        let tree = try Tree()
        let outside = try tree.file("Outside/huge.mov", bytes: 5000)
        try tree.file("Main.squurllibrary/squurl.db", bytes: 10)
        try tree.link("Main.squurllibrary/originals", to: outside.deletingLastPathComponent())
        try tree.link("Main.squurllibrary/movie.mov", to: outside)
        #expect(LibrarySize.walk(tree.root.appending(path: "Main.squurllibrary")) == 10)
        #expect(LibrarySize.walk(tree.root.appending(path: "Missing.squurllibrary")) == nil)
    }

    @Test(arguments: [
        // A mark, a joiner or a selector right after the home's slash joins it into one
        // Character; the home is still a whole component.
        ("/Users/al/\u{301}Lib", "~/\u{301}Lib"),
        ("/Users/al/\u{200D}Lib", "~/\u{200D}Lib"),
        ("/Users/al/\u{FE0F}Lib", "~/\u{FE0F}Lib"),
        // Whatever the folder's name holds is kept as it is.
        ("/Users/al/\u{202E}gpj.\n\u{7}\u{200B}Lib", "~/\u{202E}gpj.\n\u{7}\u{200B}Lib"),
        ("/Users/alice/Lib", "/Users/alice/Lib"),
        ("/Users/al\u{301}/Lib", "/Users/al\u{301}/Lib"),
        ("/Users/al//Lib/./", "~/Lib"),
    ])
    func onlyAWholeComponentIsTheHome(_ folder: String, _ shown: String) {
        let home = URL(filePath: "/Users/al")
        #expect(LibrarySize.display(URL(filePath: folder), home: home) == shown)
        // The same letters composed or decomposed are the same folder.
        let composed = URL(filePath: "/Users/J\u{F6}rg")
        #expect(
            LibrarySize.display(URL(filePath: "/Users/Jo\u{308}rg/Lib"), home: composed) == "~/Lib")
    }

    @Test func aLinkOrAnotherLetterCaseInTheHomesPathIsStillTheHome() throws {
        let tree = try Tree()
        try tree.file("Real/Pictures/Squurl/squurl.db", bytes: 1)
        let (real, linked) = (
            tree.root.appending(path: "Real"), tree.root.appending(path: "Linked")
        )
        try FileManager.default.createSymbolicLink(at: linked, withDestinationURL: real)
        // The temporary folder is itself behind a link (/var is /private/var).
        #expect(real.path(percentEncoded: false).hasPrefix("/var/"))
        let library = "Pictures/Squurl"
        #expect(LibrarySize.display(real.appending(path: library), home: linked) == "~/" + library)
        #expect(LibrarySize.display(linked.appending(path: library), home: real) == "~/" + library)
        let resolved = real.resolvingSymlinksInPath().appending(path: library)
        #expect(LibrarySize.display(resolved, home: real) == "~/" + library)
        let values = try real.resourceValues(forKeys: [.volumeSupportsCaseSensitiveNamesKey])
        if values.volumeSupportsCaseSensitiveNames == false {
            let other = tree.root.appending(path: "REAL/pictures/Squurl")
            #expect(LibrarySize.display(other, home: real) == "~/" + library)
        }
    }

    @Test func aLockedFolderALockedFileAHardLinkOrAVanishedLibraryStayWellFormed() async throws {
        let tree = try Tree()
        let library = tree.root.appending(path: "Main.squurllibrary")
        try tree.file("Main.squurllibrary/squurl.db", bytes: 10)
        let shut = try tree.file("Main.squurllibrary/shut/a.png", bytes: 100)
            .deletingLastPathComponent()
        let locked = try tree.file("Main.squurllibrary/locked.png", bytes: 1000)
        try FileManager.default.linkItem(at: locked, to: library.appending(path: "hard.png"))
        let manager = FileManager.default
        try manager.setAttributes([.posixPermissions: 0], ofItemAtPath: shut.path)
        try manager.setAttributes([.posixPermissions: 0], ofItemAtPath: locked.path)
        // A folder that cannot be listed is skipped; a file that cannot be read still has a
        // size; a hard link is one more regular file, counted again.
        #expect(LibrarySize.walk(library) == 10 + 1000 + 1000)
        try manager.setAttributes([.posixPermissions: 0o755], ofItemAtPath: shut.path)

        // A library that is gone keeps the newest size measured.
        let clock = TestClock()
        let size = LibrarySize(folder: library, home: tree.root, now: { clock.now })
        _ = size.bytes()
        await size.settle()
        try manager.removeItem(at: library)
        clock.advance(61)
        #expect(size.bytes() == 2110)
        await size.settle()
        #expect(size.bytes() == 2110)
        withExtendedLifetime(tree) {}
    }
}

@Suite struct SettingsFactsCommandTests {
    @Test func appInfoSaysTheVersionAndInsideABundleItsBuildAndPlace() async throws {
        let fixture = Fixture()
        var r = await fixture.call("app.info")
        #expect(r.result as NSDictionary? == ["version": AppVersion.current], "\(r.json)")

        let tree = try Tree()
        let plist = try PropertyListSerialization.data(
            fromPropertyList: ["CFBundleVersion": "7"], format: .xml, options: 0)
        try plist.write(to: tree.file("Squurl.app/Contents/Info.plist", bytes: 0))
        fixture.appBundle = tree.root.appending(path: "Squurl.app")
        fixture.relaunch()
        r = await fixture.call("app.info")
        let expected: NSDictionary = [
            "version": AppVersion.current, "build": "7", "transientPlace": "temporary",
        ]
        #expect(r.result as NSDictionary? == expected, "\(r.json)")
    }

    @Test func libraryStorageWritesHomeAsATildeAndAnswersBeforeMeasuring() async throws {
        let tree = try Tree()
        try tree.file("Pictures/Squurl/Main.squurllibrary/squurl.db", bytes: 64)
        let fixture = Fixture()
        fixture.home = tree.root
        fixture.library = tree.root.appending(path: "Pictures/Squurl/Main.squurllibrary")
        fixture.relaunch()
        let first = await fixture.call("library.storage")
        let expected: NSDictionary = ["displayPath": "~/Pictures/Squurl/Main.squurllibrary"]
        #expect(first.result as NSDictionary? == expected, "\(first.json)")
        await fixture.service.size?.settle()
        let second = await fixture.call("library.storage")
        #expect(second.result?["bytes"] as? Int == 64, "\(second.json)")
        #expect(!(second.json.description.contains(tree.root.path(percentEncoded: false))))
    }

    /// Settings opened, a few things added, Settings opened again some seconds later.
    @Test func aLibraryThatGrewIsMeasuredAgainSecondsLater() async throws {
        let tree = try Tree()
        try tree.file("Main.squurllibrary/squurl.db", bytes: 64)
        let fixture = Fixture()
        fixture.home = tree.root
        fixture.library = tree.root.appending(path: "Main.squurllibrary")
        fixture.relaunch()
        _ = await fixture.call("library.storage")
        await fixture.service.size?.settle()
        try tree.file("Main.squurllibrary/blobs/video", bytes: 5_000)
        fixture.clock.advance(5)
        // The size measured before, at once; the next ask has the new one.
        let old = await fixture.call("library.storage")
        #expect(old.result?["bytes"] as? Int == 64, "\(old.json)")
        await fixture.service.size?.settle()
        let new = await fixture.call("library.storage")
        #expect(new.result?["bytes"] as? Int == 5_064, "\(new.json)")
    }

    @Test func withoutALibraryItFailsInTheApp() async {
        let r = await Fixture().call("library.storage")
        #expect(r.code == "INTERNAL", "\(r.json)")
    }

    @Test func noRequestWaitsOnTheWalkAndOneWalkRunsAtATime() async throws {
        let tree = try Tree()
        let gate = DispatchSemaphore(value: 0)
        let walks = Mutex(0)
        let fixture = Fixture()
        fixture.home = tree.root
        fixture.library = tree.root.appending(path: "Main.squurllibrary")
        // The first walk lasts until it is let go, as a walk of a very large library would.
        fixture.walk = { _ in
            if walks.withLock({
                $0 += 1
                return $0
            }) == 1 {
                gate.wait()
            }
            return 50_000
        }
        fixture.relaunch()
        // Only a guard against hanging lets the walk go on its own; it records that it did, and an
        // answer that came after it fails the test. The proof is the order of events, not time.
        let guardOpened = Mutex(false)
        let guardWork = DispatchWorkItem {
            guardOpened.withLock { $0 = true }
            gate.signal()
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + 60, execute: guardWork)
        defer { guardWork.cancel() }
        let first = await fixture.call("library.storage")
        #expect(first.result != nil && first.result?["bytes"] == nil, "\(first.json)")
        // (i) The walk has begun and is held at the gate before anything else is asked.
        while walks.withLock({ $0 }) == 0, !guardOpened.withLock({ $0 }) {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(walks.withLock { $0 } == 1)
        // (ii) Every answer comes back while the gate is still closed: none waits on the walk.
        for _ in 0..<3 {
            fixture.clock.advance(61)
            let r = await fixture.call("library.storage")
            #expect(r.result != nil && r.result?["bytes"] == nil, "\(r.json)")
        }
        #expect((await fixture.call("app.info")).result != nil)
        #expect((await fixture.call("clients.list")).result != nil)
        #expect(!guardOpened.withLock { $0 }, "an answer waited for the walk")
        // (iii) Still one walk while the gate is closed; then it opens and the size settles.
        #expect(walks.withLock { $0 } == 1, "one walk at a time")

        gate.signal()
        await fixture.service.size?.settle()
        let measured = await fixture.call("library.storage")
        #expect(measured.result?["bytes"] as? Int == 50_000, "\(measured.json)")
        await fixture.service.size?.settle()
    }

    @Test func aPhoneIsRefusedBoth() async throws {
        let fixture = Fixture()
        let made = try await fixture.create(
            "iphone", kind: "phone", scopes: ["add"], setup: "iphone")
        var phone = ClientIdentity.app(id: ClientID(unchecked: try #require(made["id"] as? String)))
        (phone.kind, phone.label, phone.scopes) = (.phone, "iphone", [.add, .settings])
        for command in ["app.info", "library.storage"] {
            let r = await fixture.call(command, as: phone)
            #expect(r.result == nil && r.code == "SCOPE_DENIED", "\(command): \(r.json)")
        }
    }

    @Test func aPathPastTheLimitFailsWholeAndOneAtTheLimitIsAnswered() async throws {
        let fixture = Fixture()
        fixture.home = URL(filePath: "/Users/someone")
        let atLimit = "/" + String(repeating: "x", count: 1023)
        for (path, answered) in [(atLimit, true), (atLimit + "y", false)] {
            fixture.library = URL(filePath: path)
            fixture.relaunch()
            let r = await fixture.call("library.storage")
            let shown = r.result?["displayPath"] as? String
            #expect(answered ? shown == atLimit : r.code == "INTERNAL", "\(r.json)")
            await fixture.service.size?.settle()
        }
    }
}
