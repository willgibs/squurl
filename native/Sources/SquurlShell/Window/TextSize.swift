import Foundation
import SquurlIPC

/// How large the whole interface is drawn, in percent (Settings → General): the page zoom of the web
/// views, in the window and in the panel over other apps. The page lays itself out for a window that
/// much smaller, so every length it tells is in its own pixels, and the shell takes them times `zoom`.
enum TextSize: Int, CaseIterable, Sendable {
    case standard = 100
    case large = 110
    case larger = 125
    case largest = 150

    var zoom: CGFloat { CGFloat(rawValue) / 100 }

    /// The most the interface may be zoomed for a page of `size` to have its room in `room`, never
    /// more than this size asks for and never less than 1.
    func fittingZoom(for size: CGSize, in room: CGSize?) -> CGFloat {
        guard let room else { return zoom }
        return max(1, min(zoom, room.width / size.width, room.height / size.height))
    }
}

/// The text size `shell.setTextSize` last accepted, kept in `text-size.json` beside `appearance.json`
/// and for its reason: the next launch has it before the page is loaded, so the first frame is laid out
/// at that size. The setting itself is `window.textSize` in `preferences.json`, which the shell never
/// reads.
enum TextSizeMemory {
    /// The file's one key, holding the command's own value.
    struct Stored: Codable { var percent: Int }

    static func file(in supportFolder: URL) -> URL {
        supportFolder.appending(path: "text-size.json")
    }

    /// The remembered size, or nil when there is none or this build does not know it.
    static func load(from file: URL) -> TextSize? {
        stored(in: file).flatMap(TextSize.init(rawValue:))
    }

    /// Keeps `size` for the next launch, unless the file already holds it: written whole and for this
    /// user only. A failure only costs the next launch its first frames at that size.
    static func remember(_ size: TextSize, in file: URL) {
        guard stored(in: file) != size.rawValue,
            let data = try? JSONEncoder().encode(Stored(percent: size.rawValue)),
            (try? data.write(to: file, options: .atomic)) != nil
        else { return }
        try? FileManager.default.setAttributes(
            [.posixPermissions: 0o600], ofItemAtPath: file.path(percentEncoded: false))
    }

    /// The value in the file as written, read as `AppearanceMemory` reads its own.
    private static func stored(in file: URL) -> Int? {
        let folder = file.deletingLastPathComponent().path(percentEncoded: false)
        guard
            case .data(let data) = PrivateFile.read(
                supportFolder: folder, [file.lastPathComponent], maxBytes: 4096)
        else { return nil }
        return (try? JSONDecoder().decode(Stored.self, from: data))?.percent
    }
}
