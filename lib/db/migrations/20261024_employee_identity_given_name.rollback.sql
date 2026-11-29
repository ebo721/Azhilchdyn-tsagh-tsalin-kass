-- Remove only unchanged values added by this migration.
-- A profile subsequently saved through the new API no longer has this marker.
-- Never remove a given name changed by HR, nor any other identity field.
UPDATE public.employees
SET social_insurance_profile = social_insurance_profile - 'givenName' - '_identityGivenNameBackfilled'
WHERE social_insurance_profile->>'_identityGivenNameBackfilled' = 'true'
  AND social_insurance_profile->>'givenName' = btrim(name);
