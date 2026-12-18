CREATE TABLE IF NOT EXISTS operating_expense_etax_receipts (
  id SERIAL PRIMARY KEY,
  operating_expense_id INTEGER NOT NULL REFERENCES operating_expenses(id) ON DELETE CASCADE,
  ddtd TEXT NOT NULL,
  receipt_date DATE NOT NULL,
  vendor_name TEXT NOT NULL,
  vendor_tin TEXT NOT NULL DEFAULT '',
  vat_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(14, 2) NOT NULL,
  tax_type TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  match_type TEXT NOT NULL DEFAULT 'auto',
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS operating_expense_etax_receipts_ddtd_idx
  ON operating_expense_etax_receipts(ddtd);

CREATE INDEX IF NOT EXISTS operating_expense_etax_receipts_expense_idx
  ON operating_expense_etax_receipts(operating_expense_id);
