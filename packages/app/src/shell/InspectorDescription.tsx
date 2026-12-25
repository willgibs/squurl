// The Inspector's "Description": what the picture shows, in a sentence, with who wrote it. Words an
// agent wrote are text from outside: shown as text only, cleaned, in their own direction. A press on
// them makes them a field, as a note is one; what is saved from it is the person's own and lies over
// the agent's. Without a description there is no section, until it is asked for.
import { DESCRIPTION_MAX } from "@squurl/api/limits";
import type { Item } from "@squurl/api/types";
import {
  AgentMark,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  useToast,
} from "@squurl/ui";
import { Ellipsis } from "lucide-react";
import { type ReactElement, useId, useMemo, useRef } from "react";
import { copyText } from "./clipboard.ts";
import { describedWords, foundInWords, writtenLine } from "./described.ts";
import { useDraft, useGrow } from "./draft.ts";
import { leaveField } from "./focus.ts";

interface Given {
  item: Item;
  /** The words the save was looked for with, "" without. */
  search: string;
  writing: boolean;
  onWriting(writing: boolean): void;
  /** Saves the words (null takes the description away); rejects when refused. */
  onSave(words: string | null): Promise<void>;
}

export function InspectorDescription(p: Given): ReactElement | null {
  return p.item.description || p.writing ? <Section {...p} /> : null;
}

function Section(p: Given): ReactElement {
  const { item, search, writing, onWriting } = p;
  const said = item.description;
  const words = useMemo(() => (said ? describedWords(said) : ""), [said]);
  const parts = useMemo(() => foundInWords(words, search), [words, search]);
  const toasts = useToast();
  const more = useRef<HTMLButtonElement>(null);
  const toField = useRef(false);
  const id = useId();
  return (
    <section className="sq-inspector-description" aria-labelledby={id}>
      <div className="sq-shell-section-head">
        <h3 id={id}>Description</h3>
        {said && !writing ? (
          <Menu>
            <MenuTrigger
              render={
                <IconButton
                  ref={more}
                  label="More"
                  size={24}
                  className="sq-inspector-description-more"
                >
                  <Icon icon={Ellipsis} size={14} />
                </IconButton>
              }
            />
            <MenuContent
              align="end"
              // The field it opens takes focus itself.
              finalFocus={() => {
                const stays = !toField.current;
                toField.current = false;
                return stays;
              }}
            >
              <MenuItem
                onClick={() => {
                  toField.current = true;
                  onWriting(true);
                }}
              >
                Edit Description
              </MenuItem>
              <MenuItem
                onClick={() =>
                  void copyText(words, { saysItself: true }).then((ok) =>
                    toasts.add({ title: ok ? "Copied the description" : "Could not copy" }),
                  )
                }
              >
                Copy Description
              </MenuItem>
              <MenuItem onClick={() => void p.onSave(null).catch(() => {})}>
                Remove Description
              </MenuItem>
            </MenuContent>
          </Menu>
        ) : null}
      </div>
      {writing ? (
        <Field
          item={item}
          words={words}
          onSave={p.onSave}
          onLeave={(byKey) => {
            onWriting(false);
            if (byKey) requestAnimationFrame(() => more.current?.focus());
          }}
        />
      ) : (
        // biome-ignore lint/a11y/useKeyWithClickEvents: "Edit Description" is the keyboard's way.
        <p
          className="sq-shell-image-text sq-inspector-description-words"
          dir="auto"
          lang={said?.language}
          onClick={() => {
            // Words that were just selected, to copy them, are not a press.
            if (document.getSelection()?.isCollapsed !== false) onWriting(true);
          }}
        >
          {parts.map((part, i) =>
            part.found ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: the runs of one text, redrawn whole.
              <mark key={i}>{part.text}</mark>
            ) : (
              part.text
            ),
          )}
        </p>
      )}
      {said ? (
        <p className="sq-shell-text-muted sq-inspector-description-by">
          {said.origin === "agent" ? <AgentMark size={12} /> : null}
          <span>
            {writtenLine(said, Date.now())}
            {said.earlierPicture ? (
              <>
                <br />
                The picture has changed since
              </>
            ) : null}
          </span>
        </p>
      ) : null}
    </section>
  );
}

/** The words as a field: one value, whatever is typed or pasted, and Return is done. */
function Field(p: {
  item: Item;
  words: string;
  onSave(words: string | null): Promise<void>;
  onLeave(byKey: boolean): void;
}): ReactElement {
  const byKey = useRef(false);
  const refused = useRef(false);
  const draft = useDraft(p.words, p.item.id, async (text) => {
    refused.current = true;
    await p.onSave(text.trim() || null);
    refused.current = false;
  });
  const grow = useGrow(draft.text);
  return (
    <textarea
      ref={grow}
      className="sq-shell-inspector-note"
      aria-label="Description"
      placeholder="What the picture shows"
      // biome-ignore lint/a11y/noAutofocus: the person asked to write it.
      autoFocus
      rows={1}
      value={draft.text}
      maxLength={DESCRIPTION_MAX}
      onChange={(e) => draft.set(e.target.value.replace(/[\r\n]+/g, " "))}
      onFocus={(e) => {
        draft.begin();
        const end = e.target.value.length;
        e.target.setSelectionRange(end, end);
      }}
      onBlur={() => {
        const how = byKey.current;
        byKey.current = false;
        // Refused, the field stays with what was typed; the toast says why.
        void draft.commit().then(() => refused.current || p.onLeave(how));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          byKey.current = true;
          leaveField(e.currentTarget);
        } else if (e.key === "Escape") {
          e.stopPropagation();
          byKey.current = true;
          draft.cancel();
          leaveField(e.currentTarget);
        }
      }}
    />
  );
}
