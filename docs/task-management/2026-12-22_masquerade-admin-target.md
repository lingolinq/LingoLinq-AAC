# 2026-12-22: org-manager masquerade must not accept an admin as the target

Branch: `fix/scot-masquerade-admin-target-ea580ba0` (from `develop` at `2cd6dfd53`).

## Why

A post-merge red-team pass on #1344 (admin pages require a full, 2FA-verified sign-in) found that
the org-manager branch of masquerade in `check_api_token` never checks who the target is. A full
manager of an organization can act as any approved user or supervisor of that organization,
including an admin. While acting as an admin, every permission rule that checks the acting-as
account (`@api_user`) runs with admin rules. The pages #1344 gated are not affected, because
`admin_sign_in?` also requires the real operator to be an admin. Scot chose a code fix over a
data change.

## Fact sheet

- **(a) Where the decision is READ.** CONFIRMED `app/controllers/application_controller.rb:214-230`:
  the `elsif @linked_user` branch computes `masq_ok` and, when truthy, swaps
  `@api_user = @linked_user` (line 230). `masq_ok` is the only gate on that branch after the
  `full_sign_in?` check at the top of the block.
- **(b) Every shape `masq_ok` can hold, and its writer.** CONFIRMED
  `application_controller.rb:216-220`:
  - `'true'`: read from the Redis key `masq/<operator>/<operator updated_at>/<target>/<target updated_at>`,
    written by `Permissions.setex` at line 227 after an earlier success. On this path the
    membership check is skipped entirely (the existing spec "should not allow an org manager to
    masquerade as users not in their org via cache lookup" expects success).
  - `'store'`: the operator fully manages an org where the target is a non-pending user or supervisor (line 220).
  - `false` / `nil`: neither.
  So a guard placed inside the `if masq_ok != 'true'` block would miss the cached path. The
  guard has to sit after line 220 and before line 222.
- **(b') Every shape of "the target is an admin".** CONFIRMED `app/models/user.rb:4934-4936`:
  `admin?` is `settings['admin'] == true` (site admin) OR `Organization.admin_manager?(self)`
  (full manager of the admin org). Both are covered by `admin?`.
- **(c) Cross-file claims.**
  - CONFIRMED `app/models/user.rb:88`: `admin_support_actions` is granted by
    `Organization.admin_manager?(user)` where `user` is the identity passed to `allowed?`, which
    under masquerade is `@api_user`, the target.
  - CONFIRMED `app/controllers/application_controller.rb:355-358`: `admin_sign_in?` requires
    `actor.admin?` where `actor = @true_user || @api_user`, so the #1344 pages already refuse.
  - CONFIRMED the site-admin branch (lines 203-213) is for admin-org full managers and is unchanged.

## Proposal

1. **Refuse the org-manager branch when the target is `admin?`** (chosen). One condition after the
   `masq_ok` computation, so both the cached and computed paths are covered. Same error and
   status as every other refused masquerade ("Invalid masquerade attempt", 400), and no
   `AuditEvent` is written (matches the existing denied-masquerade spec). Admins can still
   masquerade as anyone through the site-admin branch; org managers can still masquerade as their
   org's non-admin members.
2. **Refuse when the target manages any organization** (`Organization.manager?`). Broader: also
   stops a manager acting as a co-manager who manages a second org. Rejected for now: no evidence
   that case occurs today, and it changes support workflows inside districts. Listed as an open
   question for Scot.
3. **Data change** (remove the admin's membership in the org). Rejected by Scot: the membership is
   intended.

Risks: an org manager who today masquerades as an admin member of their org loses that. That is
the intended change. No other target is affected.

Open questions: whether option 2's broader rule is wanted (Scot).

## Tests (red first)

In `spec/controllers/application_controller_spec.rb`, next to the org-manager masquerade specs:
- an org manager is refused when the target is an admin-org full manager who supervises in their org;
- an org manager is refused when the target is a site admin who is a user in their org;
- an org manager is refused when the target is an admin even with a cached `masq/` key;
- no `AuditEvent` is written for the refused attempt.
Existing control: "should allow an org manager to masquerade as users in their org" keeps passing.

Mutation that must turn them red: remove the new condition.

## Log

- 2026-12-22: branch, fact sheet and proposal.
