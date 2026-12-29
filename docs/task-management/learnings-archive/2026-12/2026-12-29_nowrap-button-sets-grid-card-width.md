**A no-wrap button inside a `1fr` grid card sets the width of every card in the column.**
A `1fr` track can't shrink below its content's minimum width, and `.la-btn` is `white-space: nowrap`, so one long translated label
pushed all three pricing cards off a phone screen (Russian: right edge at 529px on a 390px screen) while English fitted. Let the label
wrap in the rule that owns the button (`.pricing-card .cta`, `app/frontend/app/styles/app.scss`), not in `.la-btn`, which
20 template files share. Test a layout with the longest translations, not only English.
