import UniformTypeIdentifiers

/// Video containers macOS may have no type for (`UTType(filenameExtension: "mkv")` is a
/// dynamic type with no MIME type and no conformance to `.movie`). A file with one of these
/// extensions is a video by its name, so it lists under Videos even when nothing on the Mac
/// can play it; its size and length stay whatever the reader finds, or absent.
public enum VideoContainers {
    public static let mimeByExtension: [String: String] = [
        "mkv": "video/x-matroska", "webm": "video/webm", "flv": "video/x-flv",
        "wmv": "video/x-ms-wmv", "ogv": "video/ogg", "m2ts": "video/mp2t",
    ]

    /// Whether the extension names one of these containers.
    public static func names(_ ext: String) -> Bool {
        mimeByExtension[ext.lowercased()] != nil
    }

    /// The system's MIME type for the file, or the one the extension names when the system
    /// has none (mkv has no type; m2ts is a movie type with no MIME type).
    public static func mime(forExtension ext: String, type: UTType?) -> String? {
        type?.preferredMIMEType ?? mimeByExtension[ext.lowercased()]
    }
}
