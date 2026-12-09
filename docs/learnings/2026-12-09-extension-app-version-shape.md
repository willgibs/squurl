The app's version is two or three numbers ("0.9", "1.0", "1.0.1"): one rule, held by `APP_VERSION_PATTERN` (apps/extension/src/state.ts), the site's `Version` and `AppVersion.swift`. Change all three together.
`API_VERSION` and the extension's own version stay three numbers; do not apply the app rule to them.
`just extension-real` is the gate that sees the real host's version; unit tests with a made-up "1.4.0" did not.
