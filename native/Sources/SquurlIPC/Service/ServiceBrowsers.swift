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
            // Off also where the browser's data folder is gone; on only where it is there.
            let there = p.enabled ? browsers.found() : browsers.listed()
            guard let browser = there.first(where: { $0.id == p.id }) else {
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
    /// and with none on the `extension` client goes. A browser that is on and whose data folder is
    /// away (on a disk that is not there now) keeps it. Answers whether manifests were written:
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
            let written = browsers.rewrite()
            if browsers.anyOn { return written }
            await extensionOff()
            return false
        }) ?? false
    }

    /// A library has opened after a time without one: when the last browser was turned off in that
    /// time, what the extension had queued is imported now, and then its client goes.
    package func libraryCame() async {
        try? await browsers.serially {
            if !browsers.anyOn { await extensionOff() }
        }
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
    /// While no library is open nothing can be imported, and what is queued needs its client to be:
    /// the client stays until a library has opened, and can take it. No browser can use it, for its
    /// manifest is gone.
    func extensionOff() async {
        guard !host.withLock({ $0.isClosed }) else { return }
        guard await importWaitingSaves() else { return }
        // The library may have gone meanwhile, and what is left of the queue with it.
        guard !host.withLock({ $0.isClosed }) else { return }
        removeExtensionRecords()
    }

    /// The client every browser shares, as the registry has it now; nil when it is not set up,
    /// was revoked, or the registry cannot be read. What its native host queued runs as it. Nobody
    /// is asked who wants to know, so it stays inside this package and answers no request; and it
    /// names no origin, so `handle` and `checkAccess` refuse whoever would call as it.
    package func activeExtension() -> ClientIdentity? {
        let found = try? locked { s, _ -> ClientIdentity? in
            guard let record = s.registry?.active(label: Self.extensionClient.label),
                record.kind == .extension
            else { return nil }
            return Self.identity(record, state: .active, origin: nil)
        }
        return found ?? nil
    }

    /// False when something of it has to wait still.
    func importWaitingSaves() async -> Bool {
        let inbox = host.withLock { $0.inbox }
        return await inbox?.importWaiting() ?? true
    }

    /// Revokes (when still active) and removes every record of the `extension` label.
    func removeExtensionRecords() {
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

    /// `clients.revoke`. A revoke of the `extension` client takes the path of turning off the
    /// last browser, whole: every browser that is on is turned off (its manifest removed,
    /// `browsers.json` updated), the Inbox is imported while the client can still run it, and the
    /// record is revoked and removed. The answer is the record as it was revoked. While the app
    /// runs from a place that will vanish nothing can be written there, so the switches and
    /// manifests stay and the client is still revoked and removed.
    func revokeClient(_ p: API.ClientsRevokeParams) async throws -> API.ClientResult {
        let isExtension = state.withLock {
            $0.registry?.clients.first { $0.id == p.id }?.label == Self.extensionClient.label
        }
        guard isExtension else { return try revoke(p) }
        return try await browsers.serially {
            if browsers.setup.place() == nil {
                for browser in browsers.listed() where browsers.record(browser).enabled {
                    do { try browsers.set(browser, on: false) } catch {
                        log("the extension was not turned off in \(browser.name): \(error)")
                    }
                }
            }
            // What has to wait still finds no client then, and is kept among what failed.
            _ = await importWaitingSaves()
            let revoked = try revoke(p)
            removeExtensionRecords()
            return revoked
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
