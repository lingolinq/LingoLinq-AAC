# A background refresh can bring back a change that was already sent

A sync refreshes the account and sends its waiting changes at the same time. If the refresh reads the stored row before the server answers and writes it afterwards, it restores the change that was just taken off, and the next sync sends it again. Protecting the row from being overwritten made this worse, because the refresh now copies the waiting change on purpose. Put every read-then-write of one stored row in a queue (`in_turn`, `app/frontend/app/utils/queued_supervisor_command.js`).

Before treating an error as "the server said no", check what else has the same status. An ended sign-in also answers 400, with `invalid_token`. The installed app receives errors as 200 with the real status inside.

In a browser check, `page.evaluate` waits for a returned promise. A dialog's `open()` promise ends only when the dialog closes, so the check hangs. Do not return it.
