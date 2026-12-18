import { setupRenderingTest, setupTest } from 'frontend/tests/helpers';
import { render, settled, waitUntil, click } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import EmberObject from '@ember/object';
import * as QUnit from 'qunit';
import RSVP from 'rsvp';
import LingoLinq from 'frontend/app';
import modal from 'frontend/utils/modal';
import openRecommendedHomeBoard from 'frontend/utils/recommended_home_board';
import app_state from 'frontend/utils/app_state';
import persistence from 'frontend/utils/persistence';
import { mark_basic_try, clear_basic_try } from 'frontend/utils/board_picker_landing';
import { belongs_to } from 'frontend/utils/board-copy';

/* #1032 (decided 2026-12-17, option 4): the two buttons that set someone else's board as a home board WITHOUT asking
   (the board preview's pick-mode CTA and the trial bar's "Use this board") make a copy, so their labels say so. A
   board the person already owns is set as it is (utils/board-copy.js#copy_or_reuse_as_home), so it keeps the old
   label. Behaviour is unchanged; only the wording follows it. */
QUnit.module('Integration | home board copy labels (#1032)', function(hooks) {
  setupRenderingTest(hooks);

  QUnit.test('belongs_to: a key under the user name belongs to them; anything else does not', function(assert) {
    assert.true(belongs_to('aiden/my-board', 'aiden'));
    assert.false(belongs_to('lingolinq/vocal-flair-40', 'aiden'));
    assert.false(belongs_to('aidenx/board', 'aiden'), 'a user name that is only a prefix of the owner is not the owner');
    assert.false(belongs_to(null, 'aiden'));
    assert.false(belongs_to('aiden/my-board', null));
  });

  QUnit.test('trial bar: trying a library board for yourself says a copy is used', async function(assert) {
    var me = EmberObject.create({ id: '1_3', user_name: 'aiden' });
    this.owner.lookup('service:app-state').set('currentUser', me);
    this.set('board', EmberObject.create({ key: 'lingolinq/vocal-flair-40', name: 'Vocal Flair 40' }));
    this.set('mark', { key: 'lingolinq/vocal-flair-40', name: 'Vocal Flair 40', user_id: '1_3', user_name: 'aiden' });
    await render(hbs`<TrialBar @board={{this.board}} @view="modern" @mark={{this.mark}} />`);
    assert.dom('.ll-trial-bar__use').hasText('Use a copy of this board');
  });

  QUnit.test('trial bar: trying a library board for a communicator names them and says a copy is used', async function(assert) {
    var me = EmberObject.create({ id: '1_3', user_name: 'slp_sam' });
    this.owner.lookup('service:app-state').set('currentUser', me);
    this.set('board', EmberObject.create({ key: 'lingolinq/vocal-flair-40', name: 'Vocal Flair 40' }));
    this.set('mark', { key: 'lingolinq/vocal-flair-40', name: 'Vocal Flair 40', user_id: '1_9', user_name: 'test_student' });
    await render(hbs`<TrialBar @board={{this.board}} @view="modern" @mark={{this.mark}} />`);
    assert.dom('.ll-trial-bar__use').hasText('Use a copy for test_student');
  });

  QUnit.test('trial bar: trying your own board keeps "Use this board" (nothing is copied)', async function(assert) {
    var me = EmberObject.create({ id: '1_3', user_name: 'aiden' });
    this.owner.lookup('service:app-state').set('currentUser', me);
    this.set('board', EmberObject.create({ key: 'aiden/my-board', name: 'My Board' }));
    this.set('mark', { key: 'aiden/my-board', name: 'My Board', user_id: '1_3', user_name: 'aiden' });
    await render(hbs`<TrialBar @board={{this.board}} @view="modern" @mark={{this.mark}} />`);
    assert.dom('.ll-trial-bar__use').hasText('Use this board');
  });

  QUnit.test('trial bar: the person the board is tried for decides, not the signed-in supervisor', async function(assert) {
    var me = EmberObject.create({ id: '1_3', user_name: 'slp_sam' });
    this.owner.lookup('service:app-state').set('currentUser', me);
    this.set('board', EmberObject.create({ key: 'slp_sam/sams-board', name: "Sam's Board" }));
    this.set('mark', { key: 'slp_sam/sams-board', name: "Sam's Board", user_id: '1_9', user_name: 'test_student' });
    await render(hbs`<TrialBar @board={{this.board}} @view="modern" @mark={{this.mark}} />`);
    assert.dom('.ll-trial-bar__use').hasText('Use a copy for test_student', "the supervisor's own board is copied for the communicator");
    this.set('board', EmberObject.create({ key: 'test_student/their-board', name: 'Their Board' }));
    this.set('mark', { key: 'test_student/their-board', name: 'Their Board', user_id: '1_9', user_name: 'test_student' });
    await settled();
    assert.dom('.ll-trial-bar__use').hasText('Use this board for test_student', 'the communicator already owns it');
  });

  QUnit.test('trial bar: a mark without a user name falls back to the signed-in user', async function(assert) {
    var me = EmberObject.create({ id: '1_3', user_name: 'aiden' });
    this.owner.lookup('service:app-state').set('currentUser', me);
    this.set('board', EmberObject.create({ key: 'aiden/my-board', name: 'My Board' }));
    this.set('mark', { key: 'aiden/my-board', name: 'My Board', user_id: '1_3' });
    await render(hbs`<TrialBar @board={{this.board}} @view="modern" @mark={{this.mark}} />`);
    assert.dom('.ll-trial-bar__use').hasText('Use this board');
  });
});

QUnit.module('Unit | board-preview pick label (#1032)', function(hooks) {
  setupRenderingTest(hooks);

  function build(owner, props) {
    return owner.factoryFor('component:board-preview').create(props || {});
  }

  QUnit.test('a library board picked for the signed-in user copies', function(assert) {
    this.owner.lookup('service:app-state').set('currentUser', EmberObject.create({ user_name: 'aiden' }));
    var c = build(this.owner, { recommend: true });
    c.set('model', { key: 'lingolinq/vocal-flair-40' });
    assert.true(c.get('pick_copies'));
    c.destroy();
  });

  QUnit.test('the person being set up decides, not the signed-in supervisor', function(assert) {
    var app = this.owner.lookup('service:app-state');
    app.set('currentUser', EmberObject.create({ user_name: 'slp_sam' }));
    app.set('setup_user', EmberObject.create({ user_name: 'test_student' }));
    var c = build(this.owner, { recommend: true });
    c.set('model', { key: 'test_student/their-board' });
    assert.false(c.get('pick_copies'), 'the communicator already owns it, so it is set as it is');
    c.set('model', { key: 'slp_sam/sams-board' });
    assert.true(c.get('pick_copies'), "the supervisor's own board is copied for the communicator");
    app.set('setup_user', null);
    c.destroy();
  });
});

/* The board-preview button as rendered (#1032 review of PR #1588: the tests above read `pick_copies` without
   rendering, so swapping the template's branches went unseen). The store is stubbed so the preview loads one board. */
QUnit.module('Integration | board-preview pick button text (#1032)', function(hooks) {
  setupRenderingTest(hooks);
  var realFindRecord = null;

  hooks.beforeEach(function() {
    realFindRecord = LingoLinq.store.findRecord;
    this.owner.lookup('service:app-state').set('currentUser', EmberObject.create({ user_name: 'aiden' }));
  });
  hooks.afterEach(function() {
    LingoLinq.store.findRecord = realFindRecord;
  });

  function serve(key) {
    LingoLinq.store.findRecord = function() {
      return RSVP.resolve(EmberObject.create({ key: key, name: 'Vocal Flair 60', permissions: { view: true }, image_urls: { a: 'x' }, buttons: [{ id: 1, image_id: 'a' }] }));
    };
  }

  QUnit.test('a library board says "Copy as Home Board"', async function(assert) {
    serve('lingolinq/vocal-flair-60');
    await render(hbs`<BoardPreview @key="lingolinq/vocal-flair-60" @recommend={{true}} />`);
    assert.dom('.md-board-preview__title').hasText('Vocal Flair 60', 'the board loaded');
    assert.dom('.md-board-preview__action--primary').hasText('Copy as Home Board');
  });

  QUnit.test('your own board says "Set as Home Board"', async function(assert) {
    serve('aiden/my-board');
    await render(hbs`<BoardPreview @key="aiden/my-board" @recommend={{true}} />`);
    assert.dom('.md-board-preview__title').hasText('Vocal Flair 60', 'the board loaded');
    assert.dom('.md-board-preview__action--primary').hasText('Set as Home Board');
  });

  QUnit.test('"Assign a Home Board For Me" keeps "Set as Home Board" for a library board', async function(assert) {
    serve('lingolinq/vocal-flair-60');
    await render(hbs`<BoardPreview @key="lingolinq/vocal-flair-60" @recommend={{true}} @assignForMe={{true}} />`);
    assert.dom('.md-board-preview__title').hasText('Vocal Flair 60', 'the board loaded');
    assert.dom('.md-board-preview__action--primary').hasText('Set as Home Board');
  });
});

/* "Assign a Home Board For Me" -> openRecommendedHomeBoard -> modal.board_preview -> the modal service's
   boardPreview settings -> board-preview-overlay.hbs -> BoardPreview @assignForMe. The three hops in between; the board
   picker and the overlay binding are tested in the module below. */
QUnit.module('Unit | assign-for-me reaches the preview (#1032)', function(hooks) {
  setupTest(hooks);

  QUnit.test('openRecommendedHomeBoard passes assign_for_me only when asked', async function(assert) {
    var realQuery = LingoLinq.store.query;
    var realPreview = modal.board_preview;
    var seen = [];
    LingoLinq.store.query = function() { return RSVP.resolve([EmberObject.create({ key: 'lingolinq/vocal-flair-60' })]); };
    modal.board_preview = function(b, locale, allow, cb, opts) { seen.push(opts); };
    try {
      await openRecommendedHomeBoard(undefined, undefined, { assign_for_me: true });
      await openRecommendedHomeBoard();
    } finally {
      LingoLinq.store.query = realQuery;
      modal.board_preview = realPreview;
    }
    assert.deepEqual(seen, [{ recommend: true, assign_for_me: true }, { recommend: true, assign_for_me: false }]);
  });

  QUnit.test('utils/modal.board_preview forwards it to the modal service', function(assert) {
    var realGet = modal._getService;
    var opened = null;
    modal._getService = function() { return { open: function(name, settings) { opened = settings; return RSVP.resolve(); } }; };
    try {
      modal.board_preview(EmberObject.create({ key: 'lingolinq/vocal-flair-60' }), 'en', false, null, { recommend: true, assign_for_me: true });
    } finally {
      modal._getService = realGet;
    }
    assert.ok(opened, 'the preview was opened');
    assert.true(opened.assign_for_me);
  });

  QUnit.test("the modal service keeps it in boardPreview", function(assert) {
    var service = this.owner.lookup('service:modal');
    service._openBoardPreview({ board: {}, recommend: true, assign_for_me: true });
    assert.true(service.get('boardPreview.assign_for_me'));
    service.set('boardPreview', null);
  });
});

/* "Make it consistent" (Traci, 2026-12-18): after "Assign a Home Board For Me" nothing says a copy is made, including
   the trial bar after "Try this Board" and the "Setting up your board..." message. The two hops the PR #1588 review
   found untested (the board picker passing the marker, the overlay binding it) are covered here too. */
QUnit.module('Integration | assign-for-me stays quiet about the copy (#1032)', function(hooks) {
  setupRenderingTest(hooks);
  var realFindRecord = null;
  var realQuery = null;
  var realPreview = null;
  var realForceReload = null;

  hooks.beforeEach(function() {
    realForceReload = persistence.force_reload;
    realFindRecord = LingoLinq.store.findRecord;
    realQuery = LingoLinq.store.query;
    realPreview = modal.board_preview;
  });
  hooks.afterEach(function() {
    LingoLinq.store.findRecord = realFindRecord;
    LingoLinq.store.query = realQuery;
    modal.board_preview = realPreview;
    this.owner.lookup('service:modal').set('boardPreview', null);
    app_state.set('board_detail_try_origin', null);
    clear_basic_try(app_state);
    persistence.force_reload = realForceReload; // utils/board-copy.js#findExistingUserCopy sets it while its lookup runs
    app_state.set('board_picker_pick_in_progress', false);
    var stray = document.getElementById('ll-pre-reload-overlay');
    if (stray) { stray.parentNode.removeChild(stray); }
  });

  QUnit.test('the board picker passes the marker for yourself', async function(assert) {
    var me = EmberObject.create({ id: '1_3', global_id: '1_3', user_name: 'aiden', save: function() { return RSVP.resolve(); } });
    this.owner.lookup('service:app-state').set('currentUser', me);
    var seen = null;
    LingoLinq.store.query = function() { return RSVP.resolve([EmberObject.create({ key: 'lingolinq/vocal-flair-60' })]); };
    modal.board_preview = function(b, locale, allow, cb, opts) { seen = opts; };
    var controller = this.owner.lookup('controller:board-picker');
    controller.set('setup_user', me);
    assert.true(controller.get('for_self'), 'the picker is choosing for the signed-in person');
    controller.send('assign_default_home_board');
    await waitUntil(function() { return seen; });
    assert.true(seen.assign_for_me);
  });

  QUnit.test('the overlay hands the marker to the preview, whose button keeps "Set as Home Board"', async function(assert) {
    this.owner.lookup('service:app-state').set('currentUser', EmberObject.create({ user_name: 'aiden' }));
    LingoLinq.store.findRecord = function() {
      return RSVP.resolve(EmberObject.create({ key: 'lingolinq/vocal-flair-60', name: 'Vocal Flair 60', permissions: { view: true }, image_urls: { a: 'x' }, buttons: [{ id: 1, image_id: 'a' }] }));
    };
    this.owner.lookup('service:modal').set('boardPreview', { board: EmberObject.create({ key: 'lingolinq/vocal-flair-60' }), recommend: true, assign_for_me: true });
    await render(hbs`<BoardPreviewOverlay />`);
    assert.dom('.md-board-preview__title').hasText('Vocal Flair 60', 'the board loaded');
    assert.dom('.md-board-preview__action--primary').hasText('Set as Home Board');
  });

  QUnit.test('the setup message leaves out the copying sentence only for "Assign a Home Board For Me"', function(assert) {
    var service = this.owner.lookup('service:modal');
    var c = this.owner.factoryFor('component:board-preview-overlay').create();
    service.set('boardPreview', { board: EmberObject.create({ key: 'lingolinq/vocal-flair-60' }), recommend: true, assign_for_me: true });
    assert.false(c.get('show_copy_explainer'));
    service.set('boardPreview', { board: EmberObject.create({ key: 'lingolinq/vocal-flair-60' }), recommend: true, assign_for_me: false });
    assert.true(c.get('show_copy_explainer'));
    c.destroy();
  });

  QUnit.test('"Try this Board" from that preview marks the trial (Modern)', function(assert) {
    var me = EmberObject.create({ id: '1_3', global_id: '1_3', user_name: 'aiden', preferences: { board_view_style: 'modern' } });
    var appState = this.owner.lookup('service:app-state');
    appState.set('currentUser', me);
    this.owner.lookup('service:modal').set('boardPreview', { board: EmberObject.create({ key: 'lingolinq/vocal-flair-60', name: 'Vocal Flair 60' }), recommend: true, assign_for_me: true });
    // An overlay already up: paint_view_switch_overlay then only runs the transition (utils/view_switch_overlay.js).
    var up = document.createElement('div'); up.id = 'll-pre-reload-overlay'; document.body.appendChild(up);
    var went = null;
    var c = this.owner.factoryFor('component:board-preview-overlay').create({ router: { transitionTo: function() { went = Array.prototype.slice.call(arguments); return RSVP.resolve(); } } });
    c.send('try_board');
    assert.ok(went, 'the board opened');
    var mark = app_state.get('board_detail_try_origin');
    assert.ok(mark, 'a trial mark was written');
    assert.strictEqual(mark.key, 'lingolinq/vocal-flair-60');
    assert.true(mark.assign_for_me);
    c.destroy();
  });

  // The pick's copy step is held open: the preview's own load gets the board, and the next lookup
  // (utils/board-copy.js#findExistingUserCopy) never answers, so the overlay stays in its "Setting up" state.
  async function pickAndHold(owner, assignForMe) {
    var me = EmberObject.create({ id: '1_3', global_id: '1_3', user_name: 'aiden', save: function() { return RSVP.resolve(); } });
    owner.lookup('service:app-state').set('currentUser', me);
    var calls = 0;
    LingoLinq.store.findRecord = function() {
      calls++;
      if (calls > 1) { return new RSVP.Promise(function() {}); }
      return RSVP.resolve(EmberObject.create({ key: 'lingolinq/vocal-flair-60', name: 'Vocal Flair 60', permissions: { view: true }, image_urls: { a: 'x' }, buttons: [{ id: 1, image_id: 'a' }] }));
    };
    var up = document.createElement('div'); up.id = 'll-pre-reload-overlay'; document.body.appendChild(up);
    owner.lookup('service:modal').set('boardPreview', { board: EmberObject.create({ key: 'lingolinq/vocal-flair-60' }), recommend: true, assign_for_me: assignForMe });
    await render(hbs`<BoardPreviewOverlay />`);
    await click('.md-board-preview__action--primary');
    await waitUntil(function() { return document.querySelector('.md-board-details-modal__overlay-subtext'); });
  }

  QUnit.test('"Assign a Home Board For Me": the setup message says how long, not that it copies', async function(assert) {
    await pickAndHold(this.owner, true);
    assert.dom('.md-board-details-modal__overlay-text').hasText('Setting up your board...');
    assert.dom('.md-board-details-modal__overlay-subtext').hasText('This can take a few minutes.');
  });

  QUnit.test('any other pick keeps the copying explainer', async function(assert) {
    await pickAndHold(this.owner, false);
    assert.dom('.md-board-details-modal__overlay-subtext').includesText('Copying the full board set to this account.');
  });

  QUnit.test('"Try this Board" from that preview marks the trial (Basic)', function(assert) {
    var me = EmberObject.create({ id: '1_3', global_id: '1_3', user_name: 'aiden', preferences: { board_view_style: 'classic' } });
    var appState = this.owner.lookup('service:app-state');
    appState.set('currentUser', me);
    appState.set('sessionUser', me);
    this.owner.lookup('service:modal').set('boardPreview', { board: EmberObject.create({ key: 'lingolinq/vocal-flair-60', name: 'Vocal Flair 60' }), recommend: true, assign_for_me: true });
    var up = document.createElement('div'); up.id = 'll-pre-reload-overlay'; document.body.appendChild(up);
    var went = null;
    var c = this.owner.factoryFor('component:board-preview-overlay').create({ router: { transitionTo: function() { went = Array.prototype.slice.call(arguments); return RSVP.resolve(); } } });
    c.send('try_board');
    assert.deepEqual(went, ['board', 'lingolinq/vocal-flair-60'], 'Basic opens the board page');
    var mark = app_state.get('basic_try_home');
    assert.ok(mark, 'a Basic trial mark was written');
    assert.true(mark.assign_for_me);
    c.destroy();
  });

  QUnit.test('the Basic trial mark carries it', function(assert) {
    var me = EmberObject.create({ id: '1_3', global_id: '1_3', user_name: 'aiden' });
    mark_basic_try(app_state, 'lingolinq/vocal-flair-60', me, 'Vocal Flair 60', { assign_for_me: true });
    assert.true(app_state.get('basic_try_home').assign_for_me);
    mark_basic_try(app_state, 'lingolinq/vocal-flair-60', me, 'Vocal Flair 60');
    assert.strictEqual(app_state.get('basic_try_home').assign_for_me, undefined, 'any other trial does not');
  });

  QUnit.test('the trial bar keeps "Use this board" for a library board tried from it', async function(assert) {
    this.owner.lookup('service:app-state').set('currentUser', EmberObject.create({ id: '1_3', user_name: 'aiden' }));
    this.set('board', EmberObject.create({ key: 'lingolinq/vocal-flair-60', name: 'Vocal Flair 60' }));
    this.set('mark', { key: 'lingolinq/vocal-flair-60', name: 'Vocal Flair 60', user_id: '1_3', user_name: 'aiden', assign_for_me: true });
    await render(hbs`<TrialBar @board={{this.board}} @view="modern" @mark={{this.mark}} />`);
    assert.dom('.ll-trial-bar__use').hasText('Use this board');
  });
});
