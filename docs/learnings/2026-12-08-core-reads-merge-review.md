# Review of reads-merge (lane core, contract 0.15.0)

- "Since the client's last change" is `id >` on activity ids in Swift and array order in the mock; both hold because `ActivityID.generate` draws from one monotonic ULID generator (a clock stepping back bumps the random part) and the mock only appends.
- A read whose joined row's `at` is in the future (clock stepped back) still joins in both cores: `now - at` is negative, so "less than 60 seconds old".
- To prove a test can fail in Swift without touching the tree for long, copy variants of the source to the scratchpad and swap them in one detached `scripts/slot` script that restores the original at its end.
