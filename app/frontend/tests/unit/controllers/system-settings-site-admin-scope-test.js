import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import Service from '@ember/service';

/* The "Default (LingoLinq)" scope (and Canary / Beta, and the App defaults tab) is site-wide, which
 * the server lets only a site admin save (Api::SystemSettingsAccess#require_site_admin!). The user
 * JSON never carried `settings`, so the old `settings.admin` check hid the option from every account
 * (2026-11-29). The server now sends `site_admin` (true or false) on the user's own record.
 *
 * The users here go through the real store and serializers with a payload shaped like the server's
 * `GET /api/v1/users/self`, so dropping `site_admin` from models/user.js (Ember Data then discards
 * the key) fails these tests, the same way the page would fail. */
module('Unit | Controller | system-settings site admin scope', function(hooks) {
  setupTest(hooks);

  function pushUser(owner, attrs) {
    var store = owner.lookup('service:store');
    store.pushPayload('user', { user: Object.assign({ user_name: 'test_user_' + attrs.id }, attrs) });
    return store.peekRecord('user', attrs.id);
  }

  function scopeIds(controller) {
    var ids = [];
    (controller.get('scopeOptionGroups') || []).forEach(function(group) {
      (group.options || []).forEach(function(opt) { ids.push(opt.id); });
    });
    return ids;
  }

  function controllerFor(owner, user) {
    var controller = owner.lookup('controller:system-settings');
    controller.set('app_state', EmberObject.create({ sessionUser: user, currentUser: user }));
    return controller;
  }

  test('a site admin is offered the default scope', function(assert) {
    var user = pushUser(this.owner, { id: '1_1', admin: true, site_admin: true });
    var controller = controllerFor(this.owner, user);
    assert.true(controller.get('canEditSiteWide'));
    assert.ok(scopeIds(controller).includes('default'), 'Default (LingoLinq) is offered');
  });

  test('an admin organization manager who is not a site admin is not offered the default scope', function(assert) {
    var user = pushUser(this.owner, { id: '1_2', admin: true, site_admin: false });
    var controller = controllerFor(this.owner, user);
    assert.false(controller.get('canEditSiteWide'));
    assert.notOk(scopeIds(controller).includes('default'), 'Default (LingoLinq) is not offered');
  });

  test('a settings object without site_admin does not count', function(assert) {
    var controller = controllerFor(this.owner, EmberObject.create({ id: '1_3', settings: { admin: true } }));
    assert.false(controller.get('canEditSiteWide'));
  });

  test('a later false from the server overwrites a cached true (revoked site admin)', function(assert) {
    var user = pushUser(this.owner, { id: '1_4', admin: true, site_admin: true });
    var controller = controllerFor(this.owner, user);
    assert.true(controller.get('canEditSiteWide'), 'true while still a site admin');
    pushUser(this.owner, { id: '1_4', admin: true, site_admin: false });
    assert.false(controller.get('canEditSiteWide'), 'false after the next load of the record');
  });

  test('the user the route loaded decides when app_state has no session user yet (direct load)', async function(assert) {
    // A plain object, as in tests/unit/routes/system-settings-test.js; the store hop is covered above.
    var user = EmberObject.create({ id: '1_5', admin: true, site_admin: true, permissions: {} });
    this.owner.unregister('service:session');
    this.owner.register('service:session', Service.extend({ isAuthenticated: true, access_token: 'x' }));
    this.owner.unregister('service:store');
    this.owner.register('service:store', Service.extend({ findRecord() { return RSVP.resolve(user); } }));
    var controller = this.owner.lookup('controller:system-settings');
    controller.set('app_state', EmberObject.create({ sessionUser: null, currentUser: null }));
    var route = this.owner.lookup('route:system-settings');
    await route.beforeModel();
    assert.strictEqual(controller.get('loadedUser'), user, 'beforeModel hands its user to the controller');
    assert.true(controller.get('canEditSiteWide'), 'so App defaults does not bounce a site admin to Emails');
  });
});
