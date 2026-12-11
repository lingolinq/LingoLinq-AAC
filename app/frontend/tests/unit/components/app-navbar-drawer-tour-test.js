import { module, test } from 'qunit';
import Service from '@ember/service';
import Controller from '@ember/controller';
import { waitUntil } from '@ember/test-helpers';
import { setupTest } from '../../helpers';

/* "TAKE A TOUR" IN THE PHONE DRAWER (2026-12-04, requested: "if there are buttons to the left of the
 * hamburger menu ... put those items inside the hamburger menu and hide them on the navbar"). At <=767px
 * the navbar's tour disc is hidden, and the drawer offers "Take a tour" in its place
 * (app-navbar-authenticated-inner.hbs). The entry must appear exactly where the disc would: the
 * `home_tour` flag and `empty_header` are on, the user is not in Basic (Classic) and not a supporter,
 * and the page has a tour (utils/tours/registry#tourBuilderFor). Choosing it closes the drawer and
 * raises `start_home_tour`, which the navbar's <GuidedTour /> consumes to start this page's tour. */
module('Unit | Component | app-navbar drawer tour', function(hooks) {
  setupTest(hooks);

  function navbar(context, props) {
    context.owner.unregister('service:app-state');
    context.owner.register('service:app-state', Service.extend(Object.assign({
      feature_flags: { home_tour: true },
      empty_header: true,
      current_route: 'board-picker',
      edit_mode: false,
      currentUser: { preferences: { dashboard_layout: 'focused' } },
      effective_view_user: { preferences: { board_view_style: 'modern' } }
    }, props)));
    context.owner.unregister('controller:application');
    context.owner.register('controller:application', Controller.extend({
      actions: { closeThemePicker() {} }
    }));
    return context.owner.factoryFor('component:app-navbar-authenticated-inner').create();
  }

  test('offered on a page with a tour, in Modern, for a communicator', function(assert) {
    assert.true(navbar(this).get('showDrawerTour'), 'board picker');
    assert.true(navbar(this, { current_route: 'user.home' }).get('showDrawerTour'), 'home page');
  });

  test('not offered on a page without a tour', function(assert) {
    assert.false(navbar(this, { current_route: 'user.stats' }).get('showDrawerTour'));
  });

  test('not offered where the disc is not mounted (flag off, or a header with content)', function(assert) {
    assert.false(navbar(this, { feature_flags: { home_tour: false } }).get('showDrawerTour'), 'home_tour off');
    assert.false(navbar(this, { empty_header: false }).get('showDrawerTour'), 'empty_header off');
  });

  test('not offered in Basic or to a supporter', function(assert) {
    assert.false(navbar(this, { effective_view_user: { preferences: { board_view_style: 'classic' } } }).get('showDrawerTour'), 'Basic');
    assert.false(navbar(this, { currentUser: { supporter_role: true, preferences: {} } }).get('showDrawerTour'), 'supporter');
  });

  test('choosing it closes the drawer and starts the tour', async function(assert) {
    var c = navbar(this);
    c.set('isDrawerOpen', true);
    c.send('closeDrawerAndStartTour');
    assert.true(this.owner.lookup('service:app-state').get('start_home_tour'), 'the manual tour signal is raised');
    await waitUntil(() => !c.get('isDrawerOpen'));
    assert.false(c.get('isDrawerOpen'), 'the drawer closes');
  });
});
