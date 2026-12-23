import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { click, render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import EmberObject, { set } from '@ember/object';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import modal from 'frontend/utils/modal';
import speecher from 'frontend/utils/speecher';

module('Integration | Visual Scenes launch', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    this.state = this.owner.lookup('service:app-state');
    this.appController = this.owner.lookup('controller:application');
    this.modalService = this.owner.lookup('service:modal');
    stub(modal, '_getService', () => this.modalService);
    stub(modal, 'settings_for', {});
    this.state.set('last_speak_mode', true);
    this.state.setProperties({
      sessionUser: EmberObject.create({
        retrieved: Date.now(),
        feature_flags: { sidebar_buttons: true, visual_scenes: true }
      }),
      currentBoardState: EmberObject.create({ id: '1_2', key: 'example/home' }),
      speak_mode: true,
      button_list: [{ label: 'I want', vocalization: 'I want' }]
    });
  });

  hooks.afterEach(function() {
    if (this.modalService.isOpen()) { this.modalService.close(); }
    restoreStubs();
  });

  test('sidebar Help speaks literally and flags independently gate sidebar and board launches', async function(assert) {
    const speech = [];
    stub(speecher, 'speak_text', value => speech.push(value));
    const help = { sidebar_button_type: 'speak', speech: 'I need help. && :clear (please)' };
    this.appController.send('special', help);
    set(this.state.get('currentUser'), 'feature_flags', { visual_scenes: true });
    this.appController.send('special', help);
    this.appController.send('special', { sidebar_button_type: 'scene', scene_id: 'demo-zoo' });
    assert.deepEqual(speech, [help.speech]);
    assert.false(this.modalService.isOpen());

    await render(hbs`<ModalContainer />`);
    const voc = ':visual-scene(demo-zoo)';
    this.state.activate_button({ vocalization: voc }, { vocalization: voc });
    await settled();
    assert.dom('#activity-viewer-title').hasText('Our Trip to the Zoo');
    set(this.state.get('currentUser'), 'feature_flags', { sidebar_buttons: true });
    await settled();
    this.modalService.close();
    assert.false(this.state.activate_button({ vocalization: voc }, { vocalization: voc }));
  });

  test('sidebar launch, pause, resume and close preserve board, navigation and sentence', async function(assert) {
    const originalBoard = this.state.get('currentBoardState');
    const originalSentence = this.state.get('button_list');
    const originalHistory = this.state.get('board_detail_nav_history');
    await render(hbs`<button type="button" data-test-opener>Zoo</button><ModalContainer />`);
    const opener = this.element.querySelector('[data-test-opener]');
    opener.focus();
    this.appController.send('special', { sidebar_button_type: 'scene', scene_id: 'demo-zoo' });
    await settled();
    assert.dom('#activity-viewer-title').hasText('Our Trip to the Zoo');
    assert.notStrictEqual(document.activeElement.closest('.activity-viewer'), null);
    assert.true(this.modalService.scannableTargets().length >= 4);

    await click('.activity-viewer__controls button:first-child');
    assert.dom('#activity-viewer-title').doesNotExist();
    assert.true(this.state.get('can_resume_activity'));
    assert.strictEqual(document.activeElement, opener);
    this.appController.send('resume_activity');
    await settled();
    await click('.activity-viewer__controls button:nth-child(2)');
    assert.dom('#activity-viewer-title').doesNotExist();
    assert.false(this.state.get('can_resume_activity'));
    assert.strictEqual(this.state.get('currentBoardState'), originalBoard);
    assert.strictEqual(this.state.get('board_detail_nav_history'), originalHistory);
    assert.strictEqual(this.state.get('button_list'), originalSentence);
  });
});
