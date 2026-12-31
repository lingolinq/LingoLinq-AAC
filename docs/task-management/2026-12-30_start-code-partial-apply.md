# 2026-12-30: a start code that half-applies skips the rest of its setup

Follow-up 2 from #1682, adversarially re-reviewed 2026-12-30 (needed now). Branch `traci/fix/start-code-partial-apply`, from develop `c43da3c29`. `/fix-proposal` discipline.

## Fact sheet

**(a) Where the values are read and written** (`app/models/organization.rb`, `parse_activation_code`, starting at 2249)
- **Usage limit.** It is read from `overrides['user_ids']` at 2279: `limit && user_ids.length >= limit` makes the code disabled. CONFIRMED.
- **Counter.** `user_ids` is appended in memory at 2289-2291 and written only by `org_or_user.settings['activation_settings'][settings_key] = overrides; org_or_user.save`. That write comes after the attach and extras block. CONFIRMED.
- **Extras call.** `add_extras_to_user` is called at 2305 (communicator) and 2312 (supporter). It sits inside `if activate_for.settings['subscription'] && !extras.enabled`, and runs when the code has `premium && premium_symbols`. Both blocks are identical. CONFIRMED.
- **Steps that run only after the extras call:**
  - supervisor links (2317-2320);
  - the home board lookup (2321-2325);
  - the counter save;
  - role, locale, preferred symbols and `beta_program_access`;
  - the `activations` record and `activate_for.save`;
  - the home board copy and its Progress.

  A raise at 2305 or 2312 skips all of them. CONFIRMED by reading the method in order.
- **`activate_for.reload` (2306, 2313).** It runs after the extras call. It is also what picks up `add_user` / `add_supervisor` writing through another User instance. The later `activate_for.save` would otherwise save a stale copy over that attachment. CONFIRMED: `add_user` loads its own copy (`User.find_by_path`, `organization.rb:1605`) and writes `user.update_subscription_organization` through it (`:1634`); `add_supervisor` does the same for `possibly_premium_supporter` and `pending` (`:828-831`). The reload is the only refresh between the attach and the save. **Corrected after review:** a stale save loses those user settings (`settings['pending']`, `subscription.added_org_id`, and similar), not the organization link itself, which lives in `UserLink` (`managed_user?`, `:995-998`).

**(b) What can raise after the account is attached** (`add_extras_to_user`, `organization.rb:1564-1588`)
- `"no extras available"`: `total_extras = settings['total_extras'] || 0`, raised when `total_extras <= extras_users.count` (1577-1579). With no extras allotted, which is the default, every use of a `premium + premium_symbols` code raises here. CONFIRMED.
  - A manager can make such a code: Sponsored plus Premium Symbols in `components/start-codes.hbs:137-145`. `activation_code` does not check extras. CONFIRMED by the 12-30 review, spot-checked.
- `"user not attached to org"`: needs no `org_user` / `org_supervisor` link. `add_user(..., pending=false)` and `add_supervisor` create one just before (1572-1576), so this is not reachable on this path. ASSUMED unreachable, not load-bearing.
- `User.purchase_extras` failing (1587): possible for any reason. It gets the same handling as above.
- Raises BEFORE the attach (`add_user` "no licenses available", `add_supervisor` "no premium supporter licenses") apply nothing. They are unchanged and out of scope.

**(c) Callers and how each one handles the raise**
- **Signup:** `apply_signup_start_code` (`organization.rb:2219-2231`) catches it, logs it scrubbed, and returns `signup_start_code_partial` = `{target:, partial: true, progress: nil}`. Used by `users#create` (`api/users_controller.rb:320`) and `session#google_signup_complete` (`session_controller.rb:1018`). CONFIRMED.
- **After signup:** Add Start Code runs `supervisor_key 'start-<code>'` through `User#apply_supervisor_key` (`user.rb:2914-2920`), which catches every error and logs it. From there it goes `SupervisorKeyProcessor#process_start` (`supervisor_key_processor.rb:140-145`) to `parse_activation_code`. No 500, and nothing tells the person. CONFIRMED. This corrects the 12-30 review's "unverified whether a 500": it is silent.

## Proposal

**Diagnosis.** A failure to grant premium symbols, after the account already has its seat, aborts `parse_activation_code` halfway. The account keeps the seat. The code's usage counter, supervisors, role, locale, symbols, beta access, activation record and home board copy are all skipped. It happens on every use of a sponsored premium-symbols code at an organization with no extras left. It happens on both signup and Add Start Code, and nobody is told.

**Candidates:**
1. **Contain the extras step (chosen).** Extract the two identical extras blocks into one helper. It catches a failure in `add_extras_to_user`, logs it scrubbed, and always does the `activate_for.reload`, so the rest of the code's setup saves as usual. The account ends up exactly as the code describes, minus premium symbols. That is the one thing that could not be granted, and it was already lost today.
2. **Refuse the code up front.** When it asks for premium symbols and no extras are left, refuse before `add_user`. Rejected: it turns a seat the organization did grant into a refused signup. It also races with other signups using the extras, so the catch would still be needed.
3. **Reorder** the counter save and setup to run before the extras call. Rejected: the raise would still escape to the callers' catch-alls, and it moves far more code.
4. **Refuse Premium Symbols at code creation when no extras are allotted.** This is complementary prevention, not a fix: existing codes stay, and extras can run out after a code is made. Left as a possible follow-up.

**Risks:**
- The catch must not skip the reload. If it did, the later `activate_for.save` would overwrite the settings `add_user` and `add_supervisor` wrote: the account would keep `pending: true` and lose `added_org_id`. The tests below check for that.
- The catch is no wider in effect than today's: both callers already swallow every error. It only lets the rest of the setup run.

**Unresolved:**
- Whether the person or the manager should be told that premium symbols were not granted. Today they are not, and they still are not. A flag in the result could carry it later.
- Whether `purchase_extras` can fail halfway and leave extras half-enabled. ASSUMED not, and not load-bearing: the fix neither causes it nor makes it worse.

**Tests (red first), in `spec/models/organization_spec.rb`:**
- With `total_licenses 1`, `total_extras 0`, and a communicator code with `premium`, `premium_symbols`, `locale`, `supervisors`, a `limit` and a `home_board_key`, `parse_activation_code(code, user)`:
  - returns a non-disabled Hash, and does not raise;
  - records `user_ids` on the organization's saved settings;
  - sets the locale and role;
  - links the supervisor;
  - schedules the home board copy;
  - keeps `org.user?(user)` true after a fresh reload.
- The same for a supporter code: the result is `supervisor?`, and the counter and role are saved.
- A users#create spec, end to end: the counter is saved and the locale is applied.

**Mutations that must turn the tests red:**
- Remove the catch: the call raises.
- Skip the reload inside the catch: the attachment check, or the locale, is lost.

## Proposal review (adversary-local, 2026-12-30): proceed with changes

I verified each finding before acting on it:
1. **The reload mutation would have passed the first tests: CONFIRMED.** The organization link is in `UserLink`, so `user?` cannot see a stale save. The tests now read a fresh `User.find` and assert `settings['pending'] == false` and `subscription.added_org_id`. The supporter test also asserts `possibly_premium_supporter`.
2. **Fact (a) and Risk 1 mislabelled: CONFIRMED.** Both are corrected above.
3. **The reload sits inside the `subscription && !extras.enabled` guard, so an account whose extras are already on is never reloaded: CONFIRMED, pre-existing.** This is reachable only through Add Start Code, on an account that already has extras.
   - **Not changed here.** Reloading outside the guard would also throw away edits `process_params` made in memory before it handles the key (`user.rb:3576-3581`). That is a separate trade-off, kept out of this change. Follow-up.
4. **Add Start Code saved the stale record after the swallowed raise: CONFIRMED.** The new spec showed `added_org_id` nil before the fix. A spec through `supervisor_key 'start-<code>'` was added.
5. **"user not attached to org" is reachable through `add_supervisor`'s stale-object reschedule: CONFIRMED** (`organization.rb:832, 851-852`). The helper re-raises unless the account is attached, so that case is handled as before.
6. **What the catch logs:** it logs the error class only. No message is logged, since `add_extras_to_user` messages can carry a user key.
7. **Smaller items, not changed:**
   - The home board copy now runs where it used to be skipped. The same state is already reachable today.
   - `activated_extras` is counted up before `purchase_extras` runs. Pre-existing.
   - Two signups on one code race on `user_ids`. Pre-existing, rare.

## Fix

`Organization.apply_code_extras` replaces the two identical extras blocks in `parse_activation_code`.
- It catches a failure in `add_extras_to_user` and logs the class. It re-raises unless the account is attached.
- It always runs `activate_for.reload` after the attempt, which is where the reload already ran.
- The rest of the code's setup then runs: the counter, supervisors, role, locale, beta access, activations record and home board copy.
- **Trace to the read:** `overrides['user_ids']` is read at the limit check (`parse_activation_code`, "limit && user_ids.length >= limit"). It is written by the activation_settings save that follows the attach block. The helper returns normally before that save on every path except the re-raised not-attached case.

## Verification

- **Red first.** Four specs failed before the fix:
  - `spec/models/organization_spec.rb` "when the code's premium symbols cannot be granted": communicator, supporter, and Add Start Code;
  - `spec/controllers/api/users_controller_spec.rb` "applies the rest of a start code whose premium symbols cannot be granted".
  - All four pass after the fix.
- **Falsified, each from a saved copy of the fixed file:**
  - Removing the catch turns all 4 red.
  - Skipping the reload after a caught failure turns 3 red: communicator, Add Start Code, and users#create. The supporter spec stays green, so it does not pin the reload; the other three do.
- **Suites:** the organization, users, session, organizations-controller and supervisor-key specs: 1333 examples, 1 failure, 3 pending.
  - The one failure, `session_controller_spec.rb:80`, renders a page that needs `app/assets/stylesheets/vendor.css`. That is a gitignored frontend build output this fresh worktree does not have (`.gitignore:34`). It is environmental and unrelated to the diff, which touches only `organization.rb` and specs.

## Dual review of #1715 on `b38d29747`

Preflight `review-preflight.sh pr 1715` exited 0 (`REVIEWED=PR lingolinq/LingoLinq-AAC#1715 at b38d29747e07af93f7b5a579f6167a51d4817888`).

- **`/review-pr`: Approve with follow-ups, nothing that blocks.** Its findings, each verified:
  - **The re-raise branch had no test: CONFIRMED, added.** The new spec "passes the failure on when the account is not attached" stubs the organization as not attached. It fails when the `raise unless` line is removed.
  - **The supporter spec did not pin the reload: CONFIRMED, fixed.** The supporter now starts `pending` and the spec asserts `pending == false` on a fresh find. It fails with the reload skipped.
  - **A wider catch could save half-done extras bookkeeping: FALSE for this diff.** `add_extras_to_user` saves the organization's `activated_extras` before `purchase_extras` runs (`organization.rb:1582-1587`). A later failure was already counted before this change; the later save writes the same value.
  - **Nobody is told premium symbols were not granted:** already listed as not covered.
- **`/adversary-review`: ship, nothing that blocks.** Its one follow-up is the same supporter-reload gap, now fixed. Its checks of the callers, the home board copy, consent and audit found nothing.
- **Run after the additions:** organization, users controller and supervisor-key specs, 883 examples, 0 failures, 2 pending.
