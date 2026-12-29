# School invitations on PR 1615

## Diagnosis and plan

- CONFIRMED at 4d0f85822, app/frontend/app/controllers/organization/people.js:210-267 saves the management action. app/controllers/api/organizations_controller.rb:853 and app/models/organization.rb:2610-2627 route invitations to add_user. The separate direct claim at app/controllers/api/organizations_controller.rb:245-252 must still require an accepted link or the creating school.
- CONFIRMED at 4d0f85822, app/models/organization.rb:1474-1509 leaves the student seat free and uses a pending link. app/models/license.rb:11,37-41 stores encrypted metadata and recognizes active, suspended and expired licenses. Only an active assignment should confer access. app/models/user.rb:549-554 identifies a school-created account without an age limit.
- CONFIRMED at 4d0f85822, app/models/concerns/subscription.rb:107-118,148-182 distinguishes pending, accepted, sponsored and evaluation links for billing but clears registration even on invitation. Sending and declining an invitation each failed the pending-registration check on the draft. app/services/supervisor_key_processor.rb:67-70 uses an unscoped organization choice. The roster at app/controllers/api/organizations_controller.rb:37 explicitly requests email.

Hold one student license for an invitation. Only an exact account decision or a trusted account activation can convert it to an assignment. Keep the direct claim check, existing creator exception and billing protections. Keep the link-only plan for organizations without formal licenses and for evaluations or unsponsored support. Start access, school defaults and retention on acceptance. Decline, withdrawal and expiry must release a hold without offboarding. Confirmed accounts stay confirmed.

The alternative of leaving the seat available for manual assignment can lose capacity between invitation and acceptance. The product owner chose a hold with automatic assignment and approved changing the earlier manual-seat and registration tests. An active license plus a pending flag risks granting access through readers of active licenses. Verify account identity, stale replies, duplicate requests, existing sponsors, paid plans, pending rosters and failure recovery. Falsify the hold and registration tests separately on disposable copies.

No unresolved product choice. Formal review of this revision remains separate from earlier review evidence.

## Legacy named removal

CONFIRMED in app/frontend/app/components/supervision-settings.js:131-138 and app/services/supervisor_key_processor.rb:104-112: a removal can name a pending organization as well as an established one. A named reply to a pending invitation now takes the same account-only check as the bare command (app/controllers/api/users_controller.rb:206-218). Accepted connections keep their existing controls. Specs cover a manager's refusal and the account's own named reply, and removing the named check makes the refusal example fail.

## Verification on d44f3e39e

- CONFIRMED at app/controllers/api/organizations_controller.rb:266 and app/models/organization.rb:202-230. An ordinary claim never supplies an approval option. Approval of a held seat checks the account, organization, offer and validity before activation under lock. A manager's invitation via add_user at line 1591 can hold the seat without creating an active relationship. The active-license read at line 67 excludes holds.
- CONFIRMED at app/controllers/api/users_controller.rb:206-218 and 545-565. A family reply requires the account's full sign-in before it can decide the offer. app/models/concerns/subscription.rb:181 reads the resulting link before clearing registration. The pending roster return at lib/json_api/user.rb:28 precedes contact serialization. lib/data_policy_enforcer.rb:71 and 132 exclude pending link-only plans before retention applies.
- Of 31 checks on the previous code, seven failed. A named legacy decline failed separately before the controller check. All 109 focused cases passed on the revision. Restoring the earlier registration statement, manual seat assignment, named decline gap or direct claim gap on separate disposable runs broke the corresponding example. The restored set passed 41 examples.
- Four registration scenarios and four HTTP checks with generated accounts passed alongside the profile branch. They cover a hold or no sponsorship, approve or decline, and a manager's inability to answer for the family. No real mail or payment was sent.
- Six frontend unit cases passed. Two dashboard rendering tests in Chromium with simulated responses checked approval, decline, advancing to the next invitation and a visible failure that preserves the request. The production build, JavaScript check and template check passed.

The PR description records full results, baseline differences and remaining review. Earlier reviews apply to the commits listed there. A rollback must account for stored reservations before returning to a server that cannot answer them.

## Review round 2 and the school-options fix (2026-12-27 to 2026-12-28)

- `/review-pr` (senior developer, round 2) on `REVIEWED=range origin/develop (6742cb401a27a0bb5ae3efdef920d6b068f0bff9) ... origin/fix/scot-org-seat-claim-approval-2cae0054 (25f15dbe106c5560b9cb05c5075310776173e2b3)`,
  focused on dcccda511, 13fdab5b7 and d44f3e39e: approve with follow-ups, nothing to fix before
  merge. Its focused run: 103 examples, 0 failures.
- Its Medium item, CONFIRMED at app/models/organization.rb:138 and 446 and
  app/controllers/api/users_controller.rb:546-574: `apply_seat_options` ran after the acceptance
  was saved, and `add_extras_to_user` raises "no extras available" (organization.rb:1566) when the
  school has used its extras since inviting. `respond_to_organization` rescues only
  `InvalidInvitation`, so the family saw an error after accepting, and a retry failed because the
  offer was already consumed.
- Fix: each school option is applied on its own after acceptance; one that can't be applied is
  recorded on the account's subscription log (`org seat option failed`) instead of failing the
  reply, and the home board copy still runs when extras fail. Red specs in
  `spec/controllers/api/organization_invitation_seat_options_spec.rb` (held seat and link-only):
  2 examples, 2 failures before, 0 after; with the old method restored, 2 failures.
- The 50 spec files that name `claim_user`, `add_user(`, `update_subscription_organization`,
  `approve-org`, `License.create`, `respond_to_organization`, `seat_offer` or `add_extras_to_user`,
  plus `gift_purchase_spec`: 4143 examples, 0 failures, 22 pending.
- The adversarial pass has not been re-run on d44f3e39e; that is the responsible developer's call.

## Adversary review round 2 and the supervisor extras fix (2026-12-29)

- `/adversary-review` round 2 on `REVIEWED=range origin/develop (f0bf7d05b7c6e1615b9d014d8d3af4480cc07a4b) ... origin/fix/scot-org-seat-claim-approval-2cae0054 (5e6ebd6232f4ce8f6764b7ec4151a1d048a43aea)`:
  ship with follow-ups, nothing to fix before merge. Its focused run: 79 examples, 0 failures.
- Its Medium item, CONFIRMED: d44f3e39e made `add_extras_to_user` accept only non-pending links,
  where develop accepted any linked account (`attached_users('all')`). A school adding an existing
  account as a supervisor with premium symbols (`add_supervisor-plus_extras`) got "user not attached
  to org", and supervisor invitations store no offer to apply later. Fix: a pending `org_supervisor`
  link counts again; a pending student still gets extras only on acceptance. Red specs in
  `spec/models/organization_supervisor_extras_spec.rb`: 1 failure before, 0 after, 1 again with the
  old check restored.
- Its Low items: this file's "Legacy named removal" paragraph is reworded to say what the code now
  does; the Approve and Decline buttons shown to supervisors also appear on the user index and
  boards pages (same follow-up as the subscription page).
- After the fix, the 58 spec files that touch these paths (the earlier 50 plus every spec naming
  `add_extras_to_user`, `plus_extras` or `add_supervisor`): 4541 examples, 0 failures, 24 pending.
