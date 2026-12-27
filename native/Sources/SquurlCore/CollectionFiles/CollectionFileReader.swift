import CryptoKit
import Darwin
import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore

/// A collection file somebody opens. It is open from the first look to the last byte, and its container
/// and `squurl.json` are read into memory once, whole and checked, before anything else is touched: what
/// was looked at is what is used, also when somebody writes to the file meanwhile.
final class CollectionFileReader: Sendable {
    let path: String
    let record: SavedCollection
    /// Of what the file says it holds. The same file has it again; another in its place does not.
    let digest: String
    private let file: Int32
    private let entries: [String: StoredZipReader.Entry]

    deinit { close(file) }

    /// Whether what lies at `path` is to be opened as a collection file: by its name, there or not, or by
    /// its first bytes. No folder is.
    static func isOne(_ path: String) -> Bool {
        var info = stat()
        guard stat(path, &info) == 0 else {
            return CollectionFile.isOne(name: path, head: Data())
        }
        guard info.st_mode & S_IFMT == S_IFREG else { return false }
        if CollectionFile.isOne(name: path, head: Data()) { return true }
        let file = open(path, O_RDONLY | O_CLOEXEC | O_NONBLOCK)
        guard file >= 0 else { return false }
        defer { close(file) }
        return CollectionFile.isOne(name: nil, head: CollectionFile.head(of: file))
    }

    /// Opens one, or throws the INVALID that says why not. It can wait for a slow disk.
    init(_ path: String) throws(CoreError) {
        guard let real = LibraryStore.realPath(path) else { throw Self.notThere }
        let file = open(real, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
        guard file >= 0 else { throw Self.notThere }
        var isKept = false
        defer { if !isKept { close(file) } }
        var info = stat()
        guard fstat(file, &info) == 0, info.st_mode & S_IFMT == S_IFREG else {
            throw Self.notThere
        }
        // The oldest reader stands at a place of its own, and is asked before anything else, since a
        // later format may lay the rest out otherwise.
        let head = StoredZipReader.read(file, min(Int(clamping: info.st_size), 64), at: 0) ?? []
        let isOurs = CollectionFile.isOne(name: nil, head: Data(head))
        guard isOurs else {
            throw Self.refused("not_a_collection", "this is no collection saved as a file")
        }
        let start = CollectionFile.headBytes
        if let oldest = SavedCollection.oldestReader(head.dropFirst(start)),
            oldest > SavedCollection.format
        {
            throw Self.newer
        }
        do {
            let zip = try StoredZipReader(file, size: Int64(info.st_size))
            guard let first = zip.entries.first, first.name == SavedCollection.entry else {
                throw Self.damaged
            }
            guard first.size <= SavedCollection.maxBytes else { throw Self.tooLarge }
            guard let bytes = StoredZipReader.read(file, Int(first.size), at: first.start),
                bytes.withUnsafeBytes({ StoredZip.checksum($0) }) == first.checksum
            else { throw Self.damaged }
            record = try SavedCollection(reading: Data(bytes))
            var hasher = SHA256()
            hasher.update(data: bytes)
            for entry in zip.entries {
                hasher.update(data: Data("\n\(entry.name)\0\(entry.size)\0\(entry.checksum)".utf8))
            }
            digest = hasher.finalize().map { String(format: "%02x", $0) }.joined()
            entries = Dictionary(
                uniqueKeysWithValues: zip.entries.dropFirst().map { ($0.name, $0) })
        } catch let error as CoreError {
            throw error
        } catch let error as SavedCollection.Refusal {
            switch error {
            case .damaged: throw Self.damaged
            case .newer: throw Self.newer
            case .tooLarge: throw Self.tooLarge
            }
        } catch StoredZipReader.Refusal.tooLarge {
            throw Self.tooLarge
        } catch {
            throw Self.damaged
        }
        self.path = real
        self.file = file
        isKept = true
    }

    static func refused(_ reason: String, _ message: String) -> CoreError {
        CoreError(.invalid, message, details: ["reason": .string(reason)])
    }
    private static let notThere = refused(
        "not_there", "the file is not there, or cannot be read")
    private static let damaged = refused(
        "damaged", "the file is damaged, or a part of it is missing")
    private static let newer = refused(
        "newer_format", "this file was made by a newer Squurl; update Squurl to open it")
    private static let tooLarge = refused("too_large", "the file holds more than Squurl opens")

    // MARK: Taking the originals out

    /// An original, or a link's picture, where it waits.
    struct Original: Sendable {
        var url: URL
        /// What its bytes are.
        var kind: FileKinds.Shown
        var size: Int64
        /// SHA-256 of its bytes.
        var digest: String
    }

    /// What came out of the file: what it says of that, and the originals by the places of their items.
    struct Contents: Sendable {
        var record: SavedCollection
        /// The file's (`CollectionFileReader.digest`).
        var digest: String
        var originals: [Int: Original] = [:]
        /// How many had bytes that are damaged, or no picture, video, PDF or SVG.
        var unreadable = 0

        var leftOut: API.MoveLeftOut {
            API.MoveLeftOut(
                other: record.unknown, cloud: 0, cloudFolders: 0, links: 0,
                packages: 0, unreadable: record.unreadable + unreadable)
        }

        var found: API.MoveFound {
            var found = API.MoveFound(
                images: 0, videos: 0, pdfs: 0, folders: record.filled, bytes: 0, tagged: 0,
                noted: 0,
                detailed: 0, described: 0, links: 0, notes: 0)
            for (at, item) in record.items.enumerated() {
                switch item.content {
                case .link: found.links! += 1
                case .note: found.notes! += 1
                case .file:
                    guard let original = originals[at] else { continue }
                    switch original.kind {
                    case .picture, .drawing: found.images += 1
                    case .movie: found.videos += 1
                    case .page: found.pdfs += 1
                    }
                }
                found.tagged! += item.tags.isEmpty ? 0 : 1
                found.noted! += item.note == nil ? 0 : 1
                found.detailed! += item.details.isEmpty ? 0 : 1
                found.described! += item.description == nil ? 0 : 1
            }
            found.bytes = Int(originals.values.reduce(0) { $0 + $1.size })
            return found
        }

        var keys: SentKeys {
            var keys = SentKeys()
            for (at, item) in record.items.enumerated() {
                switch item.content {
                case .file: if let original = originals[at] { keys.digests.append(original.digest) }
                case .link(let address, _): keys.addresses.append(address)
                case .note(let words): keys.words.append(words)
                }
            }
            return keys
        }
    }

    enum Unfinished: Error { case stopped, noRoom, failed }

    /// The bytes that its originals take on the disk, by the entries that are named: no more is ever
    /// written, whatever the file says of itself.
    var bytes: Int64 {
        var named = Set<String>()
        for item in record.items { Self.entry(of: item).map { _ = named.insert($0) } }
        return named.reduce(0) { $0 + (entries[$1]?.size ?? 0) }
    }

    private static func entry(of item: SavedCollection.Item) -> String? {
        switch item.content {
        case .file(let entry): entry
        case .link(_, let picture): picture
        case .note: nil
        }
    }

    /// Copies each original into `folder` under a name of ours, once, and looks at the copy alone: whether
    /// it is whole, and what its bytes are. `told` hears of what has come so far.
    func takeOut(
        to folder: URL, isStopped: @escaping @Sendable () -> Bool,
        told: @escaping @Sendable (Contents) -> Void
    ) async throws(Unfinished) -> Contents {
        var contents = Contents(record: record, digest: digest)
        var used = Set<String>()
        var gone = Set<Int>()
        var next = ContinuousClock.now + .milliseconds(250)
        for (at, item) in record.items.enumerated() {
            guard let name = Self.entry(of: item) else { continue }
            let isLink = if case .link = item.content { true } else { false }
            // Each belongs to one item: a file of a few bytes could otherwise ask for a full disk.
            guard let entry = entries[name], used.insert(name).inserted else {
                if !isLink {
                    gone.insert(at)
                    contents.unreadable += 1
                }
                continue
            }
            switch try await take(entry, at, to: folder, isStopped) {
            case .original(let original): contents.originals[at] = original
            case .nothing where isLink: break
            case .nothing:
                gone.insert(at)
                contents.unreadable += 1
            }
            if ContinuousClock.now >= next {
                told(contents)
                next = .now + .milliseconds(250)
            }
        }
        guard !gone.isEmpty else { return contents }
        // The places of those that are left.
        var originals: [Int: Original] = [:]
        var place = 0
        for at in record.items.indices where !gone.contains(at) {
            originals[place] = contents.originals[at]
            place += 1
        }
        (contents.record, contents.originals) = (record.without(gone), originals)
        return contents
    }

    private enum Taken {
        case original(Original)
        case nothing
    }

    private func take(
        _ entry: StoredZipReader.Entry, _ number: Int, to folder: URL,
        _ isStopped: @escaping @Sendable () -> Bool
    ) async throws(Unfinished) -> Taken {
        let copy = folder.appending(path: "\(number)")
        let written = await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async { [self] in
                done.resume(returning: write(entry, to: copy.path, isStopped))
            }
        }
        switch written {
        case .failure(let error): throw error
        case .success(nil):
            try? FileManager.default.removeItem(at: copy)
            return .nothing
        case .success(let digest?):
            // The ending of the name in the file chooses among those that the bytes bear out.
            let named = (entry.name as NSString).pathExtension.lowercased()
            guard let look = SentOriginal.look(at: copy, named: named) else {
                try? FileManager.default.removeItem(at: copy)
                return .nothing
            }
            let place = copy.appendingPathExtension(look.ending)
            guard rename(copy.path, place.path) == 0 else { throw .failed }
            guard await SentOriginal.isShown(place) else {
                try? FileManager.default.removeItem(at: place)
                return .nothing
            }
            return .original(
                Original(url: place, kind: look.kind, size: entry.size, digest: digest))
        }
    }

    /// The SHA-256 of what was written; nil when the entry is not what it was when the file was made.
    private func write(
        _ entry: StoredZipReader.Entry, to path: String, _ isStopped: () -> Bool
    ) -> Result<String?, Unfinished> {
        let copy = open(path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o644)
        guard copy >= 0 else { return .failure(errno == ENOSPC ? .noRoom : .failed) }
        defer { close(copy) }
        // macOS's note of where the file came from is that of all it holds. One without it gets it here:
        // somebody else made it, however it came.
        FromElsewhere.copy(from: file, to: path)
        FromElsewhere.note(path)
        var hasher = SHA256()
        do {
            let isWhole = try StoredZipReader.read(file, entry) { bytes in
                if isStopped() { throw Unfinished.stopped }
                hasher.update(bufferPointer: bytes)
                var done = 0
                while done < bytes.count {
                    let count = Darwin.write(copy, bytes.baseAddress! + done, bytes.count - done)
                    if count < 0, errno == EINTR { continue }
                    guard count > 0 else {
                        throw [ENOSPC, EDQUOT].contains(errno)
                            ? Unfinished.noRoom : Unfinished.failed
                    }
                    done += count
                }
            }
            guard isWhole else { return .success(nil) }
        } catch let error as Unfinished {
            return .failure(error)
        } catch {
            return .failure(.failed)
        }
        return .success(hasher.finalize().map { String(format: "%02x", $0) }.joined())
    }
}
