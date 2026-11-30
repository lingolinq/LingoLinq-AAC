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
| Write-freeze comment says browser traffic is GET only | CONFIRMED | Comment fixed; HTML 503 for form POSTs left as follow-up (infra, PR #472 decision) |
| Scanners that click buttons | PLAUSIBLE, same risk as decline already carried | Follow-up |
| `token` not in filter_parameters | CONFIRMED, pre-existing | Follow-up (shared config) |
| Withdrawal leaves `settings['ai_consent']` granted | CONFIRMED, pre-existing, PR's own open question | Follow-up |
| Attested legal docs describe one-click GET | CONFIRMED | Follow-up (governed doc update) |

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

## Follow-up issue drafts

1. **Write-freeze 503 is raw JSON for parent consent form submits.** Return the HTML maintenance
   page for the five consent POST paths (or when Accept prefers text/html on those paths).
2. **Add `:token` to `filter_parameters`.** Consent link tokens are logged in clear from the
   query string and the POST body. Check the substring match against other `*token*` params first.
3. **Decide whether withdrawal clears `settings['ai_consent']`.** Today AI stays blocked only
   through the COPPA and EU hard-gate flags.
4. **Update the attested COPPA docs** that describe one-click GET consent, under the compliance
   docs rules.
5. **Consider a human-interaction signal** on the confirmation forms, and watch grant
   AuditEvent user agents for scanner signatures.
