# Decline checkbox for issue #1416 (2026-11-29)

Slice 1 only. Branch `omer/fix/consent-decline-checkbox`, cut from PR #1369
tip `bfc5a3e`. The monitor, the other four confirmation forms, and the
stronger COPPA signal are not in this change.

## Fact sheet

- (a) Read: `ParentalConsentsController#decline_submit` reads
  `params[:guardian_confirmed]` in `parent_guardian_confirmed?` before
  `User#decline_parental_consent!`. CONFIRMED in the controller. The view
  posts that name only from the checkbox (`check_box_tag`, value `"1"`).
- (b) Shapes: omitted (nil, an unchecked box), `"1"` (the checkbox), and any
  other string such as `"yes"`. Only `"1"` is accepted. An array is not
  `"1"`. CONFIRMED by the request examples.
- (c) `settle_refused_write` still runs only when the model returns false
  after a confirmed submit. A missing box never calls the model and does not
  change `@state`, so the confirm page, the hidden token, and the same form
  action stay. CONFIRMED. The form spec helper posts every named input's
  value, including an unchecked checkbox. CONFIRMED
  (`submit_rendered_form!`). The missing-box example uses its own params hash.

## What landed

The decline confirm form, shared by signup and org offboarding, has a labelled
checkbox. The server rejects anything other than `guardian_confirmed=1`
before the decline write and redisplays the confirm page with an alert.
Successful decline POSTs in the existing controller spec and the existing
overlap example now send that value, because those examples are a completed
decline. Their assertions are unchanged. The helper and the other four forms
are unchanged.
