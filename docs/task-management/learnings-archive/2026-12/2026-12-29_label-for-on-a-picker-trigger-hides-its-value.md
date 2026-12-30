**A `<label for>` on a picker's trigger button replaces the button's name, so the current choice is no longer heard.**
Chromium names a labeled `<button>` by the label alone ("Dwell Type"), not its text ("Mouse Dwell"), so fixing a
mis-pointed `for` on a BoundSelect or ModernSelect trades the value for the label. Keep both: the trigger points
`aria-describedby` at its own value text, and only `@aria_label` puts the value in the name ("Skin tone, Spanish"),
where a description would say it twice (`app/frontend/app/components/bound-select.hbs`).
