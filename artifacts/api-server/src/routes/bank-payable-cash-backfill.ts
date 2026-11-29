import { Router, type IRouter } from "express";
import {
  ApplyBankPayableCashBackfillBody, ApplyBankPayableCashBackfillResponse, PreviewBankPayableCashBackfillResponse, PreviewBankPayableCashBackfillQueryParams,
} from "@workspace/api-zod";
import { getStaffSession } from "../lib/hr-session.js";
import { applyBankPayableCashBackfill, previewBankPayableCashBackfill } from "../lib/bank-payable-cash-backfill.js";
import { BankPayableCashConflictError } from "../lib/bank-payable-cash.js";
import { db } from "@workspace/db";

const router: IRouter = Router();
router.get("/cash/bank-payables/backfill", async (req, res, next): Promise<void> => {
  try {
    if ((await getStaffSession(req))?.role !== "admin") { res.status(403).json({ error: "Зөвхөн администратор нөхөн бүртгэл шалгана." }); return; }
    const { month } = PreviewBankPayableCashBackfillQueryParams.parse(req.query);
    res.json(PreviewBankPayableCashBackfillResponse.parse((await previewBankPayableCashBackfill(db, month)).report));
  } catch (error) { next(error); }
});
router.post("/cash/bank-payables/backfill", async (req, res, next): Promise<void> => {
  try {
    const actor = await getStaffSession(req);
    if (actor?.role !== "admin") { res.status(403).json({ error: "Зөвхөн администратор нөхөн бүртгэл хийнэ." }); return; }
    const input = ApplyBankPayableCashBackfillBody.parse(req.body);
    const result = await applyBankPayableCashBackfill(input.previewToken, input.includeClosedDays, input.month);
    req.log.info({ actorId: actor.id, createdCount: result.createdCount, includeClosedDays: input.includeClosedDays, month: input.month }, "Applied reviewed bank payable Cash backfill");
    res.json(ApplyBankPayableCashBackfillResponse.parse(result));
  } catch (error) {
    if (error instanceof BankPayableCashConflictError) { res.status(409).json({ error: error.message }); return; }
    next(error);
  }
});
export default router;
