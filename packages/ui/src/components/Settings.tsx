import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Clock, X } from "lucide-react";
import type { ReactElement, ReactNode, RefObject } from "react";
import { RailLink, RailNav, SidebarRail } from "../compositions/SidebarRail.tsx";
import { modalOpen, PopupLayer } from "../modal.ts";
import { AgentMark } from "./AgentMark.tsx";
import { IconButton } from "./Button.tsx";
import { holdTabInside } from "./Dialog.tsx";
import { Icon } from "./util.tsx";

export type SettingsPage = "agents" | "activity";

export interface SettingsSurfaceProps {
  open: boolean;
  /** Escape or the close button asked to close. */
  onClose: () => void;
  /** The exit motion finished. */
  onClosed?: () => void;
  /** Where focus goes when it opens (the page heading); default the first control. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Where focus goes back to when it closes; default the element focused before it opened. */
  finalFocus?: () => HTMLElement | null;
  /** The page is still loading: tests and screenshots wait while this is set. */
  settling?: boolean;
  /** The page shown. With `onPage`, the rail also lists Activity (R8-6 B). */
  page?: SettingsPage;
  onPage?: (page: SettingsPage) => void;
  children: ReactNode;
}

/**
 * Settings (boards Agents and R4-AgentSettings): a modal dialog that fills the window, the ground
 * with a glass section rail at the left and the page beside it. Not an alert dialog: a consent
 * prompt (the pairing panel) still appears above it. Escape and the close button close it.
 *
 * The boards draw the rail with General, Library, Capture, Agents, Shortcuts and About. Only
 * Agents exists, so only Agents is listed, with Activity below it when the host shows it (R8-6 B).
 * UNDRAWN: the close button (the boards draw a separate window, closed by its own controls) and
 * the crossfade in and out.
 */
export function SettingsSurface({
  open,
  onClose,
  onClosed,
  initialFocus,
  finalFocus,
  settling = false,
  page = "agents",
  onPage,
  children,
}: SettingsSurfaceProps): ReactElement {
  return (
    <BaseDialog.Root
      open={open}
      disablePointerDismissal
      onOpenChange={(next, details) => {
        if (next) return;
        // A consent prompt above Settings owns Escape: it closes the prompt, never Settings too.
        if (details.reason === "escape-key" && modalOpen("consent")) return;
        onClose();
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) onClosed?.();
      }}
    >
      <PopupLayer.Provider value="modal">
        <BaseDialog.Portal>
          <BaseDialog.Popup
            className="sq-settings"
            aria-label="Settings"
            data-sq-modal=""
            ref={holdTabInside}
            data-settling={settling ? "" : undefined}
            {...(initialFocus ? { initialFocus } : {})}
            {...(finalFocus ? { finalFocus: () => finalFocus() ?? true } : {})}
          >
            <SidebarRail label="Settings sections" className="sq-settings-rail">
              <div className="sq-rail-header sq-settings-rail-header">
                <BaseDialog.Close
                  render={
                    <IconButton label="Close settings" size={28} tone="muted">
                      <Icon icon={X} />
                    </IconButton>
                  }
                />
              </div>
              <RailNav label="Sections">
                <RailLink
                  href="#agents"
                  icon={<AgentMark />}
                  current={page === "agents"}
                  onNavigate={() => onPage?.("agents")}
                >
                  Agents
                </RailLink>
                {onPage ? (
                  <RailLink
                    href="#activity"
                    icon={<Icon icon={Clock} />}
                    current={page === "activity"}
                    onNavigate={() => onPage("activity")}
                  >
                    Activity
                  </RailLink>
                ) : null}
              </RailNav>
            </SidebarRail>
            <main className="sq-settings-main">{children}</main>
          </BaseDialog.Popup>
        </BaseDialog.Portal>
      </PopupLayer.Provider>
    </BaseDialog.Root>
  );
}
