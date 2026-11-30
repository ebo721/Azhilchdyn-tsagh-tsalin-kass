import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { trustedVercelClientIp } from "./office-attendance-security.js";

type Connection = { ip: string | null; country: string | null; city: string | null };
const empty: Connection = { ip: null, country: null, city: null };
function mac(payload: string) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required");
  return createHmac("sha256", secret).update(`connection-proof:${payload}`).digest("base64url");
}
function header(req: Request, name: string, max: number) {
  const raw = req.headers[name];
  if (typeof raw !== "string" || raw.length > max * 3) return null;
  try {
    const value = decodeURIComponent(raw).trim();
    return value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value) ? value : null;
  } catch { return null; }
}
export function createConnectionProof(req: Request, now = Date.now()) {
  const ip = trustedVercelClientIp(req.headers);
  if (!ip) return null;
  const country = header(req, "x-vercel-ip-country", 2);
  const data = {
    ip,
    country: country && /^[A-Z]{2}$/.test(country) ? country : null,
    city: header(req, "x-vercel-ip-city", 120),
    ua: createHmac("sha256", mac("ua")).update(req.get("user-agent") ?? "").digest("base64url"),
    exp: now + 60_000,
  };
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${payload}.${mac(payload)}`;
}
export function readConnectionProof(proof: unknown, req: Request, now = Date.now()): Connection {
  if (typeof proof !== "string" || proof.length > 4096) return empty;
  const [payload, signature, extra] = proof.split(".");
  if (!payload || !signature || extra !== undefined) return empty;
  const actual = Buffer.from(signature);
  const expected = Buffer.from(mac(payload));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return empty;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    const ua = createHmac("sha256", mac("ua")).update(req.get("user-agent") ?? "").digest("base64url");
    if (typeof data.exp !== "number" || data.exp <= now || data.exp > now + 60_000 || data.ua !== ua) return empty;
    return { ip: data.ip, country: data.country, city: data.city };
  } catch { return empty; }
}
export function describeAgent(agent: string) {
  const ua = agent.slice(0, 1024);
  const browser = /Edg(?:e|A|iOS)?\//.test(ua) ? "Edge"
    : /OPR\/|Opera/.test(ua) ? "Opera"
    : /Firefox\/|FxiOS\//.test(ua) ? "Firefox"
    : /Chrome\/|CriOS\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari" : "Тодорхойгүй";
  const device = /iPad|Tablet/.test(ua) ? "Таблет"
    : /iPhone|Android.*Mobile/.test(ua) ? "Гар утас"
    : /Windows/.test(ua) ? "Windows компьютер"
    : /Macintosh/.test(ua) ? "Mac компьютер"
    : /Android/.test(ua) ? "Android төхөөрөмж"
    : /Linux/.test(ua) ? "Linux компьютер" : "Тодорхойгүй";
  return { browser, device };
}
