import { z } from "zod";

// Skip Zod v4's `new Function` JIT probe so strict `script-src 'self'` CSP
// reports zero `securitypolicyviolation` events.
z.config({ jitless: true });
