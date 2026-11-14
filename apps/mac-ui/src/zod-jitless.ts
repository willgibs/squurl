// The app's CSP forbids eval. Zod probes `new Function` before its first object parse, and a
// strict CSP reports that probe as a violation even though Zod catches it (the mock core in the
// worker parses every request). Jitless mode skips the probe. Import this first, in the worker
// only: the page never parses with Zod, and importing it there would put Zod in the page bundle.
import { config } from "zod";

config({ jitless: true });
