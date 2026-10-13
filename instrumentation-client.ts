import { config as zodConfig } from "zod/v4/core";

// Zod compiles a faster parser with `new Function`, after first probing whether that is allowed. This site's
// CSP forbids eval on purpose, so the probe was reported as a violation on every page load (and showed up
// in the browser's Issues panel). Skipping the probe changes no result, only how the parser is built.
zodConfig({ jitless: true });
