DELETE FROM operating_expense_etax_receipts WHERE operating_expense_id IS NULL;
ALTER TABLE operating_expense_etax_receipts
  ALTER COLUMN operating_expense_id SET NOT NULL;
