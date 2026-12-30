import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import LingoLinq from 'frontend/app';
import { setupTest } from '../../helpers';
import { stubOnPersistence } from '../../helpers/persistence-stub';
import { stub, restoreStubs } from '../../helpers/jasmine';

/* #1641. Sidebar boards are loaded by key ("sam/yesno"), not by id. A new account's copies have no
   button set until a queued job builds it, so the server answers 404, and the app must ask for the
   build as it does for a board loaded by id. */

// What utils/extras.js rejects with when the server has no set for the board.
function not_found() {
  return RSVP.reject({fakeXHR: {status: 404}, message: 'error', result: 'Record not found'});
}

function built_set(id) {
  return EmberObject.create({
    id: id,
    root_url: 'https://example.com/set.json',
    load_buttons: function() { return RSVP.resolve(this); },
    reload: function() { return RSVP.resolve(this); }
  });
}

module('Unit | Model | buttonset loaded by board key', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    var _this = this;
    this.prior_store = LingoLinq.store;
    LingoLinq.store = this.owner.lookup('service:store');
    LingoLinq.Buttonset.pending_promises = {};
    this.resident = [];
    this.requested = [];   // ids asked of the store
    this.generated = [];   // addresses POSTed
    this.built = false;    // whether the server has the set
    this.generate = function() {
      _this.built = true;
      return RSVP.resolve({exists: true, url: 'https://example.com/set.json'});
    };
    stub(LingoLinq.store, 'peekAll', function() { return _this.resident; });
    stub(LingoLinq.store, 'peekRecord', function() { return null; });
    stub(LingoLinq.store, 'findRecord', function(type, id) {
      _this.requested.push(id);
      return _this.built ? RSVP.resolve(built_set(id)) : not_found();
    });
    stubOnPersistence('ajax', function(url, opts) {
      _this.generated.push(opts.type + ' ' + url);
      return _this.generate();
    });
  });

  hooks.afterEach(function() {
    restoreStubs();
    LingoLinq.store = this.prior_store;
    LingoLinq.Buttonset.pending_promises = {};
  });

  async function outcome(promise) {
    try { return {set: await promise}; } catch(err) { return {err: err || 'refused'}; }
  }

  ['1_23', 'sam/yesno', 'bella/yesno', 'isaac/yesno'].forEach(function(id) {
    test('a missing set for ' + id + ' is built and loaded', async function(assert) {
      var res = await outcome(LingoLinq.Buttonset.load_button_set(id));
      assert.deepEqual(this.generated, ['POST /api/v1/buttonsets/' + id + '/generate'], 'asks for the build once');
      assert.strictEqual(res.set && res.set.get('id'), id, 'resolves with the built set');
    });
  });

  ['bella/yesno', 'isaac/yesno'].forEach(function(id) {
    test('a set that exists loads for ' + id, async function(assert) {
      this.built = true;
      var res = await outcome(LingoLinq.Buttonset.load_button_set(id));
      assert.strictEqual(res.set && res.set.get('root_url'), 'https://example.com/set.json');
      assert.deepEqual(this.generated, [], 'nothing to build');
    });
  });

  // Boards that exist only in the browser, or at an address no account owns.
  ['i123', 'i_tarheel', 'b123b1700000000000x42', 'integrations/tool'].forEach(function(id) {
    test(id + ' is refused without a request', async function(assert) {
      var res = await outcome(LingoLinq.Buttonset.load_button_set(id));
      assert.ok(res.err, 'rejects');
      assert.deepEqual(this.requested, []);
      assert.deepEqual(this.generated, []);
    });
  });

  test('a virtual obf address never asks for a build', async function(assert) {
    var res = await outcome(LingoLinq.Buttonset.load_button_set('obf/eval'));
    assert.ok(res.err, 'rejects');
    assert.deepEqual(this.generated, []);
  });

  test('a failed build rejects, after asking once', async function(assert) {
    this.generate = not_found;
    var res = await outcome(LingoLinq.Buttonset.load_button_set('sam/gone'));
    assert.ok(res.err, 'rejects');
    assert.strictEqual(this.generated.length, 1);
  });

  test('a copy already in memory is still used when the build fails', async function(assert) {
    var held = built_set('sam/yesno');
    held.set('key', 'sam/yesno');
    this.resident = [held];
    this.generate = not_found;
    var res = await outcome(LingoLinq.Buttonset.load_button_set('sam/yesno', true));
    assert.strictEqual(res.set, held);
  });

  test('an error other than not found does not ask for a build', async function(assert) {
    LingoLinq.store.findRecord = function() {
      return RSVP.reject({fakeXHR: {status: 500}, result: 'server error'});
    };
    var res = await outcome(LingoLinq.Buttonset.load_button_set('sam/yesno'));
    assert.ok(res.err, 'rejects');
    assert.deepEqual(this.generated, []);
  });
});
