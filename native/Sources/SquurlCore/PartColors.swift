import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore

extension Handlers {
    /// The colors in parts of pictures (items.partColors), measured in each picture's large preview.
    /// Nothing is kept: a part is whatever a board shows today.
    static func itemsPartColors(_ call: Call, _ params: API.ItemsPartColorsParams) async throws
        -> API.ItemsPartColorsResult
    {
        for (index, part) in params.parts.enumerated() {
            if let crop = part.crop, !crop.isInPicture {
                throw BoardOps.invalid(
                    "$.params.parts[\(index)].crop", "a crop ends inside the picture",
                    "items.partColors")
            }
        }
        let locator = MediaLocator(store: call.store)
        var parts: [API.PartColors] = []
        for part in params.parts {
            guard let target = try await call.store.ingestTarget(part.id),
                target.originalURL != nil
            else {
                parts.append(API.PartColors(id: part.id, state: .none, palette: []))
                continue
            }
            guard let url = await locator.locate(part.id, .thumb1536) else {
                let coming = target.state == .pending || target.state == .ready
                parts.append(
                    API.PartColors(id: part.id, state: coming ? .pending : .none, palette: []))
                continue
            }
            try Task.checkCancellation()
            let place = part.crop.map { CGRect(x: $0.x, y: $0.y, width: $0.w, height: $0.h) }
            // Decoding takes longer than a task may hold its thread.
            let colors = await Task.detached(priority: .userInitiated) {
                AppearanceExtractor.palette(ofPreview: url, part: place)
            }.value
            let palette = Palette.entries(colors ?? [])
            parts.append(
                API.PartColors(
                    id: part.id, state: palette.isEmpty ? .none : .ready, palette: palette))
        }
        return API.ItemsPartColorsResult(parts: parts)
    }
}
