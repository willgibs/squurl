# Review of lane PA1 (a paused client hears nothing)

- The mock's `clients.setPaused` accepts any kind, so `MockService.paused` is true for an extension paused alone; hold events only for `agent` and `cli`, as Swift's `Grants.pausable` does.
- Ask the hold before `LineChannel.waitForCapacity` as well as after: otherwise a paused client's events wait behind a full channel and are written after the resume.
- To run a test against "main's behavior" when it uses new test hooks, keep the hooks and switch the new check off (`guard false`); `git show main:<file>` of the source does not compile with the new test.
