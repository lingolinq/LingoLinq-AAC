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
  the sponsored link becomes active, and declining, withdrawing or changing a pending invitation
  leaves it alone.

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

## Proposal

1. (chosen) `User#created_by_org?` and `Organization#claim_without_approval?` (created by this
   organization, or this organization's link accepted, read from the table). `claim_user` raises
   before any write unless that holds or the caller passes `family_approved: true`. `add_user`
   claims when the attach is not pending (unchanged for gift and start-code activation and
   seeding) or the check holds, and otherwise sends the existing pending invitation, without the
   legacy `total_licenses` count when a free student license backs it.
2. Check only at the API controller and `add_user`. Rejected: any later Ruby caller of
   `claim_user` skips it, and it still changes the controller spec.
3. Turn a claim into an invitation and assign the seat when the family accepts. Not now: it changes
   the family's approval path and needs a seat-reservation decision. Follow-up.

Subscription: `update_subscription_organization` works out the link's final pending, sponsored and
eval state before writing anything (an existing accepted link stays accepted; `nil` keeps the
stored flag), keeps `clear_existing_subscription` where it was, and runs it only when the link
ends up sponsored and accepted. The eval flag is written after it, once the link is accepted, so
the clear still cancels a paid subscription first.

Review of the proposal (two rounds, before editing) moved the subscription clear back to its
original place with the final state worked out up front; the first wording would have cleared the
eval flag on approval and skipped the cancel.

## Log

- 2026-12-20: proposal reviewed (two rounds); decisions recorded by Scot.
- Red specs (`spec/models/organization_seat_claim_approval_spec.rb`,
  `spec/controllers/api/organizations_claim_approval_spec.rb`): 16 examples, 8 failures before the
  fix, each for the behaviour being changed. After the fix: 18 examples, 0 failures (two cases added
  for an eval invitation on a paying account and for keeping purchased time on a claim).
- Falsified, each restored from a copy: check off in `claim_user` -> 4 failures; `add_user` always
  claims -> 1; clear on any sponsored invitation -> 2; eval flag written at invitation -> 1; two-week
  window put back -> 1.
- Affected spec files (43, every spec naming `claim_user`, `add_user(`, `update_subscription_organization`,
  `approve-org` or `License.create`, plus `gift_purchase_spec`): develop 3417d79 4056 examples,
  0 failures, 22 pending; this branch before updating existing specs 4056 examples, 94 failures.
- Existing specs updated (Scot approved changing their setup): 103 `claim_user` calls inside the
  94 failing examples and their setup helpers now pass `'student', family_approved: true`, the
  precondition those examples assume; no assertion in them changed. The controller example
  `organizations_controller_spec.rb` "should not expose external_reference" now claims an account
  the organization created. One assertion changed, because it encodes the behaviour Scot asked to
  change: `subscription_spec.rb` "should allow adding a a pending user to an org" expected a pending
  invitation to clear the account's own `expires_at`; it now expects it unchanged.

- `/review-pr` (senior dev) on baf364e: approve with follow-ups, nothing to fix before merge. Its
  first follow-up was a change this branch introduced: the family's approval passes
  `sponsored=nil`, which now resolved to the stored flag, so a repeated approval of an accepted,
  seated link ran the clear again and banked the seat's time as the family's own. Fixed: with
  `sponsored=nil` the clear runs only when the stored link was pending, and a stale-record retry of
  that acceptance is scheduled with `sponsored=true` so the clear still runs. A link with no
  `pending` key now reads as accepted, as `UserLink.generate` reads it. Two specs added; with the
  previous commit's code both fail. My first version of the repeat spec checked `seconds_left` is
  nil, which the claim itself sets from the trial; rewritten to compare before and after on a seat
  with an expiry.

- After the follow-up fix: the 43 affected files plus the new specs, 4076 examples, 0 failures, 22 pending.
- `/adversary-review` on e828bc8: ship with follow-ups, nothing to fix before merge. Its Medium item
  had the same cause as the subscription change: the removal path (`was_sponsored`) and the
  unsponsored re-add counted a pending sponsored invitation as sponsorship
  (`Organization.sponsored?`), so declining or withdrawing an invitation still cleared the family's
  subscription. Fixed with `active_org_sponsorship?` (accepted sponsored links only) at those three
  places; `Organization.sponsored?` itself is unchanged because billing state reads it elsewhere.
  Three red specs plus one guard that an accepted sponsorship's removal still hands the account back.
  Falsified: the removal check put back to `org_sponsored?` -> 2 failures.
- Final run, the 43 affected files plus the new specs: 4080 examples, 0 failures, 22 pending.
- The two follow-up commits (dcccda511, 13fdab5b7) were made after the review passes and were not put
  through another full pass.

## Not checked

- No browser run (no Ember caller of `claim_user`; the invitation UI is unchanged).
- No production data check that no `License` rows exist.
