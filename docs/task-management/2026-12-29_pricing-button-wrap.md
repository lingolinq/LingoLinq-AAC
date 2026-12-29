# Pricing buttons run off the screen on phones

Found in the on-screen check of PR #1660 (translated text in 12 languages).

## Cause (verified in the browser)

The pricing card buttons are `cta secondary la-btn la-btn--badge` (`app/frontend/app/templates/pricing.hbs`). `.la-btn` sets
`white-space: nowrap`, so a long label can't wrap. On phones the cards sit in a `1fr` grid column, which can't be narrower than its
content, so the longest label set the width of all three cards. The landing, about and FAQ call-to-action buttons (`.la-cta-buttons`)
are full width on phones, so there the label ran past the button instead.

## Change

`white-space: normal` in the two rules that already style these buttons (`app/frontend/app/styles/app.scss`): `.pricing-card .cta`,
and the phone rule for `.la-cta-buttons .la-btn` (also centred). `.la-btn` itself is unchanged: other places, such as the header, use it.

## Checked

Production build, local server, Chromium. `/pricing`, `/landing-alt`, `/about` and `/faq` at 360, 390, 768 and 1180px, in English and
the 12 languages, each with develop's text and with #1660's: 400 cases. With the old rule put back, 90 fail (label outside its button,
or button or card past the screen edge). With the change, 0 fail. At 390px every pricing card now ends at 376px, as in English
(before: up to 529px).

**English changes too:** the pricing buttons wrap to two lines on a 360px phone and from about 1025 to 1290px. At 1100px they used to
hang outside the card, and at 1180px "Start Communicator Plan" touched both its edges.

Web fonts were blocked in the test, so exact widths differ a little in production. Not checked: real phones, Safari.
