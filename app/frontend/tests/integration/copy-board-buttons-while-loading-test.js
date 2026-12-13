import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled, findAll, find, click } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import BoardHierarchy from 'frontend/utils/board_hierarchy';

/* While Make a Copy looks up who the copy is for ("Checking user..."), its copy buttons are disabled, so a tap on a
 * slow device is not silently dropped (components/copy-board.js tweakBoard returns while loading). Cancel stays
 * enabled, so nobody is stuck if the lookup never answers.
 * docs/task-management/2026-12-13_copy-dialogs-premium-symbols.md */
function me() {
  return EmberObject.create({
    id: '1_1', user_name: 'me', preferences: { sidebar_boards: [], home_board: {} }, subscription: {},
    enabled_protected_sources: [], stats: { board_set_ids: [] }, supervisees: [], known_supervisees: [], managed_orgs: []
  });
}

function copyButtons() {
  return findAll('.md-modal-footer button').filter(function(b) { return !b.classList.contains('md-modal-btn--cancel'); });
}

module('Integration | copy-board buttons while the person loads', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    this.owner.register('service:modal', Service.extend({ getSettingsFor() { return null; }, close() {} }));
    this.owner.register('service:app-state', Service.extend({ sessionUser: me(), currentUser: null, label_locale: 'en' }));
  });

  test('a linked board: the full-set copy and More Options are disabled until the person loads', async function(assert) {
    assert.expect(3);
    var origSet = BoardHierarchy.load_with_button_set;
    var origLinks = BoardHierarchy.load_from_live_links;
    BoardHierarchy.load_with_button_set = function() { return RSVP.resolve(null); };
    BoardHierarchy.load_from_live_links = function() { return RSVP.resolve(null); };
    try {
      var board = EmberObject.create({ id: '1_9', key: 'other/board', user_name: 'other', name: 'Board', prefix: null, locale: 'en', buttons: [], linked_boards: [{ id: '1_10', key: 'other/child' }] });
      var pending = RSVP.defer();
      this.owner.lookup('service:store').findRecord = function() { return pending.promise; };
      this.set('model', { board: board });
      await render(hbs`<CopyBoard @model={{this.model}} />`);
      assert.ok(find('.md-modal-footer .dropdown-toggle'), 'More Options is shown for a linked board');
      assert.true(copyButtons().every(function(b) { return b.disabled; }), 'the full-set copy and More Options are disabled while the person loads');
      pending.resolve(me());
      await settled();
      assert.true(copyButtons().every(function(b) { return !b.disabled; }), 'both work once the person is loaded');
    } finally {
      BoardHierarchy.load_with_button_set = origSet;
      BoardHierarchy.load_from_live_links = origLinks;
    }
  });

  test('Try Again hands keyboard focus to Cancel, and the lookup status is announced', async function(assert) {
    var board = EmberObject.create({ id: '1_9', key: 'other/board', user_name: 'other', name: 'Board', prefix: null, locale: 'en', buttons: [], linked_boards: [] });
    var calls = 0;
    var second = RSVP.defer();
    this.owner.lookup('service:store').findRecord = function() {
      calls++;
      return calls === 1 ? RSVP.reject({ error: 'offline' }) : second.promise;
    };
    this.set('model', { board: board });
    await render(hbs`<CopyBoard @model={{this.model}} />`);
    var retry = find('.copy-board-user-status button');
    assert.ok(retry, 'a failed lookup shows Try Again');
    retry.focus();
    await click(retry);
    assert.strictEqual(document.activeElement, find('.md-modal-footer .md-modal-btn--cancel'), 'focus is on Cancel, not lost behind the dialog');
    assert.strictEqual(find('.copy-board-user-status').getAttribute('role'), 'status', 'the lookup status is a live region');
    assert.ok(find('.copy-board-user-status').textContent.trim().length > 0, '"Checking user..." is in it');
    second.resolve(me());
    await settled();
    assert.strictEqual(find('.copy-board-user-status').textContent.trim(), '', 'the region is empty once the person is loaded');
  });

  test('copy buttons are disabled until the person loads; Cancel never is', async function(assert) {
    var board = EmberObject.create({ id: '1_9', key: 'other/board', user_name: 'other', name: 'Board', prefix: null, locale: 'en', buttons: [], linked_boards: [] });
    var pending = RSVP.defer();
    this.owner.lookup('service:store').findRecord = function() { return pending.promise; };
    this.set('model', { board: board });
    await render(hbs`<CopyBoard @model={{this.model}} />`);

    var cancel = function() { return findAll('.md-modal-footer .md-modal-btn--cancel')[0]; };
    assert.ok(copyButtons().length > 0, 'the dialog shows copy buttons');
    assert.true(copyButtons().every(function(b) { return b.disabled; }), 'every copy button is disabled while the person loads');
    assert.false(cancel().disabled, 'Cancel is enabled');

    pending.resolve(me());
    await settled();
    assert.true(copyButtons().every(function(b) { return !b.disabled; }), 'the copy buttons work once the person is loaded');
  });
});
