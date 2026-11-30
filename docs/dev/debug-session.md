# A debug session on a temporary folder

Debug builds only. `SQUURL_SUPPORT=<folder>` moves everything the app, `squurl` and `SquurlNativeHost` use into that folder: socket and lock (`run/`), `clients.json`, `credentials/`, `Inbox/`, the browser manifests (`browsers/<browser>/NativeMessagingHosts/`) and, unless `--library` or `SQUURL_LIBRARY` names another, the library (`Main.squurllibrary`). Without the variable a debug build uses its own folder, `~/Library/Application Support/Squurl Debug`, laid out the same way: a debug build never serves from, writes to or locks the person's folders or library. Release builds contain none of this; `just build` fails if a release binary holds either name. Keep the folder short: `<folder>/run/core.sock` must be at most 103 bytes; a longer one is reported when the app starts, never moved elsewhere (there is no fallback socket).

```sh
just build-debug
export SQUURL_SUPPORT=/tmp/sq-dev            # every command below runs in this shell
APP=native/.build/xcode/Build/Products/Debug/Squurl.app

# 1. The windowed app, with the development extension on.
SQUURL_DEV_EXTENSION=1 "$APP/Contents/MacOS/Squurl" &

# 2. The command line against it.
"$APP/Contents/Helpers/squurl" status
"$APP/Contents/Helpers/squurl" pair        # allow it in the window

# 3. A test browser profile. The app wrote its manifest to
#    $SQUURL_SUPPORT/browsers/Google/Chrome/NativeMessagingHosts/com.squurl.host.json,
#    pointing at the DEBUG host inside $APP. Chrome reads user-level manifests from
#    <user data dir>/NativeMessagingHosts, so use that folder as the profile.
pnpm --filter @squurl/extension exec wxt build --mode e2e   # pinned id kgeiakilgojlhohfecjofdodmhpgbmaf
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --user-data-dir="$SQUURL_SUPPORT/browsers/Google/Chrome" &   # not `open`: it drops the env
# then chrome://extensions, Developer mode, Load unpacked: apps/extension/.output/ (the e2e build)
```

Cautions:

- Start the browser from this shell, so the host it launches inherits `SQUURL_SUPPORT`. A debug host started without it uses `Squurl Debug`. A manifest pointing at a RELEASE host (an installed app's) uses the real support folder and Inbox.
- Never copy that manifest into a real browser folder.
- Quit with Cmd+Q, then `rm -rf "$SQUURL_SUPPORT"`. Tests move the home with `CFFIXED_USER_HOME` (`NSHomeDirectory` ignores `HOME`).

What a debug session still shares with an installed app: the Debug app has its own bundle id (`com.squurl.app.debug`), so its preferences, saved window frame, saved application state and caches are apart from the installed app's, but shared between all debug sessions. With `SQUURL_SUPPORT` its web view keeps no data at all (non-persistent store). Logs use the same subsystem, `com.squurl.app`. The Debug app is also named Squurl, so `open -a Squurl` may pick it once Launch Services has seen it; use `open -b com.squurl.app`. No build registers the `squurl:` URL scheme yet; when one does, the Debug configuration must not claim it.
