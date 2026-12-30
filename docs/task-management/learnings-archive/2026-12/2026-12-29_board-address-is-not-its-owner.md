## A board's address does not prove who owns it (2026-12-29)

- `Board#cached_user_name`, and the API's `user_name` for a board, come from the first part of the key. The
  owner is `user_id`. On production the `lingolinq` account owns 98 public boards whose addresses start with
  another name. A rule about "this account's boards" has to say which it means, or check both.
- `/pricing`, `/login`, `/faq` and other single-segment pages reach `boards#user`, not `boards#index`,
  because `get ':id'` is declared first. Match on `request.path` to treat them differently.
- `BoardLocale` rows exist for fully listed boards only, so joining on them finds those boards without
  decrypting the settings of every unlisted sub-page.

Source: `lib/search_listing.rb`, `spec/requests/search_listing_spec.rb`.
