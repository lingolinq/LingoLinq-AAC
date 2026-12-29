**A picker listbox that holds its search box or pager buttons fails axe whatever its empty row is.**
axe-core 4.14.1 `aria-required-children` fails a `role="listbox"` with an `<input>` or `<button>` inside, even wrapped in
`li role="presentation"` ("children which are not allowed"), so turning the empty-state row into a disabled option only
passes pickers with no search and no pager (`app/frontend/app/components/bound-select.hbs`; ModernSelect has the same
shape). Passing needs the search box and pager moved out of the listbox. And measure a contrast from the rendered page:
the 2.84:1 section label came from `rgba($la-navy, 0.5)`, an alpha that reads darker in the SCSS than it paints.
