import { eq } from "drizzle-orm";
import { employeesTable, fixedAssetsTable } from "@workspace/db";
import type { CreateFixedAssetBody } from "@workspace/api-zod";
import { z } from "zod";
import { isValidCalendarDate, money, type Tx } from "./route-shared.js";

type Asset = typeof fixedAssetsTable.$inferSelect;
type Details = Asset["details"];
type Input = ReturnType<typeof CreateFixedAssetBody.parse>["details"];

function invalid(message: string): never {
  throw new z.ZodError([{ code: "custom", path: ["details"], message }]);
}

/** No elapsed-time depreciation: only posted depreciation may reduce book value.
 * This registration feature has no depreciation-posting operation. */
export function fixedAssetView(asset: Asset) {
  const totalAmount = money(Number(asset.unitPrice) * asset.quantity);
  return {
    ...asset, unitPrice: Number(asset.unitPrice), totalAmount,
    assetCode: `FA-${String(asset.id).padStart(6, "0")}`,
    bookValue: totalAmount,
    monthlyDepreciation: asset.details.depreciationEnabled && asset.details.usefulLifeMonths
      ? money((totalAmount - (asset.details.salvageValue ?? 0)) / asset.details.usefulLifeMonths) : null,
    createdAt: asset.createdAt.toISOString(),
  };
}

export function validateFixedAssetDetails(details: Details, totalAmount: number) {
  if (details.commissionedAt && !isValidCalendarDate(details.commissionedAt)) {
    invalid("Ашиглалтад орсон огноо буруу байна.");
  }
  const salvage = details.salvageValue ?? 0;
  if (!Number.isFinite(salvage) || salvage < 0 || salvage > totalAmount || money(salvage) !== salvage) {
    invalid("Эцсийн үлдэх үнэ 0-ээс анхны өртөг хүртэл, 2 орны нарийвчлалтай байна.");
  }
  if (details.depreciationEnabled) {
    if (!details.commissionedAt) invalid("Элэгдэлтэй хөрөнгийн ашиглалтад орсон огноог оруулна уу.");
    if (!Number.isInteger(details.usefulLifeMonths) || !details.usefulLifeMonths
      || details.usefulLifeMonths < 1 || details.usefulLifeMonths > 1200) {
      invalid("Ашиглах хугацаа 1–1200 бүтэн сар байна.");
    }
    if (!details.depreciationStartMonth || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(details.depreciationStartMonth)
      || details.depreciationStartMonth < details.commissionedAt.slice(0, 7)) {
      invalid("Элэгдэл эхлэх сар ашиглалтад орсон сараас өмнө байж болохгүй.");
    }
    if (salvage >= totalAmount) invalid("Элэгдэлтэй хөрөнгийн эцсийн үлдэх үнэ анхны өртгөөс бага байна.");
  }
}

/** Preserve metadata from old clients; retain the selected custodian's historical
 * name on unrelated edits, rather than silently using today's directory name. */
export async function fixedAssetDetails(
  tx: Tx, input: Input, totalAmount: number, previous?: Details,
): Promise<Details> {
  if (input === undefined) {
    validateFixedAssetDetails(previous ?? {}, totalAmount);
    return previous ?? {};
  }
  if (!previous && (!input.category?.trim() || !input.commissionedAt)) {
    invalid("Шинэ хөрөнгийн ангилал, ашиглалтад орсон огноог оруулна уу.");
  }
  const details: Details = { ...previous, ...input, responsibleName: previous?.responsibleName ?? null };
  details.category = (details.category ?? "").trim();
  details.location = (details.location ?? "").trim();
  details.depreciationEnabled ??= false;
  if (!details.depreciationEnabled) {
    details.usefulLifeMonths = null;
    details.depreciationStartMonth = null;
    details.salvageValue = 0;
  } else {
    details.salvageValue ??= 0;
  }
  if (input.responsibleEmployeeId !== undefined && input.responsibleEmployeeId !== (previous?.responsibleEmployeeId ?? null)) {
    if (input.responsibleEmployeeId === null) {
      details.responsibleName = null;
    } else {
      const [employee] = await tx.select({ name: employeesTable.name }).from(employeesTable)
        .where(eq(employeesTable.id, input.responsibleEmployeeId));
      if (!employee) invalid("Хариуцагч ажилтан олдсонгүй.");
      details.responsibleName = employee.name;
    }
  }
  validateFixedAssetDetails(details, totalAmount);
  return details;
}
