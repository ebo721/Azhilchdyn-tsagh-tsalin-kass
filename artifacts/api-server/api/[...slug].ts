import type { VercelRequest, VercelResponse } from "@vercel/node";
import { getFirstConnectMs } from "@workspace/db";
import app from "../src/app.js";
import { bootstrapCanonicalUsers } from "../src/routes/auth.js";

// Runs once per cold start; resets on failure so a transient DB outage does not poison the warm instance.
let ready: Promise<void> | null = null;
let coldStartLogged = false;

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
  const isColdStart = !coldStartLogged;
  if (isColdStart) coldStartLogged = true;
  const reqStart = Date.now();
  // Approximates runtime boot + module load, which happens before the handler.
  const processUptimeMs = Math.round(process.uptime() * 1000);
  const bootstrapStart = Date.now();
  await ensureReady();
  const bootstrapMs = Date.now() - bootstrapStart;
  if (isColdStart) {
    res.once("finish", () => {
      console.log(JSON.stringify({
        phase: "coldstart",
        bootstrapMs,
        firstQueryMs: getFirstConnectMs(),
        totalMs: Date.now() - reqStart,
        processUptimeMs,
      }));
    });
  }
  // Express apps are plain (req, res) => void handlers, so we can hand Vercel's
  // request/response straight to it. The catch-all filename ([...slug].ts under
  // /api) makes Vercel route every /api/* path to this one function, matching
  // the app's internal `app.use("/api", router)` mount point.
  return app(req as never, res as never);
}
