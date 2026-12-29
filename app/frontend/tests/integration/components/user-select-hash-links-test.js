import { module, test } from 'qunit';
import Service from '@ember/service';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import Utils from 'frontend/utils/misc';

/* THE OTHER-USER PICKER'S STATUS ROWS ARE PLAIN TEXT, NOT LINKS (2026-12-29). "Loading Users..." (while an
 * organization's users load) and "Error Loading Users" (when that load fails) were <a href="#"> elements that did
 * nothing: screen readers announced them as links and keyboard users could tab onto them. Before that, #1631 and
 * #1652 kept them from following "#". They now use the menu's non-interactive "No users available" pattern. */
module('Integration | Component | user-select href="#" status rows', function(hooks) {
  setupRenderingTest(hooks);

  hooks.afterEach(function() {
    restoreStubs();
  });

  // The menu row (<li>) whose text contains `text`, or undefined.
  function status_row(text) {
    return Array.from(document.querySelectorAll('.dropdown-menu > li')).find(function(li) { return li.textContent.indexOf(text) !== -1; });
  }

  // What a status row is made of. Plain text is { shown: true, links_or_focusable: 0, role: 'presentation' }: no link,
  // nothing to tab onto, and not announced as a menu item.
  function describe_row(row) {
    if(!row) { return { shown: false }; }
    return { shown: true, links_or_focusable: row.querySelectorAll('a, button, [href], [tabindex]').length, role: row.getAttribute('role') };
  }
  var PLAIN_TEXT = { shown: true, links_or_focusable: 0, role: 'presentation' };

  test('while users load, "Loading Users..." is plain text, not a link', async function(assert) {
    stub(Utils, 'all_pages', function() { return new RSVP.Promise(function() {}); });
    var user = EmberObject.create({ user_name: 'example', managed_orgs: [{ id: '1_1' }], supervisees: [], known_supervisees: [] });
    this.owner.unregister('service:app-state');
    this.owner.register('service:app-state', Service.extend({ sessionUser: user, currentUser: user }));
    this.set('pick', function() {});
    await render(hbs`<UserSelect @buttons={{true}} @action={{this.pick}} />`);
    assert.deepEqual(describe_row(status_row('Loading Users')), PLAIN_TEXT, 'the loading row is plain text');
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
    return status_row('Error Loading Users');
  }

  test('a failed load shows "Error Loading Users", not "No users available"', async function(assert) {
    var row = await render_failed_load(this);
    var menu = document.querySelector('.dropdown-menu');
    assert.ok(menu, 'the Other User menu is shown');
    assert.ok(row, 'the error row is shown');
    var empty_row = menu ? menu.textContent.indexOf('No users available') !== -1 : true;
    assert.notOk(empty_row, 'the empty-list row is not shown');
  });

  test('a failed load\'s "Error Loading Users" is plain text, not a link', async function(assert) {
    assert.deepEqual(describe_row(await render_failed_load(this)), PLAIN_TEXT, 'the error row is plain text');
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
