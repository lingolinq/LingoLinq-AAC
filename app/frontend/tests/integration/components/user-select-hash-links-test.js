import { module, test } from 'qunit';
import Service from '@ember/service';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import buttonTracker from 'frontend/utils/raw_events';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import Utils from 'frontend/utils/misc';

/* THE "LOADING USERS..." ROW OF THE OTHER-USER PICKER DOES NOT FOLLOW "#" (2026-12-21). It is an <a href="#"> with
 * no handler, shown while an organization's users load; following "#" can cancel the next page change (see
 * unit/controllers/application-hash-links-test.js). */
module('Integration | Component | user-select href="#" status rows', function(hooks) {
  setupRenderingTest(hooks);
  var prevented, on_click, saved_app_state;

  hooks.beforeEach(function() {
    saved_app_state = buttonTracker.appState;
    prevented = [];
    on_click = function(e) { prevented.push(e.defaultPrevented); if(!e.defaultPrevented) { e.preventDefault(); } };
    window.addEventListener('click', on_click);
  });
  hooks.afterEach(function() {
    window.removeEventListener('click', on_click);
    buttonTracker.appState = saved_app_state;
    restoreStubs();
  });

  test('clicking "Loading Users..." does not follow "#"', async function(assert) {
    stub(Utils, 'all_pages', function() { return new RSVP.Promise(function() {}); });
    var user = EmberObject.create({ user_name: 'example', managed_orgs: [{ id: '1_1' }], supervisees: [], known_supervisees: [] });
    this.owner.unregister('service:app-state');
    this.owner.register('service:app-state', Service.extend({ sessionUser: user, currentUser: user }));
    // The real app-state points raw_events at itself when it starts (services/app-state.js:89); this stand-in does
    // not, so point it here, or the click's mousedown reads an earlier test's destroyed app-state.
    buttonTracker.appState = this.owner.lookup('service:app-state');
    this.set('pick', function() {});
    await render(hbs`<UserSelect @buttons={{true}} @action={{this.pick}} />`);
    var row = Array.from(document.querySelectorAll('.dropdown-menu a[href="#"]')).find(function(a) { return a.textContent.indexOf('Loading Users') !== -1; });
    assert.ok(row, 'the loading row is shown');
    await click(row);
    assert.deepEqual(prevented, [true], 'the row did not follow "#"');
  });
});
