import Foundation
import SquurlModels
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

    @Test func measuredOffTheRequestPathAndAgainAfterAMinute() async throws {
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

        // A minute has not passed: the newest value, and no new measurement.
        try tree.file("Main.squurllibrary/originals/cd/itm_2.png", bytes: 1000)
        clock.advance(59)
        #expect(size.bytes() == 400)
        await size.settle()
        #expect(size.bytes() == 400)

        // Older than a minute: answered at once with the old value, measured again behind it.
        clock.advance(2)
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

    @Test func withoutALibraryItFailsInTheApp() async {
        let r = await Fixture().call("library.storage")
        #expect(r.code == "INTERNAL", "\(r.json)")
    }
}
