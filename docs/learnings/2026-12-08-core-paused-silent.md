# A paused client hears nothing (lane PA1)

- The socket's event pump asks its session `eventsHeld` (protocol `SocketEventHold` in SocketConnection.swift) as each line is due; `JoinedSession` answers from `ClientService.checkAccess`, so the registry, not a directive, decides. Dropped lines are counted in `SocketConnection.heldEvents`, which a test can wait on instead of sleeping.
- `FakeOpener.sessions` in JoinTests.swift keeps each `FakeSession`, so a test can push events with `eventSink`; `JoinRig.paired(_:events:)` asks for them in `hello`.
- In the mock, `MockService.access` refreshes name, scopes and `lastSeenAt`; use the side-effect-free `paused(client)` when you only need to know.
- The conformance runner cannot assert that an event did not arrive; absence is held by unit tests in each core.
