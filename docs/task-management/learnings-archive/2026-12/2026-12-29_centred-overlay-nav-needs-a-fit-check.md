**A nav centred with `position: absolute` slides under its neighbours when its labels get longer.**
It is out of the flow, so no flex rule protects it, and English can look right at every width while Spanish covers a button. Measure
whether it fits (`app/frontend/app/modifiers/fit-or-menu.js`, `fit-or-select.js`) instead of guessing a breakpoint, and check it with
`elementFromPoint`, which shows that a tap lands on the wrong link. In a rendering test, Ember draws `#ember-testing` at half size, so
turn its transform off before comparing measured pixels with CSS pixels.
