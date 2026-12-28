**Every warning a report prints needs a step that can make it go away.**
The word-choice report flagged 26 strings whose word was already right but whose English after ` [[ ` was old, and
`apply` returned before it looked at that English, so nothing could clear the line. A warning nobody can clear gets
ignored, and then the real case it was added for is missed. When adding a report line, add a spec that runs the
fixing step and then checks the line is gone.
See `lib/ui_word_choices.rb`.
