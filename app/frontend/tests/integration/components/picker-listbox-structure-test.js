import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, fillIn } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';

/* PICKER LISTBOXES HOLD ONLY OPTIONS, AND HAVE A NAME (#1684, 2026-12-29). BoundSelect and ModernSelect put the search
 * input, the pager buttons and the empty-state row inside `role="listbox"`; axe-core 4.14.1 `aria-required-children`
 * fails a listbox with an input or button inside (even wrapped in role="presentation") and one with no option. The
 * listbox also had no accessible name (axe `aria-input-field-name`). There is no axe in this suite, so `problems()`
 * checks the same rules on the DOM:
 *   - no interactive element inside a listbox unless it is, or is inside, an option;
 *   - every child of a listbox (looking through role="presentation"/"none") is an option or a group;
 *   - a test that expects a listbox finds one (so a list that never renders cannot pass with nothing to check);
 *   - a listbox has at least one option, and a name: its aria-label, or what its aria-labelledby points at (the
 *     trigger, which a `<label for>` names; #1707 / #1709 chose that mechanism).
 * When a search empties the list there is no listbox at all: the popup shows the message, and a polite status region
 * (outside any listbox) says it. */
QUnit.module('Integration | Component | picker listbox structure', function(hooks) {
  setupRenderingTest(hooks);

  var INTERACTIVE = 'input, button, select, textarea, a[href], [tabindex]';

  function child_problems(el, out) {
    Array.from(el.children).forEach(function(c) {
      var role = c.getAttribute('role');
      if (role === 'presentation' || role === 'none') { child_problems(c, out); return; }
      if (role !== 'option' && role !== 'group') { out.push('child ' + c.tagName.toLowerCase() + '.' + c.className + ' role=' + role); }
    });
  }

  /* The name a screen reader gets, for the ways these pickers give one (as `controls-have-names-test.js` reads it). */
  function nameOf(el, viaReference) {
    if (!el) { return ''; }
    if (!viaReference && el.getAttribute('aria-labelledby')) {
      return el.getAttribute('aria-labelledby').split(/\s+/).map(function(id) { return nameOf(document.getElementById(id), true); }).join(' ').trim();
    }
    if (el.getAttribute('aria-label')) { return el.getAttribute('aria-label').trim(); }
    var label = el.id && document.querySelector('label[for="' + el.id + '"]');
    if (label) { return label.textContent.replace(/\s+/g, ' ').trim(); }
    return viaReference ? el.textContent.replace(/\s+/g, ' ').trim() : '';
  }

  function problems() {
    var out = [];
    var boxes = Array.from(document.querySelectorAll('[role="listbox"]'));
    if (!boxes.length) { out.push('no listbox'); }
    boxes.forEach(function(box) {
      box.querySelectorAll(INTERACTIVE).forEach(function(el) {
        if (el.getAttribute('role') !== 'option' && !el.closest('[role="option"]')) { out.push('interactive ' + el.tagName.toLowerCase() + '.' + el.className); }
      });
      child_problems(box, out);
      if (!box.querySelector('[role="option"]')) { out.push('no option'); }
      if (!nameOf(box)) { out.push('no name'); }
    });
    return out;
  }

  function status_text(root) {
    var el = document.querySelector(root + ' [role="status"]');
    return el ? el.textContent.trim() : null;
  }

  var CONTENT = [{ id: 'en', name: 'English' }, { id: 'es', name: 'Spanish' }, { id: 'fr', name: 'French' }];

  QUnit.test('BoundSelect: a plain list holds only options and is named by its label', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<label for="ls_plain">Language</label><BoundSelect @select_id="ls_plain" @content={{this.content}} @selection="en" />`);
    await click('.bound-select__trigger');
    assert.deepEqual(problems(), []);
    assert.strictEqual(nameOf(document.querySelector('.bound-select [role="listbox"]')), 'Language');
  });

  QUnit.test('BoundSelect: a searchable list keeps the search box outside the listbox', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<label for="ls_search">Language</label><BoundSelect @select_id="ls_search" @content={{this.content}} @selection="en" @searchable={{true}} @search_placeholder="Search languages" />`);
    await click('.bound-select__trigger');
    assert.deepEqual(problems(), []);
    assert.ok(document.querySelector('.bound-select__list .bound-select__search-input'), 'the search box is still in the popup');
  });

  QUnit.test('BoundSelect: a paged grid keeps the page buttons outside the listbox, with dividers inside', async function(assert) {
    var years = [{ divider: true, label: 'Recent' }];
    for (var y = 2026; y > 1990; y--) { years.push({ id: String(y), name: String(y) }); }
    this.set('content', years);
    await render(hbs`<label for="ls_year">Year</label><BoundSelect @select_id="ls_year" @content={{this.content}} @selection="2000" @grid={{true}} @paged={{true}} />`);
    await click('.bound-select__trigger');
    assert.deepEqual(problems(), []);
    assert.strictEqual(document.querySelectorAll('.bound-select__list .bound-select__pager-btn').length, 2, 'both page buttons are still in the popup');
  });

  QUnit.test('BoundSelect: a search that finds nothing shows the message, no listbox, and says it', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<label for="ls_nomatch">Language</label><BoundSelect @select_id="ls_nomatch" @content={{this.content}} @selection="en" @searchable={{true}} @search_placeholder="Search languages" />`);
    await click('.bound-select__trigger');
    assert.strictEqual(status_text('.bound-select'), '', 'the status region is there, empty, before the search');
    await fillIn('.bound-select__search-input', 'zzzz');
    assert.strictEqual(document.querySelectorAll('.bound-select [role="listbox"]').length, 0, 'no listbox');
    assert.strictEqual(document.querySelector('.bound-select__empty-text').textContent.trim(), 'No matches for your search');
    assert.strictEqual(status_text('.bound-select'), 'No matches for your search');
    assert.false(!!document.querySelector('.bound-select [role="status"]').closest('[role="listbox"]'), 'the status region is not in a listbox');
    await fillIn('.bound-select__search-input', '');
    assert.deepEqual(problems(), [], 'clearing the search brings the listbox back');
    assert.strictEqual(status_text('.bound-select'), '', 'and empties the status region');
  });

  QUnit.test('BoundSelect: an empty list shows the message with no listbox', async function(assert) {
    this.set('content', []);
    await render(hbs`<BoundSelect @select_id="ls_empty" @content={{this.content}} @selection="" />`);
    await click('.bound-select__trigger');
    assert.strictEqual(document.querySelectorAll('.bound-select [role="listbox"]').length, 0, 'no listbox');
    assert.strictEqual(document.querySelector('.bound-select__empty-text').textContent.trim(), 'No options available');
  });

  QUnit.test('BoundSelect: @ariaLabel names the listbox and the trigger, and the trigger keeps its value', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<BoundSelect @select_id="ls_aria" @ariaLabel="Skin tone" @content={{this.content}} @selection="es" />`);
    assert.strictEqual(document.querySelector('.bound-select__trigger').getAttribute('aria-label'), 'Skin tone, Spanish');
    await click('.bound-select__trigger');
    assert.deepEqual(problems(), []);
    assert.strictEqual(nameOf(document.querySelector('.bound-select [role="listbox"]')), 'Skin tone');
  });

  /* A `<label for>` on a button replaces the button's name, so a labeled trigger was heard as "Dwell Type, button" with
   * no choice. The trigger describes itself with its own value text; with `@ariaLabel` the value is already in the
   * name ("Skin tone, Spanish"), so there is no description. */
  function description(trigger) {
    var ids = (trigger.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    return ids.map(function(id) { var el = document.getElementById(id); return el ? el.textContent.trim() : '#missing'; }).join(' ');
  }

  QUnit.test('BoundSelect: a labeled trigger is described by its current value', async function(assert) {
    this.set('content', [{ id: 'mouse', name: 'Mouse Dwell' }, { id: 'eyes', name: 'Eye Gaze' }]);
    this.set('sel', 'mouse');
    await render(hbs`<label for="ls_desc">Dwell Type</label><BoundSelect @select_id="ls_desc" @content={{this.content}} @selection={{this.sel}} @action={{fn (mut this.sel)}} />`);
    var trigger = document.querySelector('.bound-select__trigger');
    assert.strictEqual(description(trigger), 'Mouse Dwell');
    this.set('sel', 'eyes');
    assert.strictEqual(description(trigger), 'Eye Gaze', 'and follows a new choice');
  });

  QUnit.test('BoundSelect: with @ariaLabel the value is in the name, so there is no description', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<BoundSelect @select_id="ls_nodesc" @ariaLabel="Skin tone" @content={{this.content}} @selection="es" />`);
    assert.strictEqual(document.querySelector('.bound-select__trigger').getAttribute('aria-describedby'), null);
  });

  QUnit.test('ModernSelect: a labeled trigger is described by its current value; with @ariaLabel it is not', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<label for="ms_desc">Login Role</label><ModernSelect @selectId="ms_desc" @content={{this.content}} @selection="fr" /><ModernSelect @selectId="ms_nodesc" @ariaLabel="Organization" @content={{this.content}} @selection="fr" />`);
    assert.strictEqual(description(document.getElementById('ms_desc')), 'French');
    assert.strictEqual(document.getElementById('ms_nodesc').getAttribute('aria-describedby'), null);
  });

  /* A label that names a picker must still reach its trigger (a trigger id that ignored @select_id would cut every
   * `<label for>` loose while the list kept a name from the trigger's text). */
  QUnit.test('a <label for> still names the trigger of each component', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<label for="ls_lab">Dwell Type</label><BoundSelect @select_id="ls_lab" @content={{this.content}} @selection="en" /><label for="ms_lab">Login Role</label><ModernSelect @selectId="ms_lab" @content={{this.content}} @selection="en" />`);
    var bound = document.querySelector('.bound-select__trigger'), modern = document.querySelector('.modern-select__trigger');
    assert.deepEqual([bound.id, bound.labels.length, nameOf(bound)], ['ls_lab', 1, 'Dwell Type']);
    assert.deepEqual([modern.id, modern.labels.length, nameOf(modern)], ['ms_lab', 1, 'Login Role']);
  });

  /* The status region speaks only for a search that found nothing, never for a list that is simply empty. */
  QUnit.test('an empty list with no search leaves the status region silent, in both components', async function(assert) {
    this.set('content', []);
    await render(hbs`<BoundSelect @select_id="ls_quiet" @ariaLabel="Supervisor" @content={{this.content}} @selection="" @searchable={{true}} @search_placeholder="Search" />`);
    await click('.bound-select__trigger');
    assert.strictEqual(status_text('.bound-select'), '', 'BoundSelect');
    await render(hbs`<ModernSelect @selectId="ms_quiet" @ariaLabel="Board" @content={{this.content}} @selection="" @searchable={{true}} @searchPlaceholder="Search" />`);
    await click('.modern-select__trigger');
    assert.strictEqual(status_text('.modern-select'), '', 'ModernSelect');
  });

  QUnit.test('ModernSelect: a searchable list keeps the search box outside the listbox', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<ModernSelect @selectId="ms_search" @ariaLabel="Organization" @content={{this.content}} @selection="en" @searchable={{true}} @searchPlaceholder="Search" />`);
    await click('.modern-select__trigger');
    assert.deepEqual(problems(), []);
    assert.strictEqual(nameOf(document.querySelector('.modern-select [role="listbox"]')), 'Organization');
    assert.ok(document.querySelector('.modern-select__list .modern-select__search-input'), 'the search box is still in the popup');
  });

  QUnit.test('ModernSelect: headings stay disabled options inside the listbox', async function(assert) {
    this.set('content', [{ heading: true, name: 'Liked' }, { id: 'a', name: 'Board A' }, { heading: true, name: 'Private' }, { id: 'b', name: 'Board B' }]);
    await render(hbs`<label for="ms_head">Board</label><ModernSelect @selectId="ms_head" @content={{this.content}} @selection="a" />`);
    await click('.modern-select__trigger');
    assert.deepEqual(problems(), []);
    assert.strictEqual(document.querySelectorAll('.modern-select [role="listbox"] .modern-select__group-label[role="option"]').length, 2);
  });

  QUnit.test('ModernSelect: clearing a search that found nothing brings the listbox back and silences the status', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<ModernSelect @selectId="ms_clear" @ariaLabel="Organization" @content={{this.content}} @selection="en" @searchable={{true}} @searchPlaceholder="Search" />`);
    await click('.modern-select__trigger');
    await fillIn('.modern-select__search-input', 'zzzz');
    assert.strictEqual(document.querySelectorAll('.modern-select [role="listbox"]').length, 0, 'no listbox while nothing matches');
    await fillIn('.modern-select__search-input', '');
    assert.deepEqual(problems(), [], 'clearing the search brings the listbox back');
    assert.strictEqual(status_text('.modern-select'), '', 'and empties the status region');
  });

  QUnit.test('ModernSelect: a search that finds nothing shows the message, no listbox, and says it', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<ModernSelect @selectId="ms_nomatch" @ariaLabel="Organization" @content={{this.content}} @selection="en" @searchable={{true}} @searchPlaceholder="Search" />`);
    await click('.modern-select__trigger');
    assert.strictEqual(status_text('.modern-select'), '', 'the status region is there, empty, before the search');
    await fillIn('.modern-select__search-input', 'zzzz');
    assert.strictEqual(document.querySelectorAll('.modern-select [role="listbox"]').length, 0, 'no listbox');
    assert.strictEqual(document.querySelector('.modern-select__empty-text').textContent.trim(), 'No matches for your search');
    assert.strictEqual(status_text('.modern-select'), 'No matches for your search');
  });
});
