import { module, test } from 'qunit';
import Service from '@ember/service';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import Utils from 'frontend/utils/misc';

/* THE "LOADING USERS..." ROW OF THE OTHER-USER PICKER DOES NOT FOLLOW "#" (2026-12-21). It is an <a href="#"> with
 * no handler, shown while an organization's users load; following "#" can cancel the next page change (see
 * unit/controllers/application-hash-links-test.js). */
module('Integration | Component | user-select href="#" status rows', function(hooks) {
  setupRenderingTest(hooks);
  var prevented, on_click;

  hooks.beforeEach(function() {
    prevented = [];
    on_click = function(e) { prevented.push(e.defaultPrevented); if(!e.defaultPrevented) { e.preventDefault(); } };
    window.addEventListener('click', on_click);
  });
  hooks.afterEach(function() {
    window.removeEventListener('click', on_click);
    restoreStubs();
  });

  // Only the click itself: @ember/test-helpers' click() also fires mousedown and mouseup, which raw_events handles
  // with the real app-state's board state, missing from this test's stand-in app-state.
  async function click(node) {
    node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await settled();
  }

  test('clicking "Loading Users..." does not follow "#"', async function(assert) {
    stub(Utils, 'all_pages', function() { return new RSVP.Promise(function() {}); });
    var user = EmberObject.create({ user_name: 'example', managed_orgs: [{ id: '1_1' }], supervisees: [], known_supervisees: [] });
    this.owner.unregister('service:app-state');
    this.owner.register('service:app-state', Service.extend({ sessionUser: user, currentUser: user }));
    this.set('pick', function() {});
    await render(hbs`<UserSelect @buttons={{true}} @action={{this.pick}} />`);
    var row = Array.from(document.querySelectorAll('.dropdown-menu a[href="#"]')).find(function(a) { return a.textContent.indexOf('Loading Users') !== -1; });
    assert.ok(row, 'the loading row is shown');
    await click(row);
    assert.deepEqual(prevented, [true], 'the row did not follow "#"');
  });

  /* "ERROR LOADING USERS" (2026-12-22). The template tested `this.exta_users.errors` while the component sets
   * `extra_users` to `{ error: true }`, so a failed load showed "No users available" instead. */
  async function render_failed_load(context) {
    stub(Utils, 'all_pages', function() { return RSVP.reject({ error: 'failed' }); });
    var user = EmberObject.create({ user_name: 'example', managed_orgs: [{ id: '1_1' }], supervisees: [], known_supervisees: [] });
    context.owner.unregister('service:app-state');
    context.owner.register('service:app-state', Service.extend({ sessionUser: user, currentUser: user }));
    context.set('pick', function() {});
    await render(hbs`<UserSelect @buttons={{true}} @action={{this.pick}} />`);
    return Array.from(document.querySelectorAll('.dropdown-menu a[href="#"]')).find(function(a) { return a.textContent.indexOf('Error Loading Users') !== -1; });
  }

  test('a failed load shows "Error Loading Users", not "No users available"', async function(assert) {
    var row = await render_failed_load(this);
    var menu = document.querySelector('.dropdown-menu');
    assert.ok(menu, 'the Other User menu is shown');
    assert.ok(row, 'the error row is shown');
    var empty_row = menu ? menu.textContent.indexOf('No users available') !== -1 : true;
    assert.notOk(empty_row, 'the empty-list row is not shown');
  });

  test('clicking "Error Loading Users" does not follow "#"', async function(assert) {
    var row = await render_failed_load(this);
    assert.ok(row, 'the error row is shown');
    if(row) { await click(row); }
    assert.deepEqual(prevented, [true], 'the row did not follow "#"');
  });

  test('a successful load lists the users, with no status row', async function(assert) {
    stub(Utils, 'all_pages', function() {
      return RSVP.resolve([{ id: '1_2', user_name: 'test-student-b', edit_permission: true }, { id: '1_3', user_name: 'test-student-a', edit_permission: true }]);
    });
    var user = EmberObject.create({ user_name: 'example', managed_orgs: [{ id: '1_1' }], supervisees: [], known_supervisees: [] });
    this.owner.unregister('service:app-state');
    this.owner.register('service:app-state', Service.extend({ sessionUser: user, currentUser: user }));
    this.set('pick', function() {});
    await render(hbs`<UserSelect @buttons={{true}} @action={{this.pick}} />`);
    var menu = document.querySelector('.dropdown-menu');
    assert.ok(menu, 'the Other User menu is shown');
    var text = menu ? menu.textContent : '';
    var names = Array.from(document.querySelectorAll('.dropdown-menu a')).map(function(a) { return a.textContent.trim(); });
    assert.deepEqual(names, ['test-student-a', 'test-student-b'], 'both users are listed, sorted');
    assert.strictEqual(text.indexOf('Error Loading Users'), -1, 'no error row');
    assert.strictEqual(text.indexOf('Loading Users'), -1, 'no loading row');
    assert.strictEqual(text.indexOf('No users available'), -1, 'no empty-list row');
  });
});
