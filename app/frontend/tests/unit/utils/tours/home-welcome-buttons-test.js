import { module, test } from 'qunit';
import { setupTest } from 'ember-qunit';
import { setupBootTimersEarly } from 'frontend/tests/helpers/boot-timers';
import EmberObject from '@ember/object';
import { buildHomeSteps } from 'frontend/utils/tours/home';
import { buildClassicHomeSteps } from 'frontend/utils/tours/classic-home';
import { start_talking_now, resume_home_copy, STARTER_BOARD_KEY } from 'frontend/utils/tours/start_talking';

/* THE COMMUNICATOR WELCOME (tour redesign, 2026-10-12: docs/task-management/2026-10-12_tour-redesign.md).
   "One clear welcome: a primary Start talking now button with the board picture and 'We'll set up Vocal
   Flair 60. You can change it anytime.' Add a secondary Choose a different board and a small Take a quick
   tour (1 min) link." The board choices are found by their ACTIONS, not their wording. */
module('Unit | Utility | tours | communicator welcome', function(hooks) {
  setupTest(hooks);
  setupBootTimersEarly(hooks);
  var text = function(html) {
    var d = document.createElement('div'); d.innerHTML = html.replace(/<br\s*\/?>/gi, ' ');
    return d.textContent.replace(/\s+/g, ' ').trim();
  };
  var actions = function(html) {
    var d = document.createElement('div'); d.innerHTML = html;
    return Array.prototype.map.call(d.querySelectorAll('[data-tour-action]'), function(b) { return b.getAttribute('data-tour-action'); });
  };

  test('Modern: Start talking now, Choose a different board, and the two quick-tour links', function(assert) {
    // Updated 2026-10-14 (requested): the welcome's quick-tour link is now the SPEAK-page tour, relabelled
    // "...of the speak page (1 min)", and a second HOME-page tour link ("...of my home page (1 min)",
    // data-tour-action="next") advances into the 4-step communicator home tour appended below.
    var html = buildHomeSteps('gentle', {})[0].text;
    assert.deepEqual(actions(html), ['speak', 'picker', 'speak_tour', 'home_tour'], 'primary, secondary, speak-page link, home-page link');
    assert.true(text(html).includes('Start talking now'), 'primary label');
    assert.true(text(html).includes("We'll set up Vocal Flair 60. You can change it anytime."), 'its note');
    assert.true(text(html).includes('Choose a different board'), 'secondary');
    assert.true(text(html).includes('Take a quick tour of the speak page (1 min)'), 'the speak-page link');
    assert.true(text(html).includes('Take a quick tour of my home page (1 min)'), 'the home-page link');
    assert.true(html.includes('/images/vocal-flair-60.png'), 'with the board picture');
  });

  test('Basic: the same card in Basic\'s skin', function(assert) {
    var steps = buildClassicHomeSteps({});
    assert.strictEqual(steps.length, 1);
    assert.deepEqual(actions(steps[0].text), ['speak', 'picker', 'speak_tour']);
    assert.true(steps[0].classes.includes('ch-tour__step'), 'Basic skin');
  });

  test('a supporter does not get the board-setup welcome', function(assert) {
    var html = buildHomeSteps('gentle', { supporter: true })[0].text;
    assert.false(actions(html).includes('speak'), 'Modern');
    assert.false(actions(buildClassicHomeSteps({ supporter: true })[0].text || '').includes('speak'), 'Basic');
  });

  function deps(classic, fail) {
    var calls = { copied: [], speak: [], errors: [], transitions: [], set: {} };
    var user = EmberObject.create({ id: '1_7', user_name: 'aiden', preferences: { board_view_style: classic ? 'classic' : 'modern' } });
    var appState = {
      get: function(k) { return k === 'currentUser' || k === 'effective_view_user' ? user : (k === 'label_locale' ? 'en' : null); },
      set: function(k, v) { calls.set[k] = v; },
      home_in_speak_mode: function(o) { calls.speak.push(o); }
    };
    return {
      calls: calls, user: user,
      opts: {
        appState: appState,
        router: { transitionTo: function(r) { calls.transitions.push(r); } },
        findBoard: function(key) { calls.found = key; return Promise.resolve({ key: key }); },
        copyAsHome: fail ? function() { return Promise.reject('Copy failed'); } :
          function(board, u) { calls.copied.push([board.key, u.get('user_name')]); return Promise.resolve(EmberObject.create({ id: '1_60', key: 'aiden/vocal-flair-60' })); },
        showError: function(m) { calls.errors.push(m); }
      }
    };
  }

  test('Start talking now: Vocal Flair 60 becomes their home board, then Speak Mode on it', async function(assert) {
    var d = deps(false);
    await start_talking_now(d.opts);
    assert.strictEqual(d.calls.found, STARTER_BOARD_KEY, 'the catalog Vocal Flair 60');
    assert.deepEqual(d.calls.copied, [['lingolinq/vocal-flair-60', 'aiden']], 'copied or reused for them');
    assert.deepEqual(d.calls.speak[0].force_board_state, { id: '1_60', key: 'aiden/vocal-flair-60' }, 'Speak Mode on their copy');
    assert.strictEqual(d.calls.speak[0].user, d.user, 'as them');
    assert.notOk(d.calls.set.board_detail_tour_pending_speak, 'no tour armed');
  });

  test('Take a quick tour: the same, with the board tour armed for the view', async function(assert) {
    var m = deps(false); m.opts.withTour = true;
    await start_talking_now(m.opts);
    assert.strictEqual(m.calls.set.board_detail_tour_pending_speak, 'aiden/vocal-flair-60', 'Modern board tour');
    var b = deps(true); b.opts.withTour = true;
    await start_talking_now(b.opts);
    assert.strictEqual(b.calls.set.board_alt_tour_pending, 'aiden/vocal-flair-60', 'Basic board tour');
  });

  test('if it cannot be set up, it says so and opens the board picker', async function(assert) {
    var d = deps(false, true);
    await start_talking_now(d.opts);
    assert.deepEqual(d.calls.errors, ['Copy failed']);
    assert.deepEqual(d.calls.transitions, ['board-picker']);
    assert.strictEqual(d.calls.speak.length, 0);
  });
  /* A COMMUNICATOR WHO ALREADY HAS A HOME BOARD (adversary review, 2026-10-13). A manual "Take a tour" shows
     this card too, and its buttons made Vocal Flair 60 the home board over the one their SLP set up. With a
     home board, both buttons open THAT board and nothing is copied or saved. */
  function withHome(d) { d.user.set('preferences', Object.assign({}, d.user.get('preferences'), { home_board: { id: '1_5', key: 'aiden/my-board' } })); return d; }

  test('Start talking now with a home board already set: opens it; nothing copied, home board unchanged', async function(assert) {
    var d = withHome(deps(false));
    await start_talking_now(d.opts);
    assert.strictEqual(d.calls.found, undefined, 'Vocal Flair 60 not even looked up');
    assert.deepEqual(d.calls.copied, [], 'nothing copied or set');
    assert.deepEqual(d.calls.speak[0].force_board_state, { id: '1_5', key: 'aiden/my-board' }, 'Speak Mode on their own home board');
    assert.strictEqual(d.user.get('preferences.home_board.key'), 'aiden/my-board', 'home board unchanged');
  });

  test('Take a quick tour with a home board already set: the board tour runs on that board', async function(assert) {
    var m = withHome(deps(false)); m.opts.withTour = true;
    await start_talking_now(m.opts);
    assert.deepEqual(m.calls.copied, [], 'nothing copied');
    assert.strictEqual(m.calls.set.board_detail_tour_pending_speak, 'aiden/my-board', 'Modern board tour on their board');
    var b = withHome(deps(true)); b.opts.withTour = true;
    await start_talking_now(b.opts);
    assert.strictEqual(b.calls.set.board_alt_tour_pending, 'aiden/my-board', 'Basic board tour on their board');
  });

  test('the card for someone with a home board does not promise to set up Vocal Flair 60', function(assert) {
    assert.expect(8);
    [buildHomeSteps('gentle', { hasHome: true })[0].text, buildClassicHomeSteps({ hasHome: true })[0].text].forEach(function(html) {
      // Modern adds a 4th "next" (home-page tour) link; Basic has only the three. Check the shared three.
      assert.deepEqual(actions(html).slice(0, 3), ['speak', 'picker', 'speak_tour'], 'the same three choices');
      assert.false(text(html).includes('Vocal Flair 60'), 'no Vocal Flair 60 note');
      assert.false(html.includes('/images/vocal-flair-60.png'), 'no Vocal Flair 60 picture');
      assert.true(text(html).includes('Opens your home board.'), 'says what it does');
    });
  });

  /* THE COMMUNICATOR HOME-PAGE TOUR (2026-10-14, requested): the welcome plus four DOM-driven spotlights
     over the Modern home cards, reached from the welcome's home-page link. Targets are injected so the
     count is the tour's own, not a missing target's (mirrors board-detail-four-steps-test). */
  test('Modern: the home-page tour is the welcome plus four spotlights over the home cards', function(assert) {
    assert.expect(1);
    var added = [];
    ['md-card--speak', 'md-card--boards', 'md-card--extras', 'md-pillnav'].forEach(function(cls) {
      var el = document.createElement('div'); el.className = cls; el.style.height = '20px'; el.textContent = 'x';
      document.body.appendChild(el); added.push(el);
    });
    try {
      var ids = buildHomeSteps('gentle', {}).map(function(s) { return s.id; });
      assert.deepEqual(ids,
        ['home_tour_welcome', 'comm_home_tour_speak', 'comm_home_tour_extras', 'comm_home_tour_boards', 'comm_home_tour_nav'],
        'welcome, then Speak, Extras (right after Speak), Boards, nav');
    } finally {
      added.forEach(function(e) { e.remove(); });
    }
  });

  test('a home card not on screen is skipped (the tour is DOM-driven)', function(assert) {
    assert.expect(1);
    var added = [];
    ['md-card--speak', 'md-pillnav'].forEach(function(cls) {
      var el = document.createElement('div'); el.className = cls; el.style.height = '20px'; el.textContent = 'x';
      document.body.appendChild(el); added.push(el);
    });
    try {
      var ids = buildHomeSteps('gentle', {}).map(function(s) { return s.id; });
      assert.deepEqual(ids, ['home_tour_welcome', 'comm_home_tour_speak', 'comm_home_tour_nav'],
        'only the welcome and the two present targets');
    } finally {
      added.forEach(function(e) { e.remove(); });
    }
  });

  test('Basic: no home-page tour link and no appended home steps', function(assert) {
    var steps = buildClassicHomeSteps({});
    assert.strictEqual(steps.length, 1, 'just the welcome, no appended home steps in Basic');
    assert.false(actions(steps[0].text).includes('home_tour'), 'and no home-page tour link');
  });

  /* START TALKING NOW SAVES THE NEW HOME BOARD ON THE DEVICE (#1312). A brand-new person's first home board is the one
     they most need offline. The sync starts once the copy resolves (utils/home_board.js#sync_after_home_change), only
     when a home board was actually set, and only when it is the signed-in person's own. */
  function withSync(d, sessionUser) {
    d.calls.syncs = [];
    var get = d.opts.appState.get;
    d.opts.appState.get = function(k) { return k === 'sessionUser' ? (sessionUser === undefined ? d.user : sessionUser) : get(k); };
    d.opts.persistence = EmberObject.create({ online: true, auto_sync: true,
      local_db_is_current_user: function() { return true; },
      sync: function() { d.calls.syncs.push(Array.prototype.slice.call(arguments)); return Promise.resolve(); } });
    return d;
  }

  test('Start talking now: once the copy is their home board, one home-board sync', async function(assert) {
    var d = withSync(deps(false));
    await start_talking_now(d.opts);
    assert.deepEqual(d.calls.syncs, [['self', null, null, 'home_board_changed']]);
  });

  test('Start talking now starts no sync when nothing was set, the copy failed, or it is not your home board', async function(assert) {
    var has = withSync(withHome(deps(false)));
    await start_talking_now(has.opts);
    assert.deepEqual(has.calls.syncs, [], 'already had a home board');
    var failed = withSync(deps(false, true));
    await start_talking_now(failed.opts);
    assert.deepEqual(failed.calls.syncs, [], 'copy failed');
    var other = withSync(deps(false), EmberObject.create({ id: '1_3', global_id: '1_3', user_name: 'slp' }));
    await start_talking_now(other.opts);
    assert.deepEqual(other.calls.syncs, [], "someone else's home board");
  });

  /* P11 (docs/task-management/2026-12-13_start-talking-at-once.md): WHILE THE SIGN-UP COPY IS STILL BEING MADE, Start
     talking now opens Speak Mode at once on the library starter board itself (saved as the home board, as the trial
     bar's "Use this board" does), starts no second copy (the sign-up job is followed instead), and shows a quiet
     status with no percentage. A copy that is ready at tap time, or being offline, keeps the path above. */
  function pendingCopy(d, online) {
    d.user.set('pending_signup_copies', { 'lingolinq/vocal-flair-60': '/api/v1/progress/1_9' });
    d.calls.saved = []; d.calls.follows = []; d.calls.status = []; d.calls.notes = []; d.calls.syncs = [];
    var get = d.opts.appState.get;
    d.opts.appState.get = function(k) { return k === 'sessionUser' ? d.user : (k === 'speak_mode' ? !!d.calls.speak.length : (k === 'home_copy_pending' ? d.calls.set.home_copy_pending : get(k))); };
    d.opts.persistence = EmberObject.create({ online: online !== false, auto_sync: true,
      local_db_is_current_user: function() { return true; },
      sync: function() { d.calls.syncs.push(Array.prototype.slice.call(arguments)); return Promise.resolve(); } });
    d.opts.findBoard = function(key) { d.calls.found = key; return Promise.resolve(EmberObject.create({ id: '1_100', key: key, name: 'Vocal Flair 60' })); };
    d.opts.saveHome = function(u, b, l) { d.calls.saved.push([u.get('user_name'), b.get('key'), l]); return Promise.resolve(u); };
    d.opts.followCopy = function(o) { d.calls.follows.push(o); return { promise: Promise.resolve('landed'), stop: function() {} }; };
    d.opts.copyProgress = EmberObject.create({ status: null,
      minimize: function(o) { d.calls.status.push(['minimize', o]); this.set('status', 'copying'); return 7; },
      dismiss: function(t) { d.calls.status.push(['dismiss', t]); this.set('status', null); } });
    d.opts.notify = function(m) { d.calls.notes.push(m); };
    d.calls.peeks = [];
    d.opts.peekJob = function(url) { d.calls.peeks.push(url); return Promise.resolve({ id: '1_9', status: 'started' }); };
    return d;
  }

  test('copy still being made: Speak Mode opens at once on the library starter board, saved as the home board', async function(assert) {
    var d = pendingCopy(deps(false));
    var home = await start_talking_now(d.opts);
    assert.deepEqual(d.calls.saved, [['aiden', 'lingolinq/vocal-flair-60', 'en']], 'the library board is their home board now');
    assert.deepEqual(d.calls.speak[0].force_board_state, { id: '1_100', key: 'lingolinq/vocal-flair-60' }, 'Speak Mode on it, without waiting');
    assert.deepEqual(d.calls.set.home_copy_pending, { id: '1_100', key: 'lingolinq/vocal-flair-60' }, "the trial bar's marker: Home goes to it until the copy lands");
    assert.deepEqual(d.calls.syncs, [['self', null, null, 'home_board_changed']], 'saved on the device for offline use');
    assert.strictEqual(home.key, 'lingolinq/vocal-flair-60');
  });

  test('copy still being made: no second copy; the sign-up job is followed instead', async function(assert) {
    var d = pendingCopy(deps(false));
    await start_talking_now(d.opts);
    assert.deepEqual(d.calls.copied, [], 'copy_or_reuse_as_home is not called at the tap');
    assert.strictEqual(d.calls.follows.length, 1, 'one follow');
    var f = d.calls.follows[0];
    assert.strictEqual(f.status_url, '/api/v1/progress/1_9', 'of the sign-up job');
    assert.deepEqual(f.spot, { id: '1_100', key: 'lingolinq/vocal-flair-60' });
    assert.strictEqual(f.board.get('key'), 'lingolinq/vocal-flair-60', 'its copy is looked for from the library board');
    assert.strictEqual(f.user, d.user);
    assert.strictEqual(typeof f.busy, 'function', "the page's own sentence is checked before switching");
  });

  test('copy still being made: a quiet status, never a percentage, cleared when the copy lands', async function(assert) {
    var d = pendingCopy(deps(false));
    await start_talking_now(d.opts);
    assert.deepEqual(d.calls.status, [['minimize', { board_key: 'Vocal Flair 60', quiet: true }]], 'the copy drawer, quiet, with no percent');
    d.calls.follows[0].onLanded(EmberObject.create({ id: '1_60', key: 'aiden/vocal-flair-60' }));
    assert.deepEqual(d.calls.status[1], ['dismiss', 7], 'cleared');
    assert.deepEqual(d.calls.notes, [], 'in Speak Mode the note waits for the switch');
    assert.strictEqual(d.calls.syncs.length, 2, 'their copy is saved on the device too');
    d.calls.follows[0].onSwapped(EmberObject.create({ id: '1_60', key: 'aiden/vocal-flair-60' }));
    assert.deepEqual(d.calls.notes, ['Your own copy of this board is ready.'], 'the short note at the switch');
  });

  test('copy still being made: the drawer is left alone when it already shows another copy', async function(assert) {
    var d = pendingCopy(deps(false));
    d.opts.copyProgress.set('status', 'copying');
    await start_talking_now(d.opts);
    assert.deepEqual(d.calls.status, [], 'not taken over');
    d.calls.follows[0].onEnded('landed');
    assert.deepEqual(d.calls.status, [], 'and not dismissed');
  });

  test('a copy ready at tap time is used directly (no library board, no follow)', async function(assert) {
    var d = pendingCopy(deps(false));
    d.user.set('pending_signup_copies', {});
    await start_talking_now(d.opts);
    assert.deepEqual(d.calls.copied, [['lingolinq/vocal-flair-60', 'aiden']], 'the usual reuse');
    assert.deepEqual(d.calls.speak[0].force_board_state, { id: '1_60', key: 'aiden/vocal-flair-60' }, 'Speak Mode on their copy');
    assert.deepEqual(d.calls.saved, [], 'the library board is not saved as home');
    assert.deepEqual(d.calls.follows, []);
    assert.deepEqual(d.calls.status, []);
  });

  test('offline: as before (the usual path), even with the copy listed as running', async function(assert) {
    var d = pendingCopy(deps(false), false);
    await start_talking_now(d.opts);
    assert.deepEqual(d.calls.copied, [['lingolinq/vocal-flair-60', 'aiden']], 'the usual path');
    assert.deepEqual(d.calls.saved, [], 'the library board is not saved as home');
    assert.deepEqual(d.calls.follows, []);
  });

  test('copy still being made but the home save fails: it says so and opens the board picker, as before', async function(assert) {
    var d = pendingCopy(deps(false));
    d.opts.saveHome = function() { return Promise.reject({ error: 'home_board_not_saved' }); };
    await start_talking_now(d.opts);
    assert.deepEqual(d.calls.errors, ["We couldn't set up your board. Please choose one."]);
    assert.deepEqual(d.calls.transitions, ['board-picker']);
    assert.strictEqual(d.calls.speak.length, 0);
    assert.deepEqual(d.calls.follows, [], 'nothing followed');
  });

  test('copy still being made, with a home board already set: opens it, as before', async function(assert) {
    var d = pendingCopy(withHome(deps(false)));
    await start_talking_now(d.opts);
    assert.deepEqual(d.calls.saved, []);
    assert.deepEqual(d.calls.follows, []);
    assert.deepEqual(d.calls.speak[0].force_board_state, { id: '1_5', key: 'aiden/my-board' });
  });
  /* ROUND 2 (docs/task-management/2026-12-13_start-talking-at-once.md, "Round 2"). */
  test('L3: the sign-up job is looked at once first; one already finished is reused directly', async function(assert) {
    var d = pendingCopy(deps(false));
    d.opts.peekJob = function(url) { d.calls.peeks.push(url); return Promise.resolve({ status: 'finished', finished_at: 'x' }); };
    await start_talking_now(d.opts);
    assert.deepEqual(d.calls.peeks, ['/api/v1/progress/1_9'], 'one look at the job');
    assert.deepEqual(d.calls.copied, [['lingolinq/vocal-flair-60', 'aiden']], 'the usual reuse');
    assert.deepEqual(d.calls.saved, [], 'no library-board detour');
    assert.deepEqual(d.calls.follows, []);
    assert.deepEqual(d.calls.speak[0].force_board_state, { id: '1_60', key: 'aiden/vocal-flair-60' });
  });

  test('L3: a job still running, ended in an error, or not answering: the library board, as before', async function(assert) {
    var tap = async function(answer) {
      var d = pendingCopy(deps(false));
      d.opts.peekJob = function() { return Promise.resolve(answer); };
      await start_talking_now(d.opts);
      return [d.calls.copied.length, d.calls.follows.length];
    };
    assert.deepEqual(await tap({ id: '1_9', status: 'started' }), [0, 1], 'running: no copy at the tap, followed');
    assert.deepEqual(await tap({ status: 'errored', finished_at: 'x' }), [0, 1], 'ended in an error: followed (it makes a fresh copy)');
    assert.deepEqual(await tap(null), [0, 1], 'no answer in time: followed');
  });

  test('M1: the follow giving up releases the copy drawer for sync cards', async function(assert) {
    var d = pendingCopy(deps(false));
    await start_talking_now(d.opts);
    assert.strictEqual(d.opts.copyProgress.get('status'), 'copying', 'the quiet status holds the drawer');
    d.calls.follows[0].onCapped();
    assert.deepEqual(d.calls.status[1], ['dismiss', 7], 'released');
    assert.strictEqual(d.opts.copyProgress.get('status'), null);
  });

  test('L1: no "couldn\'t be made" when offline or when the lookup kept failing; said otherwise', async function(assert) {
    var d = pendingCopy(deps(false));
    await start_talking_now(d.opts);
    d.calls.follows[0].onFailed({ lookup_failed: true });
    assert.deepEqual(d.calls.errors, [], 'a lookup that kept failing says nothing about the copy');
    var e = pendingCopy(deps(false));
    await start_talking_now(e.opts);
    e.opts.persistence.set('online', false);
    e.calls.follows[0].onFailed('Copy failed');
    assert.deepEqual(e.calls.errors, [], 'offline at that moment');
    var g = pendingCopy(deps(false));
    await start_talking_now(g.opts);
    g.calls.follows[0].onFailed('Copy failed');
    assert.deepEqual(g.calls.errors, ["Vocal Flair 60 is your home board, but your own copy of it couldn't be made. You can copy it later from Boards."], 'online: reported');
  });

  // A device stash, as utils/_stashes.js keeps it (get / persist).
  function fakeStashes(mark) {
    return { data: { temporary_home: mark }, get: function(k) { return this.data[k]; }, persist: function(k, v) { this.data[k] = v; } };
  }
  /* ROUND 3 (F1): the resume needs this device's mark that the home board is temporary, so by default the fixture
     carries the mark that "Start talking now" writes; `mark: false` leaves it out, as after a deliberate choice. */
  function resumeDeps(over) {
    over = over || {};
    var d = pendingCopy(deps(false));
    d.user.set('preferences', { home_board: over.home || { id: '1_100', key: STARTER_BOARD_KEY } });
    if (!over.pending) { d.user.set('pending_signup_copies', {}); }
    d.calls.lookups = [];
    d.opts.user = d.user;
    d.opts.stashes = fakeStashes(over.mark === false ? null : (over.mark || { user_id: '1_7', id: '1_100', key: STARTER_BOARD_KEY }));
    d.opts.findCopy = function(b, u) { d.calls.lookups.push([b.get('key'), u.get('user_name')]); return Promise.resolve(over.copy === false ? null : EmberObject.create({ id: '1_60', key: 'aiden/vocal-flair-60' })); };
    return d;
  }

  test('M2 resume: the copy job is still running: followed, with the marker and the quiet status', async function(assert) {
    var d = resumeDeps({ pending: true });
    assert.strictEqual(await resume_home_copy(d.opts), 'follow');
    assert.strictEqual(d.calls.follows.length, 1);
    assert.strictEqual(d.calls.follows[0].status_url, '/api/v1/progress/1_9', 'the sign-up job');
    assert.deepEqual(d.calls.set.home_copy_pending, { id: '1_100', key: STARTER_BOARD_KEY });
    assert.deepEqual(d.calls.lookups, [], 'no lookup while it runs');
    assert.deepEqual(d.calls.status, [['minimize', { board_key: 'Vocal Flair 60', quiet: true }]]);
    assert.deepEqual(d.calls.saved, [], 'nothing saved at load');
    assert.deepEqual(d.calls.copied, []);
  });

  test('M2 resume: the job is done and they own its copy: adopted (the follow, with no job to watch)', async function(assert) {
    var d = resumeDeps({});
    assert.strictEqual(await resume_home_copy(d.opts), 'adopt');
    assert.deepEqual(d.calls.lookups, [[STARTER_BOARD_KEY, 'aiden']]);
    assert.strictEqual(d.calls.follows.length, 1);
    assert.strictEqual(d.calls.follows[0].status_url, null, 'adopts at once');
    d.calls.follows[0].onSwapped(EmberObject.create({ id: '1_60', key: 'aiden/vocal-flair-60' }));
    assert.deepEqual(d.calls.notes, ['Your own copy of this board is ready.'], 'the same note at the switch');
  });

  test('M2 resume: no copy of it, or the home board is not the library board, or offline: nothing', async function(assert) {
    var none = resumeDeps({ copy: false });
    assert.strictEqual(await resume_home_copy(none.opts), 'none', 'no owned copy: none is made here');
    assert.deepEqual(none.calls.follows, []);
    assert.notOk(none.calls.set.home_copy_pending);
    var own = resumeDeps({ home: { id: '1_60', key: 'aiden/vocal-flair-60' }, pending: true });
    assert.strictEqual(await resume_home_copy(own.opts), 'none', 'home is not the library board');
    assert.notOk(own.calls.found, 'not even looked up');
    assert.deepEqual(own.calls.follows, []);
    var off = resumeDeps({ pending: true });
    off.opts.persistence.set('online', false);
    assert.strictEqual(await resume_home_copy(off.opts), 'none', 'offline');
    var as = resumeDeps({ pending: true });
    as.opts.session = EmberObject.create({ as_user_id: 'aiden' });
    assert.strictEqual(await resume_home_copy(as.opts), 'none', 'acting as another user');
    var already = resumeDeps({ pending: true });
    already.calls.set.home_copy_pending = { id: '1_100', key: STARTER_BOARD_KEY };
    assert.strictEqual(await resume_home_copy(already.opts), 'none', 'already followed in this session');
    var failing = resumeDeps({});
    failing.opts.findCopy = function() { return Promise.reject({ offline: true }); };
    assert.strictEqual(await resume_home_copy(failing.opts), 'none', 'a failed lookup: nothing this time');
    assert.deepEqual(off.calls.follows.concat(as.calls.follows, already.calls.follows, failing.calls.follows), []);
  });
  /* ROUND 3 (docs/task-management/2026-12-13_start-talking-at-once.md, "Round 3"). */
  test('F1 resume: a library starter home chosen on purpose (no temporary mark) is left alone, in both branches', async function(assert) {
    var running = resumeDeps({ pending: true, mark: false });
    assert.strictEqual(await resume_home_copy(running.opts), 'none', 'copy job running: not followed');
    var done = resumeDeps({ mark: false });
    assert.strictEqual(await resume_home_copy(done.opts), 'none', 'copy owned: not adopted');
    assert.deepEqual(done.calls.lookups, [], 'not even looked for');
    var other = resumeDeps({ pending: true, mark: { user_id: '1_8', id: '1_100', key: STARTER_BOARD_KEY } });
    assert.strictEqual(await resume_home_copy(other.opts), 'none', "another person's mark on this device");
    assert.deepEqual(running.calls.follows.concat(done.calls.follows, other.calls.follows), [], 'nothing followed');
    assert.deepEqual([running, done, other].map(function(x) { return x.calls.set.home_copy_pending || null; }), [null, null, null], 'no session marker');
  });

  test('F1 resume: with the temporary mark for this person it resumes, in both branches', async function(assert) {
    var running = resumeDeps({ pending: true });
    assert.strictEqual(await resume_home_copy(running.opts), 'follow');
    var done = resumeDeps({});
    assert.strictEqual(await resume_home_copy(done.opts), 'adopt');
    assert.strictEqual(running.calls.follows.length + done.calls.follows.length, 2);
  });

  test('F1: the mark is cleared once the home board is another board', async function(assert) {
    var d = resumeDeps({ home: { id: '1_5', key: 'aiden/my-board' } });
    assert.strictEqual(await resume_home_copy(d.opts), 'none');
    assert.strictEqual(d.opts.stashes.data.temporary_home, null, 'a later deliberate library-starter choice is not read as temporary');
    var theirs = { user_id: '1_8', id: '1_100', key: STARTER_BOARD_KEY };
    var e = resumeDeps({ home: { id: '1_5', key: 'aiden/my-board' }, mark: theirs });
    await resume_home_copy(e.opts);
    assert.deepEqual(e.opts.stashes.data.temporary_home, theirs, "another person's mark is theirs to keep");
  });

  test('F1: Start talking now on the library board writes the mark for this person; a ready copy writes none', async function(assert) {
    var d = pendingCopy(deps(false));
    d.opts.stashes = fakeStashes(null);
    await start_talking_now(d.opts);
    assert.deepEqual(d.opts.stashes.data.temporary_home, { user_id: '1_7', id: '1_100', key: STARTER_BOARD_KEY });
    var r = pendingCopy(deps(false));
    r.user.set('pending_signup_copies', {});
    r.opts.stashes = fakeStashes(null);
    await start_talking_now(r.opts);
    assert.strictEqual(r.opts.stashes.data.temporary_home, null, 'their own copy is the home board: nothing temporary');
  });

  test('F6 resume: a session that cannot edit the user (a valet login) is skipped', async function(assert) {
    var valet = resumeDeps({ pending: true });
    valet.user.set('permissions', { view_existence: true, view_detailed: true, model: true });
    assert.strictEqual(await resume_home_copy(valet.opts), 'none', 'no edit permission');
    assert.deepEqual(valet.calls.follows, [], 'no follow, so no "couldn\'t be made" error');
    var own = resumeDeps({ pending: true });
    own.user.set('permissions', { view_detailed: true, edit: true });
    assert.strictEqual(await resume_home_copy(own.opts), 'follow', 'with edit permission it resumes');
  });
});
