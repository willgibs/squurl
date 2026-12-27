import Foundation
import SquurlIPC
import SquurlStore

/// A library that a person chose, by its path: what is refused before anything is opened.
public enum ChosenLibrary {
    /// Where it lies. Refused when none is there, and when it is the one that is `open`.
    public static func url(at path: String, open: URL?) throws -> URL {
        let url = URL(filePath: path, directoryHint: .isDirectory).standardizedFileURL
        if path.hasPrefix("/"), let open, LibraryWhereabouts.isSameFolder(open, url) {
            throw ServiceError(
                .conflict, "That library is open already.",
                details: ["reason": .string("already_open")])
        }
        // One whose manifest cannot be read is opened, which says what is wrong with it.
        guard path.hasPrefix("/"),
            LibraryWhereabouts.isThere(LibraryStore.manifest(ofLibraryAt: url))
        else {
            throw ServiceError(
                .invalid, "There is no Squurl library there.",
                details: ["reason": .string("not_a_library")])
        }
        return url
    }
}
