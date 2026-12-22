import { module, test } from 'qunit';
import { setupTest } from 'ember-qunit';
import { settled } from '@ember/test-helpers';
import { setupBootTimersEarly } from 'frontend/tests/helpers/boot-timers';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import { TEMPORARY_HOME_STASH } from 'frontend/utils/home_copy_follow';
import { STARTER_BOARD_KEY } from 'frontend/utils/starter_board';

/* THE RESUME ON APP LOAD RUNS ONCE PER PERSON (P11 round 3, F2: docs/task-management/2026-12-13_start-talking-at-once.md).
   app-state's resume_home_copy_on_load observes `sessionUser`, which find_user sets to the record keyed 'self' and
   then to the one keyed by the real id, and refresh_session_user sets again later. Keyed by record id it resumed once
   per record, so a follow could bind to the 'self' record while the app reads and saves the other. Each resume that
   gets past its checks looks the library starter board up first, so those lookups are counted here (rejected, so no
   follow starts). */
module('Unit | Service | app-state | resume_home_copy_on_load', function(hooks) {
  setupTest(hooks);
  setupBootTimersEarly(hooks);
  hooks.afterEach(function() { restoreStubs(); });

  function record(id) {
    return EmberObject.create({ id: id, _actual_id: '1_7', global_id: '1_7', user_name: 'aiden',
      preferences: { home_board: { id: '1_100', key: STARTER_BOARD_KEY } }, pending_signup_copies: {} });
  }

  test("the 'self' record, then the real-id record, then 'self' again: one resume", async function(assert) {
    assert.expect(1);
    var appState = this.owner.lookup('service:app-state');
    var persistence = appState.persistence;
    var was_online = persistence.get('online');
    var lookups = [];
    stub(window.LingoLinq.store, 'findRecord', function(type, id) {
      if (type === 'board') { lookups.push(id); }
      return RSVP.reject({ error: 'not here' });
    });
    try {
      persistence.set('online', true);
      appState.stashes.persist(TEMPORARY_HOME_STASH, { user_id: '1_7', id: '1_100', key: STARTER_BOARD_KEY });
      // Observers run after the run loop, so wait after each set: three sets in a row would fire the observer once.
      appState.set('sessionUser', record('self'));
      await settled();
      appState.set('sessionUser', record('1_7'));
      await settled();
      appState.set('sessionUser', record('self'));
      await settled();
      assert.deepEqual(lookups, [STARTER_BOARD_KEY], 'one resume for the person');
    } finally {
      appState.stashes.persist(TEMPORARY_HOME_STASH, null);
      persistence.set('online', was_online);
    }
  });

  test("only the 'self' record loaded: it still resumes, by the person's real id", async function(assert) {
    assert.expect(1);
    var appState = this.owner.lookup('service:app-state');
    var persistence = appState.persistence;
    var was_online = persistence.get('online');
    var lookups = [];
    stub(window.LingoLinq.store, 'findRecord', function(type, id) {
      if (type === 'board') { lookups.push(id); }
      return RSVP.reject({ error: 'not here' });
    });
    try {
      persistence.set('online', true);
      appState.stashes.persist(TEMPORARY_HOME_STASH, { user_id: '1_7', id: '1_100', key: STARTER_BOARD_KEY });
      appState.set('sessionUser', record('self'));
      await settled();
      assert.deepEqual(lookups, [STARTER_BOARD_KEY], 'the record keyed self is the same person; keyed by record id it never resumed');
    } finally {
      appState.stashes.persist(TEMPORARY_HOME_STASH, null);
      persistence.set('online', was_online);
    }
  });
});
