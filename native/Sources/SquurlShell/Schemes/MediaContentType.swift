import Foundation

/// Content types `squurl-media://` may send. Saved files are untrusted, so the type comes from
/// this allow-list of image and video types and nothing else: never HTML, XML or script.
/// Anything not on the list (including an unknown extension) is sent as
/// `application/octet-stream`, which no web view renders or runs. With `nosniff` and the
/// sandbox policy on every response, an HTML file renamed `.png` stays an image that fails to
/// decode.
public enum MediaContentType {
    public static let fallback = "application/octet-stream"

    static let byExtension: [String: String] = [
        "png": "image/png",
        "apng": "image/apng",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "gif": "image/gif",
        "webp": "image/webp",
        "avif": "image/avif",
        "heic": "image/heic",
        "heif": "image/heif",
        "tif": "image/tiff",
        "tiff": "image/tiff",
        "bmp": "image/bmp",
        "mp4": "video/mp4",
        "m4v": "video/x-m4v",
        "mov": "video/quicktime",
        "webm": "video/webm",
    ]

    /// Every type this can return.
    public static var allowed: Set<String> { Set(byExtension.values).union([fallback]) }

    public static func forFile(_ url: URL) -> String {
        byExtension[url.pathExtension.lowercased()] ?? fallback
    }
}
