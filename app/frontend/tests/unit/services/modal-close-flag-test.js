import { module, test } from 'qunit';
import RSVP from 'rsvp';
import { setupTest } from 'frontend/tests/helpers';
import modal from 'frontend/utils/modal';

/* A dialog opened through utils/modal.open and closed through the modal SERVICE (most dialogs' X, Cancel or "Got It":
   `this.get('modal').close()`) left utils/modal's `_component_based_template` set, so `modal.is_open()` stayed true
   with nothing on screen. Found on dev 2026-12-15 (docs/task-management/2026-12-15_service-close-clears-modal-flag.md):
   after a new account's Speak Mode tip was closed with "Got It", "Start talking now" never switched to the person's
   own copy and board freshness never updated a board in place (both wait for no dialog), for the whole session.

   The state below is what utils/modal.open leaves for a dialog (utils/modal.js: the flag, the service's
   currentTemplate and promise, and its own last_promise wrapper); the unit owner cannot run the real open (its
   service has no writable settingsFor, as tests/unit/utils/modal-escape-test.js notes). */
module('Unit | Service | modal | a service close clears the utils/modal flag', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.service = this.owner.lookup('service:modal');
    this.saved = {
      route: modal.route,
      last_promise: modal.last_promise,
      last_template: modal.last_template,
      component_based: modal._component_based_template,
      currentTemplate: this.service.get('currentTemplate'),
      currentPromise: this.service.get('currentPromise')
    };
    var appRoute = this.owner.lookup('route:application');
    modal.route = appRoute || modal.route || { render: function() {} };
  });

  hooks.afterEach(function() {
    modal.route = this.saved.route;
    modal.last_promise = this.saved.last_promise;
    modal.last_template = this.saved.last_template;
    modal._component_based_template = this.saved.component_based;
    this.service.set('currentTemplate', this.saved.currentTemplate);
    this.service.set('currentPromise', this.saved.currentPromise);
  });

  // What utils/modal.open leaves for `name` (its component-rendering branch).
  function openedThroughUtils(service, name) {
    var deferred = RSVP.defer();
    service.set('currentTemplate', name);
    service.set('currentPromise', deferred);
    modal._component_based_template = name;
    modal.last_template = null;
    modal.last_promise = deferred;
    return deferred;
  }

  test('"Got It" on the Speak Mode tip (a service close) leaves no dialog reported open', function(assert) {
    assert.expect(5);
    var opened = openedThroughUtils(this.service, 'speak-mode-intro');
    assert.true(modal.is_open(), 'open while the tip is up');
    var tip = this.owner.factoryFor('component:speak-mode-intro').create();
    tip._markIntroDone = function() {}; // saves the account; not what this test is about
    var resolved = false;
    opened.promise.then(function() { resolved = true; });
    tip.send('close');
    return RSVP.resolve().then(function() {
      assert.strictEqual(this.service.get('currentTemplate'), null, 'the service closed it');
      assert.false(modal.is_open(), 'and utils/modal no longer reports a dialog open');
      assert.false(modal.is_open('speak-mode-intro'), 'nor that dialog by name');
      assert.true(resolved, 'the opener\'s promise still resolves');
      tip.destroy();
    }.bind(this));
  });

  test('a service close leaves an outlet-rendered template (last_template) alone', function(assert) {
    openedThroughUtils(this.service, 'example-dialog');
    modal.last_template = 'legacy-outlet';
    this.service.close();
    assert.strictEqual(modal._component_based_template, null, 'the component flag is cleared');
    assert.strictEqual(modal.last_template, 'legacy-outlet', 'the outlet template is not the service\'s to clear');
    assert.true(modal.is_open(), 'which still counts as open');
  });

  test('a highlight close does not clear the dialog under it', function(assert) {
    openedThroughUtils(this.service, 'example-dialog');
    this.service.close(null, 'highlight');
    assert.strictEqual(modal._component_based_template, 'example-dialog', 'the dialog is still open');
    assert.true(modal.is_open(), 'and reported open');
  });
});
