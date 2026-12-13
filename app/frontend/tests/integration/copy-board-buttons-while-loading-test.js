import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled, findAll } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import Service from '@ember/service';

/* While Make a Copy looks up who the copy is for ("Checking user..."), its copy buttons are disabled, so a tap on a
 * slow device is not silently dropped (components/copy-board.js tweakBoard returns while loading). Cancel stays
 * enabled, so nobody is stuck if the lookup never answers.
 * docs/task-management/2026-12-13_copy-dialogs-premium-symbols.md */
module('Integration | copy-board buttons while the person loads', function(hooks) {
  setupRenderingTest(hooks);

  test('copy buttons are disabled until the person loads; Cancel never is', async function(assert) {
    var me = EmberObject.create({
      id: '1_1', user_name: 'me', preferences: { sidebar_boards: [], home_board: {} }, subscription: {},
      enabled_protected_sources: [], stats: { board_set_ids: [] }, supervisees: [], known_supervisees: [], managed_orgs: []
    });
    var board = EmberObject.create({ id: '1_9', key: 'other/board', user_name: 'other', name: 'Board', prefix: null, locale: 'en', buttons: [], linked_boards: [] });
    this.owner.register('service:modal', Service.extend({ getSettingsFor() { return null; }, close() {} }));
    this.owner.register('service:app-state', Service.extend({ sessionUser: me, currentUser: me, label_locale: 'en' }));
    var pending = RSVP.defer();
    this.owner.lookup('service:store').findRecord = function() { return pending.promise; };
    this.set('model', { board: board });
    await render(hbs`<CopyBoard @model={{this.model}} />`);

    var copyButtons = function() {
      return findAll('.md-modal-footer button').filter(function(b) { return !b.classList.contains('md-modal-btn--cancel'); });
    };
    var cancel = function() { return findAll('.md-modal-footer .md-modal-btn--cancel')[0]; };
    assert.ok(copyButtons().length > 0, 'the dialog shows copy buttons');
    assert.true(copyButtons().every(function(b) { return b.disabled; }), 'every copy button is disabled while the person loads');
    assert.false(cancel().disabled, 'Cancel is enabled');

    pending.resolve(me);
    await settled();
    assert.true(copyButtons().every(function(b) { return !b.disabled; }), 'the copy buttons work once the person is loaded');
  });
});
