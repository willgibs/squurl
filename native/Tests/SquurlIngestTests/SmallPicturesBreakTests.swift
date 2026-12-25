import CoreGraphics
import Foundation
import SquurlModels
import SquurlStore
import Testing

@testable import SquurlIngest

/// The files of the small pictures are nobody's to look after: anything may happen to them between two
/// calls. A picture may then be missing, and never be another or a black one.
@Suite struct SmallPicturesBreakTests {
    let scratch: Scratch

    init() throws { scratch = try Scratch() }

    static let ids = (0..<1300).map { _ in ItemID.generate() }
    static func mark(_ n: Int) -> FileMark { FileMark(byteSize: Int64(n), modified: 1_798_200_000) }
    /// None is black, which is what nothing looks like.
    static func color(_ n: Int) -> [Int] {
        [40 + n * 37 % 200, 40 + n * 91 % 200, 40 + n * 53 % 200]
    }
    static func picture(_ n: Int) throws -> SmallPicture {
        let one = color(n).map(UInt8.init)
        let color = (one[0], one[1], one[2])
        let image = Fixtures.plain(color)
        return try #require(SmallPicture(ids[n], mark(n), of: image))
    }
    static func pictures(_ which: Range<Int>) throws -> [SmallPicture] { try which.map(picture) }

    struct Look {
        var there = 0
        /// Said to be there, and something else.
        var wrong: [Int] = []
    }
    static func look(_ small: SmallPictures, _ which: [Int], side: Int = 64) async -> Look {
        let (pixels, there) = await small.rows(which.map { (ids[$0], mark($0)) }, side: side)
        var look = Look()
        for (place, n) in which.enumerated() where there[place] {
            look.there += 1
            let at = place * side * side * 4 + (side / 2 * side + side / 2) * 4
            let isIts = zip(pixels[at..<at + 3], color(n)).allSatisfy { abs(Int($0) - $1) <= 14 }
            if !isIts { look.wrong.append(n) }
        }
        return look
    }

    private func folder(_ name: String) -> URL {
        scratch.url.appending(path: name, directoryHint: .isDirectory)
    }
    private func names(_ folder: URL) throws -> [String] {
        try FileManager.default.contentsOfDirectory(atPath: folder.path).sorted()
    }

    /// What can happen to a file.
    enum Damage: String, CaseIterable {
        case gone, empty, half, shortByOne, shortByACell, twiceAsLong, zerosAtTheEnd, zerosWithin
        case anotherByte

        func on(_ was: Data) -> Data? {
            var now = was
            switch self {
            case .gone: return nil
            case .empty: return Data()
            case .half: return Data(was.prefix(was.count / 2))
            case .shortByOne: return Data(was.dropLast(1))
            case .shortByACell: return Data(was.dropLast(SmallPictures.cellBytes + 100))
            case .twiceAsLong: return was + was
            case .zerosAtTheEnd: now.resetBytes(in: was.count * 3 / 4..<was.count)
            case .zerosWithin: now.resetBytes(in: was.count / 3..<was.count / 2)
            case .anotherByte: if !was.isEmpty { now[was.count / 2] ^= 0xFF }
            }
            return now
        }
    }

    @Test(arguments: Damage.allCases) func aDamagedFileCostsPicturesAndShowsNoOther(
        _ damage: Damage
    ) async throws {
        let files = FileManager.default
        let whole = folder("whole")
        // A sheet that is closed, and one that is being filled.
        try await SmallPictures(folder: whole).put(Self.pictures(0..<1100))
        let all = Array(0..<1100)
        let untouched = await Self.look(SmallPictures(folder: whole), all)
        #expect(untouched.there == 1100 && untouched.wrong.isEmpty)
        for name in try names(whole) {
            for isOpen in [true, false] {
                let place = folder("\(name) \(isOpen)")
                try files.copyItem(at: whole, to: place)
                let small = SmallPictures(folder: place)
                if isOpen { #expect(await small.count == 1100) }
                let file = place.appending(path: name)
                if let now = damage.on(try Data(contentsOf: file)) {
                    try now.write(to: file)
                } else {
                    try files.removeItem(at: file)
                }
                let first = await Self.look(small, all)
                #expect(first.wrong.isEmpty, "\(name), looked at at once")
                // What is missing now is made again, and is there for the next start.
                let missing = await small.missing(all.map { (Self.ids[$0], Self.mark($0)) })
                let again = all.filter { missing.contains(Self.ids[$0]) }
                try await small.put(again.map(Self.picture) + [Self.picture(1200)])
                for sheets in [small, SmallPictures(folder: place)] {
                    let then = await Self.look(sheets, all + [1200])
                    #expect(then.wrong.isEmpty, "\(name), after more was put")
                    #expect(then.there == 1101, "\(name), after more was put")
                }
                try files.removeItem(at: place)
            }
        }
    }

    /// Files of another library, or of the same one at another time, under the names of these.
    @Test func filesThatChangePlacesShowNoOther() async throws {
        let files = FileManager.default
        let (one, other) = (folder("one"), folder("other"))
        try await SmallPictures(folder: one).put(Self.pictures(0..<1050))
        try await SmallPictures(folder: other).put(Self.pictures(100..<1200))
        let small = SmallPictures(folder: one)
        #expect(await small.count == 1050)
        for name in try names(one) {
            try? files.removeItem(at: one.appending(path: name))
            try? files.copyItem(at: other.appending(path: name), to: one.appending(path: name))
        }
        for sheets in [small, SmallPictures(folder: one)] {
            #expect(await Self.look(sheets, Array(0..<1200)).wrong.isEmpty)
        }
    }

    /// The sheet that is being filled goes before anything was written to it in this run.
    @Test func aSheetThatWentIsNotTakenForBlackPictures() async throws {
        let place = folder("small")
        try await SmallPictures(folder: place).put(Self.pictures(0..<50))
        let small = SmallPictures(folder: place)
        #expect(await small.count == 50)
        for name in try names(place) {
            try FileManager.default.removeItem(at: place.appending(path: name))
        }
        try? await small.put([Self.picture(60)])
        for sheets in [small, SmallPictures(folder: place)] {
            #expect(await Self.look(sheets, Array(0..<61)).wrong.isEmpty)
        }
    }

    /// Somebody clears the caches while Squurl runs: what comes after is kept as before.
    @Test func theFolderCanGoWhileItIsUsed() async throws {
        let place = folder("small")
        let small = SmallPictures(folder: place)
        try await small.put(Self.pictures(0..<50))
        try FileManager.default.removeItem(at: place)
        for n in 100..<110 { try? await small.put([Self.picture(n)]) }
        for sheets in [small, SmallPictures(folder: place)] {
            let now = await Self.look(sheets, Array(0..<110))
            #expect(now.wrong.isEmpty)
            // One may be lost in finding out.
            #expect(now.there >= 9)
        }
    }

    /// Two copies of a library have one id, and two Squurls can be open.
    @Test func twoOnOneFolderNeverShowEachOthers() async throws {
        let place = folder("small")
        try await SmallPictures(folder: place).put([Self.picture(0)])
        let (a, b) = (SmallPictures(folder: place), SmallPictures(folder: place))
        #expect(await (a.count, b.count) == (1, 1))
        for n in 1..<20 {
            try? await a.put([Self.picture(n)])
            try? await b.put([Self.picture(100 + n)])
            if n == 10 { await b.remove([Self.ids[0], Self.ids[105]]) }
        }
        let all = Array(0..<120)
        for sheets in [a, b, SmallPictures(folder: place)] {
            #expect(await Self.look(sheets, all).wrong.isEmpty)
        }
    }

    @Test func aSheetThatIsJustFullIsThereAtTheNextStart() async throws {
        let place = folder("small")
        try await SmallPictures(folder: place).put(Self.pictures(0..<1024))
        let again = SmallPictures(folder: place)
        #expect(await again.count == 1024)
        let now = await Self.look(again, Array(0..<1024))
        #expect(now.there == 1024 && now.wrong.isEmpty)
        try await again.put([Self.picture(1024)])
        let after = await Self.look(SmallPictures(folder: place), Array(0..<1025))
        #expect(after.there == 1025 && after.wrong.isEmpty)
    }

    /// Deleted for good is gone from the files, however often it was put there.
    @Test func whatWasPutTwiceIsTakenOutWhole() async throws {
        let place = folder("small")
        let small = SmallPictures(folder: place)
        try await small.put([Self.picture(5), Self.picture(5), Self.picture(6)])
        await small.remove([Self.ids[5]])
        #expect(await small.count == 1)
        #expect(await SmallPictures(folder: place).count == 1)
        let name = Data(Self.ids[5].rawValue.utf8)
        for file in try names(place) {
            let bytes = try Data(contentsOf: place.appending(path: file))
            #expect(bytes.range(of: name) == nil, "\(file)")
        }
    }

    /// Another copy of the app took them out, and this one learns it as it reads.
    @Test func whatAnotherTookOutIsNotThere() async throws {
        let place = folder("small")
        try await SmallPictures(folder: place).put(Self.pictures(0..<1030))
        let small = SmallPictures(folder: place)
        #expect(await small.count == 1030)
        await SmallPictures(folder: place).remove(Array(Self.ids[0..<64]))
        let look = await Self.look(small, Array(0..<128))
        #expect(look.there == 64 && look.wrong.isEmpty)
        #expect(await small.count == 1030 - 64)
        #expect(await Self.look(SmallPictures(folder: place), Array(0..<1030)).there == 1030 - 64)
    }

    /// The memory of an answer has an end, however many sheets its pictures lie on.
    @Test func noMoreSheetsAreHeldThanMayBe() async throws {
        let place = folder("small")
        var ids: [ItemID] = []
        var one = try Self.picture(3)
        for _ in 0..<4 {
            ids += (0..<1024).map { _ in ItemID.generate() }
            try await SmallPictures(folder: place).put(
                ids.suffix(1024).map {
                    one.id = $0
                    return one
                })
        }
        ids.append(ItemID.generate())
        one.id = ids[4096]
        try await SmallPictures(folder: place).put([one])
        let small = SmallPictures(folder: place, held: 2 * SmallPictures.onSheet * 8 * 8 * 4)
        // One of each full sheet but of the third two, and the one that is on the open sheet.
        let asked = [0, 1024, 2048, 2049, 3072, 4096].map { (id: ids[$0], mark: one.mark) }
        for _ in 0..<2 {
            let there = await small.rows(asked, side: 8).there
            #expect(there == [true, false, true, true, false, true])
        }
        // The others are known all the same, and nobody makes them again.
        #expect(await small.missing(asked).isEmpty)
        await small.rest()
        #expect(await small.rows([asked[1], asked[4]], side: 8).there == [true, true])
    }

    /// Names nobody here gives.
    @Test func filesOfAnotherKindAreNoTrouble() async throws {
        let place = folder("small")
        try await SmallPictures(folder: place).put(Self.pictures(0..<3))
        let kinds = Set(try names(place).map { ($0 as NSString).pathExtension }).union(["sheet"])
        for kind in kinds {
            for name in ["\(Int.max)", "-1", "+2", "007", "", "99999999999999999999"] {
                try Data([1, 2, 3]).write(to: place.appending(path: "\(name).\(kind)"))
            }
        }
        let small = SmallPictures(folder: place)
        // They may cost what was there, and nothing more.
        try await small.put(Self.pictures(0..<4))
        for sheets in [small, SmallPictures(folder: place)] {
            let now = await Self.look(sheets, [0, 1, 2, 3])
            #expect(now.there == 4 && now.wrong.isEmpty)
        }
    }
}
