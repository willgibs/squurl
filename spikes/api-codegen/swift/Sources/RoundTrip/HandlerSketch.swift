// Not generated. Shows how a core handler would use a generated command: typed params in, typed result out,
// scope and mutation flags from the command table. Compiling it is part of the developer-loop check.
import SquurlAPI

protocol Handler {
    associatedtype Command: APICommand
    func handle(_ params: Command.Params) async throws -> Command.Result
}

struct TrashHandler: Handler {
    typealias Command = Commands.ItemsTrash
    func handle(_ params: ItemsTrashParams) async throws -> ItemsTrashResult {
        precondition(Command.info.mutates && Command.info.scope == .organize)
        return ItemsTrashResult(trashed: params.ids.count, alreadyTrashed: [], missing: [])
    }
}
