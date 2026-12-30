## 2026-12-28: a flex wrapper ignores its child's width, and a later fill hides the mixin's glass

- **A wrapper in a flex row sizes itself, not its child.** The Basic communicator card's Extras button sits
  in `.ch-comm__extras`, and that wrapper is the row's flex item. With no basis of its own it shrank to the
  button's content, so the button's `flex: 0 1 104px` (shared with the other tiles) never applied and Extras
  came out narrower. Put the width on the element the row actually lays out. A shared variable keeps the two
  in step.
- **Read the line after the mixin before you blame the mixin.** The Focused `.ch-comm` card included the
  glass-tile mixin, then set `background:` on the next line, which replaced every glass layer with one solid
  colour. To change the look, rewrite that rule rather than retune the mixin, which the other tiles share.
- **Leave out `backdrop-filter` over a smooth background.** A blur over a plain page gradient looks the same
  as no blur and costs a repaint on old devices. Get glass from translucent layers, a light rim and a top
  highlight instead.
