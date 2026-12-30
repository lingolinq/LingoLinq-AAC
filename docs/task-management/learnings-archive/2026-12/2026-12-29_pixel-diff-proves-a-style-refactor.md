## 2026-12-29: prove a no-op style refactor with a pixel diff, and cover every variant first

- **For a refactor that should change nothing, compare pixels, not impressions.** Take element
  screenshots on the base branch and on the change at the same size, then run
  `magick compare -metric AE before.png after.png diff.png`. A count of 0 is proof; anything else
  points at the exact pixels. Moving `<UserNotification>`'s inline styles into a class came out at 0
  in all four layout and screen pairs.
- **Make every variant render before you shoot.** The test account had one notification type of six.
  Setting the signed-in user's `notifications` in the browser (never saved) rendered all six, and
  toggling `body.ll-layout-focused` showed both layouts without changing the account's saved setting.
- **A tall element on a phone needs a tall viewport.** At 320x568 the sticky header covered the top of
  a 913px card in the element screenshot. Keep the width (it decides wrapping) and raise the height.
- **Diff computed styles too, and explain every difference.** The pixels matched, but the computed
  colour of the span around the "history" link changed, because the old `span[style]` selector caught
  it. It holds only a link with its own colour, so the change is invisible; say so instead of leaving
  it unexplained.
