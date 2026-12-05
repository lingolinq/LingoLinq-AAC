import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import { waitUntil } from '@ember/test-helpers';
import EmberObject from '@ember/object';

// The drawer's "Home Tour" raises the signal the mounted guided-tour component starts on
// (components/guided-tour.js#_manualStartWatcher), and closes the drawer over the page first.
module('Unit | home tour link in the mobile drawer', function(hooks) {
  setupTest(hooks);

  test('closes the drawer and starts the tour', async function(assert) {
    var app_state = EmberObject.create({ start_home_tour: false, current_route: 'user.home' });
    var navbar = this.owner.factoryFor('component:app-navbar-authenticated-inner').create({ appState: app_state, isDrawerOpen: true });
    navbar.onCloseDrawerAndHomeTour();
    assert.true(app_state.get('start_home_tour'));
    await waitUntil(function() { return !navbar.get('isDrawerOpen'); }); // closeDrawer closes after the click
    assert.false(navbar.get('isDrawerOpen'));
  });

  test('from the dashboard at / it opens the home page first, where the tour is', async function(assert) {
    var app_state = EmberObject.create({ start_home_tour: false, current_route: 'index', currentUser: { user_name: 'example' } });
    var visits = [];
    var navbar = this.owner.factoryFor('component:app-navbar-authenticated-inner').create({
      appState: app_state,
      router: { transitionTo: function(route, name) { visits.push([route, name]); return Promise.resolve(); } }
    });
    assert.true(navbar.get('onHomePage'));
    navbar.onCloseDrawerAndHomeTour();
    assert.false(app_state.get('start_home_tour'), 'not before that page is open');
    await waitUntil(function() { return app_state.get('start_home_tour'); });
    assert.deepEqual(visits, [['user.home', 'example']]);
    app_state.set('current_route', 'user.boards');
    assert.false(navbar.get('onHomePage'), 'no other page');
  });
});
