# PR #1369 adversarial review and fixes (2026-11-29)

PR #1369 (KAN-120) turns the emailed parent consent links into a GET
confirmation page plus a POST that writes. An `/adversary-review` at
b7844e318 found no Critical or High items. This log records which findings
were checked, what was fixed on the branch, and what was left as follow-up.

## Learnings consulted

Grepped `LEARNINGS.md` and `learnings-archive/` for parental consent,
`with_lock`, double submit and referrer. The EU AI consent entry
(2026-07-14: mirror the COPPA token, `with_lock` and AuditEvent patterns) and the
decline landing-page entry applied. None covered a double submit.

## Findings, re-checked against the code

| Finding | Verdict | Action |
|---|---|---|
| Double-click shows "Link invalid" after success | CONFIRMED by red spec: the context is read outside the lock (`parental_consents_controller.rb` prepare_*_context), and the model no-ops under the lock (`user.rb` grant/revoke/decline methods) | Fixed |
| Rendered form and revoke Referrer-Policy untested | CONFIRMED: Referrer-Policy asserted only on the complete GETs and decline; every POST spec hand-builds params | Fixed (new request spec) |
| Expiry rule copied into both controllers | CONFIRMED | Fixed (one concern; `declinable?` uses it) |
| Write-freeze comment says browser traffic is GET only | CONFIRMED | Comment fixed; then the HTML 503 for the five consent form POSTs was fixed too (browser POST with Accept text/html to those exact paths only; all other mutating requests stay JSON per PR #472) |
| Scanners that click buttons | PLAUSIBLE, same risk as decline already carried | Follow-up |
| `token` not in filter_parameters | CONFIRMED, pre-existing | Fixed with Traci's go-ahead: `:token` added; real dev log showed 0 raw tokens after |
| Withdrawal leaves `settings['ai_consent']` granted | CONFIRMED, pre-existing, PR's own open question | Fixed, Traci decided 2026-11-29: both withdraw POSTs call `revoke_ai_consent!(source: 'parent')` |
| Attested legal docs describe one-click GET | CONFIRMED | Follow-up: `PARENTAL_CONSENT_EMAIL.md` is attested (needs Scot's re-attestation); `COPPA_VERIFICATION_2026-04-26.md` is superseded and the 2026-09-17 doc is a dated snapshot, so neither is rewritten |

## Fact sheet for the double-submit fix

- (a) Read: `prepare_complete_context`, `prepare_revoke_context`, `prepare_decline_context` read the
  user before the model's `with_lock` (CONFIRMED). The model re-reads under the lock and returns
  false on a no-op (CONFIRMED, `User#grant_parental_consent!`, `#revoke_parental_consent!`,
  `#decline_parental_consent!`, `#grant_eu_ai_parental_consent!`, `#revoke_eu_ai_parental_consent!`).
- (b) Shapes after a false return: already granted, revoked or declined by the overlapping
  request; token rotated by a new consent request; link expired in the gap. Re-running the
  context method resolves each to already-done or invalid (CONFIRMED by reading each method).
- (c) The views render the already-done states for @state values the context sets (CONFIRMED,
  the complete, revoke and decline templates).

Candidates: (A) re-resolve the page after a refusal, falling back to invalid; (B) have the model
return a reason code (four model API changes); (C) disable the button with JavaScript (the layout
has none, and it does not close the server race). Chose A.

## Verification

- Red first: the five race examples in `spec/requests/parental_consent_confirm_form_spec.rb`
  failed on b7844e318 with the parent shown "Link invalid"; the five form examples passed.
- After the fix: those seven related spec files, 111 examples, 0 failures.
- Mutations, each red then restored: settle helper reverted (5 failures), COPPA revoke back to
  no-referrer (1), EU revoke hidden token renamed (1), EU complete form pointed at the COPPA path (1).

## Second round: follow-ups fixed in the PR

Each change had a red spec first and a mutation check after:

- Write-freeze HTML page: `spec/features/write_freeze_spec.rb` (red: JSON body; mutations: drop the
  path anchor, drop the Accept check, each 1 failure).
- AI consent revoke on withdrawal: `spec/requests/parental_consent_confirm_form_spec.rb` (red:
  `ai_consent_granted?` still true; mutations: remove either call, 1 failure each). An account-only
  approval still withdraws and writes no `ai_consent_revoke`.
- `:token` filter: `spec/initializers/filter_parameter_logging_spec.rb` (mutation: remove it, 1 failure).
- Related specs after all changes: 323 examples, 1 failure, `spec/features/throttling_spec.rb:87`.
  It passes on develop in the main checkout; in the worktree it is a 500 from
  `couldn't find file 'vendor.js'` (no compiled Ember assets), not this diff.

## Real-browser double-click (2026-11-29)

Rails from the worktree on 127.0.0.1:5369 in development (forgery protection on), fake accounts
in the local dev database, Playwright Chromium, Firefox and WebKit.

- Direct to Rails, 18 runs (Playwright `dblclick`, and two clicks 30 ms and 150 ms apart): every
  run ended on "Thank you". No overlap happened: a native double-click is coalesced into one POST,
  and Rails answered in about 30 ms, before a second click landed.
- Through a local proxy that holds the first consent POST until the second arrives and forwards
  both together, with raw mouse clicks 150 ms apart: Chromium and WebKit send two POSTs (the first
  cancelled in the browser, still processed by the server); Firefox ignores the second click while
  a submit is pending and sends one.
  - With the fix: approve (COPPA, EU), withdraw (COPPA, EU) and decline all ended on a correct
    page ("Thank you", "Consent already recorded", "Consent already withdrawn", "Decline already
    recorded"). Each account had exactly one grant, one withdrawal and, after withdrawal, one
    `ai_consent_revoke` AuditEvent.
  - With the old behaviour restored in the running server: 5 of 6 approvals showed "Link invalid
    or expired" with the consent saved. Restored from git afterwards.
- The dev log showed 51 filtered URLs, 119 filtered parameter lines and 0 raw tokens.
- Cleanup: the 80 mail jobs and 50 `track_boards` jobs these accounts queued were removed by exact
  entry; all four dev queues returned to their starting lengths. The fake accounts (ids 1_1195 to
  1_1244, `example.com` emails) remain in the local dev database.

## Follow-up issue drafts

1. **Consider a human-interaction signal** on the confirmation forms, and watch grant
   AuditEvent user agents for scanner signatures.
2. **Re-attest `docs/legal/PARENTAL_CONSENT_EMAIL.md`** (Scot): it describes the GET as the
   completing click.

## Third round: reviews of the follow-up commits (2026-11-30)

After merging develop (bead2744e; the only conflict was this month's learnings file, both sides kept),
`/review-pr` (fresh agent, `REVIEWED=range e4d5b7b3c ... 9bbdb85e9`) and `/adversary-review` both
approved with comments, no Critical or High.

Fixed:
- A non-ActiveRecord error in the AI revoke after a committed withdrawal gave the parent a 500 and
  dropped the withdrawal email (`AuditEvent` has a `before_save`, so more than AR errors can raise).
  The helper now rescues any error and logs it; the email is queued before the AI revoke.
- A failed AI revoke was never retried. Every submit of a withdrawn link now (re)tries it; it no-ops
  once landed.
- Spec gaps the adversary's mutations found: reason strings now asserted; write-freeze carve-out
  checked against a prefixed path, a PUT and an explicit `*/*`. Red first for the two failure-path
  examples; mutations (AR-only rescue, no retry, no leading anchor, no POST check) each red.
- Checked and not an issue: the maintenance page has no refresh or link back to the current URL.

Follow-ups, not in this PR:
- The `ai_consent_revoke` AuditEvent carries no IP, user agent or link to the withdrawal record.
- Consent link tokens can still appear in request logs outside Rails (details for Scot, not public).
- A COPPA parent cannot withdraw only the AI data-sharing consent without withdrawing the account
  (pre-existing; check support and admin tooling first).
- `:token` also hides `tokens_sent`, `tokens_received` and `consent_token_expires_at` in `inspect`
  output and SQL logs (accepted).
