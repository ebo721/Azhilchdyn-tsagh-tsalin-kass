ALTER TABLE fixed_assets
  ADD COLUMN IF NOT EXISTS bank_transaction_id integer
  REFERENCES bank_transactions(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS fixed_assets_bank_transaction_idx
  ON fixed_assets (bank_transaction_id);
