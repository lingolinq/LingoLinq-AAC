# Organization seat claims follow the family's approval

Branch: `fix/scot-org-seat-claim-approval-2cae0054` (from `develop` at 3417d79).
Area: account ownership and organization access, so `/fix-proposal` applies with a proposal review
before editing, and the PR gets dual review.

## Goal

- An organization claims a student seat (`Organization#claim_user`) for an account it created, or
  for an account whose link to that organization the family has accepted. Any other attach goes
  through the existing pending invitation that the family approves.
- `Organization#add_user` follows the same rule when the organization holds a free student license.
- An account created by an organization counts as approved by that organization with no time limit
  (it used to be the first two weeks).
- A pending sponsored invitation no longer clears the family's own subscription. It is cleared when
  the sponsored link becomes active.

## Fact sheet

- CONFIRMED `app/controllers/api/organizations_controller.rb:245-252`: `claim_user` checks `manage`
  on the organization, then calls `@org.claim_user(user, seat_type)`.
- CONFIRMED `app/models/organization.rb:72-330`: `claim_user` assigns a seat, then attaches with
  `update_subscription_organization(self, false, true)` (non-pending, sponsored).
- CONFIRMED `app/models/organization.rb:1458-1475`: `add_user` with a free student License calls
  `claim_user` whatever `pending` was.
- CONFIRMED `app/models/concerns/subscription.rb:98`: an invitation from the organization that
  created the account skips the pending step, only while the account is under two weeks old.
- CONFIRMED `app/models/concerns/subscription.rb:105-106`: a sponsored invitation calls
  `clear_existing_subscription`, which cancels a paid subscription
  (`subscription.rb:17-24`), whether or not the invitation is still pending.
  `spec/models/concerns/subscription_spec.rb:827` states the intent that an invitation does not
  cancel.
- CONFIRMED `app/services/supervisor_key_processor.rb:67-71`: the family's approval calls
  `update_subscription_organization(org, false, nil, nil)`; `sponsored=nil` keeps the link's flag.
- CONFIRMED no application code creates `License` rows, and no Ember code calls `claim_user`.

## Log

- 2026-12-20: proposal reviewed (two rounds); decisions recorded by Scot; red specs next.
