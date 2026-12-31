# A rule with more ids can hide the focus ring

Date: 2026-12-30. Surface: `app/frontend/app/styles/app.scss`, focus, keyboard.

The global ring is `#within_ember *:focus-visible:not(...)` with `box-shadow ... !important`: one id. Any rule with two or
more ids and `box-shadow: none !important` on `:focus-visible` (or on the element itself) removes the ring without a
trace, and `outline` is off everywhere, so nothing is left. The account menu button lost its ring that way.

When you write `:hover, :focus-visible { box-shadow: ... !important }`, set the ring inside that rule
(`&:focus-visible { box-shadow: ... }`), and check each theme's version of the rule: the dark and midday ones are more
specific than the light one. A rendering test does not load the CSS, so look at it in the running app.
