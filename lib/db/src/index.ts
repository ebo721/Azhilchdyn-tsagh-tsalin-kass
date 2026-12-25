import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import * as schema from "./schema";

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let firstConnectMs: number | null = null;
let firstConnectMeasured = false;
const rawConnect = pool.connect.bind(pool);
pool.connect = ((
  callback?: (
    err: Error | undefined,
    client: PoolClient | undefined,
    done: (release?: unknown) => void,
  ) => void,
) => {
  if (firstConnectMeasured) {
    return callback ? rawConnect(callback) : rawConnect();
  }
  firstConnectMeasured = true;
  const startedAt = Date.now();
  if (typeof callback === "function") {
    return rawConnect((err, client, done) => {
      firstConnectMs = Date.now() - startedAt;
      callback(err, client, done);
    });
  }
  return rawConnect().then(
    (client) => {
      firstConnectMs = Date.now() - startedAt;
      return client;
    },
    (err) => {
      firstConnectMs = Date.now() - startedAt;
      throw err;
    },
  );
}) as typeof pool.connect;

export function getFirstConnectMs(): number | null {
  return firstConnectMs;
}

export const db = drizzle(pool, { schema });

export * from "./schema";
