import Foundation

/// The Core API JSON Schema definitions the tool input schemas are built from, copied verbatim
/// from `packages/api/generated/json-schema/api.schema.json` (`$defs`). Tests check every entry
/// still equals the contract and that each tool field equals the command field it feeds, so a
/// contract change cannot drift silently.
enum ContractSchemas {
    static let defs: [String: JSON] = JSON.parse(text)?.object ?? [:]

    /// `schema` with every `#/$defs/...` reference replaced by its definition.
    static func resolve(_ schema: JSON, in defs: [String: JSON] = defs) -> JSON {
        switch schema {
        case .object(let members):
            if let ref = members["$ref"]?.string, ref.hasPrefix("#/$defs/"),
                let target = defs[String(ref.dropFirst("#/$defs/".count))]
            {
                return resolve(target, in: defs)
            }
            return .object(members.mapValues { resolve($0, in: defs) })
        case .array(let elements): return .array(elements.map { resolve($0, in: defs) })
        default: return schema
        }
    }

    /// A definition with its references resolved.
    static func def(_ name: String) -> JSON { resolve(defs[name] ?? [:]) }

    private static let text = #"""
        {
          "ActivityID": {
            "description": "One entry in the activity log: \"act_\" and a 26-character ULID.",
            "pattern": "^act_[0-7][0-9A-HJKMNP-TV-Z]{25}$",
            "type": "string",
            "x-id-prefix": "act"
          },
          "AddDataInput": {
            "properties": {
              "author": {
                "maxLength": 200,
                "type": "string"
              },
              "base64": {
                "contentEncoding": "base64",
                "format": "base64",
                "maxLength": 28000000,
                "pattern": "^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$",
                "type": "string"
              },
              "capturedAt": {
                "$ref": "#/$defs/Timestamp"
              },
              "fileName": {
                "maxLength": 255,
                "type": "string"
              },
              "kind": {
                "const": "data",
                "type": "string"
              },
              "mime": {
                "maxLength": 127,
                "minLength": 3,
                "type": "string"
              },
              "note": {
                "maxLength": 20000,
                "type": "string"
              },
              "sourceTitle": {
                "maxLength": 500,
                "type": "string"
              },
              "sourceUrl": {
                "$ref": "#/$defs/HttpUrl"
              },
              "title": {
                "maxLength": 500,
                "type": "string"
              }
            },
            "required": [
              "kind",
              "mime",
              "base64"
            ],
            "type": "object"
          },
          "AddNoteInput": {
            "properties": {
              "author": {
                "maxLength": 200,
                "type": "string"
              },
              "capturedAt": {
                "$ref": "#/$defs/Timestamp"
              },
              "kind": {
                "const": "note",
                "type": "string"
              },
              "note": {
                "maxLength": 20000,
                "type": "string"
              },
              "sourceTitle": {
                "maxLength": 500,
                "type": "string"
              },
              "sourceUrl": {
                "$ref": "#/$defs/HttpUrl"
              },
              "text": {
                "maxLength": 100000,
                "minLength": 1,
                "type": "string"
              },
              "title": {
                "maxLength": 500,
                "type": "string"
              }
            },
            "required": [
              "kind",
              "text"
            ],
            "type": "object"
          },
          "AddUrlInput": {
            "properties": {
              "author": {
                "maxLength": 200,
                "type": "string"
              },
              "capturedAt": {
                "$ref": "#/$defs/Timestamp"
              },
              "expect": {
                "$ref": "#/$defs/UrlExpect"
              },
              "kind": {
                "const": "url",
                "type": "string"
              },
              "note": {
                "maxLength": 20000,
                "type": "string"
              },
              "picture": {
                "$ref": "#/$defs/LinkPictureInput"
              },
              "sourceTitle": {
                "maxLength": 500,
                "type": "string"
              },
              "sourceUrl": {
                "$ref": "#/$defs/HttpUrl"
              },
              "title": {
                "maxLength": 500,
                "type": "string"
              },
              "url": {
                "$ref": "#/$defs/HttpUrl"
              }
            },
            "required": [
              "kind",
              "url"
            ],
            "type": "object"
          },
          "BatchID": {
            "description": "A group of activities that undo together: \"bat_\" and a 26-character ULID.",
            "pattern": "^bat_[0-7][0-9A-HJKMNP-TV-Z]{25}$",
            "type": "string",
            "x-id-prefix": "bat"
          },
          "BoardArrangeOrder": {
            "description": "place: as they are read where they are now, row by row (column by column for columns). given: the order of nodeIds.",
            "enum": [
              "place",
              "given"
            ],
            "type": "string"
          },
          "BoardFace": {
            "description": "The Mac's own typefaces: the system font, New York, SF Mono.",
            "enum": [
              "sans",
              "serif",
              "mono"
            ],
            "type": "string"
          },
          "BoardID": {
            "description": "A board: \"brd_\" and a 26-character ULID.",
            "pattern": "^brd_[0-7][0-9A-HJKMNP-TV-Z]{25}$",
            "type": "string",
            "x-id-prefix": "brd"
          },
          "BoardLayout": {
            "description": "Every picture whole and in order. rows: rows of equal height within, all filling one width. columns: the same turned, all columns ending level. grid: equal cells, each picture in the middle of its own.",
            "enum": [
              "rows",
              "columns",
              "grid"
            ],
            "type": "string"
          },
          "BoardTake": {
            "description": "What a picture is on this board for: what to take from it, or to leave. It says at least one of kinds and words, and stands under the picture as its caption.",
            "properties": {
              "kinds": {
                "items": {
                  "$ref": "#/$defs/BoardTakeKind"
                },
                "maxItems": 6,
                "type": "array"
              },
              "words": {
                "maxLength": 140,
                "minLength": 1,
                "type": "string"
              }
            },
            "required": [
              "kinds"
            ],
            "type": "object"
          },
          "BoardTakeKind": {
            "description": "What of a picture is meant: its color, its type (the letters), its layout, its mood or a detail. not_this turns it around: with others, leave those alone; by itself, leave all of it alone.",
            "enum": [
              "color",
              "type",
              "layout",
              "mood",
              "detail",
              "not_this"
            ],
            "type": "string"
          },
          "BoardTextAlign": {
            "enum": [
              "left",
              "center",
              "right"
            ],
            "type": "string"
          },
          "BoardTextSize": {
            "description": "Type size on its line height, in the board's pixels: s 16 on 23, m 24 on 33, l 44 on 50, xl 96 on 100.",
            "enum": [
              "s",
              "m",
              "l",
              "xl"
            ],
            "type": "string"
          },
          "ChangeEntity": {
            "enum": [
              "item",
              "item_media",
              "item_tag",
              "item_color",
              "item_text",
              "collection",
              "collection_item",
              "tag",
              "board",
              "board_node",
              "external_ref",
              "client",
              "item_detail",
              "search",
              "item_description"
            ],
            "type": "string"
          },
          "ClientID": {
            "description": "A client of the core: \"cli_\" and a 26-character ULID.",
            "pattern": "^cli_[0-7][0-9A-HJKMNP-TV-Z]{25}$",
            "type": "string",
            "x-id-prefix": "cli"
          },
          "CollectionID": {
            "description": "A collection: \"col_\" and a 26-character ULID.",
            "pattern": "^col_[0-7][0-9A-HJKMNP-TV-Z]{25}$",
            "type": "string",
            "x-id-prefix": "col"
          },
          "Cursor": {
            "description": "Opaque page cursor. Pass it back unchanged; never parse it.",
            "maxLength": 1024,
            "minLength": 1,
            "type": "string"
          },
          "DescriptionFilter": {
            "description": "written: only items that have a description, whoever wrote it. wanted: only library items (not hidden, not in the trash, whatever the scope says) with a picture of their own that an agent may still describe: there is no description, or one of an earlier picture, and the person neither wrote nor removed one.",
            "enum": [
              "written",
              "wanted"
            ],
            "type": "string"
          },
          "DetailID": {
            "description": "A detail of an item's picture: \"det_\" and a 26-character ULID.",
            "pattern": "^det_[0-7][0-9A-HJKMNP-TV-Z]{25}$",
            "type": "string",
            "x-id-prefix": "det"
          },
          "DetailPlace": {
            "description": "Where a detail is: a frame on the picture as it is seen now (turned as it is shown, with its clear ground), in fractions of its width and height from the top left corner, kept to six decimals. When the item's file is replaced, the same fractions are of the new picture.",
            "properties": {
              "at": {
                "minimum": 0,
                "type": "number"
              },
              "height": {
                "maximum": 1,
                "minimum": 0.000001,
                "type": "number"
              },
              "page": {
                "maximum": 10000,
                "minimum": 1,
                "type": "integer"
              },
              "width": {
                "maximum": 1,
                "minimum": 0.000001,
                "type": "number"
              },
              "x": {
                "maximum": 1,
                "minimum": 0,
                "type": "number"
              },
              "y": {
                "maximum": 1,
                "minimum": 0,
                "type": "number"
              }
            },
            "required": [
              "x",
              "y",
              "width",
              "height"
            ],
            "type": "object"
          },
          "HexColor": {
            "description": "Lowercase #rrggbb.",
            "pattern": "^#[0-9a-f]{6}$",
            "type": "string"
          },
          "HttpUrl": {
            "description": "An http or https URL with a host.",
            "maxLength": 4096,
            "pattern": "^https?:\\/\\/[^/?#\\\\\\x00-\\x20\\x7f-\\x9f\\u2028\\u2029]+([/?#][^\\x00-\\x20\\x7f-\\x9f\\u2028\\u2029]*)?$",
            "type": "string"
          },
          "ItemID": {
            "description": "A saved item: \"itm_\" and a 26-character ULID.",
            "pattern": "^itm_[0-7][0-9A-HJKMNP-TV-Z]{25}$",
            "type": "string",
            "x-id-prefix": "itm"
          },
          "ItemKind": {
            "enum": [
              "image",
              "gif",
              "video",
              "url",
              "post",
              "note",
              "file"
            ],
            "type": "string"
          },
          "ItemScope": {
            "description": "library: not hidden and not trashed. unsorted: library items in no collection. hidden, trash: only those. all: everything not trashed.",
            "enum": [
              "library",
              "unsorted",
              "hidden",
              "trash",
              "all"
            ],
            "type": "string"
          },
          "ItemSort": {
            "description": "nearest_color: the closest match to filter.color first. Only with filter.color, where it is the order when sort is left out. best_match: the items that fit the words of filter.text best first: an item’s own words before words read in its picture or on a PDF’s pages, and those before its description, whole words before beginnings and other numbers of a word, then newest. Only with words in filter.text; it is never the order when sort is left out. by_color: pictures by the color that stands out in each, from pinks and reds through oranges, yellows, greens and blues to violets, then browns to creams, then whites to blacks; items without a picture that has been read come last, newest first. It is never the order when sort is left out. by_likeness: pictures that look alike near each other, one kind passing into the next, as one long walk through them all; items without a picture that has been read come last, newest first. The walk is worked out for the whole library and kept: a new picture takes its place beside its likes. It is never the order when sort is left out.",
            "enum": [
              "newest",
              "oldest",
              "most_viewed",
              "nearest_color",
              "best_match",
              "by_color",
              "by_likeness"
            ],
            "type": "string"
          },
          "LanguageTag": {
            "description": "A language (BCP 47), with its script and its region where they matter: en, pt-BR, zh-Hans, es-419.",
            "pattern": "^[a-zA-Z]{2,3}(-[a-zA-Z]{4})?(-([a-zA-Z]{2}|[0-9]{3}))?$",
            "type": "string"
          },
          "LinkPictureInput": {
            "description": "A picture of the page a link points at.",
            "properties": {
              "base64": {
                "contentEncoding": "base64",
                "format": "base64",
                "maxLength": 2800000,
                "pattern": "^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$",
                "type": "string"
              }
            },
            "required": ["base64"],
            "type": "object"
          },
          "MediaVariant": {
            "description": "thumbnail: long edge at most 256 px. large: long edge at most 1536 px. Neither is made larger than the picture. original: the stored file. Video and documents get a still image for thumbnail and large. The Mac core stores thumbnail and large as HEIC (PNG or JPEG where it cannot write HEIC), so read mime. An agent's view_image is sent thumbnail and large as JPEG at those sizes.",
            "enum": [
              "thumbnail",
              "large",
              "original"
            ],
            "type": "string"
          },
          "NodeID": {
            "description": "A thing on a board: \"nod_\" and a 26-character ULID.",
            "pattern": "^nod_[0-7][0-9A-HJKMNP-TV-Z]{25}$",
            "type": "string",
            "x-id-prefix": "nod"
          },
          "RGB24": {
            "description": "A color as a 24-bit integer, 0xRRGGBB.",
            "maximum": 16777215,
            "minimum": 0,
            "type": "integer"
          },
          "SearchID": {
            "description": "A kept search: \"sch_\" and a 26-character ULID.",
            "pattern": "^sch_[0-7][0-9A-HJKMNP-TV-Z]{25}$",
            "type": "string",
            "x-id-prefix": "sch"
          },
          "SimilarState": {
            "description": "ready: the item and every item the filter admits that has a picture have been analyzed. pending: the item, or an item the filter admits, is not analyzed yet; the rows are what can be said now (none while the item itself is pending). none: the item has no picture to compare (a note, a link without a picture, or a picture that could not be read), so there are no rows.",
            "enum": [
              "ready",
              "pending",
              "none"
            ],
            "type": "string"
          },
          "SyncCursor": {
            "description": "A change-feed position. A cursor from another epoch fails with CURSOR_EXPIRED; resync from scratch.",
            "properties": {
              "epoch": {
                "maxLength": 64,
                "minLength": 1,
                "type": "string"
              },
              "seq": {
                "maximum": 9007199254740991,
                "minimum": 0,
                "type": "integer"
              }
            },
            "required": [
              "epoch",
              "seq"
            ],
            "type": "object"
          },
          "SystemSlug": {
            "description": "Lowercase name of an external system, such as raindrop or chrome-bookmarks.",
            "pattern": "^[a-z][a-z0-9-]{0,31}$",
            "type": "string"
          },
          "TagID": {
            "description": "A tag: \"tag_\" and a 26-character ULID.",
            "pattern": "^tag_[0-7][0-9A-HJKMNP-TV-Z]{25}$",
            "type": "string",
            "x-id-prefix": "tag"
          },
          "Timestamp": {
            "description": "UTC timestamp, exactly yyyy-MM-ddTHH:mm:ss.SSSZ.",
            "format": "date-time",
            "pattern": "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))T(?:(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d\\.\\d{3}(?:Z))$",
            "type": "string"
          },
          "UrlExpect": {
            "description": "What a url input is. link: store a link, fetch nothing. media: download it during items.add and store the bytes as a data input would be stored.",
            "enum": [
              "link",
              "media"
            ],
            "type": "string"
          }
        }
        """#
}
