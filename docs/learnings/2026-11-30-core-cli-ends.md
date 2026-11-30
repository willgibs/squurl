The app version lives in `AppVersion.current` (SquurlModels); `MARKETING_VERSION` in project.yml cannot be read from Swift, so a test in CLIEndsTests keeps the two equal. Change both at a release.
`--version` text is ArgumentParser's `configuration.version`, printed verbatim; `squurl mcp` and MCPConfiguration default read AppVersion too.
A too-long socket path is detected up front in `CLI.socketProblem(for:)` (primary and fallback both over 103 bytes, or an override over it); the link itself still only says appNotRunning.
