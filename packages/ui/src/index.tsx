/**
 * @squurl/ui: the Quiet glass primitives. Import `@squurl/ui/styles.css` once at the app root
 * (it brings the tokens). Recipes: docs/design/handoff/recipes.md.
 */
import type { ReactElement } from "react";

export { AboutPage, type AboutPageProps, SITE_URL } from "./components/AboutPage.tsx";
export {
  type ActivityChangeView,
  type ActivityFeedProps,
  ActivityPage,
  type ActivityPageProps,
  type ActivitySessionView,
  type ActivityUndo,
  RecentActivity,
  sessionWhen,
} from "./components/ActivityFeed.tsx";
export { AgentCapsule, type AgentCapsuleProps } from "./components/AgentCapsule.tsx";
export { AgentMark } from "./components/AgentMark.tsx";
export {
  type AgentAppView,
  type AgentRequestView,
  type AgentsNotice,
  AgentsPage,
  type AgentsPageProps,
} from "./components/AgentsPage.tsx";
export { changeWords, pointerOnUndo } from "./components/activityWords.ts";
export { BrandMark } from "./components/BrandMark.tsx";
export {
  BrowserPage,
  type BrowserPageProps,
  type BrowserView,
  browserLine,
} from "./components/BrowserPage.tsx";
export {
  Button,
  type ButtonProps,
  type ButtonSize,
  type ButtonVariant,
  IconButton,
  type IconButtonProps,
  type LinkButtonProps,
} from "./components/Button.tsx";
export {
  type CaptureFolderView,
  CapturePage,
  type CapturePageProps,
  type CapturePhoneView,
} from "./components/CapturePage.tsx";
export { Card, CardMedia, type CardMediaProps, type CardProps } from "./components/Card.tsx";
export {
  CommandPalette,
  type CommandPaletteProps,
  type PaletteGroup,
  PaletteHint,
  type PaletteOption,
  PaletteThumb,
  PaletteTile,
  splitMatch,
} from "./components/CommandPalette.tsx";
export {
  COPIED_MS,
  type ConnectApp,
  ConnectAppPanel,
  type ConnectAppPanelProps,
  type SetupTextView,
} from "./components/ConnectAppPanel.tsx";
export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  SheetContent,
  SheetSection,
} from "./components/Dialog.tsx";
export {
  GeneralPage,
  type GeneralPageProps,
  type UpdateActionView,
  type UpdateRowView,
  type UpdatesGroupView,
} from "./components/GeneralPage.tsx";
export {
  Glass,
  type GlassMaterial,
  type GlassProps,
  type GlassShape,
} from "./components/Glass.tsx";
export { Kbd, KeyCombo } from "./components/Kbd.tsx";
export {
  LicensesPage,
  type LicensesPageProps,
  type LicenseView,
} from "./components/LicensesPage.tsx";
export {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuSubmenu,
  type MenuSubmenuProps,
  MenuTrigger,
} from "./components/Menu.tsx";
export { type ModeItem, ModeSwitcher } from "./components/ModeSwitcher.tsx";
export {
  PAIRING_ARM_MS,
  PAIRING_UNKNOWN_FILE,
  type PairingLevel,
  PairingPanel,
  type PairingPanelProps,
} from "./components/PairingPanel.tsx";
export { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "./components/Popover.tsx";
export { displayPath, libraryPath, middleTruncatePath } from "./components/path.ts";
export { useRenameField } from "./components/renameField.ts";
export { SearchField, type SearchFieldProps } from "./components/SearchField.tsx";
export { SegmentedControl, type SegmentOption } from "./components/SegmentedControl.tsx";
export {
  type SettingsPage,
  SettingsSurface,
  type SettingsSurfaceProps,
} from "./components/Settings.tsx";
export { Swatch, SwatchButton } from "./components/Swatch.tsx";
export { Switch } from "./components/Switch.tsx";
export { Tag } from "./components/Tag.tsx";
export {
  type TagRowView,
  type TagsOrder,
  TagsPage,
  type TagsPageProps,
} from "./components/TagsPage.tsx";
export { createToastManager, FRONT_TOAST, ToastProvider, useToast } from "./components/Toast.tsx";
export { Tooltip, TooltipProvider } from "./components/Tooltip.tsx";
export {
  cleanUntrustedText,
  tileLetter,
  UNTRUSTED_NAME_MAX,
} from "./components/untrusted.ts";
export { cx, Icon } from "./components/util.tsx";
export {
  type ReleaseNotesView,
  WhatsNewPage,
  type WhatsNewPageProps,
} from "./components/WhatsNewPage.tsx";
export { lastUsed, shortDate, timeOfDay } from "./components/when.ts";
export {
  RailHeader,
  RailLink,
  RailMosaic,
  RailNav,
  RailSection,
  SidebarRail,
} from "./compositions/SidebarRail.tsx";
export { Divider, Toolbar, ToolbarActions } from "./compositions/Toolbar.tsx";

/** Keyboard focus ring class for custom controls (recipes §11). */
export const focusRing = "sq-focus-ring";

/** @deprecated The pre-handoff placeholder; kept until the app lane stops importing it. */
export function UiPlaceholder({ label }: { label: string }): ReactElement {
  return <span>{label}</span>;
}
export {
  closeMenus,
  MODAL_SELECTOR,
  type ModalLevel,
  modalOpen,
  PopupLayer,
  useCloseOnModal,
  usePopupLayerClass,
  usePopupRoot,
} from "./modal.ts";
