# "Visual Scenes launch" fails in single-pass test order

## Problem

`Integration | Visual Scenes launch: sidebar Help speaks literally...` (`activity-launch-test.js`, #1628) passes alone
and fails after `big-button-nested-open-test.js`. PRs to `develop` run the two in different shards, so only the
single-pass `ember-full-serial` job, which runs on PRs to `staging`, puts them in that order.

## Cause (reproduced on `develop` at a9b186db1)

`utils/modal` is one object shared by every test. The big-button tests open modals through it and cleared it only
*before* each test, so the last one left `_component_based_template` set. `modal.is_open()` was then true for the next
module, and `app-state` `open_visual_scene` returns early while a modal is open. One test that opens through
`utils/modal` is enough to cause it; one that opens through the service alone is not. The app itself is not affected.

## Fix

The big-button tests close their modal and restore the shared object after each test, and assert that nothing is left
open. No existing assertion changed.

## Checks

- Before: the pair fails (7 of 8 pass). After: 8 of 8.
- The integration tests from `big-button` through `components/b*`, in single-pass order with `timingStrict=1`: 90 of 90.
- The full single-pass suite was not run locally.
