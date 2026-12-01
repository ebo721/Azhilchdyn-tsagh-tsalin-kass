# Public holiday settings

Adds an override-only holiday settings table. Annual statutory and Mongolian lunar dates are computed without network access. The migration neither seeds attendance nor recalculates saved payroll.

- The three independent employee groups are office, shift and 5/2. All initially rest on generated holidays; administrators can change each group.
- Group selections on a named generated holiday carry forward to later years, unless a later year has its own override. Date, name and enabled status are year-specific. Custom dates belong to their selected year.
- Calculated lunar dates remain editable when official dates differ. There is no automatic Monday substitution or government workday-transfer assumption.
- Paid holiday credit replaces a missing ordinary working day; actual attendance stays unchanged and cannot receive a second credit for the same date. Office and 5/2 use weekdays; attendance-based shift staff use a daily rate on selected holiday dates.
- Configuration writes serialize with payroll source changes and closing. Any affected closed period, including a later year inheriting the policy, blocks the write.
- Settings flag open saved payroll for an explicit refresh, preserving existing pending invalidations, saved earnings and paid amounts.
- Production uses the ordered expand migration and schema fingerprint. No production migration was run during implementation.
- Rollback is permitted only while the settings table is empty, to avoid discarding saved configuration.
