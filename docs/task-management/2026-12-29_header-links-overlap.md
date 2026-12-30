# Signed-out header links slide under the buttons in translated languages

Found by the review of PR #1677 and confirmed on dev.

## Cause (measured on dev, signed out)

`.app-navbar .la-topbar-nav` (`app/frontend/app/styles/app.scss`) is positioned over the centre of the bar, outside the normal flow, so
nothing stops it running under its neighbours. English always has room. Longer labels don't: at 1080px (an iPad held sideways) "Basic
Access" was fully covered by "Try Free" in Spanish and Russian, and a tap on it opened sign-up. The menu button only appeared at 1024px
and below.

## Change

`{{fit-or-menu}}` (`app/frontend/app/modifiers/fit-or-menu.js`) on the links, built like `fit-or-select`, which does this for tab strips:

1. Links that clear the logo and buttons stay where they were.
2. If not, they move to the middle of the space between the two.
3. If they are wider than that space, they are hidden and the menu button shows. Try Free and Sign In stay.

The links stay on one row at every width. They could wrap to two rows from 1220px.

A wider breakpoint was rejected because it would take the links away from English for nothing. Normal flow alone was rejected because the
Spanish links need 790px and about 610px is free at 1080px.

## Checked

Production build, local server, Chromium. `/about` in all 19 languages at 15 widths from 1024 to 1920px, each going wider and narrower:
570 cases. No overlap, every visible control can be tapped along its whole width, and there is always either the links or the menu button.
In the 9 languages that show the menu at 1080px, tapping Basic Access in it opens `/offline-boards`.

Widths tested where the menu now shows (above 1024px): Spanish and Russian to 1280; French, Ukrainian and Uzbek to 1220; Portuguese to
1133; Polish, Irish and Japanese to 1100; German, Arabic and Haitian Creole at 1025. Never in English or the other six.

The header font falls back to one with Arial's widths here. Not checked: real iPads, Safari.

The adversarial review also ran it in WebKit and Firefox and found nothing that blocks. English positions matched dev at 186 checks from
1025 to 1920px. In WebKit, Arabic shows the menu at 1080px too, because its fallback font is wider. From its findings: a test that renders
the real header, a test for the logo side, and `aria-expanded` on the menu button, which was empty when open and missing when closed.
Known and left: on a very slow connection the links can show for about 0.2 seconds before the menu button replaces them.
