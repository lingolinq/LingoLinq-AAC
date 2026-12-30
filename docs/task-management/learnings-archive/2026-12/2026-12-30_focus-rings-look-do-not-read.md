# Look at a focus ring; the computed style is not enough

The global ring is a `box-shadow` with `!important` and one id. A rule with more ids that sets its own `box-shadow`
`!important` (the header buttons do, once per theme and once more for the Basic view) removes it without any warning. Set
the ring inside each of those rules.

A ring can also be right in the computed style and still not show. A box that fills the screen has its ring off screen,
and an inset outline on it is covered by any positioned child. The Features page needed an `::after` layer. A screenshot
showed the difference; `getComputedStyle` said both versions were fine.
