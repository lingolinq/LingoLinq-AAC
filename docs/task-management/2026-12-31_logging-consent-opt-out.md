# Logging consent: opting out on Preferences, and the Chinese text (PR #1723)

## The bug

On Preferences, turning logging on opens the "Logging is Enabled" dialog, which has its own sharing, public data set and
location boxes. On the old code, ticking Share there and closing the dialog left the page showing Share **unticked**, while
Save sent it as **on**. Unticking it on the page did not help. Reproduced in
`app/frontend/tests/integration/preferences-logging-consent-test.js`, which runs the real dialog, page controller and save code.

## Facts (all CONFIRMED)

- **Read:** Save writes a preference only if the page's copy differs from its copy at load
  (`app/frontend/app/controllers/user/preferences.js`, `savePreferences`). The server uses `allow_log_reports` for research
  sharing (`app/models/log_session.rb`, `lib/stats.rb`) and to keep inactive accounts up to 36 months
  (`app/models/concerns/subscription.rb`, `inactivity_deletion_exempt?`).
- **Shapes:** true, false, or never set. Two writers on this page: the page's boxes, and the dialog, which wrote to the account record.
- **Timing:** the page copied the dialog's values when the dialog's promise resolved, but the dialog wrote them later, as it was
  removed. So the page copied the "off" set when the dialog opened. The record kept "on", and off equals off, so Save skipped it.
- Cancel had the same leak: the choice was already on the record.

## The fix

1. The page gives the dialog its own unsaved preferences, not the account record. There is one copy, so nothing to sync.
2. The dialog records Share and public data set as each box changes, not only as it closes. Closing happens during a redraw, and
   Ember refuses to change a value the page has already drawn. The first version of the fix failed the new test for this reason.

Three more, found in review (each has a test that failed first):

3. Unticking only Share left the hidden public data set choice saved as on. It now goes off with Share, on the page and in the dialog.
4. After a failed save the record keeps the choice, so going back to the value at load was skipped and the account was saved as on.
   The page now remembers what it wrote, for simple on/off, number and text preferences, including the ones stored per device.
   Leaving by a link after a failed save now saves again, even if the page is back to its values at load. Before, the record kept
   sharing on and the next save of that account sent it. Cancel after a failed save takes those values back off the record.
5. Going from one person's Preferences (logging off) to another's (logging on) opened the dialog by itself and reset their sharing,
   which leaving the page then saved. The dialog now opens only for a change made on the page.

Rejected: comparing with the record's current value in `savePreferences`. It leaves the page showing the wrong state and leaves the
Cancel leak, and a stale page could undo a choice made on another device. Also rejected: copying after a delay, which depends on redraw timing.

The dialog's other two callers (sign-up setup and the statistics page) pass the account record and `save: true`. A tick now reaches the
record at once instead of on close; closing still applies the final choices and saves once.

## Not fixed

- Turning logging off again before saving hides the sharing boxes but keeps their values. What should happen to sharing when logging
  is off is a product decision.
- Cancel after a failed save does not put back lists and objects (home board, sidebar, substitutions, voice settings), so for example
  a cleared home board can still be sent by the next save. Same as before this PR.
- Cancel pressed while Save is still running, when that save then fails, puts nothing back. Same as before this PR.
- In the dialog opened from setup or statistics, a slow first save can overwrite the location box. Same as before this PR.
- Chinese `logging_3` still calls the page 首选项 or 偏好设置, and 首選項 in zh_TW ("Preferences"), as the English does. For #1525.
- Research details typed in a first dialog are kept if the dialog is opened again and left blank.
- German, French and possibly Russian `logging_2` use words for "registered" where English says "opted in". For #1525.

## Chinese text

- `zh` said people who opted **out** are kept longer; English and the code say opted **in**. `zh` and `zh_TW` also left out "opt out".
- Closing tags were written `</ b>`, which a browser reads as a comment, so the bold ran on. Six texts in `zh`, one in `zh_TW`.
  Only `logging_1` and `logging_2` are used in the app today. `spec/lib/locale_separator_spec.rb` now checks for it.
- The opt-out sentence named a page the menu calls something else. It now says "settings page" (设置页面 / 設定頁面), as in English.
- Irish `logging_1` had a second `<b>` where the bold should start, so its bold ran on too. The first one is removed, and the spec
  now also checks that every `<b>` is closed.
- No native speaker has read the new wording.
