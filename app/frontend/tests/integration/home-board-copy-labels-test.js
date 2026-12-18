import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import EmberObject from '@ember/object';
import * as QUnit from 'qunit';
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
