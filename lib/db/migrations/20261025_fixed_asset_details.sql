-- Expand only: old clients retain their existing purchase and journal contract.
ALTER TABLE public.fixed_assets
  ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb;
