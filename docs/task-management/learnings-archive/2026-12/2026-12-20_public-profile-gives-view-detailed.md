## 2026-12-20: a public profile gives every viewer view_detailed

- **`view_detailed` cannot separate a linked viewer from a public one.** `app/models/user.rb:58` grants
  `view_existence` and `view_detailed` to everyone, signed out included, when `settings['public']` is
  true. A field meant for the account and the people linked to it needs `own_record?` or one of
  `model`, `supervise`, `edit`, which public never grants. Cite `lib/json_api/user.rb`
  (`linked_viewer?`).
- **Check `model`, not only `supervise`, for fields the AI gate reads.** Valet sessions,
  `basic_supervision` tokens and modeling-only supporters have `model` but not `supervise`, and speak
  mode loads the communicator through `users#show` with the supporter's permissions
  (`app/frontend/app/services/app-state.js:2374`).
- **A fresh worktree has no built assets.** Controller specs that render a layout fail with
  `require vendor.css` until the gitignored `vendor.*`, `frontend.*` and `auto-import-app.js` under
  `app/assets/` are built or copied in. Baseline on the main checkout before calling it a regression.

See [profile fields by permission](../../2026-12-20_profile-fields-by-permission.md).
