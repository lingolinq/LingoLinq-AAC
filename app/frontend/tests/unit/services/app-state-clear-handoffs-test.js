import { module, test } from 'qunit';
import { setupTest } from '../../helpers';

/* SIGNING OUT CLEARS THE BASIC HANDOFFS (2026-10-01; adversarial review M5).
 * `clear_user_state` resets per-user app state on logout. With the in-app logout
 * (`auth_spa_transition`), the Basic Try marker (`basic_try_home`, which names the communicator a
 * board was tried for) and the home-page handoffs survived, so the next person on a shared device
 * could see "Set as Home Board for <them>", and a leftover `pending_index_nav` made their sign-in
 * count as not a login.
 */
module('Unit | Service | app-state clear_user_state handoffs', function(hooks) {
  setupTest(hooks);

  test('the Try marker and the three handoffs are cleared', function(assert) {
    var appState = this.owner.lookup('service:app-state');
    appState.setProperties({
      basic_try_home: { key: 'x/y', user_id: '1_7', user_name: 'aiden_parker' },
      pending_index_nav: 'supervisees',
      pending_open_extras: true,
      pending_open_supervisee: 'aiden_parker'
    });
    try { appState.clear_user_state(); } catch (e) { /* unrelated teardown in a bare test owner */ }
    assert.notOk(appState.get('basic_try_home'), 'Try marker');
    assert.notOk(appState.get('pending_index_nav'), 'tab handoff');
    assert.notOk(appState.get('pending_open_extras'), 'Extras handoff');
    assert.notOk(appState.get('pending_open_supervisee'), 'communicator handoff');
  });

  /* FINAL REVIEW (2026-10-13): the trial, picker and tour-offer state added that day is per user too. With the
     in-app logout, the next person on a shared device saw the last user's "Recently tried" chips. */
  test('the trial, picker and tour-offer state is cleared', function(assert) {
    assert.expect(8);
    var appState = this.owner.lookup('service:app-state');
    appState.setProperties({
      board_picker_recent: [{ key: 'aiden_parker/private', name: 'Private' }],
      board_picker_return: { category: 'available_boards', scrollTop: 294 },
      board_picker_category: 'available_boards',
      board_picker_restore: true,
      home_copy_pending: { id: '1_40', key: 'lingolinq/vocal-flair-40' },
      board_alt_tour_pending: 'aiden_parker/vocal-flair-60',
      tour_offer_visible: true,
      tour_offer_user: '1_7'
    });
    try { appState.clear_user_state(); } catch (e) { /* unrelated teardown in a bare test owner */ }
    ['board_picker_recent', 'board_picker_return', 'board_picker_category', 'board_picker_restore', 'home_copy_pending',
      'board_alt_tour_pending', 'tour_offer_visible', 'tour_offer_user'].forEach(function(k) {
      assert.notOk(appState.get(k), k);
    });
  });

  test('the return to a communicator\'s picker and the boards a trial reached are cleared', function(assert) {
    var appState = this.owner.lookup('service:app-state');
    appState.setProperties({ board_picker_options_seen_for: '1_40', board_detail_trial_boards: { key: 'x/y', boards: ['x/y'] } });
    try { appState.clear_user_state(); } catch (e) { /* unrelated teardown in a bare test owner */ }
    assert.strictEqual(appState.get('board_picker_options_seen_for'), null);
    assert.strictEqual(appState.get('board_detail_trial_boards'), null);
  });

  /* FINAL REVIEW (2026-11-11): load_images (utils/board_device_copy.js) keeps device-copy pictures, data URIs
     included, in persistence.url_cache and copy_image_urls; on a shared device the previous person's pictures stayed
     in memory after an SPA sign-out. */
  test('the image caches of device copies are dropped', function(assert) {
    var appState = this.owner.lookup('service:app-state');
    var persistence = this.owner.lookup('service:persistence');
    var saved = { url_cache: persistence.get('url_cache'), copy_image_urls: persistence.get('copy_image_urls') };
    persistence.set('url_cache', { 'http://example.com/a.png': 'data:image/png;base64,AAAA' });
    persistence.set('copy_image_urls', ['http://example.com/a.png']);
    try { appState.clear_user_state(); } catch (e) { /* unrelated teardown in a bare test owner */ }
    assert.deepEqual(persistence.get('url_cache'), {});
    assert.deepEqual(persistence.get('copy_image_urls'), []);
    persistence.set('url_cache', saved.url_cache);
    persistence.set('copy_image_urls', saved.copy_image_urls);
  });

  /* SYNC DRAWER (item 8, PR #1268, review of 986559581): the persistence service keeps sync_status after an SPA
     sign-out (session.js calls a persistence.clear_user_state that the service does not define), so a result
     card waiting to be dismissed stayed on the login page, and its Sync Details opened the previous person's log. */
  test('a waiting sync result card is dismissed', function(assert) {
    var appState = this.owner.lookup('service:app-state');
    var persistence = this.owner.lookup('service:persistence');
    var notice = this.owner.lookup('service:sync-notice');
    var saved = { sync_status: persistence.get('sync_status'), root_sync_canceled: persistence.get('root_sync_canceled') };
    persistence.set('root_sync_canceled', false);
    persistence.set('sync_status', 'syncing');
    persistence.set('sync_status', 'failed');
    assert.strictEqual(notice.get('status'), 'done', 'a card was waiting');
    try { appState.clear_user_state(); } catch (e) { /* unrelated teardown in a bare test owner */ }
    assert.strictEqual(notice.get('status'), null, 'the card is gone');
    persistence.set('sync_status', saved.sync_status);
    persistence.set('root_sync_canceled', saved.root_sync_canceled);
  });

  /* SYNC LOG (docs/task-management/2026-11-15_persist-sync-log.md): the previous person's sync results (board names,
     and board keys that carry usernames) are not left in memory for the next person's Sync Details. The clear is
     here because session.js calls a persistence.clear_user_state that the service does not define. */
  test("the previous person's sync log is cleared", function(assert) {
    var appState = this.owner.lookup('service:app-state');
    var persistence = this.owner.lookup('service:persistence');
    var saved = persistence.get('sync_log');
    persistence.set('sync_log', [{ user_id: 'someone', statuses: [{ key: 'someone/core', status: 'downloaded' }] }]);
    try { appState.clear_user_state(); } catch (e) { /* unrelated teardown in a bare test owner */ }
    assert.deepEqual(persistence.get('sync_log'), []);
    persistence.set('sync_log', saved);
  });

  /* FOLLOW-UP SYNC (section 19 of docs/task-management/2026-11-10_offline-followup-proposals.md): a sync the signed-out
     person asked for while another ran would start when that sync ends, in the next session. Sign-out drops it, and
     the drawer it held does not come back. */
  test('a pending follow-up sync is dropped and the drawer stays closed', function(assert) {
    assert.expect(4);
    var appState = this.owner.lookup('service:app-state');
    var persistence = this.owner.lookup('service:persistence');
    var notice = this.owner.lookup('service:sync-notice');
    var saved = { sync_status: persistence.get('sync_status') };
    persistence.set('sync_status', 'syncing');
    var rejected = null;
    persistence.queue_follow_up_sync('self', null, 'home_board_changed').then(null, function(err) { rejected = err; });
    assert.true(persistence.get('follow_up_sync_pending'), 'a follow-up was waiting');
    try { appState.clear_user_state(); } catch (e) { /* unrelated teardown in a bare test owner */ }
    assert.false(persistence.get('follow_up_sync_pending'), 'the follow-up is gone');
    assert.strictEqual(notice.get('status'), null, 'the drawer stays closed');
    return Promise.resolve().then(function() {
      assert.strictEqual((rejected || {}).error, 'signed out');
      persistence.set('sync_status', saved.sync_status);
    });
  });

  // docs/task-management/2026-11-23_offline-liked-board-verdicts.md: the previous person's board verdicts (board keys
  // that carry usernames) are not left in memory either.
  test("the previous person's board verdicts are cleared", function(assert) {
    var appState = this.owner.lookup('service:app-state');
    var persistence = this.owner.lookup('service:persistence');
    var saved = persistence.get('board_verdicts');
    persistence._board_verdicts_unsaved = true;
    persistence.set('board_verdicts', { someone: { top: 1, t: { 'other/board': { v: true, n: 1 } } } });
    try { appState.clear_user_state(); } catch (e) { /* unrelated teardown in a bare test owner */ }
    assert.strictEqual(persistence.get('board_verdicts'), null);
    assert.false(persistence._board_verdicts_unsaved);
    persistence.set('board_verdicts', saved);
  });

  // #1479: the beta feedback recording lives in a service so it survives opening a board. It must not survive sign-out:
  // the next person would see the clip, and could send it under the consent the previous person gave.
  test("the previous person's beta feedback recording and consent are cleared", function(assert) {
    var appState = this.owner.lookup('service:app-state');
    var recording = this.owner.lookup('service:beta-feedback-recording');
    recording.setProperties({
      recordingBlob: new Blob(['clip'], { type: 'video/webm' }),
      recordingConsent: true,
      recordingConsentAcceptedAt: '2026-12-07T00:00:00.000Z'
    });
    try { appState.clear_user_state(); } catch (e) { /* unrelated teardown in a bare test owner */ }
    assert.strictEqual(recording.get('recordingBlob'), null, 'the clip');
    assert.false(recording.get('recordingConsent'), 'the consent tick');
    assert.strictEqual(recording.get('recordingConsentAcceptedAt'), null, 'when consent was given');
  });

  /* P18 follow-up (2026-12-22): the no-reload sign-out never stopped a running sync (services/session.js calls
     clear_user_state on the persistence service, which has none), so it kept fetching boards with the next person's
     token and logged its result for them. clear_user_state now stops it through stop_sync_for_sign_out: cancelled,
     parked retries woken, a wait for device writes stopped (as on Cancel), progress and status cleared, and the
     sync's id remembered so its later steps record nothing (services/persistence.js sync_signed_out). */
  test('the running sync is stopped and its id remembered', function(assert) {
    var appState = this.owner.lookup('service:app-state');
    var persistence = this.owner.lookup('service:persistence');
    var woke = false; var drain_stopped = false;
    var progress = { sync_id: 'sync_for::fred::1', root_user: '1_1', retry_wakers: [function() { woke = true; }] };
    persistence.set('sync_progress', progress);
    persistence.set('sync_status', 'syncing');
    persistence._sync_write_drain = { stop: function() { drain_stopped = true; } };
    try { appState.clear_user_state(); } catch (e) { /* unrelated teardown in a bare test owner */ }
    assert.deepEqual([progress.canceled, woke, drain_stopped, persistence.get('sync_progress'), persistence.get('sync_status') || null, persistence.sync_signed_out('sync_for::fred::1'), persistence.sync_signed_out('sync_for::other::2')],
      [true, true, true, null, null, true, false], 'cancelled, retries woken, drain stopped, progress and status cleared, this sync remembered (only this one)');
    persistence._sync_write_drain = null;
  });
});
