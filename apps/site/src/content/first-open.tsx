// Round 18's three first-open steps (R18-2), drawn in the page's own markup: schematic windows of
// grey bars and empty placeholders, each labeled as the system's, with only "Open Anyway" written.
// Never an imitation of macOS's windows. Positions are SVG attributes (the CSP forbids style
// attributes); colors are classes in site.css.
import type { ReactElement } from "react";

const bar = (x: number, y: number, width: number) => (
  <rect x={x} y={y} width={width} height={9} rx={4.5} className="fo-g" />
);

function Pill({ x, y, width, ring = false, words }: PillProps): ReactElement {
  return (
    <>
      <rect x={x} y={y} width={width} height={26} rx={13} className="fo-pill" />
      {ring ? (
        <rect x={x - 1} y={y - 1} width={width + 2} height={28} rx={14} className="fo-ring" />
      ) : null}
      {words ? (
        <text x={x + width / 2} y={y + 13.5} className="fo-words">
          {words}
        </text>
      ) : null}
    </>
  );
}

interface PillProps {
  x: number;
  y: number;
  width: number;
  ring?: boolean;
  words?: string;
}

const SIDEBAR = [0, 1, 2, 3, 4, 5, 6, 7];

/** The window bodies, below a 28 px title bar: the alert, Privacy & Security, the confirmation. */
const BODIES: Record<1 | 2 | 3, { width: number; height: number; body: ReactElement }> = {
  1: {
    width: 260,
    height: 222,
    body: (
      <>
        <rect x={108} y={18} width={44} height={44} rx={10} className="fo-icon" />
        {bar(20, 74, 180)}
        {bar(20, 90, 220)}
        {bar(20, 106, 160)}
        {bar(80, 126, 100)}
        <Pill x={30} y={148} width={200} ring />
        <Pill x={30} y={180} width={200} />
      </>
    ),
  },
  2: {
    width: 340,
    height: 222,
    body: (
      <>
        <rect x={0} y={0} width={100} height={222} className="fo-side" />
        <rect x={8} y={98} width={84} height={16} rx={5} className="fo-sel" />
        {SIDEBAR.map((i) => (
          <rect
            key={i}
            x={14}
            y={13.5 + i * 22}
            width={60 + ((i * 13) % 30)}
            height={9}
            rx={4.5}
            className="fo-g"
          />
        ))}
        {bar(114, 14, 120)}
        {bar(114, 30, 180)}
        {bar(114, 46, 150)}
        {bar(114, 62, 170)}
        <rect x={114} y={89} width={212} height={100} rx={8} className="fo-card" />
        {bar(124, 99, 150)}
        {bar(124, 115, 120)}
        {bar(124, 133, 130)}
        <Pill x={124} y={153} width={88} ring words="Open Anyway" />
      </>
    ),
  },
  3: {
    width: 260,
    height: 182,
    body: (
      <>
        <circle cx={130} cy={36} r={17} className="fo-circle" />
        {bar(20, 66, 180)}
        {bar(20, 82, 140)}
        {bar(80, 100, 100)}
        <Pill x={40} y={124} width={84} />
        <Pill x={132} y={124} width={88} ring words="Open Anyway" />
      </>
    ),
  },
};

export const STEPS = [
  {
    title: "Open Squurl from Applications",
    words:
      "macOS says it cannot check Squurl, because Squurl is free and not registered with Apple. Close the message. Do not move Squurl to the Trash.",
    label: "macOS’s own message (schematic)",
  },
  {
    title: "Allow it in System Settings",
    words:
      "Open System Settings, then Privacy & Security. Scroll down to Security and click Open Anyway beside the line about Squurl. The button is there for about an hour after step 1.",
    label: "System Settings › Privacy & Security (schematic)",
  },
  {
    title: "Confirm, and you are in",
    words:
      "macOS asks once more. Choose Open Anyway, then use Touch ID or your password. Squurl opens, and macOS will not ask again.",
    label: "Touch ID or password (schematic)",
  },
] as const;

function StepPicture({ n }: { n: 1 | 2 | 3 }): ReactElement {
  const { width, height, body } = BODIES[n];
  const label = STEPS[n - 1]?.label;
  return (
    <div className="fo-pic" role="img" aria-label={label}>
      <div className={`fo-win fo-w${n}`}>
        <div className="fo-bar">
          <i />
          <i />
          <i />
        </div>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
          {body}
        </svg>
      </div>
      <span className={`fo-label fo-l${n}`}>{label}</span>
    </div>
  );
}

/** The three steps, side by side (one column on a phone): what "Save these steps" pictures. */
export function FirstOpenSteps(): ReactElement {
  return (
    <ol className="fo-steps">
      {STEPS.map((step, i) => {
        const n = (i + 1) as 1 | 2 | 3;
        return (
          <li key={step.title} className="fo-step">
            <StepPicture n={n} />
            <div className="fo-text">
              <span className="fo-n" aria-hidden="true">
                {n}
              </span>
              <div>
                <h3 className="doc-h3">{step.title}</h3>
                <p className="fo-say">{step.words}</p>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
