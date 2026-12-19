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

## Open Board Format expansion

* CONFIRMED on 751f367be. The board creation templates present a file picker and a separate platform import. The file_selected handler (app/frontend/app/services/content-grabbers.js:486,513,3156-3169) uses lowercase suffixes to select OBF or OBZ, opens the recipient flow, and sends a file to /api/v1/boards/imports. Reuse that path for both files and browser-readable direct file links. Keep the original native picker when the feature is off.
* CONFIRMED in lib/converters/utils.rb:111-131, lib/converters/lingo_linq.rb:530,644 and app/models/board.rb:705-709. User OBF/OBZ uploads omit the private-copy option. Missing or public settings can publish the import. Use an explicit private import option for these uploads and JSON bundles. A blanket converter change would also affect internal imports. Two tests will exercise a vendor-neutral OBF and a linked OBZ, including a public source and public account default. Removing the option should expose the failure.
* Direct file links require a browser-readable HTTPS response. Reject redirects and unsupported content and keep the URL out of the server upload. No third-party login is assumed. Users can choose their file locally when the other site restricts downloads. See https://www.openboardformat.org/ (checked 2026-12-15).

## Open Board Format implementation

* The Import boards dialog offers local OBF and OBZ files first. Direct HTTPS file links use a browser request without credentials or redirects and have a 50 MiB limit. The existing upload gets a file, with the same recipient and progress flow. An optional help section explains public home board links. Signed-in CoughDrop users can still export a JSON bundle using the bookmark. No private page URL or third-party OAuth is required for a local file.
* User-initiated OBF, OBZ and JSON conversions now use private_import at creation and content population, including when the source settings request public visibility. Internal converter callers retain their defaults. This privacy correction also covers the original file chooser while the new dialog flag is off.
* Before implementation the synthetic standard-file specs reported "2 examples, 2 failures" and the new browser cases reported "tests 4", "fail 4". With the implementation the expanded Rails selection reported "186 examples, 0 failures, 3 pending". The two browser modules reported "tests 13", "pass 13", "fail 0". Tests use synthetic boards and stubbed downloads. Cross-origin availability varies by host. No private account was used.


## Direct private transfer

* CONFIRMED at bd9f4927c. public/migration/coughdrop-export.js builds a download link with "link.download". The existing import-from-json-bundle.js uploadBundle sends an in-memory file via "blob: file". The /from_json_bundle action ties the upload to @api_user.global_id. A connection between these two browser tabs removes the manual steps without new server credentials or a public board.
* Use a separate Send to LingoLinq bookmark so older download bookmarks keep their previous behavior. LingoLinq opens a tab, clears its opener and offers a short-lived MessageChannel only to the exact CoughDrop origin. The user activates the bookmark on the desired home board. The bookmark accepts only the installing app's exact origin. Both ends limit reads to reachable boards. Abort before upload if a child is missing, the connection ends or the signed-in account changes. Never transmit either session's credentials.
* ASSUMED the source browser allows bookmarks and cross-window messaging, and the source app permits the signed-in user to read each linked board. Keep file import available if those conditions fail. Browser API references checked 2026-12-15 at https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage and https://developer.mozilla.org/en-US/docs/Web/API/MessageChannel.

### Implementation and checks

* The Import private boards screen offers a one-time Send to LingoLinq bookmark and an Open CoughDrop button. The latter starts a ten-minute wait and targets the exact new tab. The transfer requires the same signed-in LingoLinq user throughout collection. Use the original file export if a browser blocks the transfer. Older bookmarks still download a file.
* The bookmark runs locally on the source tab. It sends only board fields and media data over the port. Reads are limited to the selected board and its links. The shared collector checks each page and resolves all links, including cycles, before using the existing private JSON upload. The same 500-board and 50 MiB limits apply. Private pages never use the public URL fetcher. The upload is asynchronous, so the sender directs the user back to LingoLinq to see completion.
* The initial Chrome run reported "tests 5", "fail 5" with the new controls missing. After implementation, the command below reported "tests 20", "pass 20", "fail 0". The tests include blocked pop-ups, wrong origins, changes of account, unrelated links, missing pages and cancellation. ESLint and ember-template-lint passed. Template lint initially rejected buttons inside details, so the fallback uses a disclosure button.
* A production-mode build reported "Built project successfully". In a separate two-tab Chrome check, the packaged sender and receiver modules ran with intercepted requests, stubbed translations and synthetic board data. Result was "PASS two isolated tabs, opener null, compiled bookmark, 2 private cyclic boards". The test exercised the bookmark URL, not a manual drag into a bookmark bar or an actual signed-in account. The existing upload was stubbed in integration tests. Compatibility with live private board reads, media and browser restrictions is unverified.

```sh
cd app/frontend
./node_modules/.bin/ember test --filter="/CoughDrop set|Open Board import|Private transfer/i"
./node_modules/.bin/ember build --environment=production
```

## Protected board handling

* CONFIRMED 2026-12-15 in lingolinq/sweet-suite-aac-original-template master and LingoLinq-AAC 9f760fc92. In app/models/board.rb, protected_material? tests media OR vocabulary. unshareable? tests vocabulary. In lib/json_api/board.rb the protected flag is derived from protected_material?. The original labels and today’s live third-party licensing rules are not equivalent evidence. The user’s diagnostic stopped on a protected flag after three boards. Its subtype is unknown.
* CONFIRMED in app/frontend/app/utils/coughdrop_set.js and private_board_transfer.js. A flagged child aborts the entire transfer. The legacy lib/converters/api_json_bundle.rb deliberately omits the board protection field, leaving only per-item checks. lib/converters/lingo_linq.rb creates placeholders before resolving links and falls back to local board lookup. Exclude restricted branches before preload, remove skipped links and never replace a protected home board with a child. Keep existing all-or-nothing behavior for readers that cannot report omissions and for malformed or unavailable pages. Do not infer permission from a name, visibility or copyable flag.
* Test mixed cyclic sets, protected home boards, absent controls, partial notices and CoughDrop extensions. Removing filtering should fail the count and first-save checks. Do not read private accounts or copy user data.

### Protected import implementation and checks

* Reviewed the preserved source in [the original board model](https://github.com/lingolinq/sweet-suite-aac-original-template/blob/master/app/models/board.rb), [JSON serializer](https://github.com/lingolinq/sweet-suite-aac-original-template/blob/master/lib/json_api/board.rb) and [export converter](https://github.com/lingolinq/sweet-suite-aac-original-template/blob/master/lib/converters/cough_drop.rb) on 2026-12-15. The converter sets ext_sweetsuite_settings.protected from board.protected_material?. The current [edit dialog](https://github.com/lingolinq/LingoLinq-AAC/blob/develop/app/frontend/app/components/edit-board-details.hbs) still states “Only the author can make copies of this board”. This is not proof of the reason for an individual live board's flag.
* The updated link and bookmark flows opt into partial import with a skipped count. The sender returns only an ID, key and marker for a blocked page. It grants no access to its children. Protected roots stop. Linked protected boards lose their navigation references, leaving button positions and speech on permitted boards intact. Pages reachable only through an excluded page are not imported. Kept copies remain private. Unreadable links still fail the collection.
* The backend filters marked source pages in legacy JSON, OBF and OBZ before creating placeholders. This includes SweetSuite and CoughDrop extensions. The import response reports excluded protected pages. Native LingoLinq owner checks remain in place. There is no reliable way to recognize unmarked proprietary vocabulary from its title. No live private account was inspected.
* First runs reported 5 failing Rails cases and 4 failing Chrome cases. Adding a real synthetic archive using the older SweetSuite marker showed three creations instead of two before extending the filter. After the change, the targeted Rails run reported “193 examples, 0 failures, 3 pending” and focused Chrome reported “tests 24”, “pass 24”, “fail 0”. The pending examples are the three previously unimplemented converter cases. Template lint passed. Raw ESLint reported existing no-runloop findings in content-grabbers.js and a conditional assertion in the new test. The new test now always checks refusal. The unmodified CI gate reported “new=0”. All changed source and test files matched the isolated test copies.

```sh
bundle exec rspec spec/lib/converters/coughdrop_set_spec.rb spec/controllers/api/coughdrop_import_spec.rb spec/lib/converters/api_json_bundle_spec.rb spec/lib/converters/lingo_linq_spec.rb spec/lib/feature_flags_spec.rb spec/controllers/api/boards_controller_spec.rb:2786 spec/models/board_spec.rb:3432 spec/lib/converters/open_board_import_spec.rb spec/lib/converters/utils_spec.rb spec/lib/converters/protected_board_import_spec.rb spec/models/board_spec.rb:3420
cd app/frontend
./node_modules/.bin/ember test --filter="/CoughDrop set|Open Board import|Private transfer|Protected board import/i"
npm run lint:js:ci
```

## Separate board protection from media protection

* Confirmed at 675c74fc1. Both protectedBoard and Converters::ImportProtection.restricted? treated media like vocabulary. The original board model and LingoLinq distinguish unshareable? (vocabulary) from protected_material? (media or vocabulary). Scot approved updating the two media-only expectations on 2026-12-15. Keep generic unspecified protection fail-closed. Never classify a board with vocabulary protection as media-only.
* The bookmark previously omitted protected_settings. The JSON converter can synthesize media from URL maps without permissions. The old converter checked a protected source only when named. Keep explicit free assets and board navigation. Do not rehost gated recordings or symbols as free assets. Resolve protected images from the local symbol library with viewer permissions, using open symbols when available and retaining the text if no match exists. Let the recipient's speech engine use vocalization or label when audio is restricted. No account or voice license is transferred.
* Reproduce with a protected-media home board, a co-protected sibling, an eligible page after it, a cycle, protected URLs and unlicensed/licensed views. Only use generated test boards.

### Verification on 2026-12-16

* Initial isolated runs of the protection cases reported “9 examples, 3 failures” in Rails and “tests 6”, “pass 4”, “fail 2” in Chrome. The approved media-only tests required the page to be kept. Co-protection, vocabulary ownership and ambiguous restrictions continue to block copying.
* The additional mixed-media case caught a navigation target overwriting the media lookup after a linked button. Separate image, sound and board maps keep a protected recording from acquiring a free image ID. The JSON converter redacts flagged asset references before flattening. Neither a source voice nor its license is installed. Playback uses available speech for the button's text.
* Repeated the commands above against isolated, compared source copies. Rails reported “200 examples, 0 failures, 3 pending” (the existing unimplemented data_url and known-board cases). Chrome reported “tests 27”, “pass 27”, “fail 0”. Template lint passed, npm run lint:js:ci reported “new=0” and the Ember production build reported “Built project successfully”.
* Two simulated tabs using that build confirmed that media-only boards were kept private, paid URLs were removed and no page below the skipped branch was read. The temporary browser-only checker reported “Boards kept for this check: 2. Of those, 2 had protected media” and one skip. No live account or subscription was tested. A library match depends on the local symbol cache, locale, label and viewer access. Unclassified media on a media-protected page is treated as restricted. Artwork may differ or be unavailable.

### 2026-12-17. Missing media records on private boards

* At 12a1d9730, the original fork's board show uses “:skip_subs => true” and its serializer omits arrays on simple_refs pages. The signed-in images and sounds endpoints check view permission. See the original [boards controller](https://github.com/lingolinq/sweet-suite-aac-original-template/blob/master/app/controllers/api/boards_controller.rb) and [images controller](https://github.com/lingolinq/sweet-suite-aac-original-template/blob/master/app/controllers/api/images_controller.rb), checked 2026-12-17. Live API behavior remains unverified.
* Reproduce with mixed pages that supply URL maps but omit image and sound records. prepareMedia then removes ordinary art as well. Look up only missing references from permitted boards in the signed-in tab. Keep unverified assets withheld. Do not use source credentials in LingoLinq or send unknown or restricted URLs.

* The private sender now queries only image and sound IDs present in both a permitted board's buttons and URL map. It deduplicates by kind and ID, checks up to two in flight and 1,200 distinct references per transfer, and stops new lookups on a rejected request. Missing or mismatched records never authorize a URL. Board transfer continues using the existing restricted-media fallback. This change does not extend signed-in access to public link or file imports.
* Before implementing, the two new browser cases failed and the two prior private transfer cases passed. The focused Ember run above then reported “tests 29”, “pass 29”, “fail 0”. The normal lint gate reported “new=0”. The production build reported “Built project successfully”.
* Simulated compact responses in two isolated tabs with the compiled bookmark. The checker reported “Individual records checked: 397 of 397” across 52 synthetic boards. The production transfer produced 52 private pages and retained 396 ordinary or substitute URLs. It withheld the one simulated paid URL. These numbers describe a synthetic test only. No live media endpoint or real account was accessed by the automated checks.

### 2026-12-17. Unpaired bookmark stays on Connecting

* Reproduced in isolated Chrome at 431cff5fc with made-up boards. A bookmark in a separate tab timed out with “Could not finish. See the test tab.” while the receiver still displayed “Waiting for bookmark”. It had no port to report through. A slow first board also showed “Waiting for bookmark” after connection. These are distinct states.
* Send an offer to the same allowed tab on receiver focus as well as polling. Distinguish waiting, connected, and media lookup. Limit stalled optional media reads and never treat timeouts as proof of access. Keep the private transfer tied to the original tab, account and origin.

* Initial Chrome run with the new focus test reported “tests 1”, “pass 0”, “fail 1”. After the update the focused set reported “tests 30”, “pass 30”, “fail 0”. Template lint passed and the ESLint gate reported “new=0”. The production build reported “Built project successfully”.
* Compiled simulation first reported “This tab did not connect” in an unmatched tab, then reported “PASS connection and media stages” for a paired transfer. The temporary single-tab checker also completed with its setup tab closed. It checked 397 of 397 simulated references, reported 0 of 397 when media stalled and still completed all 52 synthetic pages. It refused a vocabulary-protected root. No live account tested. This diagnostic runs separately from LingoLinq and never imports a board.

## Pre-PR regression checks, 2026-12-18

* KAN-181, KAN-182 and KAN-184. A mixed bundle lost independent pages when a blocked branch was present. Preserve independent entries and shared children, and exclude blocked pages and descendants reachable only through them.
* Native file imports can reuse an existing local premium symbol when the account has its library enabled and the record is a library image or editable by that account. The image model grants view to everyone. View alone fails the personal-image isolation example. Do not copy paid URLs from another service.
* The new converter examples reproduced both original failures. The duplicate-link Chrome example hit the limit with 251 distinct pages. Enforce 500 resolved boards and bound the key and ID queues separately.
* The focused run including private_import_fidelity_spec.rb reported 203 examples, 0 failures, 3 existing pending. Chrome reported 31 passed, no failures. Template lint passed and ESLint reported no new findings. The live worker and end-to-end dev transfer remain unverified.

## Mixed-media follow-up, 2026-12-18

* KAN-181, KAN-182 and KAN-185. Confirmed in collectSet and prepareMedia that a compact mixed board lost unmarked ordinary pictures. The initial new Chrome run reported two failures for the verified free picture and reuse after denial. An older JSON file had no fallback count.
* Share the bounded media check between public links and the paired bookmark. Public lookups omit credentials. Only an explicit free record with the same ID and URL can clear an unknown reference. Stop new optional lookups on a denial but continue using verified cache entries. Preserve item flags in new standalone exports. Report affected buttons once each in both job results. No extra network lookup for old files.
* Third review authorized by Scot on 2026-12-18. The corrected snapshot reported 35 Chrome tests passed, 205 backend examples with no failures and three prior pending examples. A production-mode simulation checked the compiled sender, receiver and public collector with synthetic compact responses. It rejected an unrelated origin, excluded the protected branch, retained the verified free art and did not include paid URLs. No live board upload was attempted.

* During the third serial review, the new import_media_fallback_spec.rb reproduced a substitute URL reaching upload_to_remote. The server now treats a fallback marker as restricted even beside protected=false. A referenced asset with no record also counts toward the notice and a missing picture restores the label. The focused Rails rerun reported 207 examples, 0 failures and 3 pending. Two local curl requests without credentials returned HTTP 400 with the expected missing-token error.
