# Labels that stayed in English or showed a raw placeholder

Left over from PR #1660. Three small causes, each confirmed in the code.

| Symptom | Cause | Change |
|---|---|---|
| Caseload Reports button is announced with a raw `%{un}` in translated languages | `usage_reports_for` had two English texts. `i18n.t` fills only the placeholders in the template's own English, and `caseload.hbs` had none | Use "%{un}'s Reports" with `un`, as `user/stats.hbs` does |
| Two Polish labels show `[[` and the English text | The space before `[[` was missing, and `i18n.t` splits on whitespace, `[[`, whitespace | Space added; `mowienia` corrected to `mówienia` |
| Sign-in boxes show English hints | `@placeholder` was a plain string in three places in `login-form.hbs` | Use the existing `username` and `password` keys |

English changes: the hints are now "Username" and "Password" (capitals), and the Reports button is announced as "sam's Reports"
instead of "Usage reports for sam". No new translations are needed.

## Checked

- `tests/integration/translated-labels-test.js`: 4 tests, all fail on a build without the template changes and pass with them.
- `spec/lib/locale_separator_spec.rb`: checks every locale file; fails for `pl.json` before the change.
- After merging develop on 2026-12-30: existing tests matching "login" (102) and "caseload" (61) pass. Template lint passes on the whole frontend.
- Sign-in page and the Google account-link step, production build, 19 languages, Playwright's iPhone 15, iPhone SE (320px) and
  Pixel 7 profiles: every hint fits. The longest (Polish, 135px) has 196px on the 320px phone.
- `i18n.t` escapes the name it inserts, and the attribute escapes it again. That is safe here: `clean_path`
  (`app/models/concerns/processable.rb`) allows only letters, digits, `_` and `-` in a user name.

## Left out

- At 320px wide, the header's Sign In button covers part of the logo in the longer languages. This branch does not touch the header.
- Over 100 other boxes have hard-coded English hints. Many would need new translations.
- The zh `logging_2` consent wording says "opted out" where English says "opted in". Waiting for a decision.
