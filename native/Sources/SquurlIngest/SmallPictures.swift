import CoreGraphics
import CryptoKit
import Darwin
import Foundation
import ImageIO
import SquurlModels
import SquurlStore
import UniformTypeIdentifiers

/// The pixels of one small picture: red, green, blue and one byte that says nothing, row by row.
struct SmallPicture: Sendable {
    var id: ItemID
    /// Of the preview it was made from. Another mark, and it is not the picture any more.
    var mark: FileMark
    var pixels: Data

    /// The whole picture pressed into a square; who shows it knows its shape.
    init?(_ id: ItemID, _ mark: FileMark, of image: CGImage) {
        let side = SmallPictures.side
        guard let context = SmallPictures.context(side, side) else { return nil }
        context.interpolationQuality = .medium
        context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
        guard let data = context.data else { return nil }
        self.id = id
        self.mark = mark
        pixels = Data(bytes: data, count: SmallPictures.cellBytes)
    }
}

/// A small picture of everything in a library, 1,024 on a sheet: what is read to show all of it at
/// once, where fifty thousand previews would each be a file to open.
///
/// The sheets lie in the app's caches on this Mac and can go at any time, or be damaged: what is missing
/// is read from its preview and put on a sheet again. A sheet says itself whose picture each cell is
/// (`Sheet`), and a picture is given out only where the very bytes it was read from say so. What is
/// remembered here says no more than where to look.
///
/// The sheet that is being filled is kept as it is, so a new picture is written beside the others and
/// none is touched. When it is full it is compressed, once; after that it is written again only to take
/// out what was deleted or is another picture now.
actor SmallPictures {
    static let side = 64
    static let along = 32
    static let onSheet = along * along
    static let cellBytes = side * side * 4
    static let quality = 0.8
    /// The sizes they are read at.
    static let sides = [8, 16, 32, 64]
    private static let numbers = 0..<1_000_000_000

    private struct Place {
        var sheet: Int
        var cell: Int
        var mark: FileMark
    }

    private let folder: URL
    /// So many bytes of sheets are held at the most while everything is looked at.
    private let held: Int
    private var places: [ItemID: Place] = [:]
    /// Clear somewhere, as a logo is or a window's corners: a sheet would lose that, so they are only
    /// noted here, not to be tried again, and whoever shows them reads their previews.
    private var clear: [ItemID: FileMark] = [:]
    /// The sheet that is being filled, and where the next picture goes on it. No number is given twice.
    private var filling = 0
    private var next = 0

    init(folder: URL, held: Int = 128 * 1024 * 1024) {
        self.folder = folder
        self.held = held
    }

    /// Whether all of this library was looked at on this Mac before.
    var isBegun: Bool { FileManager.default.fileExists(atPath: folder.path(percentEncoded: false)) }

    private static let whose = "library.path"

    /// Notes that it is used now, and where the library lies: `clear` goes by both.
    func begin(for library: URL? = nil) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        if let path = library?.path(percentEncoded: false) {
            try? Data(path.utf8).write(to: folder.appending(path: Self.whose), options: .atomic)
        }
        try? FileManager.default.setAttributes(
            [.modificationDate: Date()], ofItemAtPath: folder.path(percentEncoded: false))
    }

    /// Removes what was kept for libraries that are gone or were not opened since `date`, but for `own`,
    /// the folder of the one that is open.
    static func clear(in root: URL, since date: Date, except own: String) {
        let folders = try? FileManager.default.contentsOfDirectory(
            at: root, includingPropertiesForKeys: [.contentModificationDateKey, .isDirectoryKey],
            options: .skipsHiddenFiles)
        for folder in folders ?? [] {
            let name = folder.lastPathComponent
            let about = try? folder.resourceValues(
                forKeys: [.contentModificationDateKey, .isDirectoryKey])
            // Only a folder that is named as one of these is.
            guard name != own, about?.isDirectory == true, LibraryID(name) != nil,
                let used = about?.contentModificationDate, used < date || isGone(folder)
            else { continue }
            try? FileManager.default.removeItem(at: folder)
        }
    }

    /// Whether the library is not where it lay, though the folder around it is: thrown away or moved,
    /// and not on a disk that is away.
    private static func isGone(_ folder: URL) -> Bool {
        let noted = try? String(contentsOf: folder.appending(path: whose), encoding: .utf8)
        guard let noted, noted.hasPrefix("/") else { return false }
        let library = URL(filePath: noted, directoryHint: .isDirectory)
        func isThere(_ url: URL) -> Bool {
            FileManager.default.fileExists(atPath: url.path(percentEncoded: false))
        }
        return !isThere(library) && isThere(library.deletingLastPathComponent())
    }

    var count: Int {
        load()
        return places.count
    }

    // MARK: Putting and taking

    /// Those of `wanted` that no sheet has as they are now, though it could.
    func missing(_ wanted: [(id: ItemID, mark: FileMark)]) -> [ItemID] {
        load()
        return wanted.filter { places[$0.id]?.mark != $0.mark && clear[$0.id] != $0.mark }
            .map(\.id)
    }

    /// Each id once: of two pictures under one, the first.
    func put(_ pictures: [SmallPicture]) throws {
        load()
        remove(pictures.map(\.id))
        for picture in pictures
        where picture.pixels.count == Self.cellBytes && places[picture.id] == nil {
            if next == Self.onSheet { try close() }
            let file = try opened()
            try write(Sheet.place(picture.id, picture.mark, picture.pixels), cell: next, file)
            places[picture.id] = Place(sheet: filling, cell: next, mark: picture.mark)
            next += 1
        }
    }

    func noteClear(_ ones: [ItemID: FileMark]) {
        guard !ones.isEmpty else { return }
        remove(Array(ones.keys))
        clear.merge(ones) { $1 }
        writeClear()
    }
    private func writeClear() {
        var lines = Data()
        for (id, mark) in clear { lines += Sheet.line(id, mark) }
        // Where it cannot be written, they are tried again at the next start.
        try? lines.write(to: clearList, options: .atomic)
    }
    private var clearList: URL {
        folder.appending(path: "clear.list", directoryHint: .notDirectory)
    }

    /// Takes them out of the files themselves.
    func remove(_ ids: [ItemID]) {
        load()
        let noted = clear.count
        for id in ids { clear[id] = nil }
        if clear.count < noted { writeClear() }
        var gone: [Int: [Int]] = [:]
        for id in ids {
            guard let place = places.removeValue(forKey: id) else { continue }
            gone[place.sheet, default: []].append(place.cell)
        }
        for (n, cells) in gone { empty(cells, on: n) }
    }

    private func empty(_ cells: [Int], on n: Int) {
        do {
            if n == filling {
                let file = try opened()
                // Otherwise it was gone already, and a new one is begun.
                guard n == filling else { return }
                for cell in cells { try write(Data(count: Sheet.placeBytes), cell: cell, file) }
                return
            }
            // Hardly anything is left, or it cannot be read: the rest finds a place on the sheet that is
            // being filled when it is asked for.
            guard var sheet = Sheet(closed: url(n, "sheet"), side: Self.side) else {
                return drop(n)
            }
            for cell in cells { sheet.clear(cell) }
            guard sheet.count > Self.onSheet / 4 else { return drop(n) }
            forget(n)
            try sheet.file(Self.quality).write(to: url(n, "sheet"), options: .atomic)
        } catch {
            // It could not be written again, so none of it stays.
            drop(n)
        }
    }

    /// Everything that is not in `ids` any more goes: what was deleted on another Mac.
    func keepOnly(_ ids: Set<ItemID>) {
        load()
        remove((Array(places.keys) + clear.keys).filter { !ids.contains($0) })
    }

    // MARK: Reading

    private struct Look: Hashable {
        var sheet: Int
        var side: Int
    }
    /// The full sheets as they were last read, all at one size once an answer is done.
    private var read: [Look: Task<Sheet?, Never>] = [:]

    /// The small pictures of `wanted` one under the other, each `side` pixels square, and which are
    /// there. What is missing is black.
    func rows(_ wanted: [(id: ItemID, mark: FileMark)], side: Int) async -> (
        pixels: Data, there: [Bool]
    ) {
        load()
        let side = Self.sides.first { $0 >= side } ?? Self.side
        read = read.filter { $0.key.side == side }
        var sheets: [Int: Sheet?] = [:]
        // While it reads, others have their turn, and one of them may close the open sheet.
        for _ in 0..<3 {
            var on: [Int: Int] = [:]
            for one in wanted {
                guard let place = places[one.id], place.mark == one.mark, place.sheet != filling,
                    sheets[place.sheet] == nil
                else { continue }
                on[place.sheet, default: 0] += 1
            }
            if on.isEmpty { break }
            // Where most of them lie first, for not every sheet of a large library may find room.
            for (n, _) in on.sorted(by: { ($0.value, $1.key) > ($1.value, $0.key) }) {
                sheets[n] = .some(await sheet(Look(sheet: n, side: side)))
            }
        }
        // From here on nobody else has a turn: what was deleted meanwhile is not shown once more.
        let bytes = side * side * 4
        var out = Data(count: wanted.count * bytes)
        var there = [Bool](repeating: false, count: wanted.count)
        var lost: [ItemID] = []
        for (i, one) in wanted.enumerated() {
            guard let place = places[one.id], place.mark == one.mark else { continue }
            let pixels: Data?
            if place.sheet == filling {
                pixels = Sheet.read(place.cell, of: one, inOpen: url(filling, "open"), side: side)
            } else if case let sheet?? = sheets[place.sheet] {
                pixels = sheet.pixels(place.cell, of: one)
            } else {
                continue
            }
            guard let pixels else {
                lost.append(one.id)
                continue
            }
            out.replaceSubrange(i * bytes..<(i + 1) * bytes, with: pixels)
            there[i] = true
        }
        // Another copy of the app wrote there, or they are damaged: they are made anew. All at once, for
        // each time a full sheet is written again.
        if !lost.isEmpty { remove(lost) }
        return (out, there)
    }

    /// Lets go of what was read: nobody looks at all of it any more.
    func rest() { read = [:] }

    private func forget(_ n: Int) { read = read.filter { $0.key.sheet != n } }

    /// Nil also when no more sheets may be held.
    private func sheet(_ look: Look) async -> Sheet? {
        // One that was written again while it was read is read as it is now.
        for _ in 0..<3 {
            guard let reading = reading(look) else { return nil }
            if let found = await reading.value { return found }
            guard read[look] == reading else { continue }
            // Thrown away or damaged: its pictures are made anew.
            drop(look.sheet)
            return nil
        }
        return nil
    }

    private func reading(_ look: Look) -> Task<Sheet?, Never>? {
        if let known = read[look] { return known }
        let bytes = look.side * look.side * 4 * Self.onSheet
        guard (read.count + 1) * bytes <= held else { return nil }
        let file = url(look.sheet, "sheet")
        // Somebody is looking who waits for it.
        let task = Task {
            try? await IngestExecutor.run(qos: .userInitiated) {
                Sheet(closed: file, side: look.side)
            }
        }
        read[look] = task
        return task
    }

    // MARK: The files

    private func url(_ n: Int, _ ext: String) -> URL {
        folder.appending(path: "\(n).\(ext)", directoryHint: .notDirectory)
    }

    static func context(_ w: Int, _ h: Int) -> CGContext? {
        CGColorSpace(name: CGColorSpace.sRGB).flatMap {
            CGContext(
                data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: $0,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        }
    }

    private var handle: FileHandle?

    /// The file of the sheet that is being filled. When it was removed, or another lies in its place, all
    /// that was on it is gone and a new sheet is begun.
    private func opened() throws -> FileHandle {
        let known = Self.which(url(filling, "open"))
        if let handle, let known, Self.which(handle) == known { return handle }
        if handle != nil || (next > 0 && known == nil) { drop(filling) }
        if next == 0 {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            // One that is there already is somebody else's.
            while Self.which(url(filling, "open")) != nil { beginSheet(filling + 1) }
            try Data().write(to: url(filling, "open"), options: .withoutOverwriting)
        }
        let made = try FileHandle(forUpdating: url(filling, "open"))
        handle = made
        return made
    }
    /// Which file it is, whatever it is called.
    private static func which(_ file: URL) -> UInt64? {
        var info = stat()
        return lstat(file.path(percentEncoded: false), &info) == 0 ? UInt64(info.st_ino) : nil
    }
    private static func which(_ file: FileHandle) -> UInt64? {
        var info = stat()
        return fstat(file.fileDescriptor, &info) == 0 ? UInt64(info.st_ino) : nil
    }

    private func write(_ place: Data, cell: Int, _ file: FileHandle) throws {
        try file.seek(toOffset: UInt64(cell * Sheet.placeBytes))
        try file.write(contentsOf: place)
    }

    /// The full sheet is compressed as its file has it, and an empty one begun.
    private func close() throws {
        guard let sheet = Sheet(open: url(filling, "open")) else { return drop(filling) }
        try sheet.file(Self.quality).write(to: url(filling, "sheet"), options: .atomic)
        try? FileManager.default.removeItem(at: url(filling, "open"))
        beginSheet(filling + 1)
    }
    private func beginSheet(_ n: Int) {
        try? handle?.close()
        handle = nil
        filling = n
        next = 0
    }

    private func drop(_ n: Int) {
        places = places.filter { $0.value.sheet != n }
        forget(n)
        if n == filling { beginSheet(n + 1) }
        for ext in ["sheet", "open"] { try? FileManager.default.removeItem(at: url(n, ext)) }
    }

    private var isLoaded = false
    /// Reads where everything lies, before the first thing that is asked. Whatever else is in the folder
    /// goes.
    private func load() {
        guard !isLoaded else { return }
        isLoaded = true
        let names = Set(
            (try? FileManager.default.contentsOfDirectory(
                atPath: folder.path(percentEncoded: false))) ?? [])
        let numbers = Set(names.compactMap { Int($0.prefix { $0 != "." }) })
            .filter(Self.numbers.contains).sorted()
        var kept: Set = ["clear.list", Self.whose]
        var emptied: [Int: [Int]] = [:]
        for n in numbers {
            // Where there are both, it was closed and the app ended before the open one was gone.
            let isOpen = !names.contains("\(n).sheet") && n == numbers.last
            let name = isOpen ? "\(n).open" : "\(n).sheet"
            filling = isOpen ? n : n + 1
            next = 0
            guard names.contains(name), let entries = Sheet.entries(folder.appending(path: name))
            else { continue }
            kept.insert(name)
            if isOpen {
                next = (entries.lastIndex { $0 != nil } ?? -1) + 1
                // What does not hold there is not left lying either.
                emptied[n] = entries.indices.filter { $0 < next && entries[$0] == nil }
            }
            for (cell, entry) in entries.enumerated() {
                guard let entry else { continue }
                // The later one is the newer.
                if let old = places[entry.id] { emptied[old.sheet, default: []].append(old.cell) }
                places[entry.id] = Place(sheet: n, cell: cell, mark: entry.mark)
            }
        }
        for name in names.subtracting(kept) {
            try? FileManager.default.removeItem(at: folder.appending(path: name))
        }
        for (n, cells) in emptied where !cells.isEmpty { empty(cells, on: n) }
        for case let entry? in Sheet.entries(in: (try? Data(contentsOf: clearList)) ?? Data())
        where places[entry.id] == nil {
            clear[entry.id] = entry.mark
        }
    }
}

/// One sheet as a file has it: whose picture each cell is, and the cells, each a block of its own of
/// `side` rows of `side` pixels.
///
/// The one that is being filled (`open`) has a place for each cell, written in one go: the line, a check
/// over the line and the pixels, and the pixels. A place whose check does not hold is empty. The others
/// (`sheet`) are a word for the format, a check over all that follows, the lines and one JPEG. They are
/// only ever written whole, under another name first, so lines and pictures change in one step.
struct Sheet: Sendable {
    struct Entry: Equatable {
        var id: ItemID
        var mark: FileMark
    }

    /// Another format gets another number here, and then every older file is made anew.
    private static let word = Data("SquurlS1".utf8)
    /// 32 bytes for the id and 8 each for the two halves of its mark. Without an id the cell is empty.
    private static let lineBytes = 48
    private static let linesBytes = lineBytes * SmallPictures.onSheet
    private static let headBytes = word.count + SHA256.byteCount
    private static let checkBytes = 16
    static let placeBytes = lineBytes + checkBytes + SmallPictures.cellBytes

    private let side: Int
    private var entries: [Entry?]
    private var bytes: Data
    private var cellBytes: Int { side * side * 4 }

    /// Nil where it is not whole, or not one of these.
    init?(closed file: URL, side: Int) {
        let from = Self.headBytes + Self.linesBytes
        guard let data = try? Data(contentsOf: file), data.count > from,
            data.prefix(Self.word.count) == Self.word,
            Data(SHA256.hash(data: data[Self.headBytes...]))
                == data[Self.word.count..<Self.headBytes],
            let cells = Self.cells(of: Data(data[from...]), side)
        else { return nil }
        self.side = side
        entries = Self.entries(in: Data(data[Self.headBytes..<from]))
        bytes = cells
    }

    /// All that holds on the one that is being filled; nil when nothing does.
    init?(open file: URL) {
        guard let data = try? Data(contentsOf: file) else { return nil }
        side = SmallPictures.side
        entries = Array(repeating: nil, count: SmallPictures.onSheet)
        bytes = Data(count: SmallPictures.onSheet * SmallPictures.cellBytes)
        for cell in entries.indices {
            guard let place = Self.place(cell, of: data), let (entry, pixels) = Self.holds(place)
            else { continue }
            entries[cell] = entry
            bytes.replaceSubrange(cell * pixels.count..<(cell + 1) * pixels.count, with: pixels)
        }
        guard count > 0 else { return nil }
    }

    var count: Int { entries.count(where: { $0 != nil }) }

    /// The pixels of a cell, where it is that picture's.
    func pixels(_ cell: Int, of one: (id: ItemID, mark: FileMark)) -> Data? {
        guard entries[cell] == Entry(id: one.id, mark: one.mark) else { return nil }
        return bytes[cell * cellBytes..<(cell + 1) * cellBytes]
    }

    mutating func clear(_ cell: Int) {
        entries[cell] = nil
        bytes.resetBytes(in: cell * cellBytes..<(cell + 1) * cellBytes)
    }

    // MARK: Lines

    static func line(_ id: ItemID, _ mark: FileMark) -> Data {
        var line = Data(count: lineBytes)
        let name = Data(id.rawValue.utf8.prefix(32))
        line.replaceSubrange(0..<name.count, with: name)
        withUnsafeBytes(of: mark.byteSize.littleEndian) { line.replaceSubrange(32..<40, with: $0) }
        withUnsafeBytes(of: mark.modified.littleEndian) { line.replaceSubrange(40..<48, with: $0) }
        return line
    }

    /// Whose the lines are that stand one after the other in `lines`.
    static func entries(in lines: Data) -> [Entry?] {
        lines.withUnsafeBytes { bytes in
            (0..<bytes.count / lineBytes).map { n -> Entry? in
                let at = n * lineBytes
                func number(_ from: Int) -> Int64 {
                    Int64(
                        littleEndian: bytes.loadUnaligned(fromByteOffset: at + from, as: Int64.self)
                    )
                }
                let name = bytes[at..<at + 32].prefix { $0 != 0 }
                guard let id = ItemID(String(decoding: name, as: UTF8.self)) else { return nil }
                return Entry(id: id, mark: FileMark(byteSize: number(32), modified: number(40)))
            }
        }
    }

    /// Whose pictures a file has, without the pictures: where to look, not yet that they are whole.
    static func entries(_ file: URL) -> [Entry?]? {
        if file.pathExtension == "open" {
            guard let data = try? Data(contentsOf: file) else { return nil }
            return (0..<SmallPictures.onSheet).map { place($0, of: data).flatMap(holds)?.entry }
        }
        guard let handle = try? FileHandle(forReadingFrom: file) else { return nil }
        defer { try? handle.close() }
        guard let head = try? handle.read(upToCount: headBytes + linesBytes),
            head.count == headBytes + linesBytes, head.prefix(word.count) == word
        else { return nil }
        return entries(in: Data(head[headBytes...]))
    }

    // MARK: The one that is being filled

    private static func check(_ line: Data, _ pixels: Data) -> Data {
        var hash = SHA256()
        hash.update(data: word)
        hash.update(data: line)
        hash.update(data: pixels)
        return Data(hash.finalize().prefix(checkBytes))
    }

    /// What is written for one picture.
    static func place(_ id: ItemID, _ mark: FileMark, _ pixels: Data) -> Data {
        let line = line(id, mark)
        return line + check(line, pixels) + pixels
    }

    /// The bytes of a place in the whole file; nil where there are none.
    private static func place(_ cell: Int, of data: Data) -> Data? {
        let at = cell * placeBytes
        guard at + placeBytes <= data.count, data[at] != 0 else { return nil }
        return Data(data[at..<at + placeBytes])
    }

    /// What such bytes say, if they are as they were written.
    private static func holds(_ place: Data) -> (entry: Entry, pixels: Data)? {
        let line = Data(place[..<lineBytes])
        let pixels = Data(place[(lineBytes + checkBytes)...])
        guard check(line, pixels) == place[lineBytes..<lineBytes + checkBytes],
            let entry = entries(in: line).first ?? nil
        else { return nil }
        return (entry, pixels)
    }

    /// One picture out of the file, `side` pixels square, where it is there.
    static func read(
        _ cell: Int, of one: (id: ItemID, mark: FileMark), inOpen file: URL, side: Int
    ) -> Data? {
        guard let handle = try? FileHandle(forReadingFrom: file) else { return nil }
        defer { try? handle.close() }
        guard (try? handle.seek(toOffset: UInt64(cell * placeBytes))) != nil,
            let place = try? handle.read(upToCount: placeBytes), place.count == placeBytes,
            let (entry, pixels) = holds(place), entry == Entry(id: one.id, mark: one.mark)
        else { return nil }
        return shrunk(pixels, to: side)
    }

    /// Each pixel is the middle of those it stands for.
    private static func shrunk(_ pixels: Data, to side: Int) -> Data {
        let step = SmallPictures.side / side
        guard step > 1 else { return pixels }
        var small = Data(count: side * side * 4)
        small.withUnsafeMutableBytes { to in
            pixels.withUnsafeBytes { from in
                for at in to.indices {
                    let (y, x) = (at / 4 / side, at / 4 % side)
                    var sum = 0
                    for v in 0..<step {
                        let row = (y * step + v) * SmallPictures.side + x * step
                        for u in 0..<step { sum += Int(from[(row + u) * 4 + at % 4]) }
                    }
                    to[at] = UInt8(sum / (step * step))
                }
            }
        }
        return small
    }

    // MARK: The full ones

    private static func cells(of jpeg: Data, _ side: Int) -> Data? {
        let along = SmallPictures.along
        let options =
            [
                kCGImageSourceSubsampleFactor: SmallPictures.side / side,
                kCGImageSourceShouldCacheImmediately: true,
            ] as CFDictionary
        guard let (source, type) = MediaProbe.imageSource(jpeg), type == UTType.jpeg.identifier,
            let image = CGImageSourceCreateImageAtIndex(source, 0, options),
            image.width == along * side, image.height == along * side,
            let context = SmallPictures.context(image.width, image.height),
            let drawn = context.data
        else { return nil }
        context.setBlendMode(.copy)
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        var cells = Data(count: image.width * image.height * 4)
        cells.withUnsafeMutableBytes { to in
            guard let to = to.baseAddress else { return }
            eachRow(side) { onSheet, inCells, count in memcpy(to + inCells, drawn + onSheet, count)
            }
        }
        return cells
    }

    /// Where every row of every cell lies on the picture, and where among the cells: offsets and a
    /// length.
    private static func eachRow(_ side: Int, _ body: (Int, Int, Int) -> Void) {
        let along = SmallPictures.along
        for cell in 0..<SmallPictures.onSheet {
            for y in 0..<side {
                let onSheet = ((cell / along * side + y) * along + cell % along) * side * 4
                body(onSheet, (cell * side + y) * side * 4, side * 4)
            }
        }
    }

    /// What is written of a full one.
    func file(_ quality: Double) throws -> Data {
        let wide = side * SmallPictures.along
        guard let context = SmallPictures.context(wide, wide), let to = context.data else {
            throw IngestError.encodeFailed("no memory for a sheet of small pictures")
        }
        bytes.withUnsafeBytes { from in
            guard let from = from.baseAddress else { return }
            Self.eachRow(side) { onSheet, inCells, count in
                memcpy(to + onSheet, from + inCells, count)
            }
        }
        let jpeg = NSMutableData()
        guard let image = context.makeImage(),
            let out = CGImageDestinationCreateWithData(
                jpeg, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw IngestError.encodeFailed("a sheet of small pictures") }
        CGImageDestinationAddImage(
            out, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(out) else {
            throw IngestError.encodeFailed("a sheet of small pictures")
        }
        var rest = Data()
        for entry in entries {
            rest += entry.map { Self.line($0.id, $0.mark) } ?? Data(count: Self.lineBytes)
        }
        rest += jpeg as Data
        return Self.word + Data(SHA256.hash(data: rest)) + rest
    }
}
