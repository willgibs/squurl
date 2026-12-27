import Foundation
import SquurlModels
import zlib

@testable import SquurlCore

/// Makes collection files by hand, right ones and wrong ones: a second hand beside the core's own writer,
/// so that a mistake both of them make in the same way does not pass.
struct MadeZip {
    struct Entry {
        var name: [UInt8]
        var bytes: Data
        /// What its headers say, where that is not the truth.
        var method: UInt16 = 0
        var flags: UInt16 = 0x0800
        var checksum: UInt32?
        var size: UInt32?
        var packed: UInt32?
        /// What the header before it says, where the directory says something else.
        var localName: [UInt8]?
        var localSize: UInt32?
        var localChecksum: UInt32?
        var localFlags: UInt16?
        var at: UInt32?
        var madeBy: UInt8 = 0
        var attributes: UInt32 = 0
        var disk: UInt16 = 0
        var localExtra = Data()
        var extra = Data()
        var comment = Data()
        /// Bytes in front of it that nothing speaks of.
        var gap = Data()

        init(_ name: String, _ bytes: Data) { (self.name, self.bytes) = (Array(name.utf8), bytes) }
    }

    var entries: [Entry] = []
    /// What the end says, where that is not the truth.
    var count: UInt16?
    var countHere: UInt16?
    var directoryBytes: UInt32?
    var directoryAt: UInt32?
    var disk: UInt16 = 0
    var comment = Data()
    /// Between the last entry and the directory, and behind the directory.
    var gap = Data()
    var behind = Data()

    init() {}

    /// A right one: `record` behind the two bytes of the format, and an entry for each file.
    init(
        _ record: [String: Any], _ files: [(String, Data)] = [], reads: Any = 1, head: String? = nil
    ) {
        let rest = try! JSONSerialization.data(withJSONObject: record)
        let start = Data((head ?? "{\"reads\":\(reads),").utf8)
        entries = [
            Entry(
                "squurl.json", start + (rest.count > 2 ? rest.dropFirst() : Data("\"a\":1}".utf8)))
        ]
        entries += files.map { Entry($0.0, $0.1) }
    }

    func made() -> Data {
        var file = Data()
        var directory = Data()
        for entry in entries {
            file += entry.gap
            let at = UInt32(file.count)
            let size = UInt32(entry.bytes.count)
            let sum = entry.checksum ?? Self.checksum(entry.bytes)
            func facts(_ size: UInt32, _ packed: UInt32, _ sum: UInt32, _ flags: UInt16) -> Data {
                Self.le(UInt16(20)) + Self.le(flags) + Self.le(entry.method)
                    + Self.le(UInt16(0x6000)) + Self.le(UInt16(0x5A21)) + Self.le(sum)
                    + Self.le(packed) + Self.le(size)
            }
            let local = entry.localName ?? entry.name
            file += Self.le(UInt32(0x0403_4B50))
            file += facts(
                entry.localSize ?? entry.size ?? size,
                entry.localSize ?? entry.packed ?? entry.size ?? size,
                entry.localChecksum ?? sum, entry.localFlags ?? entry.flags)
            file += Self.le(UInt16(local.count)) + Self.le(UInt16(entry.localExtra.count))
            file += Data(local) + entry.localExtra + entry.bytes

            directory += Self.le(UInt32(0x0201_4B50)) + Data([20, entry.madeBy])
            directory += facts(
                entry.size ?? size, entry.packed ?? entry.size ?? size, sum, entry.flags)
            directory += Self.le(UInt16(entry.name.count)) + Self.le(UInt16(entry.extra.count))
            directory += Self.le(UInt16(entry.comment.count)) + Self.le(entry.disk)
            directory += Self.le(UInt16(0)) + Self.le(entry.attributes) + Self.le(entry.at ?? at)
            directory += Data(entry.name) + entry.extra + entry.comment
        }
        file += gap
        let at = UInt32(file.count)
        file += directory + behind
        let known = UInt16(entries.count)
        file += Self.le(UInt32(0x0605_4B50)) + Self.le(disk) + Self.le(UInt16(0))
        file += Self.le(countHere ?? count ?? known) + Self.le(count ?? known)
        file += Self.le(directoryBytes ?? UInt32(directory.count)) + Self.le(directoryAt ?? at)
        return file + Self.le(UInt16(comment.count)) + comment
    }

    static func checksum(_ data: Data) -> UInt32 {
        data.withUnsafeBytes {
            UInt32(crc32(0, $0.bindMemory(to: UInt8.self).baseAddress, UInt32($0.count)))
        }
    }

    private static func le(_ value: some FixedWidthInteger) -> Data {
        withUnsafeBytes(of: value.littleEndian) { Data($0) }
    }
}

/// The files somebody means harm with, by what is wrong with them. `OpenedByHand`
/// puts them into a folder for whoever wants to look for more.
enum HostileCollections {
    static let picture = FolderMovesTests.picture(1)

    /// One picture, and nothing wrong.
    static func plain() -> MadeZip {
        MadeZip(
            ["format": 1, "name": "Ring", "items": [["kind": "file", "file": "Ring/001.gif"]]],
            [("Ring/001.gif", picture)])
    }

    private static func changed(_ change: (inout MadeZip) -> Void) -> Data {
        var zip = plain()
        change(&zip)
        return zip.made()
    }

    /// With the reason each is refused for.
    static func refused() -> [(name: String, reason: String, bytes: Data)] {
        var all: [(String, String, Data)] = [
            ("a compressed entry", "damaged", changed { $0.entries[1].method = 8 }),
            ("an encrypted entry", "damaged", changed { $0.entries[1].flags = 0x0801 }),
            ("sizes that come behind", "damaged", changed { $0.entries[1].flags = 0x0808 }),
            (
                "an encrypted entry by the header before it alone", "damaged",
                changed { $0.entries[1].localFlags = 0x0801 }
            ),
            (
                "a size that reaches out of the file", "damaged",
                changed { $0.entries[1].size = 4_000_000 }
            ),
            (
                "the size that stands for a larger one", "damaged",
                changed { $0.entries[1].size = .max }
            ),
            ("two sizes that differ", "damaged", changed { $0.entries[1].packed = 3 }),
            ("a size smaller than it is", "damaged", changed { $0.entries[1].size = 3 }),
            (
                "headers that disagree about the size", "damaged",
                changed { $0.entries[1].localSize = 3 }
            ),
            (
                "headers that disagree about the name", "damaged",
                changed { $0.entries[1].localName = Array("Ring/002.gif".utf8) }
            ),
            (
                "headers that disagree about the checksum", "damaged",
                changed { $0.entries[1].localChecksum = 7 }
            ),
            ("an entry over the first", "damaged", changed { $0.entries[1].at = 0 }),
            ("a gap", "damaged", changed { $0.entries[1].gap = Data([0, 0, 0, 0]) }),
            ("a gap before the directory", "damaged", changed { $0.gap = Data([1]) }),
            ("bytes behind the directory", "damaged", changed { $0.behind = Data([1]) }),
            ("a comment", "damaged", changed { $0.comment = Data("hello".utf8) }),
            ("a second disk", "damaged", changed { $0.disk = 1 }),
            ("an entry of a second disk", "damaged", changed { $0.entries[1].disk = 1 }),
            ("65,535 entries that are not there", "too_large", changed { $0.count = .max }),
            ("one entry too few", "damaged", changed { $0.count = 1 }),
            ("one entry too many", "damaged", changed { $0.count = 3 }),
            ("two counts that differ", "damaged", changed { $0.countHere = 1 }),
            (
                "a directory larger than the file", "damaged",
                changed { $0.directoryBytes = 3_000_000_000 }
            ),
            (
                "a directory that begins elsewhere", "damaged",
                changed { $0.directoryAt = 0 }
            ),
            ("a folder", "damaged", changed { $0.entries[1].name = Array("Ring/".utf8) }),
            (
                "a folder by its mark", "damaged", changed { $0.entries[1].attributes = 0x10 }
            ),
            (
                "a link", "damaged",
                changed {
                    $0.entries[1].madeBy = 3
                    $0.entries[1].attributes = 0o120777 << 16
                    $0.entries[1].bytes = Data("/etc/passwd".utf8)
                }
            ),
            (
                "a device", "damaged",
                changed {
                    $0.entries[1].madeBy = 19
                    $0.entries[1].attributes = 0o020666 << 16
                }
            ),
            (
                "a name that is no text", "damaged",
                changed { $0.entries[1].name = [0xFF, 0xFE, 0x41] }
            ),
            (
                "an empty name", "damaged", changed { $0.entries[1].name = [] }
            ),
            (
                "a name of 513 bytes", "damaged",
                changed { $0.entries[1].name = Array(repeating: 0x61, count: 513) }
            ),
            (
                "two of one name", "damaged",
                changed { $0.entries.append(MadeZip.Entry("Ring/001.gif", picture)) }
            ),
            (
                "two names that differ in their capitals", "damaged",
                changed { $0.entries.append(MadeZip.Entry("RING/001.GIF", picture)) }
            ),
            (
                "two names that differ in how an accent is made", "damaged",
                changed {
                    $0.entries.append(MadeZip.Entry("caf\u{E9}", picture))
                    $0.entries.append(MadeZip.Entry("cafe\u{301}", picture))
                }
            ),
            (
                "squurl.json as the second", "not_a_collection",
                changed { $0.entries.swapAt(0, 1) }
            ),
            (
                "squurl.json with the wrong checksum", "damaged",
                changed { $0.entries[0].checksum = 1 }
            ),
            ("words", "not_a_collection", Data("Not a collection at all, only words.".utf8)),
            ("nothing", "not_a_collection", Data()),
            ("a picture", "not_a_collection", picture),
        ]
        for name in [
            "/etc/passwd", "../out.gif", "Ring/../../out.gif", "Ring//a.gif", "./a.gif", "Ring/.",
            "Ring\\a.gif", "a\u{0}.gif", "a\n.gif", "a\u{1B}[2J.gif", "a\u{7F}.gif", "..",
        ] {
            let shown = name.unicodeScalars.map { $0.value < 32 || $0.value == 127 ? "?" : "\($0)" }
                .joined().replacingOccurrences(of: "/", with: ":")
            all.append(
                ("a name \(shown)", "damaged", changed { $0.entries[1].name = Array(name.utf8) }))
        }
        all += records()
        return all
    }

    /// Containers that are right, around a `squurl.json` that is not.
    private static func records() -> [(String, String, Data)] {
        func json(_ text: String) -> Data {
            var zip = MadeZip()
            zip.entries = [MadeZip.Entry("squurl.json", Data(text.utf8))]
            return zip.made()
        }
        let deep = String(repeating: "[", count: 65) + String(repeating: "]", count: 65)
        let pit = String(repeating: "[", count: 200_000)
        return [
            ("a later format", "newer_format", json("{\"reads\":99,\"all\":\"else\"}")),
            ("a much later format", "newer_format", json("{\"reads\":999999999,\"items\":[]}")),
            ("a later format that is no JSON", "newer_format", json("{\"reads\":3,<<<")),
            ("a format with ten digits", "damaged", json("{\"reads\":1000000000,\"items\":[]}")),
            ("no format", "damaged", json("{\"items\":[]}")),
            ("a format behind a space", "damaged", json("{ \"reads\":1,\"items\":[]}")),
            ("a format below zero", "damaged", json("{\"reads\":-1,\"items\":[]}")),
            ("no items", "damaged", json("{\"reads\":1,\"name\":\"Ring\"}")),
            ("items that are no list", "damaged", json("{\"reads\":1,\"items\":{\"0\":{}}}")),
            ("half of a JSON", "damaged", json("{\"reads\":1,\"items\":[{\"kind\":")),
            ("a JSON 66 deep", "damaged", json("{\"reads\":1,\"items\":[],\"x\":\(deep)}")),
            ("a JSON without a bottom", "damaged", json("{\"reads\":1,\"items\":\(pit)")),
            (
                "a JSON of 17 MB", "too_large",
                json(
                    "{\"reads\":1,\"items\":[],\"x\":\"\(String(repeating: "x", count: 17 << 20))\"}"
                )
            ),
            (
                "2,001 items", "too_large",
                json(
                    "{\"reads\":1,\"items\":["
                        + Array(repeating: "{\"kind\":\"note\",\"text\":\"a\"}", count: 2001)
                        .joined(separator: ",") + "]}")
            ),
            (
                "501 collections inside", "too_large",
                json(
                    "{\"reads\":1,\"items\":[],\"inside\":["
                        + Array(repeating: "{\"name\":\"a\"}", count: 501).joined(separator: ",")
                        + "]}")
            ),
        ]
    }
}
