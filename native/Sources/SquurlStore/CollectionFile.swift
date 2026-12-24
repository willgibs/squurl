import Darwin
import Foundation

/// A collection saved as one file, "Smart ring.squurl". This Squurl opens none, and never keeps one
/// as a file it does not know: a later Squurl would then have to look for them in the library.
///
/// It is known by its ending. A mail program or a server may take that away or put another behind it,
/// so its first bytes tell too: it is a ZIP whose first entry is named `squurl.json`. Those bytes are
/// a promise (docs/compatibility.md). Nothing behind them is read, since a stranger wrote it.
public enum CollectionFile {
    static let ending = "squurl"
    private static let firstEntry = Array("squurl.json".utf8)
    /// A ZIP names its first entry behind the 30 bytes that describe it.
    private static let nameAt = 30
    static let headBytes = nameAt + firstEntry.count

    /// `reason` in what `items.add` and `sync.upsert` answer for one.
    public static let reason = "collection_file"

    static func isOne(name: String?, head: Data) -> Bool {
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

    /// Those of `files` that are one, for whoever has only their paths. A file is opened only when
    /// its name does not say what it is (`unclear`), at most `most` of them, and never one that a
    /// service such as iCloud would have to bring down first.
    public static func found(
        in files: [URL], most: Int = 100, unclear: (String) -> Bool
    ) -> [URL] {
        var opened = 0
        return files.filter { file in
            if named(file.lastPathComponent) { return true }
            guard unclear(file.lastPathComponent), opened < most else { return false }
            opened += 1
            return begins(head(of: file.path(percentEncoded: false)))
        }
    }

    private static func head(of path: String) -> Data {
        let file = open(path, O_RDONLY | O_CLOEXEC | O_NONBLOCK)
        guard file >= 0 else { return Data() }
        defer { close(file) }
        var facts = stat()
        guard fstat(file, &facts) == 0, facts.st_mode & S_IFMT == S_IFREG,
            facts.st_flags & UInt32(SF_DATALESS) == 0
        else { return Data() }
        return head(of: file)
    }

    static func head(of descriptor: Int32) -> Data {
        var bytes = [UInt8](repeating: 0, count: headBytes)
        let count = pread(descriptor, &bytes, headBytes, 0)
        return Data(bytes.prefix(max(count, 0)))
    }
}
