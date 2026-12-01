- `chrome.storage` (even `.session`) is undefined without the `storage` permission; it shows no install warning. Decided 2026-11-30: allowed, session area only.
- With `action.default_popup` set, `chrome.action.onClicked` never fires: anything a click did must happen when the popup page loads.
- Opening `chrome-extension://<id>/popup.html` in a Playwright tab runs the real popup; `?__squurlTestStill` (e2e build only) keeps it from asking the host, so pictures come from fixtures in `storage.session`.
- The Write tool turns ` `-style escapes into the raw characters, which breaks a regex literal; check with grep and write escapes from Python.
- The Mac app registers no URL scheme (Info.plist has no CFBundleURLTypes): nothing outside it can bring it forward yet.
