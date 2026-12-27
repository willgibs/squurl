// Descriptions: what a picture shows, in a sentence or two, by an agent or by the person (README,
// "Descriptions").
import { z } from "zod";
import { ClientStamp } from "./history.ts";
import { DESCRIPTION_MAX, DESCRIPTIONS_MAX } from "./limits.ts";
import { ActivityID, ItemID, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";

export { DESCRIPTION_MAX, DESCRIPTIONS_MAX, DESCRIPTIONS_REMOVE_MAX } from "./limits.ts";

/**
 * No more than a voice goes by. A tag of any form would be room for words that nobody reads before
 * they are kept, and what a parameter accepts never narrows.
 */
export const LanguageTag = named(
  "LanguageTag",
  z.string().regex(/^[a-zA-Z]{2,3}(-[a-zA-Z]{4})?(-([a-zA-Z]{2}|[0-9]{3}))?$/),
  {
    description:
      "A language (BCP 47), with its script and its region where they matter: en, pt-BR, zh-Hans, es-419.",
  },
);

export const PictureVersion = named("PictureVersion", z.string().min(1).max(64), {
  description:
    "A short mark of the picture that was handed out with it, of no meaning by itself: another picture of the same item has another one.",
});

export const DescriptionOrigin = named(
  "DescriptionOrigin",
  z.enum(["user", "auto", "agent", "sender"]),
  {
    description:
      "Who wrote a description: the person, on-device intelligence, an agent or the command line, or whoever sent the collection file it came with.",
  },
);

export const ItemDescription = named(
  "ItemDescription",
  z.object({
    /** One line of plain text. How long it may be is asked where it is written. */
    words: z.string().min(1),
    origin: DescriptionOrigin,
    /**
     * Who wrote it, as an activity names its client. Of one that came with a collection file `clientId` is
     * whoever added the file, and the name of an app is as the file has it.
     */
    madeBy: ClientStamp,
    /** Of one that came with a collection file, when it came: the file does not say more. */
    writtenAt: Timestamp,
    /** The language it is in, when whoever wrote it said so. */
    language: LanguageTag.optional(),
    /** It was written for a picture the item no longer has. Absent otherwise. */
    earlierPicture: z.literal(true).optional(),
  }),
  {
    description:
      "What an item's picture shows, in a sentence or two: the person's own words when there are any, else those of an agent. Not a tag, a title or a note.",
  },
);

export const DescriptionInput = named(
  "DescriptionInput",
  z.object({
    id: ItemID,
    /**
     * What the picture shows, best in one or two plain sentences of at most 300 characters, for
     * whoever looks for it later and for whoever cannot see it. White space and line breaks become
     * single spaces and characters nobody can see are left out before it is measured and kept.
     * null, or nothing left, takes the description away.
     */
    words: z.string().max(5000).nullable(),
    /**
     * The mark that came with the picture whoever writes this has looked at (`items.sheet`,
     * `items.media`). When the item has another picture by now, the words are kept as said of the
     * earlier one. Without it they count as said of the picture the item has.
     */
    pictureVersion: PictureVersion.optional(),
  }),
);

export const DescriptionsWriteParams = named(
  "DescriptionsWriteParams",
  z.object({
    /** Each item once. */
    descriptions: z.array(DescriptionInput).min(1).max(DESCRIPTIONS_MAX),
    /** The language they are in. */
    language: LanguageTag.optional(),
    /**
     * Also write over what another agent wrote. Without it that is kept, unless it is of an earlier
     * picture. The person's own words are kept in either case, and so are those of whoever sent the
     * item in a collection file, while they are of the picture it has. Of no effect when the app writes.
     */
    replace: z.boolean().optional(),
  }),
);

export const DescriptionStatus = named(
  "DescriptionStatus",
  z.enum(["written", "removed", "unchanged", "kept", "refused", "missing"]),
  {
    description:
      "What became of one description. written: it stands. removed: it was taken away. unchanged: it was so already. kept: what was there stays, and reason says why. refused: it cannot be written, and reason says why. missing: no item has this id.",
  },
);

export const DescriptionReason = named(
  "DescriptionReason",
  z.enum([
    "by_person",
    "by_another",
    "earlier_picture",
    "no_picture",
    "out_of_reach",
    "too_long",
    "address",
  ]),
  {
    description: `Why a description was kept or refused, or what is to be known of one that was written. by_person: the person wrote or removed it, or whoever sent the item in a collection file wrote it, and nobody else changes that. by_another: another agent wrote it, and replace was not set. earlier_picture: it is of a picture the item no longer has; written, the item still wants one of the picture it has; kept, one of that picture stands already. no_picture: the item has no picture of its own. out_of_reach: it is hidden or in the trash, where only the person writes. too_long: more than ${DESCRIPTION_MAX} characters. address: it holds a web or mail address.`,
  },
);

export const DescriptionOutcome = named(
  "DescriptionOutcome",
  z.object({
    id: ItemID,
    status: DescriptionStatus,
    /** Present when status is kept or refused, and with written when it is earlier_picture. */
    reason: DescriptionReason.optional(),
  }),
);

export const DescriptionsWriteResult = named(
  "DescriptionsWriteResult",
  z.object({
    /** One for each description, in the order given. */
    outcomes: z.array(DescriptionOutcome),
    /** Null when nothing changed. */
    activityId: ActivityID.nullable(),
  }),
);

export const DescriptionsRemoveAllParams = named("DescriptionsRemoveAllParams", z.object({}));

export const DescriptionsRemoveAllResult = named(
  "DescriptionsRemoveAllResult",
  z.object({
    /** How many descriptions this call removed, at most DESCRIPTIONS_REMOVE_MAX (1,000). */
    removed: z.int().nonnegative(),
    /** How many are still there: call it again, in the same batch, until there are none. */
    left: z.int().nonnegative(),
    /** Null when there were none. */
    activityId: ActivityID.nullable(),
  }),
);
