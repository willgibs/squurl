import Darwin
import Foundation
import SquurlStore
import UniformTypeIdentifiers

/// What a file is that a person gives to the window: dropped, pasted, chosen, opened with the app
/// or sent to it by another.
///
/// The window takes what shows as a picture in the library, and every video, also one nothing here
/// can play, whose card says so. This is the one place that says which files those are. The page
/// hears it from the shell with the paths, the open panel offers `types`, and a test holds Info.plist
/// to them. Watched folders, the Inbox, the command line and agents add files of any kind.
public enum GivenFile: Sendable, Hashable {
    /// It is added: a picture, a video or a PDF.
    case shown
    /// A collection saved as one file (`CollectionFile`).
    case collection
    /// A folder, whose pictures come in as collections (`moves.look`). One that the Mac shows as a
    /// file, such as an app or a Photos library, is none.
    case folder
    case other

    /// What `shown` files are called, for whoever has to say it before there is a file.
    public static let types: [UTType] =
        MediaProbe.decodableTypes.sorted().compactMap { UTType($0) }
        + [.svg, .pdf, .movie, .video]
        // Most hold a PDF as well.
        + [UTType("com.adobe.illustrator.ai-image")].compactMap(\.self)
        + VideoContainers.mimeByExtension.keys.sorted().compactMap {
            UTType(filenameExtension: $0)
        }

    /// By the bytes, whatever the file is called, as the core goes by them once it has it. Only the
    /// name tells of a file that cannot be read here, or that a service such as iCloud would have to
    /// bring down first: what is wrong with it is for the add to say.
    public static func look(at file: URL) -> GivenFile {
        let name = file.lastPathComponent
        // Asked of the disk alone, so that a folder macOS lets nobody look into is one as well.
        if isFolder(file) { return .folder }
        switch start(of: file.path(percentEncoded: false)) {
        case .unread: return named(name)
        case .noFile: return .other
        case .bytes(let head):
            if CollectionFile.isOne(name: name, head: head) { return .collection }
            return MediaProbe.shows(file, head: head) ? .shown : .other
        }
    }

    /// The same for each of `files`, in their order. Several at once, off the cooperative pool, since
    /// they can lie on a slow disk; those not looked at `within` that time go by their names. One whose
    /// name says nothing is not refused for that: the library finds out what it is.
    public static func look(at files: [URL], within: Duration = .seconds(10)) async -> [GivenFile] {
        let end = ContinuousClock.now + within
        return await withTaskGroup(of: (Int, GivenFile).self) { group in
            var found = files.map { _ in GivenFile.other }
            for (at, file) in files.enumerated() {
                if at >= atOnce, let (done, kind) = await group.next() { found[done] = kind }
                group.addTask {
                    let left = end - ContinuousClock.now
                    guard left > .zero else { return (at, unseen(file.lastPathComponent)) }
                    let kind = try? await IngestExecutor.run(limit: left, qos: .userInitiated) {
                        look(at: file)
                    }
                    return (at, kind ?? unseen(file.lastPathComponent))
                }
            }
            for await (done, kind) in group { found[done] = kind }
            return found
        }
    }

    private static func isFolder(_ url: URL) -> Bool {
        var facts = stat()
        guard lstat(url.path(percentEncoded: false), &facts) == 0,
            facts.st_mode & S_IFMT == S_IFDIR
        else { return false }
        // The Mac shows one as a file where Eagle is installed.
        if withoutDownloading({ isEagleLibrary(url.path(percentEncoded: false)) }) { return true }
        // A URL made from the name alone, so that nothing it remembers answers.
        let fresh = URL(filePath: url.path(percentEncoded: false), directoryHint: .isDirectory)
        return (try? fresh.resourceValues(forKeys: [.isPackageKey]))?.isPackage != true
    }

    /// Whether a folder is a library of the app Eagle: `Name.library`, with its list of folders in
    /// `metadata.json` and a folder for each picture in `images`. Others may be called that as well.
    /// One whose list is gone is known by those folders: without it nobody could say which of them lie
    /// in its trash.
    public static func isEagleLibrary(_ path: String) -> Bool {
        let path = path.hasSuffix("/") ? String(path.dropLast()) : path
        guard (path as NSString).pathExtension.lowercased() == "library",
            isThere(path + "/images", S_IFDIR)
        else { return false }
        return hasEagleRecord(path) || hasEagleItems(path + "/images")
    }

    /// Whether a folder is that of one picture in such a library: `Id.info`, with its record. It can be
    /// in the trash there, or locked, which only the whole library says.
    public static func isEagleItem(_ path: String) -> Bool {
        (path as NSString).pathExtension.lowercased() == "info" && hasEagleRecord(path)
    }

    /// The second name is how an older macOS leaves a file that is only in iCloud.
    private static func hasEagleRecord(_ folder: String) -> Bool {
        isThere(folder + "/metadata.json", S_IFREG)
            || isThere(folder + "/.metadata.json.icloud", S_IFREG)
    }

    private static func isThere(_ path: String, _ kind: mode_t) -> Bool {
        var info = stat()
        return lstat(path, &info) == 0 && info.st_mode & S_IFMT == kind
    }

    /// Whether one of the first entries of a folder is called as an item's folder is. In a library
    /// nearly all of them are.
    private static func hasEagleItems(_ path: String) -> Bool {
        guard let folder = opendir(path) else { return false }
        defer { closedir(folder) }
        for _ in 0..<1000 {
            guard let entry = readdir(folder) else { return false }
            guard [UInt8(DT_DIR), UInt8(DT_UNKNOWN)].contains(entry.pointee.d_type) else {
                continue
            }
            let length = Int(entry.pointee.d_namlen)
            let isItem = withUnsafeBytes(of: &entry.pointee.d_name) { bytes in
                String(decoding: bytes.prefix(length), as: UTF8.self).lowercased()
                    .hasSuffix(".info")
            }
            if isItem { return true }
        }
        return false
    }

    /// By the name, for one that nobody came to look at.
    private static func unseen(_ name: String) -> GivenFile {
        let kind = named(name)
        guard kind == .other else { return kind }
        let type = UTType(filenameExtension: (name as NSString).pathExtension.lowercased())
        return type?.isDynamic == false ? .other : .shown
    }

    private static let atOnce = 8

    /// By the name alone, for a file that is not opened.
    public static func named(_ name: String) -> GivenFile {
        if CollectionFile.isOne(name: name, head: Data()) { return .collection }
        let ext = (name as NSString).pathExtension.lowercased()
        guard let type = UTType(filenameExtension: ext) else { return .other }
        return VideoContainers.names(ext) || types.contains { type.conforms(to: $0) }
            ? .shown : .other
    }

    private enum Start {
        /// The first kilobyte, where a PDF says that it is one.
        case bytes(Data)
        /// An app, a link to a folder, a pipe.
        case noFile
        case unread
    }

    private static func start(of path: String) -> Start {
        let file = open(path, O_RDONLY | O_CLOEXEC | O_NONBLOCK)
        guard file >= 0 else { return .unread }
        defer { close(file) }
        var facts = stat()
        guard fstat(file, &facts) == 0 else { return .unread }
        guard facts.st_mode & S_IFMT == S_IFREG else { return .noFile }
        guard facts.st_flags & UInt32(SF_DATALESS) == 0 else { return .unread }
        var bytes = [UInt8](repeating: 0, count: 1024)
        let count = pread(file, &bytes, bytes.count, 0)
        return count < 0 ? .unread : .bytes(Data(bytes.prefix(count)))
    }
}
