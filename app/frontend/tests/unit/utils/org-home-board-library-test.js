import { module, test } from 'qunit';
import RSVP from 'rsvp';
import LingoLinq from 'frontend/app';
import editManager from 'frontend/utils/edit_manager';
import progress_tracker from 'frontend/utils/progress_tracker';
import { wait_for_signup_copy, signup_copy_timeout, SIGNUP_COPY_WAIT_MS } from 'frontend/utils/board-copy';
import { HOME_COPY_TIMEOUT_MS } from 'frontend/utils/org_home_copy';

/* ORG HOME BOARD + SYMBOL LIBRARY (docs/task-management/2026-12-07_org-home-board-library.md).
 * When a member picks an organization's home board, edit_manager.js#copy_board (the org branch of
 * `links_copy_as_home`) does not copy on the client: it saves preferences.home_board with
 * copy/copy_from_org and the server copies (app/models/user.rb#process_home_board ->
 * copy_to_home_board). process_home_board reads the library as home_board['symbol_library'], so
 * the library the member chose must travel under that name. */
function fake_board(attrs) {
  return {
    get: function(key) { return attrs[key]; },
    set: function(key, v) { attrs[key] = v; }
  };
}

function fake_org_member(org_board_key, current_home) {
  var data = {
    org_board_keys: [org_board_key],
    organizations: [{ id: '1_77', home_board_keys: [org_board_key] }],
    copy_level: null,
    preferences: { home_board: current_home }
  };
  return {
    sent: null,
    get: function(key) {
      if (key === 'preferences.home_board.id') { return data.preferences.home_board && data.preferences.home_board.id; }
      if (key === 'preferences.home_board') { return data.preferences.home_board; }
      return data[key];
    },
    set: function(key, value) {
      if (key === 'preferences.home_board') { data.preferences.home_board = value; } else { data[key] = value; }
      return value;
    },
    save: function() {
      // What the PUT carries (models/user.js preferences is attr('raw'), sent whole on a plain save).
      this.sent = JSON.parse(JSON.stringify(data.preferences.home_board));
      // The server answers with the copy it stored (the inline shallow clone).
      data.preferences.home_board = { id: '1_900', key: 'member/my:org:core' };
      return RSVP.resolve(this);
    }
  };
}

function own_store(hooks) {
  var original_store, had_store;
  hooks.beforeEach(function() {
    // A store of this module's own: whatever LingoLinq.store holds here belongs to an earlier
    // test's torn-down app (see tests/unit/utils/home-copy-cancel-test.js).
    had_store = Object.prototype.hasOwnProperty.call(LingoLinq, 'store');
    original_store = LingoLinq.store;
    LingoLinq.store = {
      findRecord: function(type, id) { return RSVP.resolve(fake_board({ id: id })); }
    };
  });
  hooks.afterEach(function() {
    if (had_store) { LingoLinq.store = original_store; } else { delete LingoLinq.store; }
  });
}

function own_tracker(hooks) {
  var original_track, original_untrack, original_get_app_state;
  hooks.beforeEach(function() {
    original_track = progress_tracker.track;
    original_untrack = progress_tracker.untrack;
    // The job's owner (utils/org_home_copy.js skips the reload once its app is gone). A live stand-in:
    // what editManager holds here otherwise is an earlier test's torn-down app state.
    original_get_app_state = editManager.get_app_state;
    editManager.get_app_state = function() { return { stand_in: true }; };
  });
  hooks.afterEach(function() {
    progress_tracker.track = original_track;
    progress_tracker.untrack = original_untrack;
    editManager.get_app_state = original_get_app_state;
  });
}

async function settle(promise) {
  try {
    return { made: await promise, error: null };
  } catch (e) {
    return { made: null, error: e };
  }
}

module('Unit | Utility | org home board copy carries the symbol library', function(hooks) {
  own_store(hooks);
  own_tracker(hooks);

  test('the org branch sends the chosen library as symbol_library, the name the server reads', async function(assert) {
    var user = fake_org_member('org/core');
    var org_board = fake_board({ id: '1_5', key: 'org/core' });

    var made = await editManager.copy_board(org_board, 'links_copy_as_home', user, false, 'arasaac');

    assert.ok(user.sent, 'the org branch saved the user (no client-side copy)');
    assert.strictEqual(user.sent.copy_from_org, '1_77', 'it is the org branch');
    assert.strictEqual(user.sent.symbol_library, 'arasaac', 'library sent under home_board.symbol_library (user.rb process_home_board)');
    assert.strictEqual(made.get('id'), '1_900', 'resolves with the stored copy');
  });

  /* Decision H1: 'opensymbols' is every account's default preferred_symbols, so the server keeps the
     linked shallow clone and answers inline, with no job. The client sends the library and resolves
     from the PUT answer without following anything. */
  test('the default opensymbols library: sent, resolved inline, no job followed', async function(assert) {
    var user = fake_org_member('org/core');
    var tracked = 0;
    progress_tracker.track = function() { tracked++; return 1; };
    var org_board = fake_board({ id: '1_5', key: 'org/core' });

    var made = await editManager.copy_board(org_board, 'links_copy_as_home', user, false, 'opensymbols');

    assert.strictEqual(user.sent.symbol_library, 'opensymbols', 'library sent as symbol_library');
    assert.strictEqual(tracked, 0, 'no job to follow');
    assert.strictEqual(made.get('id'), '1_900', 'resolves with the inline shallow clone');
  });
});

/* With a library the member deliberately chose, the server makes a FULL copy as a Progress job and
 * answers the PUT with it as `home_board_progress` (the way start codes answer with `start_progress`);
 * the home board preference is written by the job, not by the PUT. The org branch must follow that
 * job through progress_tracker, report it through copy_board's on_progress (the copying window and
 * set-as-home use it), then reload the user and resolve with the home board the job stored. */
function job_answering_member(old_home, reloaded_home) {
  var user = fake_org_member('org/core', old_home);
  user.job = { id: '1_55', status_url: 'http://localhost/api/v1/progress/1_55' };
  user.reloads = 0;
  user.save = function() {
    this.sent = JSON.parse(JSON.stringify(this.get('preferences.home_board')));
    // The PUT answer: the job, and the home board as it was before the request.
    this.set('preferences.home_board', old_home);
    this.set('home_board_progress', this.job);
    return RSVP.resolve(this);
  };
  user.reload = function() {
    this.reloads++;
    this.set('preferences.home_board', reloaded_home);
    return RSVP.resolve(this);
  };
  return user;
}

function tracker_answering(events, record) {
  return function(progress, callback) {
    record.push(progress && progress.status_url);
    events.forEach(function(event) { callback(event); });
    return 7;
  };
}

module('Unit | Utility | org home board copy follows the server copy job', function(hooks) {
  own_store(hooks);
  own_tracker(hooks);

  test('waits for the copy job, reports its progress, then resolves with the stored home board', async function(assert) {
    var user = job_answering_member(undefined, { id: '1_901', key: 'member/core' });
    var tracked = [];
    progress_tracker.track = tracker_answering([
      { status: 'started', percent: 0.4 },
      { status: 'finished', finished_at: '2026-12-07T00:00:00Z', result: true }
    ], tracked);
    var percents = [];
    var org_board = fake_board({ id: '1_5', key: 'org/core' });

    var res = await settle(editManager.copy_board(org_board, 'links_copy_as_home', user, false, 'arasaac', undefined, undefined, {
      on_progress: function(pct) { percents.push(pct); }
    }));

    assert.strictEqual(res.error, null, 'does not fail for a home board that the job has not written yet');
    assert.deepEqual(tracked, [user.job.status_url], 'follows the job the PUT answered with');
    assert.notStrictEqual(percents.indexOf(40), -1, 'reports the job percent through on_progress');
    assert.strictEqual(user.reloads, 1, 'reloads the user once the job finished');
    var made_id = res.made ? res.made.get('id') : null;
    assert.strictEqual(made_id, '1_901', 'resolves with the home board the job stored');
  });

  /* Review M3: resolve only when the job reports true AND the stored home board changed. */
  test('an errored copy job rejects with the existing failure message', async function(assert) {
    var user = job_answering_member({ id: '1_1', key: 'member/old' }, { id: '1_1', key: 'member/old' });
    progress_tracker.track = tracker_answering([{ status: 'errored', result: { error: 'boom' } }], []);
    var org_board = fake_board({ id: '1_5', key: 'org/core' });

    var res = await settle(editManager.copy_board(org_board, 'links_copy_as_home', user, false, 'arasaac'));

    assert.strictEqual(res.made, null, 'does not resolve with the old home board');
    assert.strictEqual(res.error, "Failed to update user's home board");
  });

  test('a finished job whose result is not true rejects', async function(assert) {
    var user = job_answering_member({ id: '1_1', key: 'member/old' }, { id: '1_1', key: 'member/old' });
    progress_tracker.track = tracker_answering([{ status: 'finished', finished_at: '2026-12-07T00:00:00Z', result: null }], []);
    var org_board = fake_board({ id: '1_5', key: 'org/core' });

    var res = await settle(editManager.copy_board(org_board, 'links_copy_as_home', user, false, 'arasaac'));

    assert.strictEqual(res.made, null, 'does not resolve with the old home board');
    assert.strictEqual(res.error, "Failed to update user's home board");
  });

  /* Dual review round 1, fix 3 (spec changed): re-picking the board that is already the right home
     makes the job return true without changing the id (User#copy_to_home_board's no-op branches).
     That is success: resolve with the stored home board. A job that stored nothing returns false or
     nil and still rejects (the test above and the next one). */
  test('a finished true job that left the home board unchanged resolves with that home board', async function(assert) {
    var user = job_answering_member({ id: '1_1', key: 'member/old' }, { id: '1_1', key: 'member/old' });
    progress_tracker.track = tracker_answering([{ status: 'finished', finished_at: '2026-12-07T00:00:00Z', result: true }], []);
    var org_board = fake_board({ id: '1_5', key: 'org/core' });

    var res = await settle(editManager.copy_board(org_board, 'links_copy_as_home', user, false, 'arasaac'));

    assert.strictEqual(res.error, null, 'does not report a failure');
    assert.strictEqual(res.made ? res.made.get('id') : null, '1_1', 'resolves with the home board already stored');
  });

  test('a finished job whose result is false rejects', async function(assert) {
    var user = job_answering_member({ id: '1_1', key: 'member/old' }, { id: '1_1', key: 'member/old' });
    progress_tracker.track = tracker_answering([{ status: 'finished', finished_at: '2026-12-07T00:00:00Z', result: false }], []);
    var org_board = fake_board({ id: '1_5', key: 'org/core' });

    var res = await settle(editManager.copy_board(org_board, 'links_copy_as_home', user, false, 'arasaac'));

    assert.strictEqual(res.made, null, 'does not resolve when the job stored nothing');
    assert.strictEqual(res.error, "Failed to update user's home board");
  });

  /* Review M2: a dead job (never terminal) must not hang the "Preparing your Board" overlay. */
  test('a job that never finishes times out, stops polling and rejects', async function(assert) {
    var user = job_answering_member({ id: '1_1', key: 'member/old' }, { id: '1_1', key: 'member/old' });
    progress_tracker.track = tracker_answering([{ status: 'started', percent: 0.1 }], []);
    var untracked = [];
    progress_tracker.untrack = function(id) { untracked.push(id); };
    var org_board = fake_board({ id: '1_5', key: 'org/core' });

    var res = await settle(editManager.copy_board(org_board, 'links_copy_as_home', user, false, 'arasaac', undefined, undefined, {
      home_copy_timeout: 20
    }));

    assert.strictEqual(res.made, null, 'does not resolve with the old home board');
    assert.strictEqual(res.error, "Failed to update user's home board");
    assert.deepEqual(untracked, [7], 'stops polling the job');
    assert.strictEqual(user.reloads, 0, 'nothing to reload');
  });
});

/* Dual review round 1, fix 5: a start code's FULL home-board copy (the server lists its board in
 * `pending_signup_home_copies`, lib/signup_copies.rb) can take minutes, so the picker waits for it up to
 * the home-copy timeout (HOME_COPY_TIMEOUT_MS) instead of the 60 s it gives a library copy, and does not
 * start a second copy of the same board meanwhile. */
module('Unit | Utility | org home board copy: waiting for a start-code full copy', function(hooks) {
  own_tracker(hooks);

  function signup_user(pending, home_copies) {
    return {
      get: function(key) {
        if (key === 'pending_signup_copies') { return pending; }
        if (key === 'pending_signup_home_copies') { return home_copies; }
        return undefined;
      }
    };
  }
  var STATUS = 'http://localhost/api/v1/progress/1_66';

  test('a start-code full copy gets the home-copy timeout, a library copy keeps 60 s', function(assert) {
    var org_board = fake_board({ id: '1_5', key: 'org/core' });
    var library_board = fake_board({ id: '1_60', key: 'lingolinq/vocal-flair-60' });
    var u = signup_user({ 'org/core': STATUS, 'lingolinq/vocal-flair-60': STATUS }, ['org/core']);
    assert.strictEqual(signup_copy_timeout(org_board, u), HOME_COPY_TIMEOUT_MS, 'full home copy');
    assert.strictEqual(signup_copy_timeout(library_board, u), SIGNUP_COPY_WAIT_MS, 'library copy');
    assert.strictEqual(signup_copy_timeout(org_board, signup_user({ 'org/core': STATUS }, undefined)), SIGNUP_COPY_WAIT_MS, 'an older server that sends no list');
  });

  test('wait_for_signup_copy arms its timer with the home-copy timeout for a start-code full copy', async function(assert) {
    assert.expect(2);
    var delays = [];
    var had_own = Object.prototype.hasOwnProperty.call(window, 'setTimeout');
    var descriptor = Object.getOwnPropertyDescriptor(window, 'setTimeout');
    var real_set_timeout = window.setTimeout;
    window.setTimeout = function(fn, ms) { delays.push(ms); return real_set_timeout.apply(window, arguments); };
    try {
      progress_tracker.track = function(progress, callback) { callback({ status: 'finished', finished_at: '2026-12-07T00:00:00Z', result: true }); return 7; };
      progress_tracker.untrack = function() {};
      var org_board = fake_board({ id: '1_5', key: 'org/core' });
      var waited = await wait_for_signup_copy(org_board, signup_user({ 'org/core': STATUS }, ['org/core']));
      assert.true(waited, 'it waited for the copy');
    } finally {
      if (had_own) { Object.defineProperty(window, 'setTimeout', descriptor); } else { delete window.setTimeout; }
    }
    assert.deepEqual(delays.slice(0, 1), [HOME_COPY_TIMEOUT_MS], 'timer armed with the home-copy timeout');
  });
});
