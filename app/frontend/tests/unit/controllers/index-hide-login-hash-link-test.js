import { module, test } from 'qunit';
import Service from '@ember/service';
import { setupTest } from '../../helpers';

/* THE SIGN-IN OVERLAY'S "FIND OUT MORE" LINK CLOSES THE OVERLAY AND DOES NOT FOLLOW "#" (2026-12-21). It is an
 * <a href="#"> in templates/index.hbs with {{on "click" this.hide_login}}; following "#" can cancel the next page
 * change (see application-hash-links-test.js). */
module('Unit | Controller | index hide_login on its href="#" link', function(hooks) {
  setupTest(hooks);

  test('clicking the link closes the overlay and does not follow "#"', function(assert) {
    this.owner.unregister('service:app-state');
    this.owner.register('service:app-state', Service.extend({ domain_settings: {}, currentUser: null, login_modal: true }));
    var ctrl = this.owner.lookup('controller:index');
    var a = document.createElement('a');
    a.setAttribute('href', '#');
    document.getElementById('ember-testing').appendChild(a);
    a.addEventListener('click', ctrl.hide_login);
    var prevented = null;
    var after = function(e) { prevented = e.defaultPrevented; e.preventDefault(); };
    window.addEventListener('click', after);
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    window.removeEventListener('click', after);
    a.remove();
    assert.false(this.owner.lookup('service:app-state').get('login_modal'), 'the overlay closed');
    assert.true(prevented, 'the link did not follow "#"');
  });
});
