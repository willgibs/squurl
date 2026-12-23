import Foundation
import SquurlModels
import Synchronization

/// Which PDFs this process has open right now: one empty file for each in `derived/.opening/`,
/// named by the item and there before the PDF is touched. A saved PDF is a file from a stranger,
/// and one that brings the process down leaves its note behind, so the next open of the library
/// knows it and sets it aside (`LibraryStore.setAsideLeftOpen`) instead of opening it again.
///
/// Files, not rows: a note costs a fraction of a write to the database, waits for no writer, and
/// is in no copy of the library. They outlive the process, which is all they are for; after a
/// power cut one may be missing or left over, and a PDF set aside for nothing opens again when a
/// person asks for it.
public final class OpeningNotes: Sendable {
    let folder: URL
    /// How often each item is open: two readers of one PDF share its note. Nil once closed.
    private let open = Mutex<[String: Int]?>([:])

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
                    O_CREAT | O_WRONLY | O_NOFOLLOW | O_CLOEXEC, 0o600)
                guard file >= 0 else {
                    throw CocoaError(
                        .fileWriteUnknown,
                        userInfo: [NSUnderlyingErrorKey: POSIXError(.init(rawValue: errno) ?? .EIO)]
                    )
                }
                Darwin.close(file)
            }
            open[id.rawValue, default: 0] += 1
        }
    }

    /// The PDF was closed, whatever came of it.
    public func end(_ id: ItemID) {
        open.withLock { notes in
            guard let count = notes?[id.rawValue] else { return }
            if count > 1 {
                notes?[id.rawValue] = count - 1
            } else {
                notes?[id.rawValue] = nil
                unlink(folder.appending(path: id.rawValue).path)
            }
        }
    }

    /// The library closes as it should: whatever is still being drawn at that moment has not brought
    /// the process down, so every note goes, and no PDF is opened any more.
    func close() {
        open.withLock { notes in
            for id in (notes ?? [:]).keys { unlink(folder.appending(path: id).path) }
            notes = nil
        }
    }

    /// The items whose notes an earlier process left.
    func left() -> [ItemID] {
        let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path)
        return (names ?? []).compactMap { ItemID($0) }.sorted { $0.rawValue < $1.rawValue }
    }

    func forget(_ ids: [ItemID]) {
        for id in ids { unlink(folder.appending(path: id.rawValue).path) }
    }
}
