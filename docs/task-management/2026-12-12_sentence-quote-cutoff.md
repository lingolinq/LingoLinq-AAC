# A shared sentence's reply quote ignores the logging cutoff (accepted, documented)

Date: 2026-12-12. Problem P9 from the staging check pass after the 2026-12-11 promotion (#1536).

## What

With communicator C at a 0-hour logging cutoff, supervisor S2 still saw, in C's inbox, the quote of a sentence C had
shared only with supervisor S1 (a reply from S1 quoting it). A quoted note was hidden from S2, as intended.

## Why (code)

`LogSession.reply_quote_readable?` (`app/models/log_session.rb`): a quoted note goes through `readable_by?`, which
applies `effective_logging_cutoff_for`; a quoted sentence passes when the reader is in its `share_user_ids`, else
falls back to `User#logs_readable_by?` (`app/models/user.rb:3868`), which checks supervision and private logging but
not the cutoff.

## Decision

Traci, 2026-12-12: leave it and document it. It needs two supervisors, a sentence shared with only one of them and
quoted in a reply, a cutoff that hides it from the other, and private logging off; the reader is already a linked
supervisor; shared sentences are viewable by link (`app/models/utterance.rb:16`); and before #1423/#1486 every quote
showed to everyone. Production has no real users yet. The code comment at the sentence branch records this.

Revisit if organizations start using the cutoff to restrict individual supervisors: apply the cutoff to the
sentence's time for readers it was not shared with, plus a spec.
