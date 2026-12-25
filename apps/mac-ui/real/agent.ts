// An agent app as Squurl meets one: a program that starts `squurl mcp` and talks to it over standard
// input and output, one JSON message to a line. It finds the service by `SQUURL_SOCKET` alone.
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createInterface } from "node:readline";

interface Message {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
}

export class Agent {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly answers = new Map<number, (message: Message) => void>();
  private readonly ended: Promise<void>;
  private last = 0;

  constructor(squurl: string, label: string, env: NodeJS.ProcessEnv) {
    this.child = spawn(squurl, ["mcp", "--client", label], { env });
    this.child.stderr.resume();
    this.ended = new Promise((done) => this.child.once("exit", () => done()));
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      const message = JSON.parse(line) as Message;
      if (message.id !== undefined) this.answers.get(message.id)?.(message);
    });
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  private write(message: object): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  private async ask(method: string, params: object): Promise<Record<string, unknown>> {
    const id = ++this.last;
    const message = await new Promise<Message>((answer, fail) => {
      this.answers.set(id, answer);
      void this.ended.then(() => fail(new Error(`squurl mcp ended before it answered ${method}`)));
      this.write({ id, method, params });
    });
    if (!message.result) throw new Error(`${method}: ${message.error?.message}`);
    return message.result;
  }

  async greet(name: string): Promise<void> {
    await this.ask("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name, version: "1" },
    });
    this.write({ method: "notifications/initialized" });
  }

  /** What a tool answered, as data. */
  async use(tool: string, args: object = {}): Promise<{ refused: boolean; said: unknown }> {
    const { isError, structuredContent } = await this.ask("tools/call", {
      name: tool,
      arguments: args,
    });
    return { refused: isError === true, said: structuredContent };
  }

  /** The agent app quits. */
  async close(): Promise<void> {
    this.child.stdin.end();
    const late = setTimeout(() => this.child.kill("SIGKILL"), 5000);
    await this.ended;
    clearTimeout(late);
  }
}
