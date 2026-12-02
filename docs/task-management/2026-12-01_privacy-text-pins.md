# 2026-12-01: privacy text follow-ups from #1282's final review

The final senior-dev review of #1282 (approve with comments) listed seven follow-ups. Each was
checked for whether it is a real problem; only two are fixed here.

## Triage

| # | Follow-up | Decision |
|---|---|---|
| 1 | Pages still say deletion is in effect while a purge is paused; document who may pause and for how long | Skipped: needs a pause to happen (no users, none planned), and the rules are a governance decision, not code |
| 2 | New privacy wording can be machine-translated without review | **Fixed here**: the three keys join `ENGLISH_PINNED_LOCALE_KEYS`, the repo's existing safeguard for reviewed privacy text |
| 3 | Reviewed Spanish for two Article 50 lines | Skipped: the English fallback is intended until a native-speaker review (#1340) |
| 4 | Note consent version 2's content-hash change | Skipped: a comment; nothing reads the hash, and the decision is recorded on #1282 |
| 5 | Check the pause once, not twice | Skipped: cleanup; both checks are correct and tested |
| 6 | The summary-of-changes line leaves out section 1's new stated uses | **Fixed here**: the summary is the notice of what changed |
| 7 | Copy the BAA evidence row before 2027-08-04 | Not code: a dated reminder for someone with production access |

`terms_termination_grace` cannot join the pin list: the pins spec requires every pinned key to have
an inline default in `privacy.hbs`. Its own spec block already turns red if it is machine-translated.

## Changes

- `app/models/word_data.rb`: `privacy_guarantee_thoughts`, `privacy_use_ai_logs` and
  `privacy_summary_changes` join `ENGLISH_PINNED_LOCALE_KEYS`, so `extras:translate_ui_locales`
  skips them until a reviewed translation replaces the `*** ` fallback.
- `spec/lib/privacy_locale_english_pins_spec.rb`: content pins for the three keys.
- The summary-of-changes line names section 1's new stated uses (all 13 locales and the template).
