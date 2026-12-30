import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { settled } from '@ember/test-helpers';
import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import BoardHierarchy from 'frontend/utils/board_hierarchy';
import { stubOnPersistence } from 'frontend/tests/helpers/persistence-stub';
import { restoreStubs } from 'frontend/tests/helpers/jasmine';

function tree(extra) {
  return EmberObject.create(Object.assign({
    selected_board_ids: function() { return ['root', 'child']; },
    live_links_incomplete: false
  }, extra || {}));
}

function never() {
  return RSVP.defer().promise;
}

async function until(assert, check, message) {
  const start = Date.now();
  while(!check() && Date.now() - start < 3000) {
    await new Promise(function(resolve) { setTimeout(resolve, 10); });
    await settled();
  }
  assert.ok(check(), message);
}

module('Unit | Component | board-privacy linked boards', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.originals = {
      button_set: BoardHierarchy.load_with_button_set,
      live_links: BoardHierarchy.load_from_live_links
    };
    this.sent = [];
    stubOnPersistence('ajax', (url, opts) => {
      this.sent.push(opts.data.board_ids_to_update);
      return never();
    });
    this.live_calls = [];
    this.loads = function(button_set, live_links) {
      BoardHierarchy.load_with_button_set = button_set;
      BoardHierarchy.load_from_live_links = (board, opts) => {
        this.live_calls.push(opts);
        return live_links(board, opts);
      };
    };
    this.owner.register('service:modal', Service.extend({
      getSettingsFor() { return null; },
      setComponent() { },
      close() { }
    }));
    this.open = function(extra) {
      this.component = this.owner.factoryFor('component:board-privacy').create(Object.assign({
        model: { board: EmberObject.create({ id: 'root', public: false }) }
      }, extra || {}));
      this.component.send('opening');
      return this.component;
    };
  });

  hooks.afterEach(function() {
    restoreStubs();
    BoardHierarchy.load_with_button_set = this.originals.button_set;
    BoardHierarchy.load_from_live_links = this.originals.live_links;
    if(this.component && !this.component.isDestroyed) {
      this.component.destroy();
    }
  });

  test('uses the button set when it loads', async function(assert) {
    const loaded = tree();
    this.loads(function() { return RSVP.resolve(loaded); }, never);
    const component = this.open();
    await settled();
    assert.strictEqual(component.get('hierarchy'), loaded);
    component.send('update');
    assert.deepEqual(this.sent, [['root', 'child']]);
    assert.deepEqual(this.live_calls, [], 'live links are not needed');
  });

  test('a failed button set falls back to the live links, disabled ones included', async function(assert) {
    const loaded = tree();
    this.loads(function() { return RSVP.reject({}); }, function() { return RSVP.resolve(loaded); });
    const component = this.open();
    await settled();
    assert.strictEqual(component.get('hierarchy'), loaded);
    assert.true(this.live_calls[0].include_disabled_links);
    assert.true(this.live_calls[0].prevent_different, 'boards owned by others stay locked');
  });

  test('an incomplete fallback only allows an explicit this-board-only update', async function(assert) {
    this.loads(function() { return RSVP.reject({}); }, function() {
      return RSVP.resolve(tree({ live_links_incomplete: true }));
    });
    const component = this.open();
    await settled();
    assert.true(component.get('hierarchy.error'));
    component.send('update');
    assert.deepEqual(this.sent, [], 'a plain update sends nothing');
    component.send('update', true);
    assert.deepEqual(this.sent, [[]], 'the server adds the board itself');
  });

  test('no linked boards is not an error', async function(assert) {
    this.loads(function() { return RSVP.resolve(null); }, function() { return RSVP.resolve(null); });
    const component = this.open();
    await settled();
    assert.strictEqual(component.get('hierarchy'), null);
    component.send('update');
    assert.deepEqual(this.sent, [[]]);
  });

  test('a load that never settles ends in Retry, and nothing is sent while it loads', async function(assert) {
    assert.expect(4);
    this.loads(never, never);
    const component = this.open({ button_set_wait: 20, live_links_wait: 20 });
    component.send('update');
    component.send('update', true);
    assert.deepEqual(this.sent, [], 'nothing is sent while loading');
    await until(assert, function() { return component.get('hierarchy.error'); }, 'the dialog stops loading');
    assert.strictEqual(this.live_calls.length, 1, 'the live links were tried');

    const loaded = tree();
    this.loads(function() { return RSVP.resolve(loaded); }, never);
    component.send('loadHierarchy');
    await settled();
    assert.strictEqual(component.get('hierarchy'), loaded, 'Retry loads again');
  });

  test('a slow button set gives way to the live links and its late answer is ignored', async function(assert) {
    assert.expect(2);
    const slow = RSVP.defer();
    const loaded = tree();
    this.loads(function() { return slow.promise; }, function() { return RSVP.resolve(loaded); });
    const component = this.open({ button_set_wait: 20 });
    await until(assert, function() { return component.get('hierarchy') === loaded; }, 'live links are shown');
    slow.resolve(tree());
    await settled();
    assert.strictEqual(component.get('hierarchy'), loaded);
  });

  test('the answer to an earlier load does not replace a newer one', async function(assert) {
    const first = RSVP.defer();
    const newer = tree();
    const answers = [first.promise, RSVP.resolve(newer)];
    this.loads(function() { return answers.shift(); }, never);
    const component = this.open();
    component.send('loadHierarchy');
    await settled();
    first.resolve(tree());
    await settled();
    assert.strictEqual(component.get('hierarchy'), newer);
  });

  test('the dialog says it is loading before the first load starts', function(assert) {
    this.component = this.owner.factoryFor('component:board-privacy').create({
      model: { board: EmberObject.create({ id: 'root', public: false }) }
    });
    assert.true(this.component.get('hierarchy.loading'), 'not "No linked boards"');
  });

  test('a dialog closed while loading does not start the live links', async function(assert) {
    const failing = RSVP.defer();
    this.loads(function() { return failing.promise; }, never);
    const component = this.open();
    component.destroy();
    await settled();
    failing.reject({});
    await settled();
    assert.deepEqual(this.live_calls, [], 'nothing is fetched for a closed dialog');
  });

  test('the live links walk is told to stop by a newer load or a closed dialog', async function(assert) {
    assert.expect(7);
    const walks = [RSVP.defer(), RSVP.defer()];
    let walk = 0;
    this.loads(function() { return RSVP.reject({}); }, function() { return walks[walk++].promise; });
    const component = this.open();
    await until(assert, () => this.live_calls.length === 1, 'the live links walk started');
    const should_stop = this.live_calls[0].should_stop;
    assert.strictEqual(typeof should_stop, 'function');
    assert.false(should_stop(), 'the current walk goes on');
    component.send('loadHierarchy');
    assert.true(should_stop(), 'a newer load stops the older walk');
    await until(assert, () => this.live_calls.length === 2, 'the newer walk started');
    const newer_stop = this.live_calls[1].should_stop;
    assert.false(newer_stop());
    component.destroy();
    await settled();
    assert.true(newer_stop(), 'closing the dialog stops the walk');
    walks.forEach(function(w) { w.resolve(null); });
    await settled();
  });
});
