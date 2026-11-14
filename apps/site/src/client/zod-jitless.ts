// The demo's CSP forbids eval. Zod probes `new Function` before its first object parse, and a
// strict CSP reports that probe as a violation even though Zod catches it. Jitless mode skips the
// probe. Import this first, in the page and in the worker.
import { config } from "zod";

config({ jitless: true });
