## 2026-12-29: a bare `1fr` column will not shrink below its content

- **`1fr` means `minmax(auto, 1fr)`, so a grid track never gets narrower than its item's min-content width.**
  The Basic communicator name is `white-space: nowrap`, so a long username made the single phone column
  about 353px wide inside a 276px panel, and the card ran off the screen on 320px and 360px phones. Use
  `minmax(0, 1fr)` when the content inside has its own way to shrink, such as an ellipsis.
- **Check every media query that redeclares the track.** The 1024px and 900px blocks both set the column,
  and the later one wins on source order, so fixing only the first would have changed nothing on phones.
- **Measure the ancestors, not just the element that overflows.** Walking up from the card showed the grid
  track (353px) was wider than its own container (276px), which pointed at the track definition rather
  than at the card or its padding.
