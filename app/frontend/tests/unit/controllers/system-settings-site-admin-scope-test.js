import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import EmberObject from '@ember/object';

/* The "Default (LingoLinq)" scope (and Canary / Beta) is site-wide, which the server lets only a
 * site admin save (Api::SystemSettingsAccess#require_site_admin!). The user JSON never carried
 * `settings`, so the old `settings.admin` check hid the option from every account (2026-11-29).
 * The server now sends `site_admin` on the user's own record for a site admin only. */
module('Unit | Controller | system-settings site admin scope', function(hooks) {
  setupTest(hooks);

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
    var controller = controllerFor(this.owner, EmberObject.create({ id: '1_1', admin: true, site_admin: true }));
    assert.true(controller.get('canEditSiteWide'));
    assert.ok(scopeIds(controller).includes('default'), 'Default (LingoLinq) is offered');
  });

  test('an admin organization manager who is not a site admin is not offered the default scope', function(assert) {
    var controller = controllerFor(this.owner, EmberObject.create({ id: '1_2', admin: true }));
    assert.false(controller.get('canEditSiteWide'));
    assert.notOk(scopeIds(controller).includes('default'), 'Default (LingoLinq) is not offered');
  });

  test('a settings object without site_admin does not count', function(assert) {
    var controller = controllerFor(this.owner, EmberObject.create({ id: '1_3', settings: { admin: true } }));
    assert.false(controller.get('canEditSiteWide'));
  });
});
