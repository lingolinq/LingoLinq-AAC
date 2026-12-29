import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { setupTest } from '../../helpers';

/* The New User window offers "Full Manager" only to someone who may manage the
 * organization (model.org.permissions.manage). The server refuses the same action
 * for anyone else (Organization#require_manage_for_manager_change), and the window
 * saves the new account before it attaches it, so offering the choice would leave an
 * account with no organization link.
 *
 * The manage=true cases are the positive controls: they prove the option list and the
 * default are read from model.org.permissions, not missing for an unrelated reason.
 */
module('Unit | Component | new-user manager option', function(hooks) {
  setupTest(hooks);

  function newUser(owner, manage, action) {
    var c = owner.factoryFor('component:new-user').create();
    c.set('model', EmberObject.create({
      org: EmberObject.create({ permissions: { manage: manage, edit: true } }),
      user: EmberObject.create({ org_management_action: action })
    }));
    return c;
  }

  function ids(c) {
    return c.get('user_types').map(function(t) { return t.id; });
  }

  test('an assistant is not offered Full Manager', function(assert) {
    var c = newUser(this.owner, false, null);
    assert.notOk(ids(c).includes('add_manager'));
    assert.ok(ids(c).includes('add_assistant'));
    c.destroy();
  });

  test('a manager is offered Full Manager', function(assert) {
    var c = newUser(this.owner, true, null);
    assert.ok(ids(c).includes('add_manager'));
    assert.ok(ids(c).includes('add_assistant'));
    c.destroy();
  });

  test('an assistant opening it from Managers starts on Management Assistant', function(assert) {
    var c = newUser(this.owner, false, 'add_manager');
    c.apply_role_default();
    assert.strictEqual(c.get('model.user.org_management_action'), 'add_assistant');
    c.destroy();
  });

  test('a manager opening it from Managers keeps Full Manager', function(assert) {
    var c = newUser(this.owner, true, 'add_manager');
    c.apply_role_default();
    assert.strictEqual(c.get('model.user.org_management_action'), 'add_manager');
    c.destroy();
  });

  test('other defaults are left alone for an assistant', function(assert) {
    var c = newUser(this.owner, false, 'add_supervisor');
    c.apply_role_default();
    assert.strictEqual(c.get('model.user.org_management_action'), 'add_supervisor');
    c.destroy();
  });
});
