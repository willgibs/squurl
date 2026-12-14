The site's pictures take the workbench's rule (apps/site/playwright.config.ts: maxDiffPixelRatio 0, threshold 0.1), set once; never pass a ratio at a call.
On main at d98a6738 all 25 baselines held the strict rule in three runs, so nothing was stale or unstable.
Proof: a one-word footer change in chrome.tsx fails 25 of 25 pictures; it was never committed.
In a fresh worktree run `pnpm install --frozen-lockfile` before `just site-test` (vite is missing otherwise).
