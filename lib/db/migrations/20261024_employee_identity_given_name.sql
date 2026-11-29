-- Data-only, idempotent, no existing value replaced and no name splitting.
-- The existing name column remains a compatibility display label.
UPDATE public.employees
SET social_insurance_profile =
  coalesce(social_insurance_profile, '{"registrationNumber":"","clanName":"","parentName":"","insuranceTypeCode":"","occupationCode":"","citizenship":"","email":""}'::jsonb)
  || jsonb_build_object('givenName', btrim(name), '_identityGivenNameBackfilled', true)
WHERE coalesce(btrim(social_insurance_profile->>'givenName'), '') = ''
  AND btrim(name) ~ '^[[:alpha:]]{2,100}$';
