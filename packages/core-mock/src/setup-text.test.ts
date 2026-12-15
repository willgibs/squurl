// The setup text each agent app gets (docs/protocols/mcp.md, "Setting up an agent app"). The
// Swift service's `ClientsCommandTests.setupTextIsWhatEachAppAsksFor` pins the same four texts
// for the same path, character for character; conformance scenario 31 pins them on both cores
// for each core's own helper.
import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import { setupText } from "./service.ts";

/** A space, a double quote, a backslash and an apostrophe. */
const odd = String.raw`/Users/me/My "Apps" \ It's/Squurl.app/Contents/Helpers/squurl`;

test("each app gets the text its documentation asks for, JSON spread over lines", () => {
  expect(setupText("claude_desktop", odd)).toBe(String.raw`{
  "mcpServers": {
    "squurl": {
      "command": "/Users/me/My \"Apps\" \\ It's/Squurl.app/Contents/Helpers/squurl",
      "args": ["mcp", "--client", "claude-desktop"]
    }
  }
}`);
  expect(setupText("claude_code", odd)).toBe(
    String.raw`claude mcp add-json --scope user squurl '{"type":"stdio","command":"/Users/me/My \"Apps\" \\ It'\''s/Squurl.app/Contents/Helpers/squurl","args":["mcp","--client","claude-code"]}'`,
  );
  expect(setupText("cursor", odd)).toBe(String.raw`{
  "mcpServers": {
    "squurl": {
      "type": "stdio",
      "command": "/Users/me/My \"Apps\" \\ It's/Squurl.app/Contents/Helpers/squurl",
      "args": ["mcp", "--client", "cursor"]
    }
  }
}`);
  expect(setupText("vscode", odd)).toBe(String.raw`{
  "mcpServers": {
    "squurl": {
      "type": "stdio",
      "command": "/Users/me/My \"Apps\" \\ It's/Squurl.app/Contents/Helpers/squurl",
      "args": ["mcp", "--client", "vscode"],
      "tools": ["*"]
    }
  }
}`);
});

/** A `'` with a mark on it (U+0301): one character to Swift, still a `'` to a shell. */
const marked = "/Users/x/It'\u0301s $(printf PWNED) x'\u0301/squurl";

test("an apostrophe that carries a mark is escaped like any other", () => {
  // ClientsCommandTests.setupTextClosesAnApostropheThatCarriesAMark pins the same text.
  expect(setupText("claude_code", marked)).toBe(
    `claude mcp add-json --scope user squurl '{"type":"stdio","command":"/Users/x/It'\\''\u0301s $(printf PWNED) x'\\''\u0301/squurl","args":["mcp","--client","claude-code"]}'`,
  );
});

const paths = [
  odd,
  "/Applications/Squurl.app/Contents/Helpers/squurl",
  `/Users/x/My "Apps" $HOME \`id\` \\ it's\n\t\u0001\u007f\u2028é/Squurl.app/Contents/Helpers/squurl`,
  marked,
];

test("a settings file's text is valid JSON that names the helper exactly", () => {
  for (const helper of paths) {
    for (const [setup, client] of [
      ["claude_desktop", "claude-desktop"],
      ["cursor", "cursor"],
      ["vscode", "vscode"],
    ] as const) {
      const entry = JSON.parse(setupText(setup, helper)).mcpServers.squurl;
      expect(entry.command).toBe(helper);
      expect(entry.args).toEqual(["mcp", "--client", client]);
    }
  }
});

test("a shell reads Claude Code's command as the same six arguments, nothing expanded", () => {
  for (const helper of paths) {
    const text = setupText("claude_code", helper);
    expect(text).not.toContain("\n");
    // zsh is the Mac's login shell; the Linux CI runner has none, so there only sh is read.
    for (const shell of process.platform === "darwin" ? ["/bin/sh", "/bin/zsh"] : ["/bin/sh"]) {
      // `claude` stands in as a function that prints each argument it gets, NUL-terminated.
      const out = execFileSync(shell, ["-c", `claude() { printf '%s\\0' "$@"; }; ${text}`], {
        encoding: "utf8",
        env: { HOME: "/nowhere", PATH: "/usr/bin:/bin" },
      });
      const args = out.split("\0").slice(0, -1);
      expect(args.slice(0, 5), shell).toEqual(["mcp", "add-json", "--scope", "user", "squurl"]);
      expect(args, shell).toHaveLength(6);
      expect(JSON.parse(args[5] ?? "")).toEqual({
        type: "stdio",
        command: helper,
        args: ["mcp", "--client", "claude-code"],
      });
    }
  }
});
