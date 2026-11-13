import { type ReactElement, type ReactNode, useId, useState } from "react";

/** Example component for the interaction and motion pipelines: a keyboard-operable disclosure. */
export function Disclosure({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section
      style={{
        width: 280,
        border: "1px solid var(--sq-line)",
        borderRadius: 8,
        overflow: "hidden",
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        style={{
          all: "unset",
          boxSizing: "border-box",
          display: "block",
          width: "100%",
          padding: "8px 12px",
          cursor: "pointer",
        }}
      >
        {title}
      </button>
      <div
        id={id}
        hidden={!open}
        style={{
          padding: "8px 12px",
          color: "var(--sq-muted)",
          borderTop: "1px solid var(--sq-line)",
          animation: open ? "sq-reveal var(--sq-dur) cubic-bezier(0.2, 0, 0, 1)" : undefined,
        }}
      >
        {children}
      </div>
      <style>{`@keyframes sq-reveal { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }`}</style>
    </section>
  );
}
