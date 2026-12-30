# Keep private app pages out of search

Asked by Scot, 2026-12-29: before www.lingolinq.com becomes a separate public site, keep the app's private
pages out of search, and let search list only the public boards of the `lingolinq` account.

## What the code did before (develop 1dde31a)

- No page set a robots rule except `/offline-shell` (`offline_shell_controller.rb`). `public/robots.txt`
  blocks nothing, and has to stay that way: Google must be able to open a page to see `noindex`
  (https://developers.google.com/search/docs/crawling-indexing/block-indexing, read 2026-12-29).
- Rails answers `/pricing`, `/features`, `/faq`, `/contact`, `/login` and `/register` with `boards#user`
  (`get ':id'` comes before the named routes), so a rule per action cannot tell them apart. The rule
  matches the request path.
- `Board#fully_listed?` is public and not unlisted. `Board#generate_stats` keeps `BoardLocale` rows for
  fully listed boards only.

## What the live site showed (public API, 2026-12-29)

`boards?user_id=lingolinq&public=true` returned 1,450 boards. All belong to that account, because the
lookup filters on `user_id`:

| Address starts with | Visibility | Boards |
|---|---|---|
| lingolinq/ | unlisted | 1,319 |
| lingolinq/ | public | 33 |
| scotw/ | public | 95 |
| example/ | public | 3 |

Owner alone would list 131 boards, many of them inner pages. The approved set is the 33, so the rule
needs the owner, the address and full visibility.

## What changed

- `ApplicationController` sends `X-Robots-Tag: noindex` on every response. `lib/search_listing.rb` names
  the exceptions: eight public pages, and boards that pass `SearchListing.board?` at their own address.
- Dev and Staging never lift it (`environment_tab_label`).
- `/sitemap.xml` lists the same boards. No `lastmod`: a board's `updated_at` moves without a content change.

## Checked

- New request spec: 24 of 35 examples failed before the change. Each part of the rule was removed in turn
  (owner, address, visibility, exact path, Dev and Staging, the default) and a test failed each time.

## Not covered

- Files in `public/` (`404.html`, the error and maintenance pages, images) are served without the app, so
  they carry no header.
- A school's own web address keeps its public pages listable, as before.
- Submitting the sitemap in Search Console, and seeing what Google does with it.

## Test run

Full RSpec suite in four parallel parts: 10,276 examples, 10 failures. The same 10 fail on develop 1dde31a
in that cloud container: nine need an ImageMagick package it lacked (they pass once it is installed) and
one needs a real DNS lookup of `localhost.`.
