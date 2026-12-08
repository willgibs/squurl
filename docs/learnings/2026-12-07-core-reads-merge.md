# Reads join the newest read of their command (lane core, reads-merge, contract 0.15.0)

- A read joins the client's newest read of the same command if no change by that client is newer and it is under 60 seconds old; Swift finds it with one query on the `(client_id, id)` index, the mock with two `findLastIndex` calls.
- `swift test --filter "A|B"` prints one "Test run with" line per test binary; read every one before concluding a suite did not run.
- A conformance step can move the core's clock by seconds: `advanceDays: 0.0008` is about 69 seconds.
