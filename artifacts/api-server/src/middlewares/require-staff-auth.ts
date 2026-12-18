import type { RequestHandler } from "express";
import { eq } from "drizzle-orm";
import { db, deletionRequestsTable } from "@workspace/db";
import { getStaffSession, type StaffRole } from "../lib/hr-session.js";
import { bankDocumentLookupMenu, canEditMenuApi, canUseMenuApi } from "../lib/staff-menu-access.js";
import { internalTransferMessage, transferFor } from "../lib/bank-internal-transfer.js";
const requireStaffAuth: RequestHandler = async (req, res, next) => {
  const session = await getStaffSession(req);
  if (!session) {
    res.status(401).json({ error: "Нэвтрэх шаардлагатай" });
    return;
  }
  if (!canUseMenuApi(session, req.path, req.method, req.body?.targetPath)) {
    res.status(403).json({ error: "Энэ хэрэглэгчид уг цэсийг нээгээгүй байна" });
    return;
  }
  // Explicit menu assignments grant read access independent of the legacy role.
  if (/^\/public-holidays(?:\/|$)/i.test(req.path)) {
    if (session.role === "admin" || req.method === "GET") { next(); return; }
    res.status(403).json({ error: "Амралтын өдрийн тохиргоог зөвхөн админ өөрчилнө" });
    return;
  }
  if (/^\/payroll\/social-insurance-rates(?:\/|$)/i.test(req.path)) {
    if (session.role === "admin" || req.method === "GET") { next(); return; }
    res.status(403).json({ error: "Цалингийн тохируулгыг зөвхөн админ өөрчилнө" });
    return;
  }
  // Mutations still pass through their existing role and handler-level guards.
  if (session.menuPaths !== null && req.method === "GET") {
    next();
    return;
  }
  if (session.role !== "admin" && session.editableMenuPaths !== null && req.method !== "GET") {
    if (req.path === "/chart-of-accounts" || req.path.startsWith("/chart-of-accounts/")) {
      res.status(403).json({ error: "Дансны төлөвлөгөөг зөвхөн админ өөрчилнө" });
      return;
    }
    const editable = canEditMenuApi(session, req.path, req.method, req.body?.targetPath);
    if (!editable) {
      res.status(403).json({ error: "Энэ хэсэгт засварлах эрх олгоогүй байна" });
      return;
    }
    if (req.method === "DELETE") {
      const bankDelete = /^\/bank-transactions\/([1-9]\d*)\/?$/.exec(req.path);
      if (bankDelete && await transferFor(db, Number(bankDelete[1]))) {
        res.status(409).json({ error: internalTransferMessage });
        return;
      }
      if (/^\/journal\/entries\/\d+$/.test(req.path)
        || /^\/bank-transactions\/[1-9]\d*\/pair-transfer\/?$/.test(req.path)
        || /^\/meals\/\d+\/ingredients\/\d+$/.test(req.path)
        || /^\/inventory\/purchases\/[1-9]\d*\/payment\/?$/.test(req.path)
        || /^\/bank-transactions\/[1-9]\d*\/purchase-group\/?$/.test(req.path)) {
        next();
        return;
      }
      const requestId = Number(req.header("x-deletion-request-id"));
      if (!Number.isInteger(requestId)) {
        res.status(403).json({ error: "Устгах үйлдэлд админы баталсан хүсэлт шаардлагатай" });
        return;
      }
      void db.select().from(deletionRequestsTable).where(eq(deletionRequestsTable.id, requestId)).then(([request]) => {
        if (!request || request.status !== "executing" || request.targetPath !== req.url) {
          res.status(403).json({ error: "Устгах хүсэлт хүчинтэй биш байна" });
          return;
        }
        next();
      }).catch(next);
      return;
    }
    next();
    return;
  }
  if (req.method === "POST" && req.path === "/meal-counts/import") {
    if (session.role === "admin" || session.role === "warehouse") {
      next();
      return;
    }
    res.status(403).json({ error: "Зөвхөн админ эсвэл агуулахын ажилтан импорт хийнэ" });
    return;
  }
  // Meal technologists have a deliberately narrow meal workflow surface.
  // Keep this before deletion-request and other method-specific exceptions.
  if (session.role === "technologist") {
    const mealPrefix = (prefix: string) => req.path === prefix || req.path.startsWith(`${prefix}/`);
    if ((req.method === "GET" && req.path === "/inventory/material-requests/catalog")
      || (req.method === "POST" && req.path === "/inventory/material-requests")) {
      next();
      return;
    }
    if (req.method === "DELETE" && /^\/meals\/\d+$/.test(req.path)) {
      const requestId = Number(req.header("x-deletion-request-id"));
      if (!Number.isInteger(requestId)) { res.status(403).json({ error: "Устгах үйлдэлд админы баталсан хүсэлт шаардлагатай" }); return; }
      const [request] = await db.select().from(deletionRequestsTable).where(eq(deletionRequestsTable.id, requestId));
      if (!request || request.status !== "executing" || request.targetPath !== req.url) {
        res.status(403).json({ error: "Устгах хүсэлт хүчинтэй биш байна" }); return;
      }
      next();
      return;
    }
    if (req.method === "GET" && (mealPrefix("/meals") || mealPrefix("/meal-schedule") || mealPrefix("/meal-counts"))) {
      next();
      return;
    }
    if (
      (req.method === "POST" && (req.path === "/meals" || req.path === "/meal-schedule"
        || /^\/meals\/\d+\/ingredients$/.test(req.path)
        || /^\/meals\/\d+\/edit-request$/.test(req.path)))
      || ((req.method === "PUT" || req.method === "DELETE") && /^\/meals\/\d+\/ingredients\/\d+$/.test(req.path))
      || (req.method === "POST" && req.path === "/deletion-requests")
    ) {
      next();
      return;
    }
    res.status(403).json({ error: "Энэ хэсэгт хандах эрхгүй" });
    return;
  }
  if (req.path === "/chart-of-accounts" || req.path.startsWith("/chart-of-accounts/")) {
    if (req.method === "GET" || session.role === "admin") {
      next();
      return;
    }
    res.status(403).json({ error: "Дансны төлөвлөгөөг зөвхөн админ өөрчилнө" });
    return;
  }
  if (req.method === "POST" && req.path === "/deletion-requests") {
    next();
    return;
  }
  const bankDelete = /^\/bank-transactions\/([1-9]\d*)\/?$/.exec(req.path);
  if (req.method === "DELETE" && bankDelete && ["admin", "accountant"].includes(session.role)
    && await transferFor(db, Number(bankDelete[1]))) {
    res.status(409).json({ error: internalTransferMessage });
    return;
  }
  if (req.method === "DELETE" && session.role === "admin") {
    next();
    return;
  }
  if (req.method === "DELETE" && session.role === "accountant" && /^\/journal\/entries\/\d+$/.test(req.path)) {
    next();
    return;
  }
  // This deletes only transfer metadata, never a bank row or accounting document.
  if (req.method === "DELETE" && session.role === "accountant" && /^\/bank-transactions\/[1-9]\d*\/pair-transfer\/?$/.test(req.path)) {
    next();
    return;
  }
  if (req.method === "DELETE") {
    const requestId = Number(req.header("x-deletion-request-id"));
    if (!Number.isInteger(requestId)) {
      res.status(403).json({ error: "Устгах үйлдэлд админы баталсан хүсэлт шаардлагатай" });
      return;
    }
    void db.select().from(deletionRequestsTable).where(eq(deletionRequestsTable.id, requestId)).then(([request]) => {
      if (!request || request.status !== "executing" || request.targetPath !== req.url) {
        res.status(403).json({ error: "Устгах хүсэлт хүчинтэй биш байна" });
        return;
      }
      next();
    }).catch(next);
    return;
  }
  const role = session.role as StaffRole;
  if (role === "admin") {
    next();
    return;
  }
  const matchesPrefix = (prefix: string) => req.path === prefix || req.path.startsWith(`${prefix}/`);
  if (role === "accountant" && req.method === "POST" && /^\/employees\/insurance-import\/(?:preview|apply)\/?$/.test(req.path)) {
    next();
    return;
  }
  if (req.method === "GET" && req.path === "/ar-ap/party-ledger") {
    if (role === "accountant") next();
    else res.status(403).json({ error: "Зөвхөн админ, нягтлан харилцагчийн дэвтэр харах эрхтэй" });
    return;
  }
  const viewerReadPrefixes = ["/employees", "/attendance", "/hour-balance", "/payroll", "/payroll-advance", "/cash", "/bank-accounts", "/bank-transactions", "/inventory", "/meals", "/meal-schedule", "/meal-counts", "/fixed-assets", "/operating-expenses", "/journal"];
  // HR's existing payroll action is limited to reading saved pay and pulling
  // attendance. Do not grant opening-balance approval, financial writes or
  // the rest of the payroll namespace through a prefix exception.
  if (role === "hr" && (
    (req.method === "GET" && ["/payroll", "/payroll-advance"].includes(req.path))
    || (req.method === "POST" && (req.path === "/payroll/pull-attendance"
      || /^\/payroll\/[1-9]\d{3}-(?:0[1-9]|1[0-2])\/employees\/[1-9]\d*\/refresh$/.test(req.path)))
  )) {
    next();
    return;
  }
  if (role === "viewer" && req.method === "GET" && viewerReadPrefixes.some(matchesPrefix)) {
    next();
    return;
  }
  if (role === "accountant" && (
    Boolean(bankDocumentLookupMenu(req.path, req.method))
    || (req.method === "GET" && req.path === "/employees")
    || (req.method === "GET" && /^\/employees\/[1-9][0-9]*\/salary-bank-account$/.test(req.path))
    || (req.method === "GET" && (
      req.path === "/attendance/shifts"
      || req.path === "/attendance/shift-plans"
    ))
    || (req.method === "PATCH" && req.path.startsWith("/employees/"))
    || matchesPrefix("/operating-expenses")
  )) {
    next();
    return;
  }
  if (req.method === "DELETE" && req.path.startsWith("/employees/")) {
    res.status(403).json({ error: "Ажилтан устгах зөвшөөрлийг зөвхөн ерөнхий админ өгнө" });
    return;
  }
  const allowedPrefixes = role === "hr"
    ? ["/employees", "/attendance", "/hour-balance", "/meal-counts"]
      : role === "accountant"
        ? ["/hour-balance", "/payroll", "/payroll-advance", "/payroll-schedule", "/cash", "/bank-accounts", "/bank-transactions", "/journal", "/meal-counts"]
      : role === "warehouse"
        ? ["/inventory", "/meals", "/meal-schedule", "/meal-counts", "/fixed-assets", "/operating-expenses"]
        : [];
  if (allowedPrefixes.some(matchesPrefix)) {
    next();
    return;
  }
  res.status(403).json({ error: "Энэ хэсэгт хандах эрхгүй" });
};

export default requireStaffAuth as RequestHandler;
