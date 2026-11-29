# Employee identity: rollout and review

The existing JSON profile is the canonical source for `givenName`, `clanName`,
`parentName` and `registrationNumber`; `phone` remains the existing employee
column. No second set of identity columns is added. `employees.name` is retained
as a compatibility display label for payroll/attendance and historical names.
New employees get their display label from the canonical given name.

The optional data-only SQL fills a missing official given name only when the
entire existing display label is a single unabridged word of 2–100 letters.
It never splits initials, overwrites a nonempty official name, fills in invented
clan names/registrations/phone numbers, or changes the display label.
Old records with missing or conflicting data must be reviewed in the employee
editor. Names that differ from the preserved label require explicit confirmation.

Rollback removes only unchanged, migration-marked values, retaining all other
profile fields. Any profile saved through the new API loses the marker, so its
confirmed given name will not be removed by rollback. A formerly null profile
becomes an empty profile on rollback; no employee identity value is discarded.

## Release gate

Do not run production SQL as part of this task. Show forward/rollback SQL and
obtain separate approval before the reviewed production migration process.
This migration does not change the schema fingerprint. No historical financial
document, payroll snapshot, salary amount or bank recipient account is rewritten.
Application validation, not retroactive NOT NULL constraints, requires complete
identity when saving an employee. Dedicated salary-history edits remain separate.

Before approval, count missing/ambiguous identity values read-only, for example:

```sql
SELECT count(*) FILTER (WHERE coalesce(btrim(social_insurance_profile->>'givenName'), '') = '') AS missing_given_name,
       count(*) FILTER (WHERE coalesce(btrim(social_insurance_profile->>'clanName'), '') = '') AS missing_clan_name,
       count(*) FILTER (WHERE coalesce(social_insurance_profile->>'registrationNumber', '') !~ '^[А-ЯӨҮЁ]{2}[0-9]{8}$') AS invalid_registration,
       count(*) FILTER (WHERE phone !~ '^[0-9]{8}$') AS invalid_phone
FROM public.employees;
```
