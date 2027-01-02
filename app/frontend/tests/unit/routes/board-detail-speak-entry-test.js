import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import { utteranceRefreshPending, waitForUtteranceRefresh } from '../../helpers/utterance-refresh';
import modal from 'frontend/utils/modal';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* The Modern board page turns Speak Mode on by itself, and off again when you leave it. Picking someone to speak as
 * from that page opens Speak Mode on purpose: leaving the page for their Basic board must not turn that off. */
module('Unit | Route | user/board-detail leaves a chosen Speak Mode on', function(hooks) {
  setupTest(hooks);
  hooks.afterEach(function() { if(utteranceRefreshPending()) { return waitForUtteranceRefresh(); } });

  hooks.beforeEach(function() {
    this.route = this.owner.lookup('route:user/board-detail');
    this.controller = this.owner.lookup('controller:user/board-detail');
    this.svc = this.owner.lookup('service:app-state');
    this.stashes = this.owner.lookup('service:stashes');
    this.savedMode = this.stashes.get('current_mode');
    ['flash', 'warning', 'notice', 'error', 'success', 'close'].forEach(function(kind) { stub(modal, kind, function() { }); });
    stub(this.svc, 'transitionToBoardForCurrentUiStyle', function() { });
    this.svc.set('speak_opened_by_board_page', false); // an earlier Speak Mode was asked for
    this.stashes.set('current_mode', 'default');
    this.route._turn_speak_mode_on(this.controller);
    this.svc.set('currentBoardState', { id: '1_8', key: 'sarah/home' });
    this.leave = function(name) { this.route.resetController(this.controller, true, { to: { name: name }, targetName: name }); };
  });

  hooks.afterEach(async function() {
    await settled();
    this.controller.set('_was_not_speak_mode', false);
    this.svc.set('speak_opened_by_board_page', false);
    this.svc.set('speakModeUser', null);
    this.svc.set('referenced_speak_mode_user', null);
    this.svc.set('currentBoardState', null);
    this.stashes.set('current_mode', this.savedMode);
    restoreStubs();
  });

  test('switching to someone whose board opens in Basic keeps Speak Mode and the choice', async function(assert) {
    var kiddo = EmberObject.create({ id: '1_2', user_name: 'aiden', preferences: { home_board: { id: '1_9', key: 'aiden/home' } }, reload: function() { return Promise.resolve(this); } });
    this.svc.set('speakModeUser', kiddo);
    this.svc.home_in_speak_mode({ user: kiddo });
    this.leave('user.board-alt.index');
    await settled();
    assert.strictEqual(this.stashes.get('current_mode'), 'speak');
    assert.strictEqual(this.svc.get('speakModeUser.id'), '1_2');
  });

  test('just leaving the board page still turns Speak Mode off', function(assert) {
    this.leave('caseload');
    assert.strictEqual(this.stashes.get('current_mode'), 'default');
  });
});
