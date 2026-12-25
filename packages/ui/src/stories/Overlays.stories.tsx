import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Check, Copy, Ellipsis, FolderPlus, Palette, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, IconButton } from "../components/Button.tsx";
import { Dialog, DialogClose, DialogContent } from "../components/Dialog.tsx";
import { Glass } from "../components/Glass.tsx";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../components/Menu.tsx";
import { MenuGroup, MenuGroupLabel, MenuSeparator, MenuSubmenu } from "../components/MenuParts.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../components/Popover.tsx";
import { SwatchButton } from "../components/Swatch.tsx";
import { ToastProvider, useToast } from "../components/Toast.tsx";
import { Tooltip } from "../components/Tooltip.tsx";
import { Icon } from "../components/util.tsx";
import { Stage, type Tone } from "./art.tsx";

export default { title: "UI/Overlays", parameters: { layout: "fullscreen" } } satisfies Meta;
type Story = StoryObj;

const colors = [
  ["Vermilion", "#E4422B"],
  ["Saffron", "#F2C230"],
  ["Moss", "#2F6F6A"],
  ["Ultramarine", "#2440C8"],
  ["Rose", "#F29BB8"],
  ["Ink", "#141414"],
  ["Paper", "#FFFFFF"],
] as const;

function ColorPopover({ tone, open, fields }: { tone: Tone; open?: boolean; fields?: boolean }) {
  const [chosen, setChosen] = useState("Saffron");
  return (
    <Stage tone={tone} align="start" fields={fields}>
      <Popover {...(open ? { defaultOpen: true } : {})}>
        <Glass style={{ padding: 4 }}>
          <PopoverTrigger
            render={
              <IconButton label="Search by color">
                <Icon icon={Palette} />
              </IconButton>
            }
          />
        </Glass>
        <PopoverContent title="Color" align="center">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {colors.map(([name, c]) => (
              <SwatchButton
                key={name}
                name={name}
                color={c}
                pressed={chosen === name}
                onPressedChange={(p) => setChosen(p ? name : "")}
              />
            ))}
          </div>
          <div
            style={{ margin: 0, font: "var(--sq-type-label)", color: "var(--sq-text-secondary)" }}
          >
            Recent
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <Button variant="neutral" size="sm">
              teal posters
            </Button>
            <Button variant="neutral" size="sm">
              warm type
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </Stage>
  );
}

/** Search by colour (§8): the 97% overlay holding text, over pale artwork. */
export const PopoverOverPale: Story = { render: () => <ColorPopover tone="pale" open /> };
export const PopoverOverDark: Story = { render: () => <ColorPopover tone="dark" open /> };
/** Closed, for the keyboard tests. */
/** Over saturated red, blue and yellow: the surface reads as solid, each a faint tint at most. */
export const PopoverOverFields: Story = { render: () => <ColorPopover tone="pale" open fields /> };
export const PopoverClosed: Story = { render: () => <ColorPopover tone="pale" /> };

function ItemMenu({ tone, open, fields }: { tone: Tone; open?: boolean; fields?: boolean }) {
  return (
    <Stage tone={tone} align="start" fields={fields}>
      <Menu {...(open ? { defaultOpen: true } : {})}>
        <Glass style={{ padding: 4 }}>
          <MenuTrigger
            render={
              <IconButton label="More">
                <Icon icon={Ellipsis} />
              </IconButton>
            }
          />
        </Glass>
        <MenuContent align="center">
          <MenuItem icon={<Icon icon={FolderPlus} />} shortcut="⌘⇧C">
            Add to Collection
          </MenuItem>
          <MenuItem icon={<Icon icon={Copy} />} shortcut="⌘D">
            Duplicate
          </MenuItem>
          <MenuItem disabled>Export original</MenuItem>
          <MenuItem icon={<Icon icon={FolderPlus} />}>
            Move to “Mid-century Swiss posters, type specimens and everything in between”
          </MenuItem>
          <MenuSeparator />
          <MenuGroup>
            <MenuGroupLabel>Danger</MenuGroupLabel>
            <MenuItem icon={<Icon icon={Trash2} />} shortcut="⌘⌫">
              Move to Trash
            </MenuItem>
          </MenuGroup>
        </MenuContent>
      </Menu>
    </Stage>
  );
}

export const MenuOverPale: Story = { render: () => <ItemMenu tone="pale" open /> };
export const MenuOverDark: Story = { render: () => <ItemMenu tone="dark" open /> };
/** Over saturated red, blue and yellow: the surface reads as solid, each a faint tint at most. */
export const MenuOverFields: Story = { render: () => <ItemMenu tone="pale" open fields /> };
export const MenuClosed: Story = { render: () => <ItemMenu tone="pale" /> };

/** A row that opens a second menu, open, with a checked row and a dimmed one. */
function SubmenuStage({ tone, closed = false }: { tone: Tone; closed?: boolean }) {
  const tick = (on: boolean) => (
    <span className="sq-menu-check" aria-hidden="true">
      {on ? <Icon icon={Check} size={14} /> : null}
    </span>
  );
  return (
    <Stage tone={tone}>
      <Menu defaultOpen>
        <MenuTrigger
          render={
            <IconButton label="More">
              <Icon icon={Ellipsis} />
            </IconButton>
          }
        />
        <MenuContent align="center">
          <MenuItem>Open</MenuItem>
          <MenuSeparator />
          <MenuSubmenu label="Add to Collection" defaultOpen={!closed}>
            <MenuItem icon={tick(false)}>Typography</MenuItem>
            <MenuItem icon={tick(true)} checked>
              Posters
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={tick(false)}>New Collection…</MenuItem>
          </MenuSubmenu>
          <MenuSubmenu label="Move Into" disabled>
            <MenuItem>Top Level</MenuItem>
          </MenuSubmenu>
        </MenuContent>
      </Menu>
    </Stage>
  );
}

export const SubmenuOverPale: Story = { render: () => <SubmenuStage tone="pale" /> };
/** The first menu open and its submenu closed, for the tests of each way in. */
export const SubmenuClosed: Story = {
  tags: ["no-snap"],
  render: () => <SubmenuStage tone="pale" closed />,
};

function Tip({ tone, open }: { tone: Tone; open?: boolean }) {
  return (
    <Stage tone={tone}>
      <Glass style={{ padding: 4 }}>
        <Tooltip content="Search by color" keys={["⌘", "⇧", "C"]} {...(open ? { open } : {})}>
          <IconButton label="Search by color">
            <Icon icon={Palette} />
          </IconButton>
        </Tooltip>
      </Glass>
    </Stage>
  );
}

export const TooltipOverPale: Story = { render: () => <Tip tone="pale" open /> };
export const TooltipOverDark: Story = { render: () => <Tip tone="dark" open /> };
export const TooltipClosed: Story = { render: () => <Tip tone="pale" /> };

/** Two neighbours: once one tooltip has shown, the next opens without the delay. */
export const TooltipNeighbors: Story = {
  tags: ["no-snap"],
  render: () => (
    <Stage tone="pale">
      <Glass style={{ padding: 4, display: "flex", gap: 2 }}>
        <Tooltip content="Search by color">
          <IconButton label="Search by color">
            <Icon icon={Palette} />
          </IconButton>
        </Tooltip>
        <Tooltip content="Duplicate">
          <IconButton label="Duplicate">
            <Icon icon={Copy} />
          </IconButton>
        </Tooltip>
      </Glass>
    </Stage>
  ),
};

function TrashDialog({ tone, open, fields }: { tone: Tone; open?: boolean; fields?: boolean }) {
  return (
    <Stage tone={tone} fields={fields}>
      <Dialog {...(open ? { defaultOpen: true } : {})}>
        <BaseDialog.Trigger render={<Button variant="glass">Empty Trash…</Button>} />
        <DialogContent
          title="Empty the Trash?"
          description="12 items will be deleted for good. This cannot be undone."
          actions={
            <>
              <DialogClose render={<Button variant="neutral">Cancel</Button>} />
              <DialogClose render={<Button variant="ink">Empty Trash</Button>} />
            </>
          }
        />
      </Dialog>
    </Stage>
  );
}

/** The overlay recipe over the scrim (recipes §14). */
export const DialogOverPale: Story = { render: () => <TrashDialog tone="pale" open /> };
export const DialogOverDark: Story = { render: () => <TrashDialog tone="dark" open /> };
/** Over saturated red, blue and yellow: the surface reads as solid, each a faint tint at most. */
export const DialogOverFields: Story = { render: () => <TrashDialog tone="pale" open fields /> };
export const DialogClosed: Story = { render: () => <TrashDialog tone="pale" /> };

function ToastDemo({ auto }: { auto: boolean }) {
  const toast = useToast();
  const once = useRef(false);
  const show = () =>
    toast.add({
      title: "Moved 3 items to Trash",
      actionProps: { children: "Undo", onClick: () => {} },
    });
  useEffect(() => {
    if (auto && !once.current) {
      once.current = true;
      show();
    }
  });
  return (
    <Button variant="glass" onClick={show}>
      Move to Trash
    </Button>
  );
}

/** Toasts whose Undo closes them, as the app's do. What it says is how many were undone. */
function ToastsUndone() {
  const toast = useToast();
  const [undone, setUndone] = useState(0);
  const add = () => {
    const id = toast.add({
      title: "Moved 3 items to Trash",
      actionProps: {
        children: "Undo",
        onClick: () => {
          toast.close(id);
          setUndone((n) => n + 1);
        },
      },
    });
  };
  return (
    <>
      <Button variant="glass" onClick={add}>
        Move to Trash
      </Button>
      <output>{undone} undone</output>
    </>
  );
}

function Toasts({
  tone,
  auto,
  aboveSelectionBar = false,
}: {
  tone: Tone;
  auto: boolean;
  aboveSelectionBar?: boolean;
}) {
  return (
    <ToastProvider timeout={0} aboveSelectionBar={aboveSelectionBar}>
      <Stage tone={tone}>
        <ToastDemo auto={auto} />
      </Stage>
    </ToastProvider>
  );
}

/** A glass capsule that rises like the selection bar (recipes §14). */
export const ToastOverPale: Story = { render: () => <Toasts tone="pale" auto /> };
export const ToastOverDark: Story = { render: () => <Toasts tone="dark" auto /> };
export const ToastIdle: Story = { render: () => <Toasts tone="pale" auto={false} /> };
/** One toast after another in the same place, each with its Undo. */
export const ToastAfterToast: Story = {
  tags: ["no-snap"],
  render: () => (
    <ToastProvider timeout={0}>
      <Stage tone="pale">
        <ToastsUndone />
      </Stage>
    </ToastProvider>
  ),
};
/** With the selection bar open the toast sits 8 px above it. */
export const ToastAboveSelectionBar: Story = {
  tags: ["no-snap"],
  render: () => <Toasts tone="pale" auto aboveSelectionBar />,
};

/**
 * A toast raised while a dialog is open stays on top of the scrim and the dialog. As in the app,
 * the toast region mounts first (at the root) and the dialog opens later.
 */
function DialogThenToast() {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(true), []);
  return (
    <Stage tone="pale">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Empty the Trash?" description="12 items will be deleted for good." />
      </Dialog>
      {open ? <ToastDemo auto /> : null}
    </Stage>
  );
}

export const ToastOverDialog: Story = {
  tags: ["no-snap"],
  render: () => (
    <ToastProvider timeout={0}>
      <DialogThenToast />
    </ToastProvider>
  ),
};
