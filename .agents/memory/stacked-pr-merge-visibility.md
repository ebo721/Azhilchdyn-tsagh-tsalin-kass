---
name: Stacked PR merge visibility
description: How to verify integration of stacked review branches in this project.
---

When reviewing a chain of pull requests, check each PR's target branch and compare the final feature tree against the current main tree. A "merged" label proves only that the PR entered its target branch, not that the full chain reached main.

**Why:** A reviewed chain merged its first PR into main and the remaining PRs into intermediate feature branches. All appeared merged in GitHub, but the final UI and API changes were still absent from main.

**How to apply:** Before reporting a feature as shipped or ready for production, verify the exact files or tree on main. Do not treat a closed/merged PR list as evidence of deployment.

Prefer `main` as the target for new review PRs. Express dependencies in the description rather than targeting an intermediate feature branch unless a stacked review is specifically necessary; if stacking is necessary, retarget the child PR after its parent reaches main and before merging it.

**Why:** Intermediate-target merges have repeatedly left reviewed changes outside the production branch, confusing users who see GitHub's “Merged” status.

**How to apply:** Check the base branch before creating or recommending a merge. A corrective main-targeted PR is safer than directly merging or publishing on the user's behalf.

Before pushing follow-up changes to an existing review branch, fetch current main and verify whether its PR has already merged. If it has, start a new branch from current main and open a new PR containing only the follow-up.

**Why:** A user merged a reviewed feature while a follow-up was being implemented. Pushing the follow-up to the old branch and claiming it was included in the old PR left the requested fix outside main.

**How to apply:** Recheck integration state at delivery, not just at the beginning of a request. A successful branch push does not update an already-merged PR or put its new commits on main.