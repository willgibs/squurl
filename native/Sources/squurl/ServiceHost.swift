#if DEBUG
    import Foundation
    import SquurlCore
    import SquurlIPC
    import SquurlModels
    import SquurlService

    /// `squurl rpc --stdio --library <dir> --service <folder>`: the rpc host plus the app-level
    /// service on a real socket, for the socket conformance adapter. `<folder>` stands in for
    /// the app's support folder: `clients.json`, `credentials/`, `Inbox/`, `browsers/` and
    /// `run/core.sock`. The `app` session's `layer: service` commands go to the service, as the
    /// bridge does. The service is the app's own (`ServiceComposition`); what is this host's is
    /// below, and no more than that.
    enum ServiceHost {
        /// Ends once everything is started, so the host reads its first line after that.
        /// `interface` hears the events the app's bridge passes to the page.
        static func start(
            _ core: Core, in folder: URL, extensionOrigin: String?,
            interface: @escaping @Sendable (API.Event) -> Void
        ) async throws -> ServiceComposition {
            let socket = SocketLocation(supportFolder: folder.path, fallbackFolder: nil)
            let origins: Set<String> = extensionOrigin.map { [$0] } ?? []
            let composition = try await ServiceComposition(
                core: core,
                host: ServiceComposition.Host(
                    lock: try InstanceLock.acquire(socket), socket: socket,
                    service: ClientService.Configuration(
                        folder: folder, extensionOrigins: { origins }, log: RPCHost.log,
                        helperPath: Bundle.main.executablePath),
                    interface: interface))
            await composition.launchBrowsers(development: false)
            return composition
        }
    }
#endif
