# Labels that stayed in English or showed a raw placeholder

Left over from PR #1660. Three small causes, each confirmed in the code.

| Symptom | Cause | Change |
|---|---|---|
| Caseload Reports button is announced with a raw `%{un}` in translated languages | `usage_reports_for` had two English texts. `i18n.t` fills only the placeholders in the template's own English, and `caseload.hbs` had none | Use "%{un}'s Reports" with `un`, as `user/stats.hbs` does |
| Four Polish labels show the English text too | Two lacked the space before `[[` (`i18n.t` splits on whitespace, `[[`, whitespace); `app_speak_mode` and `exclaim` had no `[[` at all | Separator restored; `mowienia` corrected to `mówienia`; `exclaim`, the text of a small alert badge, is "!" instead of "Wykrzyknik !" |
| Sign-in boxes show English hints | `@placeholder` was a plain string in three places in `login-form.hbs` | Use the existing `username` and `password` keys |

English changes: the hints are now "Username" and "Password" (capitals), and the Reports button is announced as "sam's Reports"
instead of "Usage reports for sam". No new translations are needed.

## Checked

- `tests/integration/translated-labels-test.js`: 4 tests, all fail on a build without the template changes and pass with them.
- `spec/lib/locale_separator_spec.rb`: checks every locale file for a missing space and, where the English has more than one word, for a missing separator; both checks fail for `pl.json` before the change.
- After merging develop on 2026-12-30: existing tests matching "login" (102) and "caseload" (61) pass. Template lint passes on the whole frontend.
- Sign-in page and the Google account-link step, production build, 19 languages, Playwright's iPhone 15, iPhone SE (320px) and
  Pixel 7 profiles: every hint fits. The longest (Polish, 135px) has 196px on the 320px phone.
- Sign-in page on an Android 15 emulator (Chrome 124, 412px wide) in German, Russian, French, Polish, Uzbek and English: hints
  translated and fit; the longest needs 134px of 289px.
- `i18n.t` escapes the name it inserts, and the attribute escapes it again. That is safe here: `clean_path`
  (`app/models/concerns/processable.rb`) allows only letters, digits, `_` and `-` in a user name.

## Left out

- At 320px wide, the header's Sign In button covers part of the logo in the longer languages. This branch does not touch the header.
- Over 100 other boxes have hard-coded English hints. Many would need new translations. The user name and password boxes in
  `new-user.hbs` and `add-supervisor.hbs` would not: `user_name` and `password` are already translated.
- Irish and Japanese use one word for the visible "Reports" label and another in its spoken name; Arabic and Haitian Creole use the same
  word in a different form. A voice command may miss the button. A translation fix, for #1525.
- The zh `logging_2` consent wording said "opted out" where English says "opted in". Traci approved the correction on 2026-12-31;
  fixed on `traci/fix/zh-opted-in-wording`. "Opted in" is what the code does: `inactivity_deletion_exempt?`
  (`app/models/concerns/subscription.rb`) keeps accounts with `allow_log_reports` on for up to 36 months. Others are due after 12, or after 4 weeks once a free trial has expired.
- The same text in zh and zh_TW left out "opt out": zh said "you can choose here or on the preferences page", zh_TW had no verb. Both now say it (选择退出 / 選擇退出).
  No native speaker has read the new wording.

## Adversarial review (2026-12-30)

Three passes (one before the push, then a senior-dev and an adversarial pass on the PR), nothing blocking. The third and fourth Polish
labels came from them and are fixed here. Also noted: Polish `speak_mode_as_user` shows "Tryb mowy (as sam)", a half-finished translation.
