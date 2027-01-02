# A name inside a translated label comes out HTML-escaped

`i18n.t` and `{{t}}` escape the values they put into a string, and Ember escapes an attribute again. So
`aria-label={{t "Remove %{name}" name=item.title key="..."}}` is read aloud as "Remove Mom&#39;s visit". Put the name
beside the translated word instead: `aria-label="{{t "Remove" key="remove"}}, {{item.title}}"`. Test it with a name that
has an apostrophe; a plain name hides the problem.

Before naming an icon button after its row, read the action it runs. The trash link in a goal sequence passes the row's
goal, but the action ignores it, so "Delete <that goal>" would have been a false promise.
