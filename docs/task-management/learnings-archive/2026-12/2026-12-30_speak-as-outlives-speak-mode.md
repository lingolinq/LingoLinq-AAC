# Who Speak Mode is for has to end with the session, and "the session ended" is not the same as "the mode changed"

`speakModeUser` is stored when someone is picked, before Speak Mode opens, and decides `currentUser` the next time it is on.
The exit cleanup cleared three of its four companions and missed that one, so a supporter's own board spoke and logged as the
communicator. Clearing it there alone would have broken two things, because the mode passes through 'default' in the middle
of a session: closing the Modern board editor (`global_transition` -> `toggle_edit_mode`), and leaving a Modern board for a
Basic one (`_was_not_speak_mode`). Observers are synchronous here, so any brief 'default' runs the whole cleanup.

To let go of something "if nothing newer replaced it", mark the pick, not the person: two taps pick the same person twice.

Cite `speak_page_change_done` and `release_speak_choice` in `app/frontend/app/services/app-state.js`.
