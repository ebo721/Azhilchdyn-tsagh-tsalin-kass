/** These payments belong to their source documents, never to an expense mirror. */
export const SYSTEM_OWNED_CASH_SOURCES = [
  "payroll", "payroll_advance", "payroll_overpayment", "inventory_purchase",
  "inventory_purchase_group", "fixed_asset_purchase", "fixed_asset_group", "bank_payable",
];
export const isSystemOwnedCash = (sourceType: string | null) =>
  sourceType!==null && SYSTEM_OWNED_CASH_SOURCES.includes(sourceType);

export const isForeignExpensePayment = (cash: {sourceType:string|null;sourceKey:string|null},expenseId:number) =>
  isSystemOwnedCash(cash.sourceType)
    || (cash.sourceType==="operating_expense" && cash.sourceKey!==`expense:${expenseId}`);
