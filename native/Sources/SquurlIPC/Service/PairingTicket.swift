import Foundation
import SquurlModels
import Synchronization

/// One connection's wait for the person's answer to its pairing request. The service resolves
/// it once (allowed, declined, expired, withdrawn); the host may stop waiting at any time with
/// `cancel()` (its 120-second limit), which leaves the request pending. A dropped connection
/// withdraws the request instead (`ClientService.withdrawPairing`).
public final class PairingTicket: Sendable {
    public let requestId: String

    private enum State {
        case waiting([CheckedContinuation<PairingOutcome, Never>])
        case done(PairingOutcome)
    }

    private let state = Mutex<State>(.waiting([]))
    /// The client an approval counted this connection's session for, until the session opens
    /// or the connection is found gone (`ClientService.withdrawPairing`).
    private let counted = Mutex<ClientID?>(nil)

    init(requestId: String) { self.requestId = requestId }

    /// Waits for the outcome. Cancelling the task ends the wait with `.cancelled`.
    public func outcome() async -> PairingOutcome {
        await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                let ready: PairingOutcome? = state.withLock { state in
                    switch state {
                    case .done(let outcome): return outcome
                    case .waiting(var waiters):
                        waiters.append(continuation)
                        state = .waiting(waiters)
                        return nil
                    }
                }
                if let ready { continuation.resume(returning: ready) }
            }
        } onCancel: {
            cancel()
        }
    }

    /// A connection is still waiting on it: allowing the request opens that session.
    var isAwaited: Bool {
        state.withLock { state in
            if case .waiting(let waiters) = state { return !waiters.isEmpty }
            return false
        }
    }

    /// Notes that an approval counted a session for this connection (set under the service's
    /// lock), and takes that note back once.
    func countSession(for id: ClientID) { counted.withLock { $0 = id } }
    func takeCountedSession() -> ClientID? {
        counted.withLock { c in
            defer { c = nil }
            return c
        }
    }

    /// The outcome if there is one yet.
    public var current: PairingOutcome? {
        state.withLock { state in
            if case .done(let outcome) = state { return outcome }
            return nil
        }
    }

    /// Stops waiting. The pairing request itself stays pending in the app (see
    /// `ClientService.withdrawPairing` for one that must not).
    public func cancel() { resolve(.cancelled) }

    /// Sets the outcome once; later calls do nothing. Returns whether this call set it.
    @discardableResult
    func resolve(_ outcome: PairingOutcome) -> Bool {
        let waiters: [CheckedContinuation<PairingOutcome, Never>]? = state.withLock { state in
            guard case .waiting(let waiters) = state else { return nil }
            state = .done(outcome)
            return waiters
        }
        guard let waiters else { return false }
        for waiter in waiters { waiter.resume(returning: outcome) }
        return true
    }
}
