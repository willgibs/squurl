import SquurlIngest
import SquurlModels
import SquurlStore

/// The pages of saved PDFs: `items.pages` and `items.pageText`.
enum PDFHandlers {
    /// The contract's PAGE_SIZES_MAX.
    static let sizesMax = 1000

    static func pages(_ call: Call, _ params: API.ItemsPagesParams) async throws
        -> API.ItemsPagesResult
    {
        let nothing = { (state: API.PagesState) in
            API.ItemsPagesResult(state: state, count: 0, sizes: [], textPages: 0, textDone: true)
        }
        guard let found = try await call.store.pdfPages(params.id) else {
            throw CoreError.notFound("item", params.id.rawValue)
        }
        guard found.isPDF else { return nothing(.none) }
        guard var pages = found.pages else {
            // Saved before pages were read: the turn of one the person opens comes now, that of one
            // a program asks for when it is quiet.
            if call.caller.kind == .app {
                try await call.core.ingest.readPDF(params.id)
            } else {
                await call.core.ingest.readPDFNext(params.id)
            }
            return nothing(.pending)
        }
        // One that was open when Squurl ended is opened once more when the person asks for it (and
        // again on another macOS), and never because a program does.
        if pages.mayTryAgain, call.caller.kind == .app,
            let again = try await call.store.tryPDFAgain(params.id)
        {
            pages = again
            try await call.core.ingest.readPDF(params.id)
        }
        switch pages.state {
        case .again: return nothing(.pending)
        case .locked: return nothing(.locked)
        case .unreadable, .aside: return nothing(.unreadable)
        case .ready: break
        }
        let from = params.from ?? 1
        var sizes: [API.PageSize] = []
        var next: Int?
        // The entry the page asked for falls under, then every later one.
        let start = pages.sizes.lastIndex { $0.page <= from } ?? 0
        for run in pages.sizes[start...] where from <= pages.count {
            guard sizes.count < sizesMax else {
                next = run.page
                break
            }
            sizes.append(
                API.PageSize(page: max(run.page, from), width: run.width, height: run.height))
        }
        return API.ItemsPagesResult(
            state: .ready, count: pages.count, sizes: sizes, next: next,
            textPages: pages.textPages, textDone: pages.textDone)
    }

    static func pageText(_ call: Call, _ params: API.ItemsPageTextParams) async throws
        -> API.ItemsPageTextResult
    {
        guard let found = try await call.store.pdfPages(params.id) else {
            throw CoreError.notFound("item", params.id.rawValue)
        }
        var result = API.ItemsPageTextResult(
            texts: [], none: [], pending: [], beyond: [], missing: [])
        guard found.isPDF, let pages = found.pages, pages.state == .ready else {
            // Not opened yet is not the same as not there.
            if found.isPDF, found.pages == nil || found.pages?.state == .again {
                result.pending = params.pages
            } else {
                result.missing = params.pages
            }
            return result
        }
        let texts = try await call.store.pageTexts(params.id, pages: params.pages)
        for page in params.pages {
            if page > pages.count {
                result.missing.append(page)
            } else if let words = texts[page] {
                result.texts.append(
                    API.PageText(page: page, text: words.text, truncated: words.truncated))
            } else if page <= pages.textPages {
                result.none.append(page)
            } else if pages.textDone {
                result.beyond.append(page)
            } else {
                result.pending.append(page)
            }
        }
        return result
    }
}
