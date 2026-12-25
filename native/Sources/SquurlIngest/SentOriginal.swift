import Foundation
import SquurlStore

/// What an original in a collection file may be, in a file that is made as in one that is opened: a
/// picture, a video, a PDF or an SVG that Squurl shows, by its bytes (`FileKinds`).
public enum SentOriginal {
    /// What a file is by its first and last bytes, and the ending it is kept under; nil for a program and
    /// for all that is not shown. No decoder looks at it. `name`: the ending it had.
    public static func look(at url: URL, named name: String) -> FileKinds.Look? {
        withoutDownloading {
            let path = url.path(percentEncoded: false)
            guard let bytes = FileBytes(path: path), let look = FileKinds.shown(name, bytes) else {
                return nil
            }
            return look.kind == .drawing && !isDrawing(url) ? nil : look
        }
    }

    /// Whether Squurl shows it, as of every file that is given: ImageIO reads the start of a picture for
    /// that.
    public static func isShown(_ url: URL) async -> Bool {
        let look = try? await IngestExecutor.run(limit: .seconds(10), qos: .userInitiated) {
            withoutDownloading { GivenFile.look(at: url) }
        }
        return look == .shown
    }

    /// Any markup can be called an SVG. A real one says so behind its comments and entities.
    private static func isDrawing(_ url: URL) -> Bool {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return false }
        defer { try? handle.close() }
        let start = (try? handle.read(upToCount: 65_536)) ?? Data()
        return ["<svg", ":svg"].contains { start.range(of: Data($0.utf8)) != nil }
    }
}
