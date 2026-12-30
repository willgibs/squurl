import CoreGraphics
import Foundation
import ImageIO
import SquurlModels
import SquurlTestKit
import Synchronization
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest
@testable import SquurlStore

/// The small pictures of a library seen whole: what lies on the sheets, what leaves them, and that
/// they can be lost.
@Suite struct SmallPicturesTests {
    let scratch: Scratch
    var folder: URL { scratch.url.appending(path: "Small", directoryHint: .isDirectory) }

    init() throws { scratch = try Scratch() }

    static let ids = (0..<2100).map { _ in ItemID.generate() }
    static func mark(_ n: Int) -> FileMark { FileMark(byteSize: Int64(n), modified: 1_798_200_000) }

    /// One color all over, another for each.
    static func color(_ n: Int) -> (UInt8, UInt8, UInt8) {
        (UInt8(n * 37 % 256), UInt8(n * 91 % 256), UInt8(n * 53 % 256))
    }
    static func picture(_ n: Int, mark: FileMark? = nil, as other: Int? = nil) throws
        -> SmallPicture
    {
        let color = color(other ?? n)
        let image = Fixtures.plain(color)
        return try #require(SmallPicture(ids[n], mark ?? Self.mark(n), of: image))
    }

    /// The color in the middle of the picture at `place` of an answer.
    static func middle(_ pixels: Data, _ place: Int, side: Int) -> [Int] {
        let at = place * side * side * 4 + (side / 2 * side + side / 2) * 4
        return pixels[at..<at + 3].map(Int.init)
    }
    static func isNear(_ one: [Int], _ color: (UInt8, UInt8, UInt8)) -> Bool {
        zip(one, [color.0, color.1, color.2]).allSatisfy { abs($0 - Int($1)) <= 14 }
    }

    func wanted(_ which: [Int]) -> [(id: ItemID, mark: FileMark)] {
        which.map { (Self.ids[$0], Self.mark($0)) }
    }

    @Test(arguments: [8, 16, 32, 64]) func aPictureIsFoundWhereverItLies(side: Int) async throws {
        let small = SmallPictures(folder: folder)
        // One sheet is full and closed, and the next has begun.
        try await small.put((0..<1100).map { try Self.picture($0) })
        // As another start of the app finds them.
        for sheets in [small, SmallPictures(folder: folder)] {
            let asked = [1099, 0, 31, 32, 1023, 1024, 555]
            let (pixels, there) = await sheets.rows(wanted(asked), side: side)
            #expect(there == Array(repeating: true, count: asked.count))
            #expect(pixels.count == asked.count * side * side * 4)
            for (place, n) in asked.enumerated() {
                #expect(Self.isNear(Self.middle(pixels, place, side: side), Self.color(n)))
            }
            #expect(await sheets.missing(wanted([3, 1100])) == [Self.ids[1100]])
        }
    }

    @Test func whatIsAnotherPictureNowIsNotShownAsItWas() async throws {
        let small = SmallPictures(folder: folder)
        try await small.put((0..<1100).map { try Self.picture($0) })
        let new = FileMark(byteSize: 7, modified: 1_798_200_001)
        let asked = [(id: Self.ids[5], mark: new)]
        #expect(await small.rows(asked, side: 64).there == [false])
        try await small.put([try Self.picture(5, mark: new, as: 900)])
        let (pixels, there) = await small.rows(asked, side: 64)
        #expect(there == [true])
        #expect(Self.isNear(Self.middle(pixels, 0, side: 64), Self.color(900)))
        #expect(await small.count == 1100)
        // A copy of the library, as it was before, does not get the new one.
        #expect(await small.rows(wanted([5]), side: 64).there == [false])
    }

    /// The brightest there is in a cell of the picture a full sheet ends with.
    static func brightest(_ cell: Int, _ file: URL) throws -> UInt8 {
        let jpeg = Data(try Data(contentsOf: file).dropFirst(40 + 48 * SmallPictures.onSheet))
        let (source, _) = try #require(MediaProbe.imageSource(jpeg))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let side = SmallPictures.side
        let (x, y) = (cell % SmallPictures.along * side, cell / SmallPictures.along * side)
        let one = try #require(image.cropping(to: CGRect(x: x, y: y, width: side, height: side)))
        let pixels = [UInt8](try #require(SmallPicture(ids[0], mark(0), of: one)).pixels)
        // The fourth byte of a pixel says nothing.
        return pixels.indices.filter { $0 % 4 != 3 }.map { pixels[$0] }.max() ?? 0
    }
    static func has(_ n: Int, _ file: URL) throws -> Bool {
        try Data(contentsOf: file).range(of: Data(ids[n].rawValue.utf8)) != nil
    }

    @Test func whatIsDeletedLeavesTheFiles() async throws {
        let small = SmallPictures(folder: folder)
        try await small.put((0..<1100).map { try Self.picture($0) })
        let (full, open) = (folder.appending(path: "0.sheet"), folder.appending(path: "1.open"))
        #expect(try Self.has(40, full) && Self.has(1050, open))
        await small.remove([Self.ids[40], Self.ids[1050]])
        #expect(await small.count == 1098)
        #expect(try !Self.has(40, full) && !Self.has(1050, open))
        let place = Sheet.placeBytes
        let left = try Data(contentsOf: open)[(1050 - 1024) * place..<(1051 - 1024) * place]
        #expect(left == Data(count: place))
        // Nor is it on the compressed picture.
        let sheet = try #require(Sheet(closed: full, side: 64))
        #expect(sheet.pixels(40, of: (Self.ids[40], Self.mark(40))) == nil)
        #expect(sheet.pixels(41, of: (Self.ids[41], Self.mark(41))) != nil)
        let (gone, beside) = try (Self.brightest(40, full), Self.brightest(41, full))
        #expect(gone <= 3 && beside > 40)
        // Its neighbors are as they were, for another start too.
        let again = SmallPictures(folder: folder)
        let (pixels, there) = await again.rows(wanted([39, 40, 41, 1049]), side: 64)
        #expect(there == [true, false, true, true])
        #expect(Self.isNear(Self.middle(pixels, 0, side: 64), Self.color(39)))
        #expect(Self.isNear(Self.middle(pixels, 2, side: 64), Self.color(41)))
        // Deleted on another Mac.
        await again.keepOnly(Set(Self.ids[0..<20]))
        // So few are left on the full sheet that they are made again.
        #expect(await again.count == 0)
        #expect(await again.missing(wanted([0])).count == 1)
    }

    @Test func whatIsLostOrDamagedIsAskedForAnew() async throws {
        let small = SmallPictures(folder: folder)
        try await small.put((0..<1100).map { try Self.picture($0) })
        let full = folder.appending(path: "0.sheet")
        var bytes = try Data(contentsOf: full)
        // As long as it was and with its end, but not what was written.
        bytes.resetBytes(in: bytes.count / 2..<bytes.count / 2 + 4096)
        try bytes.write(to: full)
        let open = try FileHandle(forUpdating: folder.appending(path: "1.open"))
        try open.seek(toOffset: UInt64(Sheet.placeBytes * 5 + 9000))
        try open.write(contentsOf: Data(count: 100))
        try open.truncate(atOffset: UInt64(Sheet.placeBytes * 21 / 2))
        try open.close()
        for sheets in [small, SmallPictures(folder: folder)] {
            let there = await sheets.rows(wanted([0, 1029, 1033, 1034, 1090]), side: 16).there
            #expect(there == [false, false, true, false, false])
            #expect(await sheets.missing(wanted([0, 1029, 1033, 1034])).count == 3)
        }
        let again = SmallPictures(folder: folder)
        try await again.put([try Self.picture(1034)])
        #expect(await again.rows(wanted([1033, 1034]), side: 16).there == [true, true])
        // Even with all of it gone while it is used.
        try FileManager.default.removeItem(at: folder)
        try await again.put([try Self.picture(0)])
        #expect(await again.rows(wanted([0, 1033]), side: 16).there == [true, false])
    }

    @Test func oneThatIsGivenTwiceIsThereOnce() async throws {
        let small = SmallPictures(folder: folder)
        try await small.put([try Self.picture(0), try Self.picture(1), try Self.picture(0)])
        #expect(await small.count == 2)
        await small.remove([Self.ids[0]])
        let open = folder.appending(path: "0.open")
        #expect(try !Self.has(0, open) && Self.has(1, open))
    }

    @Test func aFullSheetThatWasNotClosedYetIsUsed() async throws {
        try await SmallPictures(folder: folder).put((0..<1024).map { try Self.picture($0) })
        let open = folder.appending(path: "0.open").path
        #expect(FileManager.default.fileExists(atPath: open))
        let again = SmallPictures(folder: folder)
        #expect(await again.rows(wanted([0, 1023]), side: 16).there == [true, true])
        try await again.put([try Self.picture(1024)])
        #expect(await again.rows(wanted([0, 1023, 1024]), side: 16).there == [true, true, true])
        #expect(!FileManager.default.fileExists(atPath: open))
    }

    @Test func whatIsNoSheetGoes() async throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for name in ["9223372036854775807.sheet", "-1.open", "007.sheet", "3.sheet", "notes.txt"] {
            try Data(repeating: 7, count: 200_000).write(to: folder.appending(path: name))
        }
        let small = SmallPictures(folder: folder)
        try await small.put([try Self.picture(0)])
        #expect(await small.rows(wanted([0]), side: 16).there == [true])
        let left = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        #expect(left.count == 1 && left.allSatisfy { $0.hasSuffix(".open") })
    }

    /// What would take more memory than it may is not there, and is read from its previews.
    @Test func onlySoManySheetsAreHeld() async throws {
        let small = SmallPictures(folder: folder, held: 20 * 1024 * 1024)
        try await small.put((0..<2050).map { try Self.picture($0) })
        // Two lie on the first sheet, one on the second, and one on that which is being filled.
        let asked = wanted([1500, 0, 1, 2049])
        #expect(await small.rows(asked, side: 64).there == [false, true, true, true])
        #expect(await small.rows(asked, side: 32).there == [true, true, true, true])
    }

    /// Several answers at once, as the window asks, while the sheet they read fills up and is closed.
    @Test func whoAsksWhileASheetIsClosedGetsWhatIsThere() async throws {
        let small = SmallPictures(folder: folder)
        try await small.put((0..<1000).map { try Self.picture($0) })
        let rest = try (1000..<1060).map { try Self.picture($0) }
        try await withThrowingTaskGroup(of: Void.self) { group in
            group.addTask { for one in rest { try await small.put([one]) } }
            for n in 0..<16 {
                let side = [8, 64, 16, 32][n % 4]
                let which = [n, 999 - n]
                let asked = wanted(which)
                group.addTask {
                    let (pixels, there) = await small.rows(asked, side: side)
                    #expect(there == [true, true])
                    #expect(pixels.count == 2 * side * side * 4)
                    for (place, n) in which.enumerated() {
                        #expect(Self.isNear(Self.middle(pixels, place, side: side), Self.color(n)))
                    }
                }
            }
            try await group.waitForAll()
        }
        #expect(await small.count == 1060)
    }

    @Test func aClearOneIsNotedAndNotTriedAgain() async throws {
        let small = SmallPictures(folder: folder)
        try await small.put([try Self.picture(0), try Self.picture(1)])
        await small.noteClear([Self.ids[1]: Self.mark(1), Self.ids[2]: Self.mark(2)])
        let again = SmallPictures(folder: folder)
        #expect(await again.missing(wanted([0, 1, 2])).isEmpty)
        #expect(await again.rows(wanted([0, 1, 2]), side: 64).there == [true, false, false])
        // It is another picture now, or gone.
        let new = FileMark(byteSize: 7, modified: 1_798_200_001)
        #expect(await again.missing([(id: Self.ids[1], mark: new)]) == [Self.ids[1]])
        await again.keepOnly([Self.ids[0]])
        let noted = try Data(contentsOf: folder.appending(path: "clear.list"))
        #expect(noted.isEmpty)
        #expect(await again.missing(wanted([1, 2])).count == 2)
    }

    @Test func whatNobodyLooksAtGoesAfterAWhile() throws {
        let files = FileManager.default
        let old = Date(timeIntervalSinceNow: -61 * 24 * 3600)
        let names = (0..<3).map { _ in LibraryID.generate().rawValue } + ["Something Else"]
        for name in names {
            try files.createDirectory(
                at: folder.appending(path: name), withIntermediateDirectories: true)
        }
        for name in [names[0], names[2], names[3]] {
            try files.setAttributes(
                [.modificationDate: old], ofItemAtPath: folder.appending(path: name).path)
        }
        // The third is open.
        let since = Date(timeIntervalSinceNow: -SmallPictureDesk.unused)
        SmallPictures.clear(in: folder, since: since, except: names[2])
        #expect(try Set(files.contentsOfDirectory(atPath: folder.path)) == Set(names[1...]))
    }

    /// Its copies cost nothing to make again, so they go as soon as it is known to be gone.
    @Test func whatIsOfALibraryThatWasThrownAwayGoes() async throws {
        let files = FileManager.default
        let home = scratch.url.appending(path: "Pictures", directoryHint: .isDirectory)
        let places = [
            "there": home.appending(path: "There.squurllibrary"),
            "thrown away": home.appending(path: "Gone.squurllibrary"),
            "on a disk that is away": scratch.url.appending(path: "Disk/Away.squurllibrary"),
        ]
        var names: [String: String] = [:]
        for (what, place) in places {
            let name = LibraryID.generate().rawValue
            names[what] = name
            let small = SmallPictures(folder: folder.appending(path: name))
            await small.begin(for: place)
            try await small.put([try Self.picture(0)])
            // What it notes is no sheet, and stays.
            #expect(await SmallPictures(folder: folder.appending(path: name)).count == 1)
        }
        try files.createDirectory(
            at: home.appending(path: "There.squurllibrary"), withIntermediateDirectories: true)
        SmallPictures.clear(in: folder, since: .distantPast, except: "")
        let left = try Set(files.contentsOfDirectory(atPath: folder.path))
        #expect(left == Set([names["there"], names["on a disk that is away"]].compactMap { $0 }))
    }

    // MARK: From a library

    /// They belong to this Mac's window. In the library they would be synced, backed up and moved.
    @Test func nothingOfThemLiesInTheLibrary() async throws {
        let h = try Harness()
        var ids: [ItemID] = []
        for n in 0..<2 {
            let file = try Fixtures.write(
                Fixtures.image(width: 300, height: 200, seed: n + 1),
                to: h.scratch.file("\(n).png"), type: .png)
            ids.append(try await h.worker.add(file: file).itemID)
        }
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let library = h.store.package.root.path
        func files() -> Set<String> {
            Set(FileManager.default.enumerator(atPath: library)?.allObjects as? [String] ?? [])
        }
        let before = files()
        #expect(before.contains { $0.contains("thumb256") })
        var configuration = IngestConfiguration(pauseReason: { nil })
        (configuration.backlogStart, configuration.backlogPause) = (.zero, .zero)
        let desk = SmallPictureDesk(store: h.store, root: folder, configuration: configuration)
        #expect(await desk.answer([ids[0]], side: 32).first == 1)
        await desk.fill()
        #expect(files() == before)
        let own = folder.appending(path: h.store.manifest.id.rawValue)
        let made = try FileManager.default.contentsOfDirectory(atPath: own.path)
        #expect(made.sorted() == ["0.open", "library.path"])
        await h.finish()
    }

    @Test func aLibrarysPicturesAreMadeOnceAndGoWithTheirItems() async throws {
        let h = try Harness()
        let colors: [(UInt8, UInt8, UInt8)] = [(30, 160, 60), (40, 60, 210), (220, 30, 30)]
        var ids: [ItemID] = []
        for (n, color) in colors.enumerated() {
            let file = try Fixtures.write(
                Fixtures.plain(color, width: 600, height: 300),
                to: h.scratch.file("\(n).png"), type: .png)
            ids.append(try await h.worker.add(file: file).itemID)
        }
        let logo = try await h.worker.add(file: ClearPicturesTests.file("logo-white")).itemID
        let note = ItemID.generate()
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let desk = SmallPictureDesk(store: h.store, root: folder, configuration: .init())
        let asked = [ids[2], logo, ids[0], note, ids[1]]
        let first = await desk.answer(asked, side: 32)
        // The logo is clear and there is no such note: whoever asked reads the preview, if there is one.
        #expect(Array(first.prefix(5)) == [1, 0, 1, 0, 1])
        let pictures = 5 * 32 * 32 * 4
        #expect(first.count == 5 + pictures)
        let at = 5 + (16 * 32 + 4) * 4
        let color = first[at..<at + 3].map { Int($0) }
        #expect(Self.isNear(color, colors[2]))
        // With the previews gone the sheets alone would do, but not for a picture nobody vouches for.
        let own = folder.appending(path: h.store.manifest.id.rawValue)
        #expect(FileManager.default.fileExists(atPath: own.appending(path: "0.open").path))
        try await h.store.trash([ids[0]])
        #expect(await desk.answer(asked, side: 32) == first)
        _ = try await h.store.deleteForever([ids[0]])
        let list = own.appending(path: "0.open")
        let name = Data(ids[0].rawValue.utf8)
        var isGone = false
        for _ in 0..<200 where !isGone {
            isGone = try Data(contentsOf: list).range(of: name) == nil
            if !isGone { try await Task.sleep(for: .milliseconds(20)) }
        }
        #expect(isGone)
        #expect(await desk.answer(asked, side: 32).prefix(5) == Data([1, 0, 0, 0, 1]))
        await h.finish()
    }

    /// Whichever of the two comes first, nothing of it is left on the sheets.
    @Test func whatIsDeletedWhileItIsMadeDoesNotStay() async throws {
        let h = try Harness()
        var ids: [ItemID] = []
        for n in 0..<4 {
            let file = try Fixtures.write(
                Fixtures.image(width: 600, height: 300, seed: n + 1),
                to: h.scratch.file("\(n).png"), type: .png)
            ids.append(try await h.worker.add(file: file).itemID)
        }
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let desk = SmallPictureDesk(store: h.store, root: folder, configuration: .init())
        let list = folder.appending(path: h.store.manifest.id.rawValue).appending(path: "0.open")
        try await h.store.trash(ids)
        for id in ids {
            async let answer = desk.answer([id], side: 32)
            async let deleted = h.store.deleteForever([id])
            _ = try await (answer, deleted)
            let name = Data(id.rawValue.utf8)
            var isGone = false
            for _ in 0..<200 where !isGone {
                isGone = (try? Data(contentsOf: list)).map { $0.range(of: name) == nil } ?? true
                if !isGone { try await Task.sleep(for: .milliseconds(20)) }
            }
            #expect(isGone)
        }
        await h.finish()
    }

    /// The rest is made while it is quiet, and only where all of the library was looked at before.
    @Test func whatIsMissingIsMadeWhileItIsQuiet() async throws {
        let h = try Harness()
        var ids: [ItemID] = []
        for n in 0..<3 {
            let file = try Fixtures.write(
                Fixtures.image(width: 300, height: 300, seed: n + 1),
                to: h.scratch.file("\(n).png"), type: .png)
            ids.append(try await h.worker.add(file: file).itemID)
        }
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        let busy = Mutex(true)
        var configuration = IngestConfiguration(pauseReason: { nil })
        (configuration.backlogStart, configuration.backlogPause) = (.zero, .zero)
        configuration.backlogPoll = .milliseconds(10)
        configuration.isQuiet = { !busy.withLock { $0 } }
        let own = folder.appending(path: h.store.manifest.id.rawValue)
        let never = SmallPictureDesk(store: h.store, root: folder, configuration: configuration)
        await never.fill()
        #expect(!FileManager.default.fileExists(atPath: own.path))

        _ = await never.answer([ids[1]], side: 16)
        await never.stop()
        let desk = SmallPictureDesk(store: h.store, root: folder, configuration: configuration)
        let filling = Task { await desk.fill() }
        for _ in 0..<200 where !desk.goesFirst { try await Task.sleep(for: .milliseconds(5)) }
        #expect(desk.goesFirst)
        try await Task.sleep(for: .milliseconds(60))
        let list = own.appending(path: "0.open")
        func has(_ id: ItemID) throws -> Bool {
            try Data(contentsOf: list).range(of: Data(id.rawValue.utf8)) != nil
        }
        #expect(try has(ids[1]) && !has(ids[0]) && !has(ids[2]))
        busy.withLock { $0 = false }
        await filling.value
        #expect(!desk.goesFirst)
        for id in ids { #expect(try has(id)) }
        await h.finish()
    }
}
