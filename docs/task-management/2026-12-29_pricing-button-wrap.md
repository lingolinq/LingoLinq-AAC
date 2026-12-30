# Pricing buttons run off the screen on phones

Found in the on-screen check of PR #1660 (translated text in 12 languages).

## Cause (verified in the browser)

The pricing card buttons are `cta secondary la-btn la-btn--badge` (`app/frontend/app/templates/pricing.hbs`). `.la-btn` sets
`white-space: nowrap`, so a long label can't wrap. On phones the cards sit in a `1fr` grid column, which can't be narrower than its
content, so the longest label set the width of all three cards. Other `.la-btn` buttons on the public pages had the same cause: the
label ran past its button, or the button past the screen.

## Change (`app/frontend/app/styles/app.scss`)

- `.pricing-card .cta`: labels wrap. Between 1025 and 1100px, where the three cards are narrowest, the side padding is 16px so a long
  single word (German) fits.
- `.pricing-card .cta` when the cards are stacked (768px and below): a word wider than the card may break, for 200% text size.
- New rule next to `.la-btn`: labels wrap, centred, in `.la-hero-actions`, `.la-pricing-cloud-extras-cta`, `.la-pricing-actions` and
  `.la-cta-buttons`, at every width.
- `#about-hero .la-about-hero-actions .la-btn`: labels wrap, centred.

`.la-btn` itself is unchanged: 20 template files use it.

The first version covered only the pricing cards and `.la-cta-buttons`. Its test measured only those, so it reported 0 failures while two
more buttons on `/pricing` were still cut off. The adversarial review found them. The test now measures every button on the page.

## Checked

Production build, local server, Chromium. `/pricing`, `/landing-alt`, `/about` and `/faq` in English and 12 languages at 22 widths from 320
to 1440px: 1,144 cases. With the old rule put back, 224 fail (label outside its button, or button past its card or the screen). With the
change, 12 fail, none on `/pricing` (139 before), `/about` or `/faq`. No word is split at normal text size.

The 12 are the hero buttons on `/landing-alt`: Polish, Ukrainian and Irish at 320px, Russian at 641 to 675px, Irish at 641 to 700px. Other
hero content, mostly the row of badges, stretches the column they sit in (traced for Ukrainian and Irish). Not changed here.

With the card buttons' text doubled at 320, 360 and 390px, the cards pass the screen edge in 1 of 39 cases (French, 320px, by 5px),
down from 22 without the word break.

Two things the checks caught along the way: a wrap rule that stopped at 640px left buttons cut off just above it, and allowing word breaks
at every width split German words in the three-column layout.

**English changes too.** On `/pricing`, "Start Communicator Plan" takes two lines at 320, 360, 820 and 1150 to 1280px, and three at 1026
to 1101px. The other two card buttons take two lines at 320 and 1026 to 1180px. The free trial button takes two lines at 320 to 390px.
Unchanged at 480 to 768, 1000 and 1440px.
Elsewhere, one button takes two lines: "Schedule a District Demo" on `/landing-alt` at 320 and 360px, "Start Free Today" on `/about` at
320px, and "Try LingoLinq Free" on `/about` at 1026 to 1080px.

Outside fonts were blocked in the test, so exact widths can differ in production. Not checked by hand: real phones.
