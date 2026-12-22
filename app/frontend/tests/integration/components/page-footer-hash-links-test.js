import { module, test } from 'qunit';
import Service from '@ember/service';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import buttonTracker from 'frontend/utils/raw_events';

/* THE FOOTER'S SUPPORT AND LANGUAGE LINKS RUN THEIR ACTION AND DO NOT FOLLOW "#" (2026-12-21). Each is an <a href="#">
 * whose click handler runs the @support or @language action passed in (application.hbs, landing-alt-page.hbs).
 * Following "#" can cancel the page change Support starts (see application-hash-links-test.js). */
module('Integration | Component | page-footer href="#" links', function(hooks) {
  setupRenderingTest(hooks);
  var prevented, on_click, saved_app_state;

  hooks.beforeEach(function() {
    saved_app_state = buttonTracker.appState;
    prevented = [];
    // Window bubble phase: runs after the link's own handler, so it sees whether that handler prevented the default.
    on_click = function(e) { prevented.push(e.defaultPrevented); if(!e.defaultPrevented) { e.preventDefault(); } };
    window.addEventListener('click', on_click);
  });
  hooks.afterEach(function() {
    window.removeEventListener('click', on_click);
    buttonTracker.appState = saved_app_state;
  });

  async function render_footer(context) {
    var calls = [];
    // On the index or landing page the footer also shows its More Resources menu, with the second Support and
    // Language links.
    context.owner.unregister('service:app-state');
    context.owner.register('service:app-state', Service.extend({ index_or_landing_view: true, current_locale_string: 'English' }));
    // The real app-state points raw_events at itself when it starts (services/app-state.js:89); this stand-in does
    // not, so point it here, or the click's mousedown reads an earlier test's destroyed app-state.
    buttonTracker.appState = context.owner.lookup('service:app-state');
    context.set('support', function() { calls.push('support'); });
    context.set('language', function() { calls.push('language'); });
    await render(hbs`<PageFooter @support={{this.support}} @language={{this.language}} />`);
    return calls;
  }

  function links(text) {
    return Array.from(document.querySelectorAll('.page-footer a[href="#"]')).filter(function(a) {
      return a.textContent.trim().indexOf(text) === 0 || (text === 'Language' && a.querySelector('.page-footer__language-icon'));
    });
  }

  test('both Support links run @support and do not follow "#"', async function(assert) {
    var calls = await render_footer(this);
    var found = links('Support');
    assert.strictEqual(found.length, 2, 'two Support links');
    for(var i = 0; i < found.length; i++) { await click(found[i]); }
    assert.deepEqual(calls, ['support', 'support']);
    assert.deepEqual(prevented, [true, true], 'neither link followed "#"');
  });

  test('both Language links run @language and do not follow "#"', async function(assert) {
    var calls = await render_footer(this);
    var found = links('Language');
    assert.strictEqual(found.length, 2, 'two Language links');
    for(var i = 0; i < found.length; i++) { await click(found[i]); }
    assert.deepEqual(calls, ['language', 'language']);
    assert.deepEqual(prevented, [true, true], 'neither link followed "#"');
  });
});
