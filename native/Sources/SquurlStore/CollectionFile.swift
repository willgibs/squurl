import Darwin
import Foundation

/// A collection saved as one file, "Smart ring.squurl" (docs/protocols/collection-file.md). It is opened,
/// looked around in and added as a collection, and never kept as an item.
///
/// It is known by its ending. A mail program or a server may take that away or put another behind it,
/// so its first bytes tell too: it is a ZIP whose first entry is named `squurl.json`. Those bytes are
/// a promise (docs/compatibility.md). What is behind them is read by `CollectionFileReader` alone, in
/// SquurlCore, since a stranger wrote it.
public enum CollectionFile {
    static let ending = "squurl"
    private static let firstEntry = Array("squurl.json".utf8)
    /// A ZIP names its first entry behind the 30 bytes that describe it.
    private static let nameAt = 30
    public static let headBytes = nameAt + firstEntry.count

    /// `reason` in what `items.add` and `sync.upsert` answer for one.
    public static let reason = "collection_file"

    /// `head`: its first bytes, none when they are not known.
    public static func isOne(name: String?, head: Data) -> Bool {
        named(name ?? "") || begins(head)
    }

    static func named(_ name: String) -> Bool {
        (name as NSString).pathExtension.lowercased() == ending
    }

    static func begins(_ head: Data) -> Bool {
        let head = [UInt8](head.prefix(headBytes))
        return head.count == headBytes
            && head.starts(with: [0x50, 0x4B, 0x03, 0x04])
            && Int(head[26]) | Int(head[27]) << 8 == firstEntry.count
            && Array(head[nameAt...]) == firstEntry
    }

    public static func head(of descriptor: Int32) -> Data {
        var bytes = [UInt8](repeating: 0, count: headBytes)
        let count = pread(descriptor, &bytes, headBytes, 0)
        return Data(bytes.prefix(max(count, 0)))
    }
}
