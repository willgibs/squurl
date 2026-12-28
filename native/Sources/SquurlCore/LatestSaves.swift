import SquurlModels
import SquurlStore
import Synchronization

/// What the app and the browser extension saved since the library was opened, which is all that
/// `items.amendSave` may change for them. Kept in memory alone: a save from before is an item like
/// any other, with its own place to be changed.
final class LatestSaves: Sendable {
    struct Save: Sendable, Equatable {
        /// The item as its save, or what was said of it last, left it.
        var mark: SaveMark
        /// The batch of the save: what is said of it afterwards is undone with it.
        var batch: BatchID
    }

    private struct Client {
        var saves: [ItemID: Save] = [:]
        /// Oldest first.
        var order: [ItemID] = []
    }

    private let limit: Int
    private let clients = Mutex<[ClientID: Client]>([:])

    init(limit: Int = API.Limits.savesRememberedMax) { self.limit = limit }

    /// Of an item that is saved again, the place that an earlier save made is still that client's
    /// while nobody touched it; and a save that wrote nothing goes on in the batch of the earlier one.
    func keep(_ saves: [(id: ItemID, mark: SaveMark)], of client: ClientID, batch: BatchID) {
        clients.withLock { all in
            var own = all[client] ?? Client()
            for (id, mark) in saves {
                var save = Save(mark: mark, batch: batch)
                if let before = own.saves[id] {
                    own.order.removeAll { $0 == id }
                    if mark.activity == nil { save.batch = before.batch }
                    if mark.made == nil, let made = before.mark.made, let place = mark.places[made],
                        place == before.mark.places[made]
                    {
                        save.mark.made = made
                    }
                }
                own.order.append(id)
                own.saves[id] = save
            }
            let over = own.order.count - limit
            if over > 0 {
                for id in own.order.prefix(over) { own.saves[id] = nil }
                own.order.removeFirst(over)
            }
            all[client] = own
        }
    }

    func of(_ id: ItemID, by client: ClientID) -> Save? {
        clients.withLock { $0[client]?.saves[id] }
    }

    func settle(_ id: ItemID, _ mark: SaveMark, by client: ClientID) {
        clients.withLock { $0[client]?.saves[id]?.mark = mark }
    }
}
