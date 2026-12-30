/**
 * @squurl/ui: the Quiet glass primitives. Import `@squurl/ui/styles.css` once at the app root
 * (it brings the tokens). Recipes: docs/design/components.md.
 */

export { watchBars } from "./bars.ts";
export { AboutPage, EXTENSION_URL, SITE_URL } from "./components/AboutPage.tsx";
export { ActivityPage, type ActivityUndo, RecentActivity } from "./components/ActivityFeed.tsx";
export { AgentCapsule } from "./components/AgentCapsule.tsx";
export { AgentMark } from "./components/AgentMark.tsx";
export {
  type AgentAppView,
  type AgentRequestView,
  type AgentsNotice,
  AgentsPage,
  type AgentsPageProps,
} from "./components/AgentsPage.tsx";
export type { AnyAppRowProps } from "./components/AnyAppRow.tsx";
export { AppTile } from "./components/AppTile.tsx";
export { changeWords, pointerOnUndo } from "./components/activityWords.ts";
export { BrandMark } from "./components/BrandMark.tsx";
export { BrowserPage } from "./components/BrowserPage.tsx";
export { Button, IconButton } from "./components/Button.tsx";
export { CapturePage, type CapturePhoneView } from "./components/CapturePage.tsx";
export {
  CommandPalette,
  type PaletteGroup,
  PaletteHint,
  type PaletteOption,
  PaletteThumb,
  PaletteTile,
} from "./components/CommandPalette.tsx";
export type { ConnectApp } from "./components/ConnectAppPanel.tsx";
export { Dialog, DialogClose, DialogContent } from "./components/Dialog.tsx";
export {
  type EarlierLibraryView,
  GeneralPage,
  type UpdateRowView,
  type UpdatesGroupView,
} from "./components/GeneralPage.tsx";
export { Glass } from "./components/Glass.tsx";
export { once, onlyFirstPress, swallowHeldReturn } from "./components/heldReturn.ts";
export { Kbd } from "./components/Kbd.tsx";
export { LicensesPage, type LicenseView } from "./components/LicensesPage.tsx";
export {
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
} from "./components/Menu.tsx";
export {
  MenuGroup,
  MenuGroupLabel,
  MenuSeparator,
  MenuSubmenu,
} from "./components/MenuParts.tsx";
export { MenuRows } from "./components/MenuRows.tsx";
export { ModeSwitcher } from "./components/ModeSwitcher.tsx";
export { PairingPanel } from "./components/PairingPanel.tsx";
export { PictureMark } from "./components/PictureMark.tsx";
export { Popover, PopoverContent, PopoverTrigger } from "./components/Popover.tsx";
export { useRenameField } from "./components/renameField.ts";
export { SearchField } from "./components/SearchField.tsx";
export { SegmentedControl } from "./components/SegmentedControl.tsx";
export { type SettingsPage, SettingsSurface } from "./components/Settings.tsx";
export { SwatchButton } from "./components/Swatch.tsx";
export { Switch } from "./components/Switch.tsx";
export { Tag } from "./components/Tag.tsx";
export { type TagsOrder, TagsPage } from "./components/TagsPage.tsx";
export {
  createToastManager,
  type ToastAlso,
  ToastProvider,
  useToast,
} from "./components/Toast.tsx";
export { Tooltip, TooltipProvider } from "./components/Tooltip.tsx";
export { keepToastsClear } from "./components/toastRoom.ts";
export { cleanUntrustedText, tileLetter } from "./components/untrusted.ts";
export { Icon } from "./components/util.tsx";
export { type ReleaseNotesView, WhatsNewPage } from "./components/WhatsNewPage.tsx";
export { dayAndTime, lastUsed, timeOfDay } from "./components/when.ts";
export {
  RailButton,
  RailHeader,
  RailLink,
  type RailMenuAnchor,
  RailNaming,
  RailNav,
  RailSection,
  SidebarRail,
} from "./compositions/SidebarRail.tsx";
export { Divider, Toolbar, ToolbarActions } from "./compositions/Toolbar.tsx";
export { useFades } from "./fades.ts";
export { type LazyPart, lazyPart, usePart } from "./lazy.ts";
export { closeMenus, modalOpen, modalOver, topModal } from "./modal.ts";
export { popupPart } from "./popupPart.tsx";
export { PopupLayer } from "./popupRoot.ts";
export { onResize } from "./resize.ts";
