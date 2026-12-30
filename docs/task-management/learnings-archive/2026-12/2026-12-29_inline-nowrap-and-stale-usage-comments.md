## 2026-12-29: inline nowrap clips silently, and a comment's "used elsewhere" can go stale

- **`white-space: nowrap; overflow: hidden` with no ellipsis cuts text off without any sign.** The
  notification date lines in `user-notification.hbs` did this, so a long board path simply stopped at
  the card's edge on a 320px phone. When a line holds links or user text, let it wrap
  (`overflow-wrap: break-word`), or add `text-overflow: ellipsis` if one line is the point.
- **Prefer `overflow-wrap: break-word` to `anywhere` while old iPads are in use.** `anywhere` needs
  iOS 15.4; `break-word` has worked for years and breaks a long unbroken path the same way in a
  normal block.
- **Grep a component's callers before trusting a comment about them.** Two stylesheet comments said
  `<UserNotification>` "renders on other surfaces too", which was the reason given for overriding
  its inline colour with `!important` rather than editing it. A grep found one caller. Check the
  claim before choosing an override over an edit.
