import Darwin
import Foundation
import zlib

// The little of ZIP that a collection file is made of (docs/protocols/collection-file.md): entries that
// are stored and not compressed, one after the other, and the directory behind them. Nothing here
// decodes anything, and a reader takes nothing that this writer would not write.

/// The numbers of ZIP, which are the same in both headers.
enum StoredZip {
    static let localMark: UInt32 = 0x0403_4B50
    static let directoryMark: UInt32 = 0x0201_4B50
    static let endMark: UInt32 = 0x0605_4B50
    static let localBytes = 30
    static let directoryBytes = 46
    static let endBytes = 22
    /// The one flag an entry may have: its name is UTF-8.
    static let utf8Flag: UInt16 = 0x0800
    static let maxNameBytes = 512
    static let maxEntries = 10_000
    static let maxDirectoryBytes = 8 * 1024 * 1024

    static func checksum(_ bytes: UnsafeRawBufferPointer, _ sum: UInt32 = 0) -> UInt32 {
        guard let base = bytes.bindMemory(to: UInt8.self).baseAddress else { return sum }
        return UInt32(crc32_z(UInt(sum), base, bytes.count))
    }

    static func checksum(_ data: Data) -> UInt32 { data.withUnsafeBytes { checksum($0) } }
}

/// Writes a collection file. An entry's checksum is only known once it is written, and stands in the
/// header before it: that is written last.
struct StoredZipWriter {
    enum Failure: Error { case tooLarge }

    private let file: Int32
    private var at: Int64 = 0
    private var directory = Data()
    private var count = 0
    /// The most bytes the whole file may have.
    private let limit: Int64

    /// `file`: open for writing, and empty.
    init(_ file: Int32, limit: Int64) {
        self.file = file
        self.limit = limit
    }

    mutating func add(_ name: String, _ bytes: Data) throws {
        try add(name, size: Int64(bytes.count)) { write in
            try bytes.withUnsafeBytes { try write($0) }
        }
    }

    /// `body` hands over all the `size` bytes, a piece at a time.
    mutating func add(
        _ name: String, size: Int64,
        _ body: ((UnsafeRawBufferPointer) throws -> Void) throws -> Void
    ) throws {
        let named = Data(name.utf8)
        precondition(named.count <= StoredZip.maxNameBytes)
        let ending = Int64(directory.count + StoredZip.directoryBytes + named.count)
        let length = Int64(StoredZip.localBytes + named.count) + size
        guard at + length + ending + Int64(StoredZip.endBytes) <= limit else {
            throw Failure.tooLarge
        }
        let start = at
        var place = at + Int64(StoredZip.localBytes + named.count)
        var sum: UInt32 = 0
        try body { bytes in
            try Self.write(bytes, to: file, at: place)
            sum = StoredZip.checksum(bytes, sum)
            place += Int64(bytes.count)
        }
        guard place == start + length else { throw CocoaError(.fileReadUnknown) }
        let facts = Self.facts(named.count, size: UInt32(size), checksum: sum)
        var header = Data()
        header.append(StoredZip.localMark)
        header += facts
        header += named
        try header.withUnsafeBytes { try Self.write($0, to: file, at: start) }

        directory.append(StoredZip.directoryMark)
        // Made as version 1.0 of a system whose files have no rights of their own.
        directory.append(UInt16(10))
        directory += facts
        // No comment, the first disk, no attributes.
        directory += Data(count: 10)
        directory.append(UInt32(start))
        directory += named
        count += 1
        at = start + length
    }

    /// Writes the directory. Answers how large the file is.
    mutating func end() throws -> Int64 {
        var tail = directory
        tail.append(StoredZip.endMark)
        tail += Data(count: 4)
        tail.append(UInt16(count))
        tail.append(UInt16(count))
        tail.append(UInt32(directory.count))
        tail.append(UInt32(at))
        tail += Data(count: 2)
        try tail.withUnsafeBytes { try Self.write($0, to: file, at: at) }
        return at + Int64(tail.count)
    }

    /// The 26 bytes that both headers share, from the version needed to the length of the extra field.
    private static func facts(_ nameBytes: Int, size: UInt32, checksum: UInt32) -> Data {
        var facts = Data()
        facts.append(UInt16(10))
        facts.append(StoredZip.utf8Flag)
        facts.append(UInt16(0))
        // Midnight on 1 January 1980, where ZIP begins to count: the file says no date.
        facts.append(UInt16(0))
        facts.append(UInt16(0x0021))
        facts.append(checksum)
        facts.append(size)
        facts.append(size)
        facts.append(UInt16(nameBytes))
        facts.append(UInt16(0))
        return facts
    }

    private static func write(_ bytes: UnsafeRawBufferPointer, to file: Int32, at place: Int64)
        throws
    {
        var done = 0
        while done < bytes.count {
            let count = pwrite(
                file, bytes.baseAddress! + done, bytes.count - done, place + Int64(done))
            if count < 0, errno == EINTR { continue }
            guard count > 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
            done += count
        }
    }
}

extension Data {
    /// As ZIP writes a number: the lowest byte first.
    fileprivate mutating func append(_ value: some FixedWidthInteger) {
        Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
    }
}

/// The entries of a collection file, each looked at against the header before it. Whoever has one has a
/// file that is laid out as it must be: whatever else is wrong with it, no entry lies over another or
/// outside the file, and what is taken out of it is never more than what lies in it.
struct StoredZipReader {
    struct Entry: Sendable, Hashable {
        var name: String
        /// Where its bytes begin.
        var start: Int64
        var size: Int64
        var checksum: UInt32
    }

    enum Refusal: Error { case damaged, tooLarge }

    let entries: [Entry]

    /// `size`: that of the open file.
    init(_ file: Int32, size: Int64) throws(Refusal) {
        let endBytes = Int64(StoredZip.endBytes)
        guard size <= Int64(UInt32.max) else { throw .tooLarge }
        guard size >= endBytes, let end = Self.read(file, StoredZip.endBytes, at: size - endBytes)
        else { throw .damaged }
        let (count, directoryBytes, directoryAt) = (
            Int(end.short(10)), Int(end.long(12)), Int64(end.long(16))
        )
        guard end.long(0) == StoredZip.endMark, end.short(4) == 0, end.short(6) == 0,
            Int(end.short(8)) == count, end.short(20) == 0,
            directoryAt + Int64(directoryBytes) + endBytes == size
        else { throw .damaged }
        guard count <= StoredZip.maxEntries, directoryBytes <= StoredZip.maxDirectoryBytes else {
            throw .tooLarge
        }
        guard count > 0, let directory = Self.read(file, directoryBytes, at: directoryAt) else {
            throw .damaged
        }
        var entries: [Entry] = []
        var names = Set<String>()
        var line = 0
        var next: Int64 = 0
        for _ in 0..<count {
            guard line + StoredZip.directoryBytes <= directory.count,
                directory.long(line) == StoredZip.directoryMark
            else { throw .damaged }
            let (nameBytes, extra, comment) = (
                Int(directory.short(line + 28)), Int(directory.short(line + 30)),
                Int(directory.short(line + 32))
            )
            let nameAt = line + StoredZip.directoryBytes
            guard nameAt + nameBytes + extra + comment <= directory.count,
                Self.isPlainFile(madeBy: directory[line + 5], directory.long(line + 38)),
                directory.short(line + 34) == 0, Int64(directory.long(line + 42)) == next,
                let name = Self.name(directory[nameAt..<nameAt + nameBytes]),
                names.insert(Self.folded(name)).inserted
            else { throw .damaged }
            let entry = try Self.entry(
                file, at: next, before: directoryAt, name: name,
                facts: directory[line + 6..<line + 30])
            entries.append(entry)
            next = entry.start + entry.size
            line = nameAt + nameBytes + extra + comment
        }
        guard line == directory.count, next == directoryAt else { throw .damaged }
        self.entries = entries
    }

    /// The entry whose header lies at `place`, which has to say what the directory says: `facts`, from
    /// the version needed to the length of the name.
    private static func entry(
        _ file: Int32, at place: Int64, before end: Int64, name: String, facts: ArraySlice<UInt8>
    ) throws(Refusal) -> Entry {
        let nameBytes = name.utf8.count
        guard place + Int64(StoredZip.localBytes + nameBytes) <= end,
            let header = read(file, StoredZip.localBytes + nameBytes, at: place),
            header.long(0) == StoredZip.localMark,
            // The version is no promise of anything.
            header[6..<28].elementsEqual(facts.dropFirst(2)),
            header[StoredZip.localBytes...].elementsEqual(name.utf8)
        else { throw .damaged }
        let (flags, method) = (header.short(6), header.short(8))
        let (packed, size) = (header.long(18), header.long(22))
        let start = place + Int64(StoredZip.localBytes + nameBytes) + Int64(header.short(28))
        guard flags & ~StoredZip.utf8Flag == 0, method == 0, packed == size,
            size != UInt32.max, start + Int64(size) <= end
        else { throw .damaged }
        return Entry(name: name, start: start, size: Int64(size), checksum: header.long(14))
    }

    /// A file by its Unix mode, where the system that made it has one (3 is Unix, 19 the Mac), and no
    /// folder by the mark that MS-DOS had for it.
    private static func isPlainFile(madeBy system: UInt8, _ attributes: UInt32) -> Bool {
        let kind = mode_t(attributes >> 16) & S_IFMT
        guard attributes & 0x10 == 0 else { return false }
        return ![3, 19].contains(system) || kind == 0 || kind == S_IFREG
    }

    private static func name(_ bytes: ArraySlice<UInt8>) -> String? {
        guard (1...StoredZip.maxNameBytes).contains(bytes.count),
            let name = String(validating: bytes, as: UTF8.self),
            !name.unicodeScalars.contains(where: {
                $0 == "\\" || $0.properties.generalCategory == .control
            }),
            // By its bytes: a slash with an accent over it is another character to Swift.
            !bytes.split(separator: UInt8(ascii: "/"), omittingEmptySubsequences: false).contains(
                where: { $0.isEmpty || $0.elementsEqual(".".utf8) || $0.elementsEqual("..".utf8) })
        else { return nil }
        return name
    }

    /// Two names that are one to a disk that minds neither capitals nor how an accent is composed.
    static func folded(_ name: String) -> String {
        name.folding(options: .caseInsensitive, locale: nil).precomposedStringWithCanonicalMapping
    }

    // MARK: Reading

    /// Just so many bytes, or nil.
    static func read(_ file: Int32, _ count: Int, at place: Int64) -> [UInt8]? {
        guard count >= 0, place >= 0 else { return nil }
        var isWhole = false
        let bytes = [UInt8](unsafeUninitializedCapacity: count) { buffer, used in
            while used < count {
                let more = pread(
                    file, buffer.baseAddress! + used, count - used, place + Int64(used))
                if more < 0, errno == EINTR { continue }
                guard more > 0 else { break }
                used += more
            }
            isWhole = used == count
        }
        return isWhole ? bytes : nil
    }

    /// Hands over the bytes of `entry` a piece at a time. False when they are not there, or not those
    /// that were written: then what was handed over is to be thrown away.
    static func read(
        _ file: Int32, _ entry: Entry, _ body: (UnsafeRawBufferPointer) throws -> Void
    ) throws -> Bool {
        let piece = 1 << 20
        let buffer = UnsafeMutableRawBufferPointer.allocate(byteCount: piece, alignment: 16)
        defer { buffer.deallocate() }
        var done: Int64 = 0
        var sum: UInt32 = 0
        while done < entry.size {
            let wanted = Int(min(Int64(piece), entry.size - done))
            let count = pread(file, buffer.baseAddress!, wanted, entry.start + done)
            if count < 0, errno == EINTR { continue }
            guard count > 0 else { return false }
            let bytes = UnsafeRawBufferPointer(rebasing: buffer[..<count])
            sum = StoredZip.checksum(bytes, sum)
            try body(bytes)
            done += Int64(count)
        }
        return sum == entry.checksum
    }
}

extension [UInt8] {
    fileprivate func short(_ at: Int) -> UInt16 { UInt16(self[at]) | UInt16(self[at + 1]) << 8 }
    fileprivate func long(_ at: Int) -> UInt32 {
        UInt32(short(at)) | UInt32(short(at + 2)) << 16
    }
}
