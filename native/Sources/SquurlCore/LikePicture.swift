import Foundation
import SquurlIngest
import SquurlIntelligence
import SquurlModels
import SquurlStore

/// What a picture that is not saved is compared by. The page keeps it, sealed as one text, and asks
/// again with it, so the core remembers nothing of a picture that was asked about.
struct PictureLook {
    /// Of its file, as `items.sha256` has it: tells the item that holds the same one.
    let sha256: String
    let vector: ImageVector

    private static let digest = 64

    init(sha256: String, vector: ImageVector) {
        (self.sha256, self.vector) = (sha256, vector)
    }

    /// Nil for a text that `sealed` did not make.
    init?(_ sealed: String) {
        guard let bytes = Data(base64Encoded: sealed), bytes.count > Self.digest,
            let sha256 = String(data: bytes.prefix(Self.digest), encoding: .utf8),
            sha256.allSatisfy(\.isHexDigit),
            let vector = ImageVector(bytes: Data(bytes.dropFirst(Self.digest)))
        else { return nil }
        self.init(sha256: sha256, vector: vector)
    }

    var sealed: String { (Data(sha256.utf8) + vector.bytes).base64EncodedString() }
}

extension Handlers {
    /// The items whose pictures look most like one that is not in the library. Nothing of that one is
    /// kept: it is read in memory (`IngestWorker.askedPicture`), and neither the library nor Activity
    /// hears of it.
    static func itemsLikePicture(_ call: Call, _ params: API.ItemsLikePictureParams) async throws
        -> API.ItemsLikePictureResult
    {
        guard call.caller.kind == .app else {
            throw CoreError.scopeDenied(
                "only the app asks about a picture that is not saved", reason: "app_only")
        }
        let nothing = API.ItemsLikePictureResult(rows: [], distances: [], state: .none)
        let look: PictureLook
        var preview: API.PicturePreview?
        if case .look(let known) = params.picture {
            guard let known = PictureLook(known.look) else {
                throw CoreError(.invalid, "this look is not one that items.likePicture gave")
            }
            look = known
        } else {
            do {
                guard let bytes = try await bytes(call, params.picture),
                    let picture = try await call.core.ingest.askedPicture(bytes),
                    let vector = try await call.core.analyzer.vector(of: picture.image)
                else { return nothing }
                look = PictureLook(sha256: LibraryStore.sha256(of: bytes), vector: vector)
                preview = picture.preview
            } catch is IngestError {
                throw late
            } catch is AnalysisFailure {
                throw late
            }
        }
        let measure = ImageVector.Measure(look.vector)
        let found = try await call.store.nearest(
            to: nil, sha256: look.sha256, method: look.vector.method,
            filter: ItemFilter(params.filter ?? API.ItemFilter(), for: call.seer),
            limit: params.limit ?? similarDefault, distance: measure.distance(toStored:))
        return API.ItemsLikePictureResult(
            rows: layout(found), distances: distances(found), pages: pages(found.rows),
            state: found.pending ? .pending : .ready, same: found.same, look: look.sealed,
            preview: preview)
    }

    private static let late = CoreError(
        .internal, "the picture was not read in time", retryable: true)

    /// Nil for a file that is too large to be looked at.
    private static func bytes(_ call: Call, _ picture: API.GivenPicture) async throws -> Data? {
        switch picture {
        case .file(let file):
            guard call.session.mayRead(file: file.path) else {
                throw CoreError.scopeDenied("this client may not name a file there")
            }
            return try await call.core.ingest.askedFile(URL(fileURLWithPath: file.path))
        case .data(let sent):
            guard let bytes = Data(base64Encoded: sent.base64) else {
                throw CoreError(.invalid, "base64 does not decode")
            }
            return bytes
        case .look: return nil
        }
    }
}
