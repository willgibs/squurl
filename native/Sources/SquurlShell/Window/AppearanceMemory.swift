import Foundation
import SquurlIPC

/// The appearance `shell.setAppearance` last accepted, kept in `appearance.json` in the support
/// folder beside `window.json`, so the next launch applies it before its window is made and the
/// window opens in it. It is only what is shown until the page starts and sends its own: the
/// setting itself is `window.appearance` in `preferences.json`, which the shell never reads.
enum AppearanceMemory {
    /// The file's one key, holding the command's own value.
    struct Stored: Codable { var appearance: String }

    /// The file the appearance is kept in, in `supportFolder`.
    static func file(in supportFolder: URL) -> URL {
        supportFolder.appending(path: "appearance.json")
    }

    /// The remembered appearance, or nil when there is none or it cannot be used: the first
    /// launch, a damaged file, or a value this build does not know (a newer build's), which is
    /// left in the file until the page next sets one.
    static func load(from file: URL) -> AppAppearance? {
        stored(in: file).flatMap(AppAppearance.init(rawValue:))
    }

    /// Keeps `choice` for the next launch, unless the file already holds it. Written whole
    /// (atomically) and for this user only, as `WindowPlacement.save` writes; a failure only costs
    /// the next launch its first frames in the chosen appearance.
    static func remember(_ choice: AppAppearance, in file: URL) {
        guard stored(in: file) != choice.rawValue,
            let data = try? JSONEncoder().encode(Stored(appearance: choice.rawValue)),
            (try? data.write(to: file, options: .atomic)) != nil
        else { return }
        try? FileManager.default.setAttributes(
            [.posixPermissions: 0o600], ofItemAtPath: file.path(percentEncoded: false))
    }

    /// The value in the file as written, known to this build or not; nil when there is no
    /// readable file. A regular file of this user's only, opened without following a link and
    /// without blocking (a FIFO), read no further than 4,096 bytes, as `WindowPlacement.load`.
    private static func stored(in file: URL) -> String? {
        let folder = file.deletingLastPathComponent().path(percentEncoded: false)
        guard
            case .data(let data) = PrivateFile.read(
                supportFolder: folder, [file.lastPathComponent], maxBytes: 4096)
        else { return nil }
        return (try? JSONDecoder().decode(Stored.self, from: data))?.appearance
    }
}
