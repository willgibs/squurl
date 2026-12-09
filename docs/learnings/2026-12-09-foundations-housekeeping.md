`just resolve-native` fetches SwiftPM packages only; Xcode's copies and Sparkle's `sign_update` come from `just build`, so the release script's one remedy is `just build`.
A file under `.claude/agents/` is untracked until committed: an untracked file in main stops `land.sh` at its `git pull --ff-only`.
