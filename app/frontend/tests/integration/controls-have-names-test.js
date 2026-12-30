import QUnit from 'qunit';
import Component, { getComponentTemplate } from '@ember/component';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import addIntegration from 'frontend/templates/add-integration';
import addWebhook from 'frontend/templates/add-webhook';
import confirmDeleteGoal from 'frontend/templates/confirm-delete-goal';
import confirmDeleteIntegration from 'frontend/templates/confirm-delete-integration';
import confirmDeleteSound from 'frontend/templates/confirm-delete-sound';
import confirmDeleteUnit from 'frontend/templates/confirm-delete-unit';
import confirmDeleteWebhook from 'frontend/templates/confirm-delete-webhook';
import editSound from 'frontend/templates/edit-sound';
import goal from 'frontend/templates/goals/goal';
import integrationDetails from 'frontend/templates/integration-details';
import newSound from 'frontend/templates/new-sound';
import partners from 'frontend/templates/partners';
import reports from 'frontend/templates/organization/reports';
import testWebhook from 'frontend/templates/test-webhook';
import userIndex from 'frontend/templates/user/index';
import userLog from 'frontend/templates/user/log';
import userPreferences from 'frontend/templates/user/preferences';
import userRecordings from 'frontend/templates/user/recordings';
import { gif_label } from 'frontend/components/gif';

/* CONTROLS SAY WHAT THEY ARE (2026-12-30). Each control below was an icon, a picture or a bare field, so a screen
 * reader read "button", "times" or nothing. The real templates are drawn with only the data that shows the control. */

/* The name a screen reader speaks, for the ways these templates give one: aria-labelledby, aria-label, a <label for>,
 * then the text and picture descriptions inside. An icon font's character is not text in the page, so a control
 * named only by `title` comes back empty here: browsers may read the icon's character instead of the title. */
function nameOf(el, viaReference) {
  if (!viaReference && el.getAttribute('aria-labelledby')) {
    return el.getAttribute('aria-labelledby').split(/\s+/).map(function(id) {
      const target = document.getElementById(id);
      return target ? nameOf(target, true) : '';
    }).join(' ').trim();
  }
  if (el.getAttribute('aria-label')) { return el.getAttribute('aria-label').trim(); }
  const label = el.id && document.querySelector('label[for="' + el.id + '"]');
  if (label) { return label.textContent.replace(/\s+/g, ' ').trim(); }
  if (el.tagName === 'IMG') { return el.getAttribute('alt') || ''; }
  const parts = [];
  el.childNodes.forEach(function(node) {
    if (node.nodeType === Node.TEXT_NODE) { parts.push(node.textContent); }
    if (node.nodeType === Node.ELEMENT_NODE && node.getAttribute('aria-hidden') !== 'true') { parts.push(nameOf(node, true)); }
  });
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/* {{on}} refuses a missing handler, so the ones these templates name get one that does nothing. */
const HANDLERS = ['languageAction', 'supportAction', 'onLinkedBoardKeydown', 'onNothing', 'onSavePreferences',
  'onCloseCompanySidebar', 'onCloseDrawer', 'onCloseDrawerAndGoUpgrade', 'onCloseDrawerAndInvalidateSession',
  'onCloseDrawerAndLanguage', 'onCloseDrawerAndNewBoard', 'onCloseDrawerAndOpenBetaFeedback', 'onCloseDrawerAndStartTour',
  'onCloseDrawerAndStopMasquerading', 'onCloseDrawerAndSupport', 'onInvalidateSession', 'onNewBoard',
  'onOpenCompanySidebar', 'onOpenLanguage', 'onOpenSupport', 'onSelectThemeModeDark', 'onSelectThemeModeDefault',
  'onSelectThemeModeLight', 'onSelectThemeModeMidDay', 'onStopMasquerading', 'onToggleDrawer'];

QUnit.module('Integration | controls have names', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    this.owner.register('component:modal-dialog', Component.extend({ tagName: '', layout: hbs`<div>{{yield}}</div>` }));
    /* Draws one real template with plain data in place of its component or controller. */
    this.draw = async function(template, data) {
      const layout = typeof template === 'string' ? getComponentTemplate(this.owner.factoryFor('component:' + template).class) : template;
      const handlers = {};
      HANDLERS.forEach(function(name) { handlers[name] = function() {}; });
      this.set('drawn', Component.extend({ layout: layout, ctrlAction: function() { return function() {}; }, ctrlActionEventValue: function() { return function() {}; } }, handlers, data));
      await render(hbs`{{component this.drawn}}`);
    };
    this.names = function(selector) {
      return Array.from(this.element.querySelectorAll(selector)).map(function(el) { return nameOf(el); });
    };
  });

  const close_buttons = {
    'new-user': 'new-user', 'badge-image': 'badge-image',
    'add-integration': addIntegration, 'add-webhook': addWebhook, 'confirm-delete-goal': confirmDeleteGoal,
    'confirm-delete-integration': confirmDeleteIntegration, 'confirm-delete-sound': confirmDeleteSound,
    'confirm-delete-unit': confirmDeleteUnit, 'confirm-delete-webhook': confirmDeleteWebhook, 'edit-sound': editSound,
    'integration-details': integrationDetails, 'new-sound': newSound, 'test-webhook': testWebhook,
  };
  Object.keys(close_buttons).forEach(function(name) {
    QUnit.test('the X in ' + name + ' is called Close', async function(assert) {
      await this.draw(close_buttons[name], {});
      assert.deepEqual(this.names('button.close'), ['Close']);
    });
  });

  QUnit.test('the account menu and its button', async function(assert) {
    await this.draw('app-navbar-authenticated-inner', { appState: { currentUser: { user_name: 'sam', unread_messages: 3 } }, application: { session: {} } });
    assert.deepEqual(this.names('#identity_button'), ['Account menu 3'], 'the unread count is still read');
    assert.strictEqual(nameOf(this.element.querySelector('#identity_button + ul[role="menu"]')), 'Account menu 3');
  });

  QUnit.test('the More Resources menu', async function(assert) {
    await this.draw('page-footer', { app_state: { index_or_landing_view: true } });
    assert.deepEqual(this.names('.skinny_links ul[role="menu"]'), ['More Resources']);
  });

  QUnit.test('removing a section of a board intro', async function(assert) {
    await this.draw('edit-board-details', { advanced: true, model: { home_board: true, intro: { sections: [{}] } }, appState: { feature_flags: { find_multiple_buttons: true } } });
    assert.deepEqual(this.names('.la-edit-board-intro-section button'), ['Remove section']);
  });

  QUnit.test('the back arrows in Board Ideas and batch recording', async function(assert) {
    await this.draw('button-suggestions', { list: { name: 'Food' }, category: { name: 'Food', items: [{ name: 'Fruit' }] } });
    assert.deepEqual(this.names('.la-board-ideas-back-btn'), ['Back']);
    await this.draw('batch-recording', { model: { user: { id: '1_1' } }, category: { name: 'Food' } });
    assert.deepEqual(this.names('.la-batch-recording-back-btn'), ['Back']);
  });

  QUnit.test('moving between evaluation sections', async function(assert) {
    await this.draw('eval-jump', { sections: [{ id: 'a', name: 'First' }], current_section_id: 'a' });
    assert.deepEqual(this.names('form .btn-lg'), ['Previous Section', 'Next Section']);
    assert.deepEqual(this.names('.bound-select__trigger'), ['Evaluation section, First']);
  });

  QUnit.test('profile pictures say which one they are and which is picked', async function(assert) {
    await this.draw('pick-avatar', { model: { user: {} }, avatar_options: [{ alt: 'teacher', selected: true }, { alt: 'mother' }] });
    assert.deepEqual(this.names('.row .btn'), ['teacher', 'mother']);
    assert.deepEqual(Array.from(this.element.querySelectorAll('.row .btn')).map((el) => el.getAttribute('aria-pressed')), ['true', 'false']);
  });

  QUnit.test('Focus Words: remove a saved set, and speech recognition', async function(assert) {
    await this.draw('focus-words', { model: {}, browse: { category: { saved: true }, items: [{ title: 'Snack time' }] } });
    assert.deepEqual(this.names('button:has(.glyphicon-remove)'), ['Remove Snack time']);
    await this.draw('focus-words', { model: {}, speech: { engine: true } });
    assert.deepEqual(this.names('button:has(img[src*="microphone"])'), ['Speech Recognition']);
  });

  QUnit.test('the extra choices for a button picture', async function(assert) {
    await this.draw('button-settings', { image_preview: { url: 'data:,' }, image_search: { previews: true }, model: { image: { permissions: { edit: true } } } });
    assert.deepEqual(this.names('button.dropdown-toggle:has(+ .dropdown-menu-right)'), ['more options']);
    assert.dom('[aria-label="extra"]', this.element).doesNotExist();
  });

  QUnit.test('board sharing: the embed code and removing a person', async function(assert) {
    await this.draw('share-board', { model: { board: {} }, show_embed: true, board: { public: true, embed_code: '<iframe>', shared_users: [{ id: '1_1', user_name: 'sam' }], permissions: { share: true, edit: true } }, appState: {} });
    assert.deepEqual(this.names('input[readonly]').slice(-1), ['Embed code']);
    assert.deepEqual(this.names('.md-modal-shared-user__remove'), ['Stop sharing with sam']);
  });

  QUnit.test('removing a curriculum row, and renaming a device', async function(assert) {
    await this.draw('edit-unit', { model: { unit: { topics: [{ title: 'One' }] } } });
    assert.deepEqual(this.names('a:has(.glyphicon-remove)'), ['Remove Row']);
    await this.draw('device-settings', { model: { devices: [{ id: '1', renaming: true, new_name: 'iPad' }] } });
    assert.deepEqual(this.names('.la-devices-rename-input'), ['Device name']);
  });

  QUnit.test('the Button Stash name box', async function(assert) {
    await this.draw('button-stash', { model: {}, editModeNormalText: true, button_stashes: [{ label: 'cat' }] });
    assert.deepEqual(this.names('input.button-label'), ['Button label']);
  });

  QUnit.test('the count groups in Quick Assessment, and the status menu', async function(assert) {
    await this.draw('quick-assessment', { model: {}, totals: {} });
    assert.deepEqual(this.names('.md-quick-assess-stepper'), ['Correct', 'Incorrect']);
    await this.draw('user-status', { model: { user: {} }, editing: true, statuses: [] });
    assert.deepEqual(this.names('ul[role="menu"]'), ['Status']);
  });

  QUnit.test('organization reports say the status in words', async function(assert) {
    await this.draw(reports, { model: { permissions: { edit: true }, premium: true }, available_reports: [{ id: 'all_users', name: 'All' }], results: { list: [{ user_name: 'sam', org_status_class: 'glyphicon glyphicon-gift', org_status_label: 'Waiting for Device' }, { user_name: 'lee', org_status_class: 'glyphicon glyphicon-gift' }] } });
    assert.deepEqual(this.names('.md-org-report-row__status'), ['sam, Waiting for Device', 'lee, Status']);
  });

  QUnit.test('the reports page finds the words for a status, with the organization\'s own names first', function(assert) {
    const controller = this.owner.factoryFor('controller:organization/reports').create();
    const user = { org_status: { state: 'phone' } };
    controller.show_user_status(user);
    assert.strictEqual(user.org_status_label, 'Waiting for Device');
    controller.set('model', { status_overrides: [{ id: 'phone', label: 'On order' }] });
    controller.show_user_status(user);
    assert.strictEqual(user.org_status_label, 'On order');
    assert.strictEqual(user.org_status_class, 'glyphicon glyphicon-phone');
    controller.destroy();
  });

  QUnit.test('communication profiles and status on a room page', async function(assert) {
    await this.draw('stats/user-weeks', { profiles: true, show_profiles: true, communicators_with_stats: [{ user_name: 'sam', profile_state: 'overdue', first_profile_history: true, org_status_class: 'glyphicon', org_status_state: 'Status: Waiting for Device', week_stats: [] }] });
    assert.deepEqual(this.names('.profile_box button'), ['Communication Profiles for sam, overdue', 'Communication Profiles for sam, overdue', 'sam, Status: Waiting for Device']);
  });

  QUnit.test('deleting a goal, and the badges on a profile', async function(assert) {
    await this.draw(goal, { model: { template_or_unit: true, sequence: true, template_header: true, permissions: { edit: true } }, status: {}, templates: [{ id: '1', summary: 'Two words', related: {} }] });
    assert.deepEqual(this.names('a:has(.glyphicon-trash)'), ['Delete Two words']);
    await this.draw(userIndex, { model: { user_name: 'sam', badges: [{ name: 'Star', goal_id: '1', global: true, image_url: 'data:,' }, { name: 'Moon', goal_id: '1', image_url: 'data:,' }], permissions: { view_detailed: true } }, app_state: {} });
    assert.deepEqual(this.names('a:has(> img[data-fallback])'), ['Star', 'Moon']);
  });

  QUnit.test('the star on a session log event says whether it is on', async function(assert) {
    await this.draw(userLog, { model: { processed_events: [{ id: 1, highlighted: true }, { id: 2 }], events_state: {}, permissions: {} } });
    const stars = Array.from(this.element.querySelectorAll('button:has(.glyphicon-star, .glyphicon-star-empty)'));
    assert.deepEqual(stars.map((el) => [nameOf(el), el.getAttribute('aria-pressed')]), [['Highlight this event', 'true'], ['Highlight this event', 'false']]);
  });

  QUnit.test('the icons on the Recordings page', async function(assert) {
    await this.draw(userRecordings, { app_state: {}, model: { permissions: { edit: true, supervise: true } }, recordings: [{ id: '1', name: 'Hello', url: 'data:,' }], filtered_recordings: [{ id: '1', name: 'Hello', url: 'data:,' }] });
    assert.deepEqual(this.names('td .btn[title]').slice(-3), ['download, Hello', 'edit, Hello', 'delete, Hello']);
  });

  QUnit.test('partner logos', async function(assert) {
    await this.draw(partners, {});
    const links = this.names('td.well a[target="_blank"]');
    assert.ok(links.length > 5, 'the logo links are drawn');
    assert.notOk(links.includes(''), 'each one has a name: ' + links.join(', '));
  });

  QUnit.test('the skin tone menu and the sidebar buttons in Preferences', async function(assert) {
    await this.draw(userPreferences, { model: { permissions: { edit: true } }, app_state: { feature_flags: { skin_tones: true } }, pending_preferences: { device: {} }, editing_sidebar: true, current_skin: { label: 'Dark Skin Tone' }, skin_options: [], active_sidebar_options: [{ name: 'Home' }] });
    assert.deepEqual(this.names('#preferred_skin'), ['Preferred Skin Tone Dark Skin Tone'], 'the current choice is read too');
    assert.deepEqual(this.names('ul[aria-labelledby="preferred_skin_label"]'), ['Preferred Skin Tone']);
    await click('button[aria-label="Expand Sidebar and Shortcuts"]');
    assert.deepEqual(this.names('button[title="move up"], button[title="move down"], button[title="remove"]'), ['move up, Home', 'move down, Home', 'remove, Home']);
  });

  QUnit.test('an open dropdown list has a name', async function(assert) {
    this.set('content', [{ id: 'a', name: 'First' }]);
    await render(hbs`<label for="with_label">Language</label><BoundSelect @select_id="with_label" @content={{this.content}} @selection="a" />`);
    await click('.bound-select__trigger');
    assert.deepEqual(this.names('[role="listbox"]'), ['Language'], 'from the label beside it');
    await render(hbs`<BoundSelect @ariaLabel="Section" @content={{this.content}} @selection="a" />`);
    await click('.bound-select__trigger');
    assert.deepEqual(this.names('[role="listbox"]'), ['Section'], 'from @ariaLabel');
    await render(hbs`<BoundSelect @content={{this.content}} @selection="a" />`);
    await click('.bound-select__trigger');
    assert.deepEqual(this.names('[role="listbox"]'), ['First'], 'from its trigger when nothing else names it');
    await render(hbs`<ModernSelect @ariaLabel="Board" @content={{this.content}} @selection="a" />`);
    await click('.modern-select__trigger');
    assert.deepEqual(this.names('[role="listbox"]'), ['Board']);
    await render(hbs`<label for="modern_label">Voice</label><ModernSelect @selectId="modern_label" @content={{this.content}} @selection="a" />`);
    await click('.modern-select__trigger');
    assert.deepEqual(this.names('[role="listbox"]'), ['Voice']);
  });

  QUnit.test('GIF results are told apart by the words in their address', async function(assert) {
    assert.strictEqual(gif_label({ source_url: 'https://giphy.com/gifs/cute-dog-dancing-3o7aD2saalBw' }, 1), 'GIF: cute dog dancing');
    assert.strictEqual(gif_label({ source_url: 'https://giphy.com/gifs/3o7aD2saalBw' }, 2), 'GIF 2');
    assert.strictEqual(gif_label({}, 3), 'GIF 3');
    await this.draw('gif', { search: 'dog', results: { columns: [{ list: [{ image_url: 'data:,', pick_label: 'GIF: cute dog' }] }] } });
    assert.deepEqual(this.names('.la-gif-modal__pick'), ['GIF: cute dog']);
  });
});
