-- Manual, separately approved rollback only. Never discard registered metadata.
-- Run in the intended schema/session after rolling back the application.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.fixed_assets WHERE details <> '{}'::jsonb) THEN
    RAISE EXCEPTION 'Fixed asset details contain data; preserve/export it before an explicitly approved destructive rollback';
  END IF;
END $$;
ALTER TABLE public.fixed_assets DROP COLUMN details;
