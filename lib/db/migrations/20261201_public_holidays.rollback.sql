-- Only roll back before users have saved holiday settings.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public_holidays) THEN
    RAISE EXCEPTION 'Holiday settings exist. Export and review them before rollback.';
  END IF;
END $$;
DROP TABLE IF EXISTS public_holidays;
