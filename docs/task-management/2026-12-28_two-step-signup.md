# Two-step sign-up (2026-12-28)

Branch `traci/feat/two-step-signup`, from `origin/develop` at 23a440a3e.

## Source

DevOps meeting notes of 2026-12-22 (Gemini notes): a speech pathologist needed 16 clicks
from the first registration page to speak mode (target 4). Agreed: compact the sign-up
into 2 steps; drop the country picker (country can come from the IP address); "Create
account" should actually create the account; continue-with-Google should do most of
the work; the card need not be so narrow.

## What changed

Before: up to five screens. Role cards, then country + language + birth date (or the
supporter-type screen), then a method chooser with the terms checkbox, then the email
form. Google added a username screen after the redirect.

After:

1. **About you**: one radio group (Communicator, or Therapist / Parent / Teacher / Other),
   starting on Communicator, on a tinted panel; then birth month and year and preferred
   language as plain fields; optional start code. Continue.
2. **Your account**: the agreement block (terms + AI note + product-improvement opt-in),
   Continue with Google, then the email form (name, username, email, password) and
   **Create Account**, which creates the account. An under-13 birth date shows the
   parent-approval form here instead (no Google, as before).

The Google finish screen now suggests a username from the Google address and checks it
for availability like a typed one (the server would otherwise silently add a suffix).

## Facts (CONFIRMED unless marked)

- Where the country is read: `User#process_params` create branch
  (`app/models/user.rb:3050`) sets `settings['country']` from `params['country']`, and
  computes `eu_under_16` from it. Google: `SessionController#google_start`
  (`app/controllers/session_controller.rb:781`) stores it in the link payload;
  `create_from_google_signup!` reads it. Before this change it was only ever the
  client's picker value.
- Shapes: an ISO alpha-2 string, `XX` ("Other"), or nil. nil and `XX` read as non-EU.
- No IP geolocation existed for signup: `Compliance::JurisdictionResolver` says it was
  "intentionally deferred" (`lib/compliance/jurisdiction_resolver.rb:10`). The only IP
  lookup is the HubSpot tracker's iplocate.io call (`lib/external_tracker.rb:40`), which
  sends the IP to a third party and runs only for marketing-trackable adults. Not reused.
- Production LB backend service `lingolinq-web-be` has no custom request headers
  (`gcloud compute backend-services describe`, 2026-12-28: `customRequestHeaders: null`).
- Server already forces product-improvement off for EU under-16 (`user.rb:3311`,
  `google_authentication.rb:68`).

## Country source now

`LingoLinq::Jurisdiction.country_from_request`: the `X-Client-Region` header, else the
Accept-Language region subtag, else nil (non-EU, as before). Used by public
`users#create` (not when a supporter or org creates an account for someone else) and by
`google_start`. A client-sent country still wins (older app builds).

**Needed before production relies on it**: add the header on the load balancer
(no third party; GCP computes it):

```
gcloud compute backend-services update lingolinq-web-be --global --project lingolinq-prod \
  --custom-request-header='X-Client-Region:{client_region}'
```

Until then production falls back to Accept-Language, which misses EU users whose
browser says `en-US` or a bare language. Dev and staging (Cloud Run domain mappings, no
LB) always fall back. ASSUMED, not verified: whether the LB replaces a client-sent
`X-Client-Region`; either way the trust is the same as the old picker.

## Behaviour changes to note

- The product-improvement opt-in is now hidden and off for every under-16 at signup,
  not only EU under-16, because the form no longer knows the country. It can be turned
  on later in Preferences.
- No `jurisdiction_declaration` is sent; the Compliance Kernel stamp falls back to the
  stored country (`stamp_compliance_profile_from_params!`).
- `restart_google_signup` now returns to step 1, since the OAuth reload lost its answers.

## Not changed (Scot's area, reported)

- Scot noted the under-13 path asks for parent details before Google, "backwards". Under
  13 cannot use Google sign-up at all (server refuses `coppa_age`). Changing that is a
  COPPA decision; left as is.
- Role labels ("User" and "Family/Professional") were raised as "not a big deal"; kept.
- Whether to drop the beta agreement step after signup; not touched.
- Unknown country + under 16 still reads as non-EU (status quo). A protective default
  (treat as EU) is a GDPR Art. 8 policy call.

## Design follow-ups (same day, from review of screenshots)

- Communicator is preselected (`routes/register.js`, through `select_registration_type`
  so role and type stay in step). A type already on the model is kept.
- `.register-panel`: one shared tinted surface for a group of choices, used by the
  step-1 role group and the step-2 agreement block. Birth date and language stay plain
  fields (decided: panels mark choice groups, not ordinary inputs).

## Verification

- RSpec: new specs in `spec/models/lingo_linq/jurisdiction_spec.rb`,
  `spec/controllers/api/users_controller_spec.rb`, `spec/controllers/session_controller_spec.rb`
  were red before the server change (country nil) and green after.
- Ember: `RegisterController` 25/25. The old tests encoded the five-screen flow and the
  picker (the specification this change replaces); each was rewritten against the new
  flow, keeping every guard that still applies. Falsified the taken-username gate and
  the parent-email clear: each test went red with its gate removed.
- Browser (Playwright, 1280 and 390 wide): both steps, the under-13 variant and the
  step-1 errors render. End to end with `X-Client-Region: DE`, a 14-year-old teacher
  signup created the account and landed on the welcome page; stored `country: DE`,
  `eu_under_16: true`, cookies off. The synthetic account was removed with `Flusher`.
- Re-run after the follow-ups: an adult sign-up with Communicator left at its default
  created a communicator account; an under-13 sign-up created an account pending parent
  approval with the parent email stored and showed the "Check with a parent" screen. Both
  synthetic accounts removed with `Flusher`.
- Controller specs also cover the Accept-Language fallback and that a supporter-created
  account does not take the request's country (falsified: dropping the public-only guard
  turns it red).

## Adversarial review (local substitute, 2026-12-28)

`/adversary-review-local`, three slices (server country source, sign-up flow logic,
styles). This is the local substitute; the canonical `/review-pr` and `/adversary-review`
passes did not run here.

**Open, blocks the PR: High, CONFIRMED code path (two reviewers independently).** Until the
production load balancer adds `X-Client-Region`, the only production signal is the first
Accept-Language tag. An EU teen whose browser sends `en-US` or a bare `de` gets no EU
country, so `eu_under_16` is false and AI enablement skips the EU parental-consent gate.
The reverse (a US family on `es-ES`) over-classifies as EU. Nothing changes
`settings['country']` after create, so a wrong guess stays. Decision for Traci: configure
the header before this merges, or choose another default.

Verified facts for that decision: Google's docs say a load-balancer custom header replaces
a client header of the same name, so it cannot be spoofed through the load balancer. The
prod web service's ingress is `all`, so the `*.run.app` URL bypasses the load balancer and
can set the header. That is the same trust the old picker had.

**Fixed in this change (red test first where testable):**
- The Google finish screen offered the product-improvement opt-in to non-EU under-16s.
  Now hidden for every under-16, matching the form (`google_signup_candidates`).
- Create Account on the Google finish screen was enabled while the username check was in
  flight.
- Restarting Google sign-up left the suggested username in the email form.
- The route left `registration_role` empty when the model already had a type.
- Role cards overflowed the panel at 320px and 600px (measured), and at every width with
  long words. Now one per row below 420px, two to 720px, four from 720px, with
  `minmax(0, 1fr)` and a wrapping title. Re-measured at 320 to 1280: none overflow.
- The selected card lost its highlight while focused.
- The role group's name was announced twice (fieldset legend plus inner `aria-label`).
- Specs added: the Accept-Language fallback through the controller, a supporter-created
  account not taking the request country, and a form-sent country beating the request in
  `google_start`.

**Pre-existing, not changed here:**
- `POST /api/v1/users` with a non-hash `user` raises (develop: `NoMethodError`).
- The radio's own focus outline is overridden by the global focus ring; forced-colors mode
  may not show the checked radio.
- A terms box ticked on the 13+ form stays ticked after going Back to an under-13 date.

**Refuted or no action:** removed and renamed classes are not used anywhere else;
`.register-page` at 640px does not affect the beta-welcome pages (their frame sets 760px
later); there are no dark-mode rules for register-*; new text colours pass AA.

## Start-code fixes (added to this PR at Traci's request, 2026-12-28)

Facts (CONFIRMED):
- The app's `$.ajax` wrapper rejects with `{fakeXHR, message, result}` and keeps an HTTP
  error body on `fakeXHR.responseJSON` (`utils/extras.js`, documented in
  `utils/api_error_message.js`). `routes/register.js` read `err.errors[0]`, so neither the
  start-code error nor the blocked-email error was ever recognized. Reproduced: a bad code
  showed "There was an unexpected error while registering".
- Every effect of a start code happens in `Organization.parse_activation_code(code, user)`
  after the account exists (`users_controller.rb` create); `User#process_params` reads no
  start code. Email signup checks the code first and skips the self-signup AI consent
  record when there is one.
- Google sign-up never carried a start code: `continue_with_google` sent none,
  `google_start` read none, `google_link_config` kept none.
- The register page never read `google_error`, so every refused Google start
  (`birthdate_required`, `coppa_age`, `terms_required`) came back with no message.

Changes:
- `utils/signup_error.js` maps a failed save to the start-code / blocked-email /
  generic message, reading the body through `apiErrorBody` (new named export in
  `utils/api_error_message.js`). The start-code message has an "Edit start code" link
  back to the field on step 1.
- Google: `continue_with_google` sends the start code; `google_start` refuses an invalid
  or disabled one before sending the person to Google (`google_error=start_code`) and
  stores a valid one; `google_link_config` keeps it; `google_signup_complete` applies it
  once the account exists and, as email signup does, records no self-signup AI consent.
- The register page shows why a Google start was refused, on step 1, and opens the
  start-code field for `start_code`. New string: `google_signup_under_13`.

Verification: red first for each (5 Google start-code specs, 4 signup-error util tests,
3 controller/route tests). Browser: a bad code on the email path now shows "Please
re-check the start code" with the link, which returns to step 1 with the code in the
field; no account is created. Google start posted straight to this worktree's Rails
(the frontend dev server sends `/auth/*` to port 5000, `app/frontend/server/index.js`)
redirects a bad code to `/register?google_error=start_code` and a valid request to
Google; the page then shows the message with the field open.

## Load-balancer header: not applied

`gcloud compute backend-services update lingolinq-web-be ... --custom-request-header=
'X-Client-Region:{client_region}'` was refused (`compute.backendServices.update` needs
the `prod-network` PAM grant). Requesting the grant from the agent was blocked by the
permission classifier, so Traci requests the grant and runs the command. Until then the
High finding above stands for production.

## Review of the start-code commit (local substitute, 2026-12-28)

**Fixed (red test first):**
- **Critical, CONFIRMED, my regression.** `google_start` reused the local `code`, which
  holds the OAuth state nonce, for the start-code check. With a valid code, the lookup hash
  (organization record, the account ids that used the code, the code's overrides) became
  the OAuth `state` sent to Google and the Redis key, and the state lost its CSRF role. The
  spec stubbed `authorization_url` and ignored the state argument, so it passed. Renamed to
  `start_check`; the spec now asserts the state is the String nonce that was stored.
  Reproduced red: the state was the lookup hash.
- **Low.** `start_code` is a top-level POST param on `/auth/google/start` and was logged in
  plain text. Added `:start_code` to `filter_parameter_logging.rb`; checked that
  `ParameterFilter` now shows `[FILTERED]`.

**Open, for Traci (since resolved, see "Start-code follow-ups" below):**
- **Medium, CONFIRMED.** The code is checked at `google_start` but applied minutes later in
  `google_signup_complete`. If it is disabled or hits its limit in between,
  `parse_activation_code` attaches nothing, and the self-signup AI consent record is still
  skipped (gated on the code being present). Fix: gate the skip on the activation result.
- **Medium, PLAUSIBLE.** A raise from `parse_activation_code` after the Google account is
  created (for example a premium code with no licenses left) gives a 500 with the account
  half-finished and the link not cleared. users#create can raise the same way.
- **Medium, CONFIRMED (gap widened).** users#create writes a `user_creation` AuditEvent with
  `via_start_code` and `organization_id`; `google_signup_complete` writes none, and Google
  accounts can now be attached to an organization.
- **Low, PLAUSIBLE.** `google_error` is a sticky query param; coming back to /register by a
  link can restore an old message. Only `continue_about` clears it.
- **Low, pre-existing.** `routes/index.js:388-393` has the same `err.errors[0]` reading.

Stopped here under Rule #0 item 13: two self-inflicted errors in this stretch (the
"Edit start code" link placed in an unreachable branch, then the reused `code`).

## Load-balancer header: applied (2026-12-29)

At Traci's request: a 30-minute `prod-network` PAM grant, then
`gcloud compute backend-services update lingolinq-web-be --global --project lingolinq-prod
--custom-request-header='X-Client-Region:{client_region}'`. `describe` now shows
`customRequestHeaders: [X-Client-Region:{client_region}]`; `app.lingolinq.com/` and
`/api/v1/health` answer 200 afterwards. Production code ignores the header until this
branch ships. This closes the High finding for production; dev and staging still fall back
to Accept-Language (no load balancer).

## Start-code follow-ups (2026-12-29, at Traci's request "if the need is real")

Each finding re-checked against the code before fixing:
- **Code stops working between google_start and account creation: real, low likelihood.**
  `parse_activation_code` marks a code disabled at its limit or expiry
  (`organization.rb:2081-2085`); a disabled code attaches nothing, but the consent record
  was still skipped. Now `Organization.apply_signup_start_code` returns the activation only
  when it attached, and both signup paths skip the self-signup consent only then.
- **Applying the code raises after the account exists: real, likely once districts run out
  of seats.** A premium code with no seats left raises "no licenses available"
  (`organization.rb:1495`). Email signup returned a 500 with the account created (a retry
  then hits "username taken"); Google signup was left half-finished. The helper logs the
  error class and returns nil, so signup finishes as a self-signup.
- **No account-creation audit on Google signup: real (LL-d35cbdb313 said every account).**
  `AuditEvent.record_user_creation` (moved from users#create, same `create!` call and
  fail-open) is now called by both paths, with the attached organization.
- **Stale `google_error`: real, cosmetic.** `routes/register.js` `resetController` clears it
  on exit.
- **`routes/index.js` reading `err.errors[0]`: not reachable.** No template on the index
  page sends `saveProfile`; only register.hbs does, and its own route handles it. Left as is.

Tests, red first: Google signup writes the audit event; a code that stopped working
records the consent; no seats left still finishes (Google and email); a supporter code
records no consent; leaving the page clears `google_error`. Falsified: the controller's
consent gate only shows on a supporter code (a communicator code attaches the account as a
user, which `record_registration_ai_consent!` already declines at `user.rb:1725`), and the
supporter test fails without the gate. Two existing tests pin how the audit is written
(`AuditEvent.new` arguments, `AuditEvent.create!`); the code keeps those call shapes rather
than the tests being changed. An earlier "no consent" assertion was vacuous (no disclosure
version was sent, so nothing would be recorded either way); it now sends one.

## Review of c9f7bd7d1 (local substitute, 2026-12-29)

No Critical or High. Re-check of a2c630667: clean.
- **Medium, CONFIRMED, fixed.** A code can raise after attaching the account: `add_user`
  takes a seat, then `add_extras_to_user` raises "no extras available". The helper returned
  nil, so the account the district sponsors was audited with no organization. Now the
  rescue reloads the user and, if the code's organization has the account as a user or
  supervisor, returns `{target:, partial: true}`, so callers record it as attached. The log
  line carries a scrubbed message, not only the class. Spec, red first: "records a start
  code that attached the account before failing as attached".
- **Low, PLAUSIBLE, covered by that fix.** The stale user record saved after a partial
  attach (`user_board_provisioner.rb:39`): the rescue now reloads it.
- **Low, CONFIRMED, open.** A signed-in creator whose code could not be applied gets a
  success with no attachment and no flag in the response. Before, they got an error.

## 2026-12-29: Codex review finding (P2), Google finish did not wait for the start code's home board

- **Verified real.** `Organization.parse_activation_code` schedules a shallow home board copy for a code with a home board and no library, and hands back its `:progress` (`app/models/organization.rb`, the `else` of `if full_library`). That copy sets the home board without `only_if_unset` (`User#store_home_board_pref`). Email signup returns it as `start_progress` and waits for it (`routes/register.js`). `session#google_signup_complete` discarded it and signed in at once, so a board picked during the copy could be overwritten. This only became reachable in this PR, because Google signup now carries start codes.
- **Fix.** `google_signup_complete` returns `start_progress` next to `token` (through `finish_google_link_json`'s new `extra`). `saveGoogleSignup` tracks it and shows "Handling Start Code...", then signs in. Unlike the email path, a failed copy still signs in: the account and token already exist, and a stuck page would be worse than a missing home board.
- **Red first.** The spec `hands the Google finish the start code's home board job` and the controller test `waits for a start code's home board copy` both failed before the fix and pass after it. The full-library case (no wait, decision H3) is pinned as a characterization spec.

## 2026-12-29: canonical dual review (both passes on fdb9cb4cb)

Preflight: `review-preflight.sh pr 1682` exited 0 (`REVIEWED=PR lingolinq/LingoLinq-AAC#1682 at fdb9cb4cb3c89691e0e2cea25332f3ddf9966f20`).

- **`/review-pr` (senior-dev): Approve with follow-ups, no fix-before-merge.** I checked each of its PLAUSIBLE findings:
  - **Progress wait could hang: partly true.** A failed poll ends after six tries with `errored` (`utils/progress_tracker.js` `check`), which is terminal, so the page signs in. Only a job that never leaves `pending` (queue down) waits indefinitely. This is a Low follow-up, the same as the email path.
  - **Username check stuck on `checking`: false.** The error branch sets `{exists: false}` (`models/user.js` `check_user_name`).
  - **`signupError` loses `err.errors`: false.** The adapter's `ajax` returns the patched `$.ajax` (`adapters/application.js:45-46`), so the rejection is the `{fakeXHR, result}` shape.
  - **`google_auth_failed` missing: false.** It is in `public/locales/en.json`.
  - **User-owned code skips consent:** the same as the adversary's Medium below.
- **`/adversary-review`: ship with follow-ups, no fix-before-merge.** Its findings:
  - **Medium, CONFIRMED, follow-up.** A supporter start code, or a start code owned by a user, records no registration AI consent, and no organization covers that account: `Organization.ai_consent_orgs_for` excludes supervisor attachments, and `organization.rb:2244`. This fails closed: AI stays off, and the person can turn it on in the app. On develop, email signup already skipped consent for any start code (`users_controller.rb:295`); this PR narrows that. On Google it is new. The fix would drop the outer `start_code_applied` gate and let `record_registration_ai_consent!`'s own attached-org guard (`user.rb:1729`) decide. It is not applied: it reverses a spec written in this PR ("records no self-signup consent when a supporter start code attached the account") and changes consent behaviour, so it waits for Traci's OK.
  - **Low:** a partial start-code apply does not save the code's `user_ids` counter or apply the role, locale and home board. This existed before; it used to be a 500.
  - **Low:** the Google finish wait has no timeout (above).
- **Your call (senior-dev pass), for Scot:** unknown country + under 16 is treated as non-EU. This is unreachable at the adults-only stage.

## 2026-12-29: consent fix for supporter and user-owned start codes (Traci's OK)

- **The fix:** both controllers now call `record_registration_ai_consent!` on every public signup. They no longer skip it whenever a start code applied. The method's own guard declines an account that an organization seat covers (`Organization.attached_orgs(self).any? { |o| o['type'] == 'user' }`, `user.rb:1729`). A supporter code, or a code a person owns, is covered by no organization, so the consent the person agreed to is now recorded.
- **Specs, red first:**
  - Reversed with approval: "records no self-signup consent when a supporter start code attached the account" became "records the self-signup consent when a supporter start code attached the account".
  - Added on both paths: a supporter code and a code a person owns each record consent.
  - Added on users#create: a seated communicator code records none.
  - The four new cases failed before the fix.
  - The seated, half-applied and stale-code specs pass both before and after. The seat is declined by the method guard now, not by the controller.
- **Run:** session, users, jurisdiction and audit_event specs, 704 examples, 0 failures; user model consent specs, 56 examples, 0 failures.
