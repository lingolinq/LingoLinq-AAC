# School invitations on PR 1615

## Diagnosis and plan

- CONFIRMED at 4d0f85822, app/frontend/app/controllers/organization/people.js:210-267 saves the management action. app/controllers/api/organizations_controller.rb:853 and app/models/organization.rb:2610-2627 route invitations to add_user. The separate direct claim at app/controllers/api/organizations_controller.rb:245-252 must still require an accepted link or the creating school.
- CONFIRMED at 4d0f85822, app/models/organization.rb:1474-1509 leaves the student seat free and uses a pending link. app/models/license.rb:11,37-41 stores encrypted metadata and recognizes active, suspended and expired licenses. Only an active assignment should confer access. app/models/user.rb:549-554 identifies a school-created account without an age limit.
- CONFIRMED at 4d0f85822, app/models/concerns/subscription.rb:107-118,148-182 distinguishes pending, accepted, sponsored and evaluation links for billing but clears registration even on invitation. Sending and declining an invitation each failed the pending-registration check on the draft. app/services/supervisor_key_processor.rb:67-70 uses an unscoped organization choice. The roster at app/controllers/api/organizations_controller.rb:37 explicitly requests email.

Hold one student license for an invitation. Only an exact account decision or a trusted account activation can convert it to an assignment. Keep the direct claim check, existing creator exception and billing protections. Keep the link-only plan for organizations without formal licenses and for evaluations or unsponsored support. Start access, school defaults and retention on acceptance. Decline, withdrawal and expiry must release a hold without offboarding. Confirmed accounts stay confirmed.

The alternative of leaving the seat available for manual assignment can lose capacity between invitation and acceptance. The product owner chose a hold with automatic assignment and approved changing the earlier manual-seat and registration tests. An active license plus a pending flag risks granting access through readers of active licenses. Verify account identity, stale replies, duplicate requests, existing sponsors, paid plans, pending rosters and failure recovery. Falsify the hold and registration tests separately on disposable copies.

No unresolved product choice. Formal review of this revision remains separate from earlier review evidence.

## Legacy named removal

CONFIRMED in app/frontend/app/components/supervision-settings.js:131-138 and app/services/supervisor_key_processor.rb:104-112 on the first integration. Removal can name a pending organization as well as an established one. A synthetic manager who could edit the account through another school successfully declined the named invitation. The original check on the bare command in app/controllers/api/users_controller.rb:206-214 missed it.

Use the same account-only check for named pending replies. Applying that check indiscriminately would change existing controls for accepted connections. Test the manager refusal and the account's own named reply. Removing the named check must reintroduce the failure.

## Verification on d44f3e39e

- CONFIRMED at app/controllers/api/organizations_controller.rb:266 and app/models/organization.rb:202-230. An ordinary claim never supplies an approval option. Approval of a held seat checks the account, organization, offer and validity before activation under lock. A manager's invitation via add_user at line 1591 can hold the seat without creating an active relationship. The active-license read at line 67 excludes holds.
- CONFIRMED at app/controllers/api/users_controller.rb:206-218 and 545-565. A family reply requires the account's full sign-in before it can decide the offer. app/models/concerns/subscription.rb:181 reads the resulting link before clearing registration. The pending roster return at lib/json_api/user.rb:28 precedes contact serialization. lib/data_policy_enforcer.rb:71 and 132 exclude pending link-only plans before retention applies.
- Of 31 checks on the previous code, seven failed. A named legacy decline failed separately before the controller check. All 109 focused cases passed on the revision. Restoring the earlier registration statement, manual seat assignment, named decline gap or direct claim gap on separate disposable runs broke the corresponding example. The restored set passed 41 examples.
- Four registration scenarios and four HTTP checks with generated accounts passed alongside the profile branch. They cover a hold or no sponsorship, approve or decline, and a manager's inability to answer for the family. No real mail or payment was sent.
- Six frontend unit cases passed. Two dashboard rendering tests in Chromium with simulated responses checked approval, decline, advancing to the next invitation and a visible failure that preserves the request. The production build, JavaScript check and template check passed.

The PR description records full results, baseline differences and remaining review. Earlier reviews apply to the commits listed there. A rollback must account for stored reservations before returning to a server that cannot answer them.
