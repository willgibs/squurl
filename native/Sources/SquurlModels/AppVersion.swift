/// The app's version, the one place Swift code reads it: the `squurl` command line, the MCP
/// server and anything else that reports it. `MARKETING_VERSION` in `native/App/project.yml`
/// must match it (a test in `SquurlLinkTests` checks). A release changes both together.
public enum AppVersion {
    public static let current = "0.0.0"
}
