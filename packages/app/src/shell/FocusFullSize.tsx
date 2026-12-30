// What stands where 100% does for a picture that is not shown at its own size (`closestOf` in zoom.ts).
import { Button, once, Popover, PopoverContent, PopoverTrigger } from "@squurl/ui";
import { type ReactElement, useId } from "react";
import { type PageFile, useOpenWords } from "./FocusPage.tsx";

/** The segment, and over it why there is no more to see here, with the way to where there is. */
export function FocusFullSize(p: {
  file: PageFile;
  open: boolean;
  onOpenChange(open: boolean): void;
}): ReactElement {
  const { open } = p.file;
  const words = useOpenWords(p.file);
  const why = useId();
  return (
    <Popover open={p.open} onOpenChange={p.onOpenChange}>
      <PopoverTrigger
        render={
          <button type="button" className="sq-unbutton sq-focus-seg">
            100%
          </button>
        }
      />
      {/* Toward the left: to the right of it stands the Inspector. */}
      <PopoverContent
        side="top"
        align="end"
        sideOffset={14}
        className="sq-focus-full"
        aria-labelledby={why}
      >
        <p id={why} className="sq-focus-full-why">
          This picture is too large to show at 100% here.
        </p>
        {words && open ? (
          <Button
            variant="neutral"
            size="sm"
            onClick={once(() => {
              p.onOpenChange(false);
              open();
            })}
          >
            {words}
          </Button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
