# The folders that a Squurl in use keeps things in. Whatever starts the app from a script sources this
# first and asks `real_folders_same` last: the run must have left each exactly as it found it.
# Nothing in them is opened; only names, sizes and times are read.
real_support="$HOME/Library/Application Support"
real_folders=("$real_support/Squurl" "$real_support/Squurl Debug" "$HOME/Pictures/Squurl"
  "$(getconf DARWIN_USER_TEMP_DIR)com.squurl.app")
for browser in "Google/Chrome" "Google/Chrome Beta" "Google/Chrome Canary" "Chromium" \
  "Microsoft Edge" "BraveSoftware/Brave-Browser" "Arc/User Data"; do
  real_folders+=("$real_support/$browser/NativeMessagingHosts")
done

# A browser's NativeMessagingHosts folder is shared with other apps: there it holds the name of every
# entry (a file Squurl adds or removes is caught whatever its name) and the facts of Squurl's own
# `com.squurl.*` entries only, so another app rewriting its manifest is no failure.
real_folders_now() {
  local folder
  for folder in "${real_folders[@]}"; do
    if [ ! -e "$folder" ]; then
      echo "absent: $folder"
    elif [ "${folder##*/}" = NativeMessagingHosts ]; then
      find "$folder" -mindepth 1 2>&1 | LC_ALL=C sort
      find "$folder" -mindepth 1 -name 'com.squurl.*' -exec stat -f '%N %p %z %m %c' {} + 2>&1 | LC_ALL=C sort
    else
      find "$folder" -exec stat -f '%N %p %z %m %c' {} + 2>&1 | LC_ALL=C sort
    fi
  done
}
real_folders_before="$(real_folders_now)"

# `real_folders_same <who asks>`: says that nothing changed, or what did, and fails.
real_folders_same() {
  local after
  after="$(real_folders_now)"
  if [ "$after" = "$real_folders_before" ]; then
    echo "$1: the real Squurl, library and browser folders are unchanged (${#real_folders[@]} checked)"
    return 0
  fi
  echo "$1: FAIL a real Squurl, library or browser folder changed during the run" >&2
  diff <(echo "$real_folders_before") <(echo "$after") | grep '^[<>]' | cut -c1-200 | head -n 20 >&2 || true
  return 1
}
