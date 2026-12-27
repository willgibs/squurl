#if DEBUG
    import Foundation
    import SquurlCore
    import SquurlIPC
    import SquurlModels
    import SquurlService
    import SquurlStore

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
            composition.service.setPlace(OnePlace(library: core.store.package.root))
            await composition.launchBrowsers(development: false)
            return composition
        }

        /// This host has its one library open from the first line to the last. What becomes of one
        /// that is away is the seat's (`LibrarySeat`), which no scenario can bring about.
        private struct OnePlace: PlaceCommands {
            let library: URL

            func get() async -> API.PlaceGetResult {
                let path = library.path(percentEncoded: false)
                let disk = SystemVolumes().volume(of: path)
                return API.PlaceGetResult(
                    place: API.LibraryPlace(
                        state: .open,
                        displayPath: displayPath(
                            of: library, home: FileManager.default.homeDirectoryForCurrentUser),
                        disk: disk.map { API.PlaceDisk(name: $0.name, own: $0.own) }))
            }

            private func refused() -> ServiceError {
                ServiceError(
                    .conflict, "A library is open.",
                    details: ["reason": .string("library_open")])
            }
            func about(_ params: API.PlaceAboutParams) async throws -> API.PlaceAboutResult {
                _ = try ChosenLibrary.url(at: params.path, open: library)
                throw refused()
            }
            func open(_ params: API.PlaceOpenParams) async throws -> API.PlaceResult {
                _ = try ChosenLibrary.url(at: params.path, open: library)
                throw refused()
            }
            func openNew() async throws -> API.PlaceResult { throw refused() }
            func openEarlier(_ params: API.PlaceOpenEarlierParams) async throws -> API.PlaceResult {
                throw ServiceError(.notFound, "No library was missing.")
            }
            func forgetEarlier(_ params: API.PlaceForgetEarlierParams) async throws {}
        }
    }
#endif
