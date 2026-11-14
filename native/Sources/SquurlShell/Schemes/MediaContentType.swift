import Foundation

/// Content types `squurl-media://` may send. Saved files are untrusted, so the type comes from
/// this allow-list of image and video types and nothing else: never HTML, XHTML, generic XML or
/// script. Anything not on the list (including an unknown extension) is sent as
/// `application/octet-stream`, which no web view renders or runs. With `nosniff` and the
/// sandbox policy on every response, an HTML file renamed `.png` stays an image that fails to
/// decode.
///
/// SVG is the one image type that can carry script, and it is allowed because both ways it can
/// be shown are inert: as an `<img>`, WebKit never runs an SVG's script or loads anything it
/// refers to; as a document (the URL opened directly), every response carries
/// `Content-Security-Policy: sandbox; default-src 'none'`, so it gets a unique opaque origin, no
/// script and no loads, and the app's web view refuses to navigate to it anyway.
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
        "svg": "image/svg+xml",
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
