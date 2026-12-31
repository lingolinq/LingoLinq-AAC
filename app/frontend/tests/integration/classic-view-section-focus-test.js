import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';
import EmberObject from '@ember/object';
import { destroy } from '@ember/destroyable';

/* A SECTION CHOSEN FROM THE HOME PAGE MENU KEEPS FOCUS ON THE MENU'S TRIGGER (review 2026-12-29).
 * At 550px and below the Basic home page's sections are buttons inside the Home Page Menu
 * (`.ch-rail__sections`, dashboard/classic-view.hbs). Choosing one closes the menu, which hides the
 * button, so without `selectSection` moving focus (dashboard/classic-view.js) a keyboard or switch
 * user would land on <body> and start again from the top of the page. The section menu this
 * replaced (removed 2026-12-29) had a test for the same thing; this keeps it covered in CI, where
 * the Playwright case (e2e/basic-view.spec.js) does not run.
 *
 * The real `selectSection` runs against the real dropdown. The test browser is 1440px wide, where
 * the CSS hides the trigger and leaves the rows in place, so the clicked button stays shown and
 * would keep focus on its own: the focus assertion fails if `selectSection` stops moving it. */
QUnit.module('Integration | Component | dashboard/classic-view section focus', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    var model = EmberObject.create({ id: '1_1', user_name: 'example', load_word_activities: function() {} });
    var component = this.component = this.owner.factoryFor('component:dashboard/classic-view').create({ model: model });
    var sent = [];
    component.send = function() { sent.push(Array.prototype.slice.call(arguments)); };
    this.sent = sent;
    this.set('select', component.selectSection);
    this.set('user', EmberObject.create({ user_name: 'example', avatar_url_with_fallback: '/images/avatars/avatar-0.png' }));
  });

  hooks.afterEach(function() {
    if (this.showTrigger) { this.showTrigger.remove(); }
    // `create()` does not put the component in the owner's cache, so the owner's teardown would
    // leave it, and its observers, alive.
    var component = this.component;
    if (component && !component.isDestroyed) { destroy(component); }
  });

  function showTrigger(context) {
    // As classic-rail-dropdown-test.js: shown from <head>, not a <style> in the template, which
    // template-lint forbids (no-forbidden-elements).
    context.showTrigger = document.createElement('style');
    context.showTrigger.textContent = '.ch-rail__menu-trigger { display: flex !important; }';
    document.head.appendChild(context.showTrigger);
  }

  async function renderMenu() {
    await render(hbs`
      <div class="ch-page">
        <Dashboard::ClassicRailDropdown @user={{this.user}}>
          <button type="button" id="section-boards" {{on "click" (fn this.select "boards")}}>Boards</button>
        </Dashboard::ClassicRailDropdown>
      </div>
    `);
  }

  QUnit.test('choosing a section switches to it and puts focus back on the trigger', async function(assert) {
    showTrigger(this);
    await renderMenu();
    await click('.ch-rail__menu-trigger');
    await click('#section-boards');
    assert.deepEqual(this.sent, [['set_index_nav', 'boards']], 'the section is chosen');
    assert.dom('.ch-rail__rows').doesNotHaveClass('is-open', 'the menu closes');
    assert.dom('.ch-rail__menu-trigger').isFocused('focus is on the trigger, not the page');
  });

  QUnit.test('with the trigger hidden (wider than 900px) the section is still chosen', async function(assert) {
    // Only that the choice goes through when there is no trigger to focus. Whether focus moves
    // there cannot be told apart here: a browser ignores focus() on an element that is not shown.
    await renderMenu();
    await click('#section-boards');
    assert.deepEqual(this.sent, [['set_index_nav', 'boards']], 'the section is chosen');
  });
});
