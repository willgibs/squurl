import Foundation
import SquurlModels

// `extension.browsers` and `extension.setBrowser`: the browser extension turned on per browser
// (`docs/protocols/native-host.md`). Every browser shares the one `extension` client.

extension ClientService {
    /// The one client every browser shares, made when the first browser is turned on.
    static let extensionClient = API.ClientsCreateParams(
        kind: .extension, label: "extension", name: "Browser extension", scopes: [.read, .add],
        setup: .extension)

    func setBrowser(_ p: API.ExtensionSetBrowserParams) async throws
        -> API.ExtensionSetBrowserResult
    {
        try await browsers.serially {
            guard state.withLock({ $0.registry != nil }) else {
                throw ServiceError.registryUnavailable
            }
            guard let browser = browsers.found().first(where: { $0.id == p.id }) else {
                throw ServiceError(
                    .notFound, "That browser is not on this Mac.",
                    details: ["id": .string(p.id.rawValue)])
            }
            guard browsers.setup.place() == nil else {
                throw ServiceError(
                    .conflict,
                    "Squurl runs from a place that will vanish. Move it to Applications first.",
                    details: ["reason": .string("transient_place")])
            }
            if p.enabled {
                try makeExtensionClient()
                try browsers.set(browser, on: true)
            } else {
                let wasOn = browsers.record(browser).enabled
                try browsers.set(browser, on: false)
                if wasOn, !browsers.anyOn { await extensionOff() }
            }
            return API.ExtensionSetBrowserResult(browser: browsers.record(browser))
        }
    }

    /// At the app's launch: a development launch turns the extension on in every browser found;
    /// any other writes the manifests of the browsers that are on again (the app may have moved),
    /// and with none on the `extension` client goes. Answers whether manifests were written:
    /// nothing is written or removed while the app runs from a place that will vanish.
    public func launchBrowsers(development: Bool) async -> Bool {
        (try? await browsers.serially {
            if development, browsers.setup.place() == nil, state.withLock({ $0.registry != nil }) {
                do { try makeExtensionClient() } catch {
                    log("the extension client was not made: \(error)")
                }
                for browser in browsers.found() {
                    do { try browsers.set(browser, on: true) } catch {
                        log("the extension was not turned on in \(browser.name): \(error)")
                    }
                }
                return true
            }
            if browsers.anyOn { return browsers.rewrite() }
            await extensionOff()
            return false
        }) ?? false
    }

    /// Makes the `extension` client and its token unless an active one exists.
    func makeExtensionClient() throws {
        let active = state.withLock { s in
            s.registry?.clients.contains {
                $0.label == Self.extensionClient.label && $0.state == .active
            } ?? false
        }
        if !active { _ = try create(Self.extensionClient) }
    }

    /// Imports what the extension queued, then revokes the `extension` client (its token goes and
    /// its connections close) and removes its record; a record left revoked by a quit goes too.
    func extensionOff() async {
        let inbox = host.withLock { $0.inbox }
        await inbox?.importWaiting()
        let records = state.withLock { s in
            (s.registry?.clients ?? []).filter { $0.label == Self.extensionClient.label }.map {
                ($0.id, $0.state)
            }
        }
        for (id, state) in records {
            do {
                if state == .active { _ = try revoke(API.ClientsRevokeParams(id: id)) }
                _ = try remove(API.ClientsRemoveParams(id: id))
            } catch {
                log("the extension client was not removed: \(error)")
            }
        }
    }

    /// A save from the extension in `browser` arrived over the socket.
    func extensionSaved(in browser: API.BrowserId) {
        browsers.remember(browser, \.saved, at: now(), after: 60)
    }

    /// The Inbox imported a save the extension in `browser` queued at `at`.
    public func extensionSaveImported(from browser: API.BrowserId, queuedAt at: Date) {
        browsers.remember(browser, \.saved, at: at, after: 0)
    }
}
