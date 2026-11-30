# Shell integration review (2026-11-30)

- Set `ClientService` hooks and the Inbox before `SocketServer.start`: a connection is accepted at once, and a pairing request raised before the hook is set never reaches the page.
- The service's page-only events go through a bounded stream; dropping is safe because the page's pairing store re-reads `clients.list` (with `pending`) on start and on reconnect.
- An unpaired client can be driven over a raw `AF_UNIX` socket in a test (`AppServiceTests.exchange`): `SocketClient` throws at `unpaired` and never lets you send the refused request.
- Everything at quit (service stop, library open, library close) sits inside the one 15 s bound in `AppDelegate.closeLibrary`; an await before the bound can hang quitting.
