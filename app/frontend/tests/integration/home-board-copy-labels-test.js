import { setupRenderingTest, setupTest } from 'frontend/tests/helpers';
import { render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import EmberObject from '@ember/object';
import * as QUnit from 'qunit';
import RSVP from 'rsvp';
import LingoLinq from 'frontend/app';
import modal from 'frontend/utils/modal';
import openRecommendedHomeBoard from 'frontend/utils/recommended_home_board';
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
    await settled();
    assert.dom('.md-board-preview__action--primary').hasText('Copy as Home Board');
  });

  QUnit.test('your own board says "Set as Home Board"', async function(assert) {
    serve('aiden/my-board');
    await render(hbs`<BoardPreview @key="aiden/my-board" @recommend={{true}} />`);
    await settled();
    assert.dom('.md-board-preview__action--primary').hasText('Set as Home Board');
  });

  QUnit.test('"Assign a Home Board For Me" keeps "Set as Home Board" for a library board', async function(assert) {
    serve('lingolinq/vocal-flair-60');
    await render(hbs`<BoardPreview @key="lingolinq/vocal-flair-60" @recommend={{true}} @assignForMe={{true}} />`);
    await settled();
    assert.dom('.md-board-preview__action--primary').hasText('Set as Home Board');
  });
});

/* "Assign a Home Board For Me" -> openRecommendedHomeBoard -> modal.board_preview -> the modal service's
   boardPreview settings -> board-preview-overlay.hbs -> BoardPreview @assignForMe. Each hop that could drop it. */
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
    assert.true(opened && opened.assign_for_me);
  });

  QUnit.test("the modal service keeps it in boardPreview", function(assert) {
    var service = this.owner.lookup('service:modal');
    service._openBoardPreview({ board: {}, recommend: true, assign_for_me: true });
    assert.true(service.get('boardPreview.assign_for_me'));
    service.set('boardPreview', null);
  });
});
