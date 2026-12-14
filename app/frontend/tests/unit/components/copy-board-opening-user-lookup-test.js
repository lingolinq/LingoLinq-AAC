import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { settled } from '@ember/test-helpers';
import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import BoardHierarchy from 'frontend/utils/board_hierarchy';

/* THE OPENING SELECTION LOOKS UP ITS USER (staging P15, docs/task-management/2026-12-13_copy-board-home-options.md).
 * Both Make a Copy entry paths create the dialog with the board already known, so init() runs runOpening(), which
 * selects 'self'. Observers do not fire for sets made during init, so the user_board lookup never ran: on your own
 * home board the dialog never offered "Copy as New Home Board", and the board-set, sidebar and share branches and the
 * user's symbol libraries were never known either. */
function board() {
  return EmberObject.create({ id: 'home-root', key: 'example/home-root', name: 'Home', prefix: null, locale: 'en', buttons: [] });
}

module('Unit | Component | copy-board opening looks up the selected user', function(hooks) {
  setupTest(hooks);
  var originalLoadButtonSet, originalLoadLiveLinks;

  hooks.beforeEach(function() {
    originalLoadButtonSet = BoardHierarchy.load_with_button_set;
    originalLoadLiveLinks = BoardHierarchy.load_from_live_links;
    BoardHierarchy.load_with_button_set = function() { return RSVP.resolve(null); };
    BoardHierarchy.load_from_live_links = function() { return RSVP.resolve(null); };
    var lookups = this.lookups = [];
    var self = this;
    this.owner.lookup('service:store').findRecord = function(type, id) {
      lookups.push(type + ':' + id);
      return RSVP.resolve(self.user);
    };
    this.owner.register('service:app-state', Service.extend({
      sessionUser: EmberObject.create({ supervisees: [], known_supervisees: [], managed_orgs: [] }),
      currentUser: EmberObject.create({ id: 'self' }),
      label_locale: 'en'
    }));
    this.owner.register('service:modal', Service.extend({ getSettingsFor() { return null; }, close() {} }));
  });
  hooks.afterEach(function() {
    BoardHierarchy.load_with_button_set = originalLoadButtonSet;
    BoardHierarchy.load_from_live_links = originalLoadLiveLinks;
  });

  async function open(owner) {
    var component = owner.factoryFor('component:copy-board').create({ earlyLiveLinksDelayMs: 0, model: { board: board() } });
    await settled();
    return component;
  }

  test('on your own home board the home copy is offered', async function(assert) {
    this.user = EmberObject.create({
      stats: { board_set_ids: [] },
      preferences: { preferred_symbols: 'original', sidebar_boards: [], home_board: { id: 'home-root' } }
    });
    var component = await open(this.owner);
    assert.deepEqual(this.lookups, ['user:self'], 'the selected user is looked up once');
    assert.strictEqual(component.get('currently_selected_id'), 'self');
    assert.true(component.get('self_currently_selected'), 'self is the selected user');
    assert.strictEqual(component.get('current_user'), this.user, 'the looked-up user is kept');
    assert.false(component.get('loading'), 'the lookup finished');
    assert.true(component.get('home_board'), 'the board is known to be the home board');
    component.destroy();
  });

  test('a board in the home board set is known as part of the set', async function(assert) {
    this.user = EmberObject.create({
      stats: { board_set_ids: ['home-root'] },
      preferences: { preferred_symbols: 'original', sidebar_boards: [], home_board: { id: 'other-root' } }
    });
    var component = await open(this.owner);
    assert.deepEqual(this.lookups, ['user:self'], 'the selected user is looked up once');
    assert.true(component.get('in_board_set'), 'the board is known to be in the board set');
    assert.false(component.get('home_board'), 'and not the home board itself');
    component.destroy();
  });

  test('created without a board, nothing is looked up until the board arrives', async function(assert) {
    this.user = EmberObject.create({
      stats: { board_set_ids: [] },
      preferences: { preferred_symbols: 'original', sidebar_boards: [], home_board: { id: 'home-root' } }
    });
    var component = this.owner.factoryFor('component:copy-board').create({ earlyLiveLinksDelayMs: 0, model: {} });
    await settled();
    assert.deepEqual(this.lookups, [], 'no lookup without a board');
    component.set('model.board', board());
    await settled();
    assert.deepEqual(this.lookups, ['user:self'], 'one lookup once the board arrives');
    assert.true(component.get('home_board'), 'the home board is known');
    component.destroy();
  });
});
