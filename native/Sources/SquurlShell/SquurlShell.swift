/// SquurlShell hosts the interface: the WKWebView, the `squurl-app://` and `squurl-media://`
/// schemes, the page bridge, window chrome and the native pieces the page drives.
/// Only this target and the executables may import AppKit.
public enum SquurlShell {
    public static let name = "shell"
}
