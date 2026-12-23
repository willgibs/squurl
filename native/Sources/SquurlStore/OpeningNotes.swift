import Foundation
import SquurlModels
import Synchronization

/// Which PDFs this process has open right now: one small file for each in `derived/.opening/`,
/// named by the item, holding the build of macOS, and there before the PDF is touched. A saved PDF
/// is a file from a stranger, and one that brings the process down leaves its note behind, so the
/// next open of the library knows it and sets it aside (`LibraryStore.setAsideLeftOpen`) instead of
/// opening it again.
///
/// Files, not rows: a note costs a fraction of a write to the database, waits for no writer, and
/// is in no copy of the library. They outlive the process, which is all they are for; after a
/// power cut one may be missing or left over, and a PDF set aside for nothing opens again when a
/// person asks for it.
public final class OpeningNotes: Sendable {
    /// What a PDF is opened for.
    public enum Work: Hashable, Sendable {
        case facts, words
        case page(Int)
    }

    /// A note an earlier process left.
    struct Left: Hashable, Sendable {
        let id: ItemID
        /// The build of macOS it ended on; nil when the note does not say.
        let system: String?
    }

    /// The build of macOS this is, such as "25G80".
    static let system: String = {
        var size = 0
        guard sysctlbyname("kern.osversion", nil, &size, nil, 0) == 0, size > 1 else { return "" }
        var bytes = [UInt8](repeating: 0, count: size)
        guard sysctlbyname("kern.osversion", &bytes, &size, nil, 0) == 0 else { return "" }
        return String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
    }()

    private struct Open {
        /// How often the item is open: two readers of one PDF share its note.
        var times = 0
        /// What was given up on and is still at work.
        var hanging: [Work] = []
    }

    let folder: URL
    /// By item id. Nil once closed.
    private let open = Mutex<[String: Open]?>([:])

    init(package: LibraryPackage) {
        folder = package.derivedURL.appending(path: ".opening", directoryHint: .isDirectory)
    }

    /// Notes the item. Throws when that cannot be written down, or the library is closed: then its
    /// PDF is not to be opened.
    public func begin(_ id: ItemID) throws {
        guard let id = ItemID(id.rawValue) else { throw StoreError.notFound(id.rawValue) }
        try open.withLock { notes in
            guard var open = notes else { throw CancellationError() }
            defer { notes = open }
            if open[id.rawValue] == nil {
                try FileManager.default.createDirectory(
                    at: folder, withIntermediateDirectories: true)
                let file = Darwin.open(
                    folder.appending(path: id.rawValue).path,
                    O_CREAT | O_WRONLY | O_TRUNC | O_NOFOLLOW | O_CLOEXEC, 0o600)
                guard file >= 0 else {
                    throw CocoaError(
                        .fileWriteUnknown,
                        userInfo: [NSUnderlyingErrorKey: POSIXError(.init(rawValue: errno) ?? .EIO)]
                    )
                }
                // On a full disk the name alone has to do.
                let system = Array(Self.system.utf8)
                _ = write(file, system, system.count)
                Darwin.close(file)
            }
            open[id.rawValue, default: Open()].times += 1
        }
    }

    /// The PDF was closed, whatever came of it. `hung`: after it had been given up on.
    public func end(_ id: ItemID, _ work: Work, hung: Bool) {
        open.withLock { notes in
            guard var open = notes?[id.rawValue] else { return }
            open.times -= 1
            if hung, let at = open.hanging.firstIndex(of: work) { open.hanging.remove(at: at) }
            notes?[id.rawValue] = open.times > 0 ? open : nil
            if open.times <= 0 { unlink(folder.appending(path: id.rawValue).path) }
        }
    }

    /// The work was given up on. It keeps its note, and its thread, for as long as it goes on.
    public func gaveUp(_ id: ItemID, _ work: Work) {
        open.withLock { $0?[id.rawValue]?.hanging.append(work) }
    }

    /// Whether beginning this would only cost one more thread that never ends: the same work on the
    /// same PDF hangs already, or enough of its other work does.
    public func hangs(_ id: ItemID, _ work: Work) -> Bool {
        open.withLock { notes in
            guard let hanging = notes?[id.rawValue]?.hanging else { return false }
            return hanging.contains(work) || hanging.count >= Self.hangingMax
        }
    }

    static let hangingMax = 3

    /// The library closes as it should: whatever is still being drawn at that moment has not brought
    /// the process down, so every note goes, and no PDF is opened any more.
    func close() {
        open.withLock { notes in
            for id in (notes ?? [:]).keys { unlink(folder.appending(path: id).path) }
            notes = nil
        }
    }

    /// The notes an earlier process left.
    func left() -> [Left] {
        let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path)
        return (names ?? []).compactMap { ItemID($0) }.sorted { $0.rawValue < $1.rawValue }
            .map { Left(id: $0, system: system(in: folder.appending(path: $0.rawValue).path)) }
    }

    private func system(in note: String) -> String? {
        let file = Darwin.open(note, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard file >= 0 else { return nil }
        defer { Darwin.close(file) }
        var bytes = [UInt8](repeating: 0, count: 32)
        let count = read(file, &bytes, bytes.count)
        guard count > 0, bytes.prefix(count).allSatisfy({ (0x21...0x7E).contains($0) }) else {
            return nil
        }
        return String(decoding: bytes.prefix(count), as: UTF8.self)
    }

    func forget(_ left: [Left]) {
        for note in left { unlink(folder.appending(path: note.id.rawValue).path) }
    }
}
