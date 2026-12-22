import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { settled } from '@ember/test-helpers';
import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import BoardHierarchy from 'frontend/utils/board_hierarchy';

/* A HOME-BOARD COPY COPIES THE WHOLE SET (#1102, Traci 2026-10-01; docs/task-management/2026-12-05_copy-unification-refresh.md
 * unit A). The Make a Copy dialog's home copy ("Copy as Full Board Set" with Set as My Home Board, or "Copy as New Home
 * Board" on the current home board) offered "Choose which boards to copy", and when the board tree had not loaded yet
 * the copying window then showed its own linked-boards picker. A home board set is copied whole: no choice, no second
 * picker. Other copies keep the choice. */
function hierarchyWithChildDeselected() {
  return EmberObject.create({
    root: EmberObject.create({ selected: true, children: [EmberObject.create({ id: 'child-board' })] }),
    selected_board_ids: function() { return ['root-board']; },
    live_links_incomplete: false
  });
}

function linkedBoard() {
  return EmberObject.create({
    id: 'root-board', name: 'Social Pages', prefix: null, locale: 'en', buttons: [],
    linked_boards: [{ id: 'child-board', key: 'example/child' }], downstream_boards: 1, downstream_board_ids: ['child-board']
  });
}

module('Unit | Component | copy-board home copies copy the whole set', function(hooks) {
  setupTest(hooks);
  var originalLoadButtonSet, originalLoadLiveLinks;

  hooks.beforeEach(function() {
    originalLoadButtonSet = BoardHierarchy.load_with_button_set;
    originalLoadLiveLinks = BoardHierarchy.load_from_live_links;
    BoardHierarchy.load_from_live_links = function() { return RSVP.resolve(null); };
    this.owner.lookup('service:store').findRecord = function() {
      return RSVP.resolve(EmberObject.create({
        stats: { board_set_ids: [] },
        preferences: { preferred_symbols: 'original', sidebar_boards: [], home_board: {} }
      }));
    };
    this.owner.register('service:app-state', Service.extend({
      sessionUser: EmberObject.create({ supervisees: [], known_supervisees: [], managed_orgs: [] }),
      currentUser: EmberObject.create({ id: 'self' }),
      label_locale: 'en'
    }));
    this.closed = [];
    var closed = this.closed;
    this.owner.register('service:modal', Service.extend({
      getSettingsFor() { return null; },
      close(payload) { closed.push(payload); }
    }));
  });
  hooks.afterEach(function() {
    BoardHierarchy.load_with_button_set = originalLoadButtonSet;
    BoardHierarchy.load_from_live_links = originalLoadLiveLinks;
  });

  async function dialog(owner, loads) {
    BoardHierarchy.load_with_button_set = function() { return loads; };
    var component = owner.factoryFor('component:copy-board').create({ earlyLiveLinksDelayMs: 0, model: { board: linkedBoard() } });
    var start = Date.now();
    await settled();
    while (!component.get('_copyBoardInitialized') && Date.now() - start < 10000) {
      await new Promise(function(r) { setTimeout(r, 10); });
      await settled();
    }
    return component;
  }

  test('Set as My Home Board: no board choice, and the whole set is copied even if a board was deselected', async function(assert) {
    var component = await dialog(this.owner, RSVP.resolve(hierarchyWithChildDeselected()));
    assert.true(component.get('show_copy_hierarchy'), 'a plain copy offers the choice');
    component.set('set_as_home', true);
    assert.false(component.get('show_copy_hierarchy'), 'a home copy does not');
    component.send('tweakBoard', 'links_copy_as_home');
    await settled();
    assert.true(this.closed[0].skip_hierarchy_picker, 'no second picker');
    assert.strictEqual(this.closed[0].board_ids_to_copy, undefined, 'the whole set');
    component.destroy();
  });

  // On the current home board the dialog offers both "Copy as New Home Board" and, under More Options, a plain "Copy
  // Board & All Linked Boards" (copy-just-this-board.hbs). The choice stays for the plain copy; the home copy ignores
  // it and copies the whole set, and a deselected top board never blocks it.
  test('copying the current home board: the choice stays for the plain copy; the home copy is the whole set', async function(assert) {
    var component = await dialog(this.owner, RSVP.resolve(hierarchyWithChildDeselected()));
    // Set as the user lookup sets it (copy-board.js user_board); that observer does not run for the value init sets.
    component.set('home_board', true);
    assert.true(component.get('show_copy_hierarchy'), 'the choice is offered (it applies to the plain copy)');
    component.send('tweakBoard', 'links_copy_as_home');
    await settled();
    assert.true(this.closed[0].skip_hierarchy_picker, 'home copy: no second picker');
    assert.strictEqual(this.closed[0].board_ids_to_copy, undefined, 'home copy: the whole set');
    component.send('tweakBoard', 'links_copy');
    await settled();
    assert.deepEqual(this.closed[1].board_ids_to_copy, ['root-board'], 'plain copy: the selection');
    component.destroy();
  });

  test('the board tree still loading: a home copy still skips the second picker', async function(assert) {
    var component = await dialog(this.owner, new RSVP.Promise(function() { }));
    component.set('set_as_home', true);
    component.send('tweakBoard', 'links_copy_as_home');
    await settled();
    assert.true(this.closed[0].skip_hierarchy_picker, 'the copying window does not offer its picker');
    assert.strictEqual(this.closed[0].board_ids_to_copy, undefined);
    component.destroy();
  });

  test('a plain full-set copy keeps the choice', async function(assert) {
    var component = await dialog(this.owner, RSVP.resolve(hierarchyWithChildDeselected()));
    component.send('tweakBoard', 'links_copy');
    await settled();
    assert.deepEqual(this.closed[0].board_ids_to_copy, ['root-board'], 'the selection');
    component.destroy();
  });

  test('top board deselected in the open choice, then Set as My Home Board ticked: the home copy is not blocked', async function(assert) {
    var component = await dialog(this.owner, RSVP.resolve(hierarchyWithChildDeselected()));
    component.set('show_board_picker', true);
    component.set('hierarchy.root_deselected', true);
    assert.true(component.get('copy_full_set_disabled'), 'a plain full-set copy is blocked with no top board');
    component.set('set_as_home', true);
    assert.false(component.get('copy_full_set_disabled'), 'the home copy is not: it copies the whole set');
    component.destroy();
  });
});
