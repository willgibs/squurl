// The app's CSP forbids eval. Zod probes `new Function` before its first object parse, and a
// strict CSP reports that probe as a violation even though Zod catches it (the mock core in the
// worker parses every request). Jitless mode skips the probe. Import this first.
import { config } from "zod";

config({ jitless: true });
