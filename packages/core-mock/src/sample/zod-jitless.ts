// The Mac app's and the demo's CSP forbid eval. Zod probes `new Function` before its first object
// parse, and a strict CSP reports that probe as a violation even though Zod catches it (the mock
// core parses every request). Jitless mode skips the probe. The worker imports this first; the
// pages themselves parse nothing with Zod.
import { config } from "zod";

config({ jitless: true });
