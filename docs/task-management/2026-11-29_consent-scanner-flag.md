# 2026-11-29: mark scanner-like user agents on consent audits (#1416 item 1)

Branch `omer/feat/consent-scanner-flag`, from `origin/develop` at `0e55269ca`.

This is the smallest first version of the monitor. It is a mark only. It does
not approve, decline, withdraw, revoke, or block.

## There is no email-sent time

There is no stored time for when the consent email was sent. This change does
not add a "within seconds of the email" check, and it does not use
`user.created_at` as a stand-in. `created_at` is when the account was created,
not when the message went out. A `scanner_like_user_agent` value of false means
none of the known markers were in the user agent. It does not mean a person
clicked. Microsoft Safe Links and some vendor scanners send an ordinary
browser user agent, and those fetches are not detected.

## Fact sheet

- (a) READ: nothing in grant, decline, or revoke reads the new key. The value
  is written into the audit hash and later read back from `AuditEvent#data`.
  The write has to be inside the same `AuditEvent.create!`, because `data` is
  `attr_readonly` (`app/models/audit_event.rb:4`). CONFIRMED.
- (b) SHAPES of `user_agent` at the five writes: `nil` (the keyword default,
  and a missing `User-Agent` header) or a String from
  `request.headers['User-Agent']` (`parental_consents_controller.rb`,
  `eu_ai_parental_consents_controller.rb`). A non-string or invalid byte
  sequence returns false and does not raise. CONFIRMED for the controller
  calls. The non-string guard is so a bad value cannot roll back the consent
  transaction.
- (c) CROSS-FILE: the five creates are `decline_parental_consent!`,
  `grant_parental_consent!`, `revoke_parental_consent!`,
  `grant_eu_ai_parental_consent!`, and `revoke_eu_ai_parental_consent!` in
  `app/models/user.rb`. Each hash already stores `'ip'` and `'user_agent'`.
  The decline hash already stores a boolean (`'offboarding'`), and
  `'deletion_scheduled' => false` round-trips
  (`spec/models/user_org_offboarding_consent_spec.rb`). No Resque worker calls
  these five methods. `lib/` is autoloaded unless `RESQUE_WORKER=true`
  (`config/application.rb`). CONFIRMED.

## What landed

`ConsentLinkScanner.scanner_like?` (`lib/consent_link_scanner.rb`) is a pure
function of the user agent. The five creates each store
`'scanner_like_user_agent'` as true or false in that same hash. `'ip'` and
`'user_agent'` are unchanged. The raw user agent is not copied under another
key, and the token is not written into the audit row.

Markers: HeadlessChrome, PhantomJS, Puppeteer, Playwright, Selenium, SlimerJS,
HtmlUnit, Proofpoint, Mimecast, Barracuda, MessageLabs, IronPort, FireEye,
BingPreview. `bingpreview` was added after the pre-edit review. Ordinary
Chrome, Edge, Firefox, Safari, and the Electron shell are false.

## Pre-edit review

[Review](30890b3a-c5d9-438f-a361-ed0b9d9dcf59) on `0e55269ca` before the code
existed. Candidate A was safe to build. Stored false on every successful
write. Returned false for nil, non-strings, and invalid bytes before calling
`downcase`. Asserted `eq(true)` and `eq(false)` on the row for that
`event_type`, not `be_falsey` and not `AuditEvent.last`. Did not treat false
as proof a person clicked.

## Not in this change

No timing check. No change to the other four confirmation forms, the decline
checkbox, or the stronger COPPA signal. No new log line.
