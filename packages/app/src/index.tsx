import type { CoreClient } from "@squurl/core-client";
import { UiPlaceholder } from "@squurl/ui";
import type { ReactElement } from "react";

/** The host passes in a CoreClient; the app never imports a transport. */
export function App({ client }: { client: CoreClient }): ReactElement {
  return (
    <main data-has-client={client !== undefined}>
      <h1>
        <UiPlaceholder label="squurl" />
      </h1>
      <p>Placeholder interface. The real one lands with the ui lane.</p>
    </main>
  );
}
