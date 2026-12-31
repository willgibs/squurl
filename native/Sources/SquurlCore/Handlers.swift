import Foundation
import SquurlIngest
import SquurlIntelligence
import SquurlModels
import SquurlStore

/// The route table. Names, scopes and param and result types come from the generated command
/// table (`API.Commands`); a test checks that every command in `API.Commands.all` has a route.
enum Routes {
    typealias C = API.Commands

    static let table: [String: Route] = Dictionary(
        uniqueKeysWithValues: [
            Route.make(C.LibraryInfo.self, Handlers.libraryInfo),
            Route.make(C.LibraryColors.self, Handlers.libraryColors),
            Route.make(C.ItemsQuery.self, Handlers.itemsQuery),
            Route.make(C.ItemsSheet.self, Handlers.itemsSheet),
            Route.make(C.ItemsGet.self, Handlers.itemsGet),
            Route.make(C.ItemsAdd.self, Handlers.itemsAdd),
            Route.make(C.ItemsUpdate.self, Handlers.itemsUpdate),
            Route.make(C.ItemsAmendSave.self, Handlers.itemsAmendSave),
            Route.make(C.ItemsFetchPicture.self, PictureHandlers.fetch),
            Route.make(C.ItemsStopPictures.self, PictureHandlers.stop),
            Route.make(C.ItemsTrash.self) { try await Handlers.state($0, $1, .trashed, true) },
            Route.make(C.ItemsRestore.self) { try await Handlers.state($0, $1, .trashed, false) },
            Route.make(C.ItemsDeleteForever.self, Handlers.itemsDeleteForever),
            Route.make(C.ItemsEmptyTrash.self, Handlers.itemsEmptyTrash),
            Route.make(C.ItemsHide.self) { try await Handlers.state($0, $1, .hidden, true) },
            Route.make(C.ItemsUnhide.self) { try await Handlers.state($0, $1, .hidden, false) },
            Route.make(C.CollectionsList.self, Handlers.collectionsList),
            Route.make(C.CollectionsCreate.self, Handlers.collectionsCreate),
            Route.make(C.CollectionsUpdate.self, Handlers.collectionsUpdate),
            Route.make(C.CollectionsDelete.self, Handlers.collectionsDelete),
            Route.make(C.CollectionsAddItems.self, Handlers.collectionsAddItems),
            Route.make(C.CollectionsRemoveItems.self, Handlers.collectionsRemoveItems),
            Route.make(C.CollectionsReorder.self, Handlers.collectionsReorder),
            Route.make(C.CollectionsSaveHere.self, Handlers.collectionsSaveHere),
            Route.make(C.CollectionsFileFacts.self, CollectionFileHandlers.facts),
            Route.make(C.CollectionsSaveFile.self, CollectionFileHandlers.save),
            Route.make(C.TagsList.self, Handlers.tagsList),
            Route.make(C.TagsAdd.self, Handlers.tagsAdd),
            Route.make(C.TagsRemove.self, Handlers.tagsRemove),
            Route.make(C.TagsRename.self, Handlers.tagsRename),
            Route.make(C.TagsUpdate.self, Handlers.tagsUpdate),
            Route.make(C.ItemsMedia.self, Handlers.itemsMedia),
            Route.make(C.ItemsImageText.self, Handlers.itemsImageText),
            Route.make(C.ItemsPartColors.self, Handlers.itemsPartColors),
            Route.make(C.ItemsSubjects.self, CutOutHandlers.subjects),
            Route.make(C.ItemsCutout.self, CutOutHandlers.cutout),
            Route.make(C.ItemsPages.self, PDFHandlers.pages),
            Route.make(C.ItemsPageText.self, PDFHandlers.pageText),
            Route.make(C.ItemsMatches.self, Handlers.itemsMatches),
            Route.make(C.ItemsSimilar.self, Handlers.itemsSimilar),
            Route.make(C.ItemsLikePicture.self, Handlers.itemsLikePicture),
            Route.make(C.ItemsRuns.self, Runs.answer),
            Route.make(C.TagsDelete.self, Handlers.tagsDelete),
            Route.make(C.DetailsAdd.self, DetailHandlers.add),
            Route.make(C.DetailsUpdate.self, DetailHandlers.update),
            Route.make(C.DetailsRemove.self, DetailHandlers.remove),
            Route.make(C.SearchesList.self, SearchHandlers.list),
            Route.make(C.SearchesCreate.self, SearchHandlers.create),
            Route.make(C.SearchesUpdate.self, SearchHandlers.update),
            Route.make(C.SearchesReorder.self, SearchHandlers.reorder),
            Route.make(C.SearchesDelete.self, SearchHandlers.delete),
            Route.make(C.DescriptionsWrite.self, DescriptionHandlers.write),
            Route.make(C.DescriptionsRemoveAll.self, DescriptionHandlers.removeAll),
            Route.make(C.BoardsList.self, BoardHandlers.list),
            Route.make(C.BoardsGet.self, BoardHandlers.get),
            Route.make(C.BoardsCreate.self, BoardHandlers.create),
            Route.make(C.BoardsUpdate.self, BoardHandlers.update),
            Route.make(C.BoardsTrash.self, BoardHandlers.trash),
            Route.make(C.BoardsRestore.self, BoardHandlers.restore),
            Route.make(C.BoardsDeleteForever.self, BoardHandlers.deleteForever),
            Route.make(C.BoardsApplyOps.self, BoardHandlers.applyOps),
            Route.make(C.BoardsAddItems.self, BoardHandlers.addItems),
            Route.make(C.BoardsArrange.self, BoardHandlers.arrange),
            Route.make(C.BoardsPicture.self, BoardHandlers.picture),
            Route.make(C.BoardsPdf.self, BoardHandlers.pdf),
            Route.make(C.BoardsMovie.self, BoardHandlers.movie),
            Route.make(C.BoardsLoops.self, BoardHandlers.loops),
            Route.make(C.ViewSet.self, ViewHandlers.set),
            Route.make(C.ViewGet.self, ViewHandlers.get),
            Route.make(C.MovesLook.self, MoveHandlers.look),
            Route.make(C.MovesStart.self, MoveHandlers.start),
            Route.make(C.MovesStop.self, MoveHandlers.stop),
            Route.make(C.MovesList.self, MoveHandlers.list),
            Route.make(C.MovesFiles.self, MoveHandlers.files),
            Route.make(C.CollectionsHide.self, Handlers.collectionsHide),
            Route.make(C.CollectionsUnhide.self, Handlers.collectionsUnhide),
            Route.make(C.HistoryList.self, Handlers.historyList),
            Route.make(C.HistoryUndo.self, Handlers.historyUndo),
            Route.make(C.SyncChanges.self, Handlers.syncChanges),
            Route.make(C.SyncUpsert.self, Handlers.syncUpsert),
        ])

    /// Core commands in the contract that this core does not answer yet. They get UNKNOWN_COMMAND
    /// "unknown command <name>", as the service answers a service command it does not route yet
    ///. The same names stand under `swift` in packages/api/conformance/not-yet.json,
    /// which keeps their scenarios waiting: a name leaves both when its route arrives, and the
    /// conformance run fails until it has.
    static let notYet: Set<String> = []
}

enum Handlers {
    static let defaultPage = 2000

    // MARK: Library

    static func libraryInfo(_ call: Call, _: API.LibraryInfoParams) async throws
        -> API.LibraryInfoResult
    {
        let counts = try await call.store.counts(for: call.seer)
        let cursor = try await call.store.feedCursor(for: call.seer)
        let manifest = call.store.manifest
        return API.LibraryInfoResult(
            id: manifest.id, name: manifest.name, createdAt: manifest.createdAt,
            apiVersion: API.version, itemCount: counts.library, hiddenCount: counts.hidden,
            trashCount: counts.trashed, collectionCount: counts.collections, tagCount: counts.tags,
            analysisPendingCount: try await call.store.analysisPendingCount(for: call.seer),
            latestCursor: API.SyncCursor(epoch: cursor.epoch, seq: Int(cursor.seq)),
            caller: call.caller,
            backup: call.caller.kind == .app ? call.core.backupState() : nil)
    }

    /// The most common colors (`Colors.libraryColors`) of the items the filter finds, by itself
    /// every item in the library (not hidden, not trashed), from the palettes of those whose
    /// analysis is done, read on every call.
    static func libraryColors(_ call: Call, _ params: API.LibraryColorsParams) async throws
        -> API.LibraryColorsResult
    {
        let filter = ItemFilter(params.filter ?? API.ItemFilter(), for: call.seer)
        var palettes = try await call.store.palettes(filter)
        // `palettes` leaves the filter's color to whoever asks.
        if let color = filter.color { palettes.removeAll { color.measure($0) == nil } }
        return API.LibraryColorsResult(colors: Colors.libraryColors(palettes.map(Palette.entries)))
    }

    // MARK: Items

    static func itemsQuery(_ call: Call, _ params: API.ItemsQueryParams) async throws
        -> API.ItemsQueryResult
    {
        let cursors = call.core.queries
        let epoch = try await call.store.feedCursor(for: call.seer).epoch
        var queryID: Int
        var query: QueryCursors.Query
        var after: PageCursor?
        if let cursor = params.cursor {
            guard
                let (id, known, position) = cursors.resolve(
                    cursor, epoch: epoch, client: call.caller.id)
            else {
                throw CoreError(.cursorExpired, "this cursor can no longer be used; query again")
            }
            (queryID, query, after) = (id, known, position)
        } else {
            let filter = params.filter ?? API.ItemFilter()
            let missing: String? =
                switch params.sort {
                case .nearestColor where filter.color == nil: "nearest_color needs filter.color"
                case .bestMatch where !ItemFilter(filter, for: call.seer).asksForWords:
                    "best_match needs filter.text"
                default: nil
                }
            if let missing {
                throw CoreError.invalid(
                    "\(call.command): invalid request",
                    issues: [API.ValidationIssue(path: "$.params.sort", message: missing)])
            }
            // A color without a sort is ordered nearest first.
            query = QueryCursors.Query(
                filter: filter, sort: params.sort ?? (filter.color == nil ? .newest : .nearestColor)
            )
            queryID = cursors.remember(query, client: call.caller.id)
        }
        let limit = params.limit ?? defaultPage
        var page: ItemPage
        var closest: API.ClosestAnswer?
        if query.closest {
            (page, closest) = try await Closest.page(call, query.filter, after: after, limit: limit)
        } else {
            // Later pages go on with the places the first one had: nothing is looked through for them.
            let places =
                query.sort == .byLikeness
                ? try await call.core.likeness.places(call.store, asKept: after != nil) : nil
            page = try await call.store.queryLayout(
                ItemFilter(query.filter, for: call.seer), sort: ItemSort(query.sort),
                place: ColorOrder.stored, places: places,
                run: queryID, client: call.caller.id, after: after, limit: limit)
            if params.cursor == nil, params.closest == true,
                let near = try await Closest.beyond(page, call, query.filter, limit: limit)
            {
                query.closest = true
                queryID = cursors.remember(query, client: call.caller.id)
                (page, closest) = near
            }
        }
        // One amount per row, and none at all on a page without a note.
        let holdsNote = page.rows.contains { $0.textAmount != nil }
        return API.ItemsQueryResult(
            total: page.total,
            rows: page.rows.map {
                API.LayoutRow(
                    id: $0.id, width: $0.width, height: $0.height,
                    color: $0.placeholder.map(Int.init))
            },
            textAmounts: holdsNote ? page.rows.map { $0.textAmount ?? 0 } : nil,
            pages: pages(page.rows),
            cursor: page.next.map { cursors.cursor(epoch: epoch, query: queryID, after: $0) },
            closest: closest)
    }

    /// Which rows are links with a picture, by position; nil when none is.
    static func pages(_ rows: [LayoutRow]) -> [Int]? {
        let pages = rows.indices.filter { rows[$0].isPage }
        return pages.isEmpty ? nil : pages
    }

    /// The text read in each picture (at most 20,000 code points, cut at a line end), and apart
    /// the ids still pending, with no text, or missing. Hidden and trashed items are answered as
    /// `items.get` answers them.
    static func itemsImageText(_ call: Call, _ params: API.ItemsImageTextParams) async throws
        -> API.ItemsImageTextResult
    {
        let answers = try await call.store.imageTexts(params.ids)
        var result = API.ItemsImageTextResult(texts: [], pending: [], none: [], missing: [])
        for id in params.ids {
            switch answers[id] {
            case .text(let text, let truncated, let languages):
                result.texts.append(
                    API.ImageText(id: id, text: text, truncated: truncated, languages: languages))
            case .pending: result.pending.append(id)
            case .none?: result.none.append(id)
            case nil: result.missing.append(id)
            }
        }
        return result
    }

    /// In which of each item's texts the words matched (`LibraryStore.textMatches`), in the
    /// order asked; ids that do not exist are missing.
    static func itemsMatches(_ call: Call, _ params: API.ItemsMatchesParams) async throws
        -> API.ItemsMatchesResult
    {
        let found = try await call.store.textMatches(params.text, ids: params.ids)
        var result = API.ItemsMatchesResult(matches: [], missing: [])
        for id in params.ids {
            guard let match = found[id] else {
                result.missing.append(id)
                continue
            }
            result.matches.append(
                API.ItemMatch(
                    id: id, fields: match.fields, imageTextSnippet: match.imageTextSnippet,
                    page: match.page.map { API.PageMatch(page: $0.page, snippet: $0.snippet) },
                    detail: match.detail.map {
                        API.DetailMatch(id: $0.detail, snippet: $0.snippet)
                    }, description: match.description))
        }
        return result
    }

    /// The contract's SIMILAR_LIMIT_DEFAULT.
    static let similarDefault = 50

    /// The items whose pictures look most like the item's, nearest first. The item's own vector
    /// is read first; then one statement walks the stored vectors of the same method among the
    /// items the filter admits (`LibraryStore.nearest`), measuring each where SQLite holds it.
    static func itemsSimilar(_ call: Call, _ params: API.ItemsSimilarParams) async throws
        -> API.ItemsSimilarResult
    {
        let nothing = API.ItemsSimilarResult(rows: [], distances: [], state: .none)
        switch try await call.store.similarStart(params.id) {
        case nil: throw CoreError.notFound("item", params.id.rawValue)
        case .noPicture?: return nothing
        case .unread?:
            // The app asks this of the picture a person has open. With a filter it asks ahead, about
            // those that Sort and Rediscover may show later. No program is sent ahead for asking.
            if call.caller.kind == .app, params.filter == nil {
                await call.core.opened(params.id)
            }
            return API.ItemsSimilarResult(rows: [], distances: [], state: .pending)
        case .vector(let method, let bytes)?:
            guard let vector = ImageVector(method: method, bytes: bytes) else { return nothing }
            let measure = ImageVector.Measure(vector)
            let found = try await call.store.nearest(
                to: params.id, method: method,
                filter: ItemFilter(params.filter ?? API.ItemFilter(), for: call.seer),
                limit: params.limit ?? similarDefault, distance: measure.distance(toStored:))
            return API.ItemsSimilarResult(
                rows: layout(found), distances: distances(found), pages: pages(found.rows),
                state: found.pending ? .pending : .ready)
        }
    }

    static func layout(_ found: SimilarRows) -> [API.LayoutRow] {
        found.rows.map {
            API.LayoutRow(
                id: $0.id, width: $0.width, height: $0.height, color: $0.placeholder.map(Int.init))
        }
    }

    /// Four decimal places, inside 0...2 (a vector against its own copy can come out a hair below 0 in
    /// Float).
    static func distances(_ found: SimilarRows) -> [Double] {
        found.distances.map { min(2, max(0, (Double($0) * 10_000).rounded() / 10_000)) }
    }

    static func itemsGet(_ call: Call, _ params: API.ItemsGetParams) async throws
        -> API.ItemsGetResult
    {
        let records = try await call.store.items(params.ids)
        let found = Set(records.map(\.id))
        let boards =
            params.boards == true && call.session.options.boards
            ? try await call.store.boardsHolding(params.ids) : nil
        var items = records.map(API.Item.init)
        // An agent asks for none (`AgentSight`); a person may ask for one from where it is hidden.
        if call.seer == .person {
            let out = try await call.store.outOfSight(among: Set(items.map(\.id.rawValue)))
            if !out.isEmpty {
                for at in items.indices where out.contains(items[at].id.rawValue) {
                    items[at].outOfSight = true
                }
            }
        }
        return API.ItemsGetResult(
            items: items, missing: params.ids.filter { !found.contains($0) },
            boards: boards)
    }

    /// What the bytes of each picture sent with a link are, by the input's index.
    static func pictures(_ call: Call, _ inputs: [API.AddInput]) async -> [Int: NewLinkPicture] {
        var pictures: [Int: NewLinkPicture] = [:]
        for case (let index, .url(let v)) in inputs.enumerated() {
            guard let sent = v.picture else { continue }
            pictures[index] =
                if let bytes = Data(base64Encoded: sent.base64) {
                    await call.core.ingest.linkPicture(bytes)
                } else {
                    .unreadable
                }
        }
        return pictures
    }

    /// Whether what this client adds may change an item that is there. An agent or a command-line
    /// client needs organize for that; the app, the extension and a phone are the person's own.
    static func mayChangeItems(_ caller: API.CallerInfo) -> Bool {
        switch caller.kind {
        case .agent, .cli: caller.scopes.contains(.organize)
        case .app, .extension, .phone: true
        }
    }

    /// Whether a file this client names is not taken for the person's own: what an agent, the
    /// extension or a phone left in the Inbox. In the app and on the command line the person names
    /// the file. Bytes are the person's own from the app alone.
    static func sendsStrangersFiles(_ caller: API.CallerInfo) -> Bool {
        switch caller.kind {
        case .agent, .extension, .phone: true
        case .app, .cli: false
        }
    }

    /// An API input as a store input, or the reason it fails on its own.
    static func newItem(_ call: Call, _ input: API.AddInput, picture: NewLinkPicture? = nil)
        -> Result<NewItem, CoreError>
    {
        switch input {
        case .file(let v):
            guard call.session.mayRead(file: v.path) else {
                return .failure(
                    .scopeDenied(
                        "a \(call.caller.kind.rawValue) client cannot add by file path; send the bytes as a data input"
                    ))
            }
            return .success(
                NewItem(
                    .file(URL(fileURLWithPath: v.path)), details: ItemDetails(v),
                    fileRoots: call.session.fileRoots,
                    isFromElsewhere: sendsStrangersFiles(call.caller)))
        case .url(let v):
            // items.add downloads media inputs before it gets here; sync.upsert never fetches.
            guard v.expect != .media else {
                if v.picture != nil {
                    return .failure(
                        CoreError(
                            .invalid, "a picture is for a link: leave it out with expect media"))
                }
                return .failure(
                    CoreError(
                        .invalid, "sync.upsert never fetches; send expect link or the bytes"))
            }
            return .success(
                NewItem(
                    .url(v.url), details: ItemDetails(v), picture: picture,
                    isFromElsewhere: call.caller.kind != .app))
        case .data(let v):
            guard let bytes = Data(base64Encoded: v.base64) else {
                return .failure(CoreError(.invalid, "base64 does not decode"))
            }
            return .success(
                NewItem(
                    .data(bytes, mime: v.mime, fileName: v.fileName), details: ItemDetails(v),
                    isFromElsewhere: call.caller.kind != .app))
        case .note(let v): return .success(NewItem(.note(v.text), details: ItemDetails(v)))
        }
    }

    static func itemsAdd(_ call: Call, _ params: API.ItemsAddParams) async throws
        -> API.ItemsAddResult
    {
        // Downloads first, outside any store transaction, so they never hold up other sessions.
        let downloads = await call.core.download(
            params.inputs, guarded: call.caller.kind != .app, session: call.session.token)
        defer {
            for case .success(let media) in downloads.values {
                try? FileManager.default.removeItem(at: media.file)
            }
        }
        let linkPictures = await pictures(call, params.inputs)
        let checked = params.inputs.enumerated().map {
            index, input -> Result<NewItem, CoreError> in
            switch downloads[index] {
            case nil: newItem(call, input, picture: linkPictures[index])
            case .failure(let failure)?: .failure(CoreError(failure.apiError))
            case .success(let media)?: newItem(fetched: media, input)
            }
        }
        let accepted = checked.compactMap { try? $0.get() }
        let (outcomes, activity, putBacks, pictures, into, facts) =
            try await call.store.addItemsReportingPutBacks(
                accepted, collection: params.collectionId, tags: params.tags ?? [],
                tagOrigin: call.tagOrigin, measure: call.core.measure,
                givesPictures: mayChangeItems(call.caller),
                // An agent says where a save goes, or it goes to the Inbox.
                goesByDefault: call.caller.kind != .agent && call.session.options.savesGoByDefault,
                filesWhatIsThere: mayChangeItems(call.caller)
                    && call.session.options.filesWhatIsThere,
                context: call.context)
        call.wrote(activity)
        remember(call, outcomes, facts)
        await call.core.queueIngest(
            accepted.indices.compactMap { index in
                switch outcomes[index] {
                case .added(let id): accepted[index].hasFile(pictures[index]) ? id : nil
                case .duplicate(let id, _, _, _): pictures[index] == .added ? id : nil
                case .failed: nil
                }
            }, by: call.session.asker)
        await call.core.putBack(putBacks)
        let tells = call.caller.scopes.contains(.read)
        var stored = zip(outcomes, zip(pictures, facts)).makeIterator()
        let results = checked.enumerated().map { index, entry -> API.AddOutcome in
            switch entry {
            case .failure(let error):
                return .failed(API.AddFailed(index: index, error: error.error))
            case .success:
                let next = stored.next()
                switch next?.0 {
                case .added(let id)?:
                    return .added(API.AddAdded(index: index, id: id, picture: next?.1.0))
                case .duplicate(let id, let trashed, let hidden, _)?:
                    let known = tells && !trashed && !hidden ? next?.1.1 : nil
                    return .duplicate(
                        API.AddDuplicate(
                            index: index, id: id, trashed: trashed, hidden: hidden,
                            picture: next?.1.0, filed: next?.1.1.filed == true ? true : nil,
                            collectionIds: known?.mark.map {
                                Array(
                                    $0.places.keys.sorted { $0.rawValue < $1.rawValue }.prefix(20))
                            }, note: known?.note))
                case .failed(let error)?:
                    return .failed(API.AddFailed(index: index, error: storeError(call, error)))
                case nil:
                    return .failed(
                        API.AddFailed(index: index, error: CoreError(.internal, "no outcome").error)
                    )
                }
            }
        }
        return API.ItemsAddResult(outcomes: results, activityId: activity, collection: into)
    }

    /// Keeps what the app or the extension saved, for `itemsAmendSave`.
    static func remember(_ call: Call, _ outcomes: [ItemAddOutcome], _ facts: [SaveFacts]) {
        guard call.caller.kind == .app || call.caller.kind == .extension else { return }
        let saves = zip(outcomes, facts).compactMap {
            outcome, fact -> (id: ItemID, mark: SaveMark)? in
            switch outcome {
            case .added(let id), .duplicate(let id, _, _, _): fact.mark.map { (id, $0) }
            case .failed: nil
            }
        }
        call.core.latestSaves.keep(saves, of: call.caller.id, batch: call.batch)
    }

    static func itemsAmendSave(_ call: Call, _ params: API.ItemsAmendSaveParams) async throws
        -> API.ItemsAmendSaveResult
    {
        var note: SaveAmendment.Note?
        if case .set(let now) = edit(params.note) {
            guard case .set(let was) = edit(params.noteWas) else {
                throw CoreError(.invalid, "a note needs noteWas, the one it was written over")
            }
            note = SaveAmendment.Note(was: was, now: now)
        }
        var seen = Set<ItemID>()
        let ids = params.ids.filter { seen.insert($0).inserted }
        let (latest, client) = (call.core.latestSaves, call.caller.id)
        let saves = ids.compactMap { latest.of($0, by: client) }
        guard saves.count == ids.count else {
            throw CoreError.scopeDenied(
                "only what this client saved since Squurl was opened", reason: "not_own_save")
        }
        var context = call.context
        if !call.batchIsAsked, let save = saves.first { context.batch = save.batch }
        let to: API.CollectionRef?
        let activity: ActivityID?
        do {
            (to, activity) = try await call.store.amendSave(
                ids, SaveAmendment(note: note, collection: edit(params.collectionId)),
                mark: { latest.of($0, by: client)?.mark },
                settle: { latest.settle($0, $1, by: client) }, context: context)
        } catch StoreError.notFound(let id) {
            throw CoreError.notFound(id.hasPrefix("col_") ? "collection" : "item", id)
        }
        call.wrote(activity)
        return API.ItemsAmendSaveResult(collection: to, activityId: activity)
    }

    /// A downloaded url input as the data input it is stored as: the bytes, the type they
    /// showed, the last path segment as the file name, and `url` as the default source.
    static func newItem(fetched media: FetchedMedia, _ input: API.AddInput) -> Result<
        NewItem, CoreError
    > {
        guard case .url(let v) = input,
            let bytes = try? Data(contentsOf: media.file, options: .alwaysMapped)
        else { return .failure(CoreError(.internal, "the download could not be read")) }
        var details = ItemDetails(v)
        if details.sourceURL == nil { details.sourceURL = v.url }
        return .success(
            NewItem(
                .data(bytes, mime: media.mime, fileName: fileName(media.finalURL)),
                details: details, isFromElsewhere: true))
    }

    /// The last path segment, decoded, when it makes a usable name.
    static func fileName(_ url: URL) -> String? {
        let name = url.lastPathComponent.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name != "/", name != ".", name != "..", !name.contains("/"),
            !name.unicodeScalars.contains(where: { $0.properties.generalCategory == .control })
        else { return nil }
        return String(String.UnicodeScalarView(name.unicodeScalars.prefix(255)))
    }

    static func storeError(_ call: Call, _ error: StoreError) -> API.ApiError {
        call.core.apiError(error, command: call.command)
    }

    static func itemsUpdate(_ call: Call, _ params: API.ItemsUpdateParams) async throws
        -> API.ItemsUpdateResult
    {
        let patch = ItemDetailsPatch(
            title: edit(params.title), note: edit(params.note), sourceURL: edit(params.sourceUrl),
            sourceTitle: edit(params.sourceTitle), author: edit(params.author),
            capturedAt: edit(params.capturedAt), removesPicture: params.picture == .clear)
        let activity: ActivityID?
        do {
            activity = try await call.store.updateItemDetails(
                params.id, patch, expectedRev: params.expectedRev.map(Int64.init),
                context: call.context)
        } catch StoreError.notFound {
            throw CoreError.notFound("item", params.id.rawValue)
        }
        call.wrote(activity)
        guard let record = try await call.store.items([params.id]).first else {
            throw CoreError.notFound("item", params.id.rawValue)
        }
        return API.ItemsUpdateResult(item: API.Item(record), activityId: activity)
    }

    static func state(_ call: Call, _ params: API.ItemIDsParams, _ flag: ItemStateFlag, _ on: Bool)
        async throws -> API.ItemsStateResult
    {
        let change = try await call.store.setItemState(
            flag, on, ids: params.ids, context: call.context)
        call.wrote(change.activity)
        return API.ItemsStateResult(
            changed: change.changed.count, unchanged: change.unchanged, missing: change.missing,
            activityId: change.activity)
    }

    static func itemsDeleteForever(_ call: Call, _ params: API.ItemIDsParams) async throws
        -> API.ItemsDeleteForeverResult
    {
        let outcome = try await call.store.deleteForever(
            params.ids, context: call.context, onPart: call.core.tellAsItGoes())
        call.core.logRefusedRemovals(outcome.refusedRemovals)
        call.wrote(outcome.activity)
        return API.ItemsDeleteForeverResult(
            deleted: outcome.deleted, notInTrash: outcome.notInTrash, missing: outcome.missing,
            activityId: outcome.activity)
    }

    static func itemsEmptyTrash(_ call: Call, _: API.ItemsEmptyTrashParams) async throws
        -> API.ItemsEmptyTrashResult
    {
        let outcome = try await call.store.emptyTrash(
            context: call.context, onPart: call.core.tellAsItGoes())
        call.core.logRefusedRemovals(outcome.refusedRemovals)
        call.wrote(outcome.activity)
        return API.ItemsEmptyTrashResult(deleted: outcome.deleted, activityId: outcome.activity)
    }

    // MARK: Collections

    static func collectionsList(_ call: Call, _: API.CollectionsListParams) async throws
        -> API.CollectionsListResult
    {
        let all = try await call.store.collectionInfos(for: call.seer).map(
            API.Collection.init)
        // Read after them: one that was deleted in between is not named.
        let to = try await call.store.savesTo()?.id
        let own = Set(all.filter { $0.hiddenAt != nil }.map(\.id))
        func isHidden(_ c: API.Collection) -> Bool {
            own.contains(c.id) || c.parentId.map(own.contains) == true
        }
        let collections = all.filter { !isHidden($0) }
        // The app has a place for them. The extension and a phone are the person's too, but show their
        // lists to whoever looks on: they hear of the one that new saves go to, and of no other.
        let hidden = all.filter {
            isHidden($0)
                && (call.caller.kind == .app || call.seer == .person && $0.id == to)
        }
        return API.CollectionsListResult(
            collections: collections, hidden: hidden.isEmpty ? nil : hidden,
            savesTo: (collections + hidden).contains { $0.id == to } ? to : nil)
    }

    static func collectionsSaveHere(_ call: Call, _ params: API.CollectionsSaveHereParams)
        async throws -> API.CollectionsSaveHereResult
    {
        let (to, activity) = try await call.store.saveHere(params.id, context: call.context)
        call.wrote(activity)
        return API.CollectionsSaveHereResult(savesTo: to, activityId: activity)
    }

    static func collection(_ call: Call, _ id: CollectionID) async throws -> API.Collection {
        guard let info = try await call.store.collectionInfos([id], for: call.seer).first else {
            throw CoreError.notFound("collection", id.rawValue)
        }
        return API.Collection(info)
    }

    static func collectionsCreate(_ call: Call, _ params: API.CollectionsCreateParams)
        async throws -> API.CollectionResult
    {
        let (id, activity) = try await call.store.createCollection(
            named: params.name, parent: params.parentId, color: params.color,
            context: call.context)
        call.wrote(activity)
        return API.CollectionResult(
            collection: try await collection(call, id), activityId: activity)
    }

    static func collectionsUpdate(_ call: Call, _ params: API.CollectionsUpdateParams)
        async throws -> API.CollectionResult
    {
        let patch = CollectionPatch(
            name: params.name, parent: edit(params.parentId), color: edit(params.color),
            cover: edit(params.coverItemId), position: params.position)
        let activity = try await call.store.updateCollection(
            params.id, patch, expectedRev: params.expectedRev.map(Int64.init),
            context: call.context)
        call.wrote(activity)
        return API.CollectionResult(
            collection: try await collection(call, params.id), activityId: activity)
    }

    static func collectionsHide(_ call: Call, _ params: API.CollectionsHideParams)
        async throws -> API.CollectionsHideResult
    {
        let (now, activity) = try await call.store.setCollection(
            params.id, hidden: true, context: call.context)
        call.wrote(activity)
        return API.CollectionsHideResult(
            collection: try await collection(call, params.id), items: now.items,
            stay: now.staying == 0
                ? nil
                : API.CollectionsStayInSight(items: now.staying, collections: now.holding),
            activityId: activity)
    }

    static func collectionsUnhide(_ call: Call, _ params: API.CollectionsUnhideParams)
        async throws -> API.CollectionResult
    {
        let (_, activity) = try await call.store.setCollection(
            params.id, hidden: false, context: call.context)
        call.wrote(activity)
        return API.CollectionResult(
            collection: try await collection(call, params.id), activityId: activity)
    }

    static func collectionsReorder(_ call: Call, _ params: API.CollectionsReorderParams)
        async throws -> API.CollectionsReorderResult
    {
        let activity = try await call.store.reorderCollections(
            under: params.parentId, params.ids, context: call.context)
        call.wrote(activity)
        return API.CollectionsReorderResult(activityId: activity)
    }

    static func collectionsDelete(_ call: Call, _ params: API.CollectionsDeleteParams)
        async throws -> API.CollectionsDeleteResult
    {
        let (ids, activity) = try await call.store.deleteCollection(
            params.id, context: call.context)
        call.wrote(activity)
        guard let activity else { throw CoreError(.internal, "the delete recorded nothing") }
        return API.CollectionsDeleteResult(deletedIds: ids, activityId: activity)
    }

    static func collectionsAddItems(_ call: Call, _ params: API.CollectionsAddItemsParams)
        async throws -> API.CollectionsAddItemsResult
    {
        let result = try await call.store.addToCollection(
            params.itemIds, params.id, context: call.context)
        call.wrote(result.activity)
        return API.CollectionsAddItemsResult(
            added: result.added, alreadyPresent: result.alreadyPresent, missing: result.missing,
            activityId: result.activity)
    }

    static func collectionsRemoveItems(_ call: Call, _ params: API.CollectionsRemoveItemsParams)
        async throws -> API.CollectionsRemoveItemsResult
    {
        let result = try await call.store.removeFromCollection(
            params.itemIds, params.id, context: call.context)
        call.wrote(result.activity)
        return API.CollectionsRemoveItemsResult(
            removed: result.removed, notPresent: result.absent, activityId: result.activity)
    }

    // MARK: Tags

    static func tagsList(_ call: Call, _: API.TagsListParams) async throws -> API.TagsListResult {
        API.TagsListResult(tags: try await call.store.tagInfos(for: call.seer).map(API.Tag.init))
    }

    static func tag(_ call: Call, _ id: TagID) async throws -> API.Tag {
        guard let info = try await call.store.tagInfos([id]).first else {
            throw CoreError.notFound("tag", id.rawValue)
        }
        return API.Tag(info)
    }

    static func tagsAdd(_ call: Call, _ params: API.TagsAddParams) async throws -> API.TagsAddResult
    {
        let result = try await call.store.tagItems(
            named: params.name, params.itemIds, origin: call.tagOrigin,
            confidence: params.confidence, context: call.context)
        call.wrote(result.activity)
        var tag = try await tag(call, result.tag)
        if let new = result.newAs { (tag.name, tag.createdAt, tag.color) = (new.name, new.at, nil) }
        return API.TagsAddResult(
            tag: tag, created: result.created, added: result.added,
            alreadyTagged: result.alreadyTagged, missing: result.missing,
            activityId: result.activity)
    }

    static func tagsRemove(_ call: Call, _ params: API.TagsRemoveParams) async throws
        -> API.TagsRemoveResult
    {
        let result = try await call.store.untagItems(
            params.id, params.itemIds, context: call.context)
        call.wrote(result.activity)
        return API.TagsRemoveResult(
            removed: result.removed, notTagged: result.absent, activityId: result.activity)
    }

    static func tagsRename(_ call: Call, _ params: API.TagsRenameParams) async throws
        -> API.TagsRenameResult
    {
        let activity = try await call.store.renameTag(
            params.id, to: params.name, context: call.context)
        call.wrote(activity)
        return API.TagsRenameResult(tag: try await tag(call, params.id), activityId: activity)
    }

    /// A patch of the tag's colour: a missing key keeps it, null clears it.
    static func tagsUpdate(_ call: Call, _ params: API.TagsUpdateParams) async throws
        -> API.TagsUpdateResult
    {
        var activity: ActivityID?
        switch params.color {
        case .keep:
            // Nothing to write, but the tag must exist and the revision still holds.
            let current = try await tag(call, params.id)
            if let expected = params.expectedRev, expected != current.rev {
                throw StoreError.staleRevision(Int64(current.rev))
            }
        case .clear, .set:
            activity = try await call.store.setTagColor(
                params.id, params.color.applied(to: nil),
                expectedRev: params.expectedRev.map(Int64.init), context: call.context)
        }
        call.wrote(activity)
        return API.TagsUpdateResult(tag: try await tag(call, params.id), activityId: activity)
    }

    static func tagsDelete(_ call: Call, _ params: API.TagsDeleteParams) async throws
        -> API.TagsDeleteResult
    {
        let (untagged, activity) = try await call.store.deleteTag(params.id, context: call.context)
        call.wrote(activity)
        guard let activity else { throw CoreError(.internal, "the delete recorded nothing") }
        return API.TagsDeleteResult(untagged: untagged, activityId: activity)
    }

    // MARK: History

    static func historyList(_ call: Call, _ params: API.HistoryListParams) async throws
        -> API.HistoryListResult
    {
        let page = try await call.store.activities(
            batch: params.batchId, client: params.clientId, before: params.before,
            changesOnly: params.changes ?? false, limit: params.limit ?? 50, for: call.seer)
        // Who undid an activity and when, from the undo's own row.
        let undos = try await call.store.undoRecords(of: page.activities)
        // An activity keeps its client's name; one written before 0.10.0 takes the name now.
        let names = try await call.store.clientNames(
            Set((page.activities + undos.values).filter { $0.clientName == nil }.map(\.clientID)))
        func name(_ a: ActivityRecord) -> String? {
            (a.clientName ?? names[a.clientID]).map(LibraryStore.listedClientName)
        }
        return API.HistoryListResult(
            activities: page.activities.map { activity in
                let a = call.session.options.boards ? activity : activity.namingNoBoard
                let undo = a.undoneBy.flatMap { undos[$0] }
                return API.Activity(
                    id: a.id, batchId: a.batchID, clientId: a.clientID,
                    clientName: name(a),
                    clientKind: a.clientKind.flatMap(API.ClientKind.init(rawValue:)),
                    command: a.kind,
                    summary: a.summary,
                    touched: a.touched, read: a.read, at: a.at, undoes: a.undoes,
                    undoesCommand: a.undoesCommand, undoesSummary: a.undoesSummary,
                    undoneBy: a.undoneBy, undoneAt: undo?.at,
                    undoneByClient: undo.map {
                        API.ClientStamp(
                            clientId: $0.clientID, clientName: name($0),
                            clientKind: $0.clientKind.flatMap(API.ClientKind.init(rawValue:)))
                    },
                    deleted: a.deleted, deletedBoards: a.deletedBoards,
                    cannotUndo: a.cannotUndo.flatMap(API.ActivityCannotUndo.init(rawValue:)))
            }, hasMore: page.hasMore)
    }

    static func historyUndo(_ call: Call, _ params: API.HistoryUndoParams) async throws
        -> API.HistoryUndoResult
    {
        let force = params.force ?? false
        if force, !call.isPrivileged {
            throw CoreError.scopeDenied(
                "a \(call.caller.kind.rawValue) client cannot undo with force",
                reason: "force_not_allowed")
        }
        let target: UndoTarget
        switch params.target {
        case .activity(let a):
            guard let record = try await call.store.activityRecord(a.id) else {
                throw CoreError.notFound("activity", a.id.rawValue)
            }
            if record.undoneBy != nil {
                throw CoreError(
                    .conflict, "\(a.id.rawValue) is already undone",
                    details: ["reason": .string("already_undone")])
            }
            if !call.isPrivileged, record.clientID != call.caller.id {
                throw notOwn(record.id)
            }
            target = .activity(a.id)
        case .batch(let b):
            if !call.isPrivileged,
                let foreign = try await call.store.activityRecords(inBatch: b.id)
                    .first(where: { $0.clientID != call.caller.id })
            {
                throw notOwn(foreign.id)
            }
            target = .batch(b.id)
        }
        try await call.store.checkUndo(target, for: call.seer)
        let steps: [UndoStep]
        do {
            var moved: (batch: BatchID, items: Int)?
            if case .batch(let batch) = target {
                if let steps = try await call.core.moves.takeBack(
                    batch, call.context, force: force, allows: call.mayUndo)
                {
                    // Told of as it went, and nothing came back that would have to be read.
                    return API.HistoryUndoResult(
                        undone: steps.map(\.undone), activityIds: steps.map(\.activity))
                }
                moved = try await call.store.movedSize(of: batch, upTo: .max).map {
                    (batch, $0.items)
                }
            }
            let again = try await call.store.movesDoneAgain(by: target)
            steps = try await call.store.undo(
                target, context: call.context, force: force, allows: call.mayUndo)
            if let moved { await call.core.moves.wentWhole(moved.batch, items: moved.items) }
            if !again.isEmpty { await call.core.moves.cameAgain(again) }
        } catch StoreError.notFound(let what) {
            throw CoreError(.notFound, "nothing to undo: \(what)")
        } catch StoreError.undoDependsOnLater where call.seer == .agent {
            // The words name what was added, which an agent may not be able to know of.
            throw StoreError.somethingStands
        }
        for step in steps { call.wrote(step.activity) }
        // An item brought back may be one whose picture was never read. Ingest says so when it
        // makes the previews again, but not of a file it could not read before.
        if let changes = try? await call.store.changes(of: steps.map(\.activity)) {
            call.core.analysis.arrived(changes.itemIDs)
            // A link's picture that came back has no previews left: they are made now, not when
            // the worker next looks around.
            if let waiting = try? await call.store.itemsAwaitingIngest(among: changes.itemIDs) {
                await call.core.queueIngest(waiting)
            }
        }
        return API.HistoryUndoResult(
            undone: steps.map(\.undone), activityIds: steps.map(\.activity))
    }

    static func notOwn(_ id: ActivityID) -> CoreError {
        CoreError(
            .scopeDenied, "\(id.rawValue) belongs to another client",
            details: ["reason": .string("not_own_activity"), "activityId": .string(id.rawValue)])
    }

    // MARK: Sync

    static func syncChanges(_ call: Call, _ params: API.SyncChangesParams) async throws
        -> API.SyncChangesResult
    {
        let tables = Set(
            (params.entities ?? Array(Entities.byEntity.keys)).filter {
                call.session.options.boards || ($0 != .board && $0 != .boardNode)
            }.compactMap {
                Entities.byEntity[$0]
            })
        let batch = try await call.store.changes(
            after: params.cursor.map { FeedCursor(epoch: $0.epoch, seq: Int64($0.seq)) },
            limit: params.limit ?? 500,
            excluding: params.excludeOwn == true ? call.caller.id : nil, tables: tables,
            for: call.seer)
        // An agent does not hear that something out of sight changed.
        let out =
            call.seer == .person
            ? []
            : try await call.store.outOfSight(
                among: Set(batch.changes.flatMap { IDText.ids(inKey: $0.entityID) }))
        return API.SyncChangesResult(
            changes: batch.changes.compactMap { change in
                guard
                    out.isEmpty || !IDText.ids(inKey: change.entityID).contains(where: out.contains)
                else { return nil }
                guard let entity = Entities.entity(forTable: change.entity) else { return nil }
                return API.Change(
                    seq: Int(change.seq), entity: entity, key: change.entityID,
                    op: change.op == .delete ? .delete : .upsert, clientId: change.clientID,
                    activityId: change.activityID, at: change.at)
            },
            cursor: API.SyncCursor(epoch: batch.cursor.epoch, seq: Int(batch.cursor.seq)),
            hasMore: batch.hasMore)
    }

    static func syncUpsert(_ call: Call, _ params: API.SyncUpsertParams) async throws
        -> API.SyncUpsertResult
    {
        if params.force == true, !call.caller.scopes.contains(.organize) {
            throw CoreError.scopeDenied(
                "sync.upsert with force needs the organize scope", scope: .organize)
        }
        let linkPictures = await pictures(call, params.records.map(\.input))
        let checked = params.records.enumerated().map { index, record in
            newItem(call, record.input, picture: linkPictures[index]).map {
                UpsertInput(
                    externalID: record.externalId, externalURL: record.externalUrl, item: $0,
                    tags: record.tags ?? [])
            }
        }
        let (outcomes, activity, putBacks, pictures) = try await call.store.upsertReportingPutBacks(
            system: params.system, checked.compactMap { try? $0.get() },
            collection: params.collectionId, force: params.force ?? false,
            changesOthers: mayChangeItems(call.caller), tagOrigin: call.tagOrigin,
            measure: call.core.measure, context: call.context)
        call.wrote(activity)
        let accepted = checked.compactMap { try? $0.get() }
        await call.core.queueIngest(
            accepted.indices.compactMap { index in
                if case .created(let id) = outcomes[index],
                    accepted[index].item.hasFile(pictures[index])
                {
                    id
                } else {
                    nil
                }
            })
        await call.core.putBack(putBacks)
        var stored = outcomes.makeIterator()
        let results = checked.enumerated().map { index, entry -> API.UpsertOutcome in
            switch entry {
            case .failure(let error):
                return .failed(API.UpsertFailed(index: index, error: error.error))
            case .success:
                switch stored.next() {
                case .created(let id)?: return .created(API.UpsertCreated(index: index, id: id))
                case .updated(let id)?: return .updated(API.UpsertUpdated(index: index, id: id))
                case .unchanged(let id)?:
                    // The record had it before, also when it is out of sight now.
                    call.mayName(id.rawValue)
                    return .unchanged(API.UpsertUnchanged(index: index, id: id))
                case .conflict(let id, let reason)?:
                    return .conflict(
                        API.UpsertConflict(
                            index: index, id: id,
                            reason: reason == .editedLocally ? .editedLocally : .linkedElsewhere))
                case .failed(let error)?:
                    return .failed(API.UpsertFailed(index: index, error: storeError(call, error)))
                case nil:
                    return .failed(
                        API.UpsertFailed(
                            index: index, error: CoreError(.internal, "no outcome").error))
                }
            }
        }
        return API.SyncUpsertResult(outcomes: results, activityId: activity)
    }
}

extension ActivityRecord {
    /// For a client that may not see boards: that something happened to one stays, not its name.
    fileprivate var namingNoBoard: ActivityRecord {
        let commands = [kind] + [undoesCommand].compactMap(\.self)
        guard touched?.boardIds != nil || commands.contains(where: Route.isAboutBoards) else {
            return self
        }
        var out = self
        out.summary = nil
        out.undoesSummary = nil
        out.touched?.boardIds = nil
        return out
    }
}

extension Core {
    /// After an add or an upsert put a save's lost original back: its previews are queued when
    /// they are not there, `media.ready` names it with `original`, and a failed put-back is
    /// logged. One it found replaced gets previews of what it holds now. One rule for a put-back,
    /// whoever makes it.
    func putBack(_ putBacks: [(id: ItemID, result: PutBack)]) async {
        var restored: [ItemID] = []
        var replaced: [ItemID] = []
        for (id, putBack) in putBacks {
            switch putBack {
            case .restored: restored.append(id)
            case .replaced: replaced.append(id)
            case .failed(let line): log(line)
            }
        }
        await remakePreviews(ofReplaced: replaced)
        guard !restored.isEmpty else { return }
        let locator = MediaLocator(store: store)
        var stale: [ItemID] = []
        for id in restored {
            let state = try? await store.ingestTarget(id)?.state
            let thumbnail = await locator.locate(id, .thumb256)
            if state != .ready || thumbnail == nil { stale.append(id) }
        }
        await queueIngest(stale)
        mediaAnnouncer.restored(restored)
    }
}
