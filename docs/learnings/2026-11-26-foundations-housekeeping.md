`scripts/slot` keeps its lock folders in one per-user folder (`SQUURL_SLOT_DIR`, default under `~/Library/Caches/squurl/slots`), not beside the script, because every worktree has its own copy of the script.
The slot records the wrapper's own pid, so `kill -9` on that pid frees the slot at once for the next caller; the wrapped command may keep running as an orphan.
