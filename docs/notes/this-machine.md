# This machine and its tools

Facts about the shared Mac and the agent tools that cost earlier builders an hour or more.

## Keeping the owner's machine safe
- Quit any app you start in the same command that started it (`trap 'kill -TERM "$pid"' EXIT`, then wait). A leftover `--off-screen` Debug copy made every later `just smoke` fail with "processes left".
- Debug builds never touch the person's folders: without `SQUURL_SUPPORT` they use `~/Library/Application Support/Squurl Debug`. A release `squurl` or native host ignores `SQUURL_SOCKET`/`HOME` and reaches the real socket, so a test that starts a built tool must check that the binary is a debug one first.
- Foundation ignores `HOME` but follows `CFFIXED_USER_HOME`: that is how a child process gets a scratch home.
- Chrome passes its environment to a native host only when started from the shell binary; `open -a` drops it, and a host without `SQUURL_SUPPORT` uses the real folders.
- Every copy of the app shares `$TMPDIR`: anything a copy cleans at launch must be per process (pasted files live under `com.squurl.app.pasted/<pid>`).
- A change to `packages/core-mock` or shared tokens moves pictures in stories you did not touch: run `just ui-snap` before concluding it does not.

## Load and sharing
- Several builders share the machine; load averages of 200 to 500 happen. A 50 ms timer has resumed 8 s late. Assert what a time-out caused, never a wall-clock limit on one run, and note the load beside any performance number.
- The scratchpad folder can be shared between agents: name scripts and logs after your worktree, and read a script before running it.
- Never wait on `pgrep -x swift-build`: it matches every worktree's build. Wait on your own pid or an exit file.
- A killed Playwright run can leave its server holding the worktree's port; find it with `lsof -iTCP:<port>` and end it only if its cwd is yours.
- `timeout` does not exist on macOS.
- `swift test` locks `.build`; two copies side by side need `--skip-build --ignore-lock` on the second.

## Worktrees
- A fresh worktree has no `node_modules`: run `pnpm install --frozen-lockfile` first, or Biome and Vite are "not found".
- In a folder with no workspace file of its own, pnpm climbs to the main checkout and edits its lockfile: standalone folders (spikes) use `pnpm install --ignore-workspace`.
- Playwright `-g`/file filters are regexes over the whole path: a worktree named after a spec matches every spec. Filter on `interaction/<name>`.
- A git hook exports `GIT_DIR`: a test that runs git in a temporary folder must drop `git rev-parse --local-env-vars` from its children, or it commits into the real repository.

## Agent tools
- The Write and Edit tools, Bash heredocs and `biome --write` can turn `\uXXXX` escapes into the raw characters (a raw U+2028 ends a regex literal). Build such strings in code (`String.fromCharCode`, Python `chr(92)`) and scan new files with `LC_ALL=C grep -n '[^ -~]'`.
- The pre-commit hook formats and re-adds whole staged files: `git add -p` cannot split a Swift or TypeScript file across commits. Put each commit's version on disk before committing it.
- `git checkout -- <file>` to undo a deliberate break also throws away your uncommitted fix in that file: commit first, or break a copy.
- zsh does not word-split an unquoted `$var` (use arrays, `${=var}` or bash), reads `$6:white` as a history modifier, and has `log` as a builtin (`/usr/bin/log`).
- `cmd | tail` hides the exit code: keep the whole log and the status.
- No PIL or ImageMagick here. Playwright's bundled pngjs (`playwright-core/lib/utilsBundle.js`, export `PNG`) diffs baselines; `sips` converts; ffmpeg `xstack` tiles pictures for a look.
