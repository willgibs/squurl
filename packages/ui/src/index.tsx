import type { ReactElement } from "react";

export function UiPlaceholder({ label }: { label: string }): ReactElement {
  return <span>{label}</span>;
}
