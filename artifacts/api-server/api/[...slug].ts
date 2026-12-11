import type { VercelRequest, VercelResponse } from "@vercel/node";
import app from "../src/app.js";
import { bootstrapCanonicalUsers } from "../src/routes/auth.js";

// Runs once per cold start; resets on failure so a transient DB outage does not poison the warm instance.
let ready: Promise<void> | null = null;

function ensureReady(): Promise<void> {
  if (!ready) {
    ready = bootstrapCanonicalUsers().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  await ensureReady();
  // Express apps are plain (req, res) => void handlers, so we can hand Vercel's
  // request/response straight to it. The catch-all filename ([...slug].ts under
  // /api) makes Vercel route every /api/* path to this one function, matching
  // the app's internal `app.use("/api", router)` mount point.
  return app(req as never, res as never);
}
