# CoughDrop board set import, 2026-12-15

## Diagnosis and proposal

* CONFIRMED at 5a3108a04, public/migration/coughdrop-export.js:93-117. The signed-in exporter walks button load_board keys via individual API responses. The reported failure is in CoughDrop's separate file conversion. No change to LingoLinq downloads is indicated.
* CONFIRMED in app/frontend/app/components/import-from-json-bundle.js:161-198 and app/frontend/app/services/content-grabbers.js:347-380. The modal reads a selected file or the file input. It requires a nonempty boards array. The existing upload accepts a native blob and starts the signed import job.
* CONFIRMED in lib/converters/api_json_bundle.rb:125-139,190-211 and lib/converters/lingo_linq.rb:501-516,529,626-660. A wrapper or bare board can carry buttons, URL maps or explicit media. Links resolve by source id then key, with local fallback for missing targets. Resolve all targets before upload. A private source flag controls final visibility. Preload currently passes only a name, which can default to public (app/models/board.rb:988-994). Set private at creation for private JSON imports too.
* CONFIRMED 2026-12-15, https://app.mycoughdrop.com/api/v1/boards/example/core-60 returned 200, JSON, wildcard CORS, public true, grid, buttons, load_board id and key, image_urls and sound_urls. No private board requests. ASSUMED other public sets use this contract. Reject incomplete responses.
* Choose browser collection with a fixed HTTPS origin and no credentials, referrer or redirects. A server crawler adds a new network entry point. The existing bookmark alone requires setup and a manual upload. Keep it for private sets. Do not ask users to change visibility.
* Risks and unknowns include rate limits, inaccessible media, stale links, memory use and changes to CoughDrop's API. Bound size and traversal. Only linked boards are in scope. Existing import processing is not transactional.
* Exercise the URL field, shared links, cycles, media, invalid sources, missing children, private preload and cancellation. Removing traversal must drop the child and fail the test. Removing the preload flag must fail the creation check.

## Local worktree checks

* A Linux test snapshot from the base with byte-matched frontend files ran under Node 22.23.2 and Chrome 147. Before the form existed, the enabled-path integration test failed with "Element not found" for the link field. Removing the queue insertion in memory failed the shared-child test.
* Final `ember test --filter="CoughDrop set"` reported "tests 8", "pass 8", "skip 0", "fail 0". Targeted ESLint and template lint exited 0. `ruby -c lib/feature_flags.rb` printed "Syntax OK". The live public template check covered the response shape only. The browser upload test uses synthetic boards and a stubbed upload.
* Blocked before release. In a disposable PostgreSQL cluster, `bundle exec rspec spec/lib/converters/coughdrop_set_spec.rb` reported "1 example, 1 failure". My new spec read b.reload.name and got [nil, nil]. Board.process stores the names in settings. Awaiting Rule 14 approval to correct only the lookup, then test and address the initial visibility of placeholders. No production test or rollout.

## Follow-up on private imports

* Scot approved correcting just the title lookup. The original linked-board test passed with the title read from settings. Its default account alone did not test the public default.
* CONFIRMED in app/models/board.rb:988-994 and lib/converters/lingo_linq.rb:529,641-642. The first save gets no public flag and can default to public. The content pass inherits the source flag, including missing privacy. In the disposable database the stronger example got [true, true, true] on first save. Use the server-set json_bundle_import option at both writes. Browser-only changes cannot protect file uploads or placeholders. Leave other import formats unchanged.
* CONFIRMED in app/controllers/api/boards_controller.rb:591-594. The shared upload endpoint currently denies the new feature without Paste HTML, returning 403 before URL validation. Enable either flag for JSON uploads. Requiring both would tie the feature to a separate tool. Keep token, upload ownership and recipient checks unchanged. Tests cover both steps and wrong-prefix rejection.

## Verification after the changes

* The lookup correction and the initial privacy checks above are resolved. Both the link collector and signed-in file option go through the same authenticated JSON upload. The server passes public=false on creation and ignores public source visibility when populating content.
* The new controller and converter specs reported "5 examples, 0 failures" with a disposable PostgreSQL cluster and no external upload settings. The browser run reported "tests 9", "pass 9", "skip 0", "fail 0". Targeted lint passed. An isolated simulation of the bookmark returned two private, cyclically linked boards. No live private account, production upload or deployment was used.
* The wider Rails run first failed to launch node in the OBF color converter. After adding the pinned Node 22 to the runner PATH, the same selection reported "165 examples, 0 failures, 3 pending" before adding the both-flags-off case. The three pending examples were already marked not implemented.

* Final verification on 8e7d09bfd used the same disposable database runner. Removing just the initial flag in the snapshot gave first_saves [true, true, true]. Restoring it and removing just the content override failed board.reload.public. After restoring both, the run below reported "166 examples, 0 failures, 3 pending". Tested files matched the worktree byte for byte.

```sh
bundle exec rspec spec/lib/converters/coughdrop_set_spec.rb spec/controllers/api/coughdrop_import_spec.rb spec/lib/converters/api_json_bundle_spec.rb spec/lib/converters/lingo_linq_spec.rb spec/lib/feature_flags_spec.rb spec/controllers/api/boards_controller_spec.rb:2786 spec/models/board_spec.rb:3432
cd app/frontend
./node_modules/.bin/ember test --filter="CoughDrop set"
```
