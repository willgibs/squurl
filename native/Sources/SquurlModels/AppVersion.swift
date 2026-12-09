/// The app's version, the one place Swift code reads it: the `squurl` command line, the MCP
/// server and anything else that reports it. `MARKETING_VERSION` in `native/App/project.yml`
/// must match it, and `CURRENT_PROJECT_VERSION` is worked out from it (tests in `SquurlLinkTests`
/// check). A release changes all three together.
public enum AppVersion {
    public static let current = "0.9"
}
