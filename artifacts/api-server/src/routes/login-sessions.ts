import { Router, type IRouter } from "express";
import { and, count, desc, eq, gt, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { db, loginSessionsTable as sessions, usersTable } from "@workspace/db";
import { ListLoginSessionsQueryParams, ListLoginSessionsResponse } from "@workspace/api-zod";
import { getStaffSession } from "../lib/hr-session.js";
import { createConnectionProof } from "../lib/login-connection.js";

const router: IRouter = Router();
router.get("/auth/connection-proof", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ proof: createConnectionProof(req) });
});
router.get("/users/login-sessions", async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const actor = await getStaffSession(req);
  if (!actor) { res.status(401).json({ error: "Нэвтрэх шаардлагатай" }); return; }
  if ((actor.role !== "admin" && !actor.menuPaths?.includes("/users")) || (actor.menuPaths !== null && !actor.menuPaths.includes("/users"))) {
    res.status(403).json({ error: "Энэ хэрэглэгчид нэвтрэлтийн хяналтыг нээгээгүй байна" }); return;
  }
  const parsed = ListLoginSessionsQueryParams.safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ error: "Шүүлтүүр буруу байна" }); return; }
  const { page = 1, role, status, username } = parsed.data;
  if (page > 1_000_000) { res.status(400).json({ error: "Хуудас буруу байна" }); return; }
  const now = new Date();
  const valid = and(isNull(sessions.endedAt), gt(sessions.expiresAt, now), eq(sessions.tokenVersion, usersTable.tokenVersion));
  const conditions: SQL[] = [];
  if (role) conditions.push(eq(sessions.role, role));
  if (username?.trim()) conditions.push(sql`position(lower(${username.trim()}) in lower(${sessions.username})) > 0`);
  if (status === "active") conditions.push(valid!);
  if (status === "ended") conditions.push(or(
    sql`${sessions.endedAt} IS NOT NULL`, lte(sessions.expiresAt, now),
    isNull(usersTable.id), ne(sessions.tokenVersion, usersTable.tokenVersion),
  )!);
  const where = and(...conditions);
  const result = await db.transaction(async tx => {
    await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`);
    const [{ total }] = await tx.select({ total: count() }).from(sessions)
      .leftJoin(usersTable, eq(sessions.userId, usersTable.id)).where(where);
    const rows = await tx.select({ record: sessions, currentVersion: usersTable.tokenVersion })
      .from(sessions).leftJoin(usersTable, eq(sessions.userId, usersTable.id))
      .where(where).orderBy(desc(sessions.loggedInAt), desc(sessions.id)).limit(25).offset((page - 1) * 25);
    return { total, rows };
  });
  res.json(ListLoginSessionsResponse.parse({
    items: result.rows.map(({ record, currentVersion }) => ({
      id: record.id, username: record.username, role: record.role,
      ip: record.ip, device: record.device, browser: record.browser, country: record.country, city: record.city,
      loggedInAt: record.loggedInAt.toISOString(), lastSeenAt: record.lastSeenAt.toISOString(),
      expiresAt: record.expiresAt.toISOString(), endedAt: record.endedAt?.toISOString() ?? null,
      status: record.endedAt ? "logged_out" : record.expiresAt <= now ? "expired"
        : currentVersion === null || currentVersion !== record.tokenVersion ? "revoked" : "active",
    })),
    total: result.total, page, pageSize: 25, serverTime: now.toISOString(),
  }));
});
export default router;
