import QUnit from 'qunit';
import Component, { getComponentTemplate } from '@ember/component';
import EmberObject from '@ember/object';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { initialize as fieldZoom } from 'frontend/instance-initializers/ios-field-zoom';
import FlashOutlet from 'frontend/components/flash-outlet';
import capabilities from 'frontend/utils/capabilities';
import i18n from 'frontend/utils/i18n';
import bulkPurchase from 'frontend/templates/bulk_purchase';
import confirmDeleteUnit from 'frontend/templates/confirm-delete-unit';
import features from 'frontend/templates/features';
import giftPurchase from 'frontend/templates/gift_purchase';
import privacy from 'frontend/templates/privacy';
import room from 'frontend/templates/organization/room';
import terms from 'frontend/templates/terms';
import userLogs from 'frontend/templates/user/logs';

/* WHAT A SCREEN READER IS TOLD (2026-12-30): notices, loading and failure messages, the name of each pop-up window,
 * which boards list is selected, menu items, heading levels and names in the person's language. The real templates are
 * drawn with only the data that shows the part under test. */
const HANDLERS = ['languageAction', 'supportAction', 'onNewBoard', 'onOpenSupport', 'onOpenCompanySidebar', 'onOpenLanguage',
  'onSelectThemeModeLight', 'onSelectThemeModeMidDay', 'onSelectThemeModeDark', 'onSelectThemeModeDefault',
  'onStopMasquerading', 'onInvalidateSession', 'onBoardsSectionChoose', 'onNothing', 'onApproveOrRejectOrg',
  'onEditDashboard', 'onExtraAction', 'onGettingStarted', 'onGo', 'onGoTab', 'onHomeInSpeakMode', 'onOpenNewBoardOnBoards',
  'onQuickAssessmentFor', 'onRecordNoteFor', 'onSync', 'onSaveFolderRename', 'onLinkedBoardKeydown', 'onToggleDrawer',
  'onCloseDrawer', 'onCloseDrawerAndGoUpgrade', 'onCloseDrawerAndInvalidateSession', 'onCloseDrawerAndLanguage',
  'onCloseDrawerAndNewBoard', 'onCloseDrawerAndOpenBetaFeedback', 'onCloseDrawerAndStartTour',
  'onCloseDrawerAndStopMasquerading', 'onCloseDrawerAndSupport', 'onCloseCompanySidebar'];
const nothing = function() { return function() {}; };

QUnit.module('Integration | what a screen reader is told', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    /* Draws one real template with plain data in place of its component or controller. */
    this.draw = async function(template, data) {
      const layout = typeof template === 'string' ? getComponentTemplate(this.owner.factoryFor('component:' + template).class) : template;
      const handlers = {};
      HANDLERS.forEach(function(name) { handlers[name] = function() {}; });
      this.set('drawn', Component.extend({ layout: layout, ctrlAction: nothing, ctrlActionEventValue: nothing, ctrlActionNoBubble: nothing,
        sendAction: nothing, eventAction: nothing, selfEventAction: nothing, selfActionNoBubble: nothing }, handlers, data));
      await render(hbs`{{component this.drawn}}`);
    };
    this.stub_dialog = function() {
      this.owner.register('component:modal-dialog', Component.extend({ tagName: '', layout: hbs`<div>{{yield}}</div>` }));
    };
  });

  QUnit.test('a notice goes into a region that was there before it', async function(assert) {
    /* The template hands these two to {{on}}, and the component only has them as actions. */
    this.owner.register('component:flash-outlet', FlashOutlet.extend({ confirm() {}, contact() {} }));
    const service = this.owner.lookup('service:modal');
    service.set('flashMessage', null);
    await render(hbs`<FlashOutlet />`);
    const region = this.element.querySelector('[role="status"]');
    assert.ok(region, 'the region is there with no notice');
    assert.dom(region).hasText('');
    service.set('flashMessage', { text: 'Saving failed', type: 'error' });
    await settled();
    assert.dom('.flash', region).exists();
    assert.dom(region).includesText('Saving failed');
    service.set('flashMessage', null);
    await settled();
    assert.dom('.flash').doesNotExist();
  });

  QUnit.test('loading, working and failed messages', async function(assert) {
    assert.expect(8);
    const said = async (template, data, role, text) => {
      await this.draw(template, data);
      const messages = Array.from(this.element.querySelectorAll('[role="' + role + '"]')).map((el) => el.textContent.trim());
      assert.ok(messages.some((message) => message.indexOf(text) === 0), text + ': ' + JSON.stringify(messages));
    };
    this.stub_dialog();
    await said('board-stats', { model: {}, appState: { currentUser: {} } }, 'status', 'Loading...');
    await said(bulkPurchase, { gift: { loading: true } }, 'status', 'Loading purchase information...');
    await said('add-to-sidebar', { model: { board: {} }, error: true }, 'alert', 'Adding to sidebar failed unexpectedly');
    await said('confirm-remove-board', { model: {}, loading: true }, 'status', 'Removing board...');
    await said('confirm-remove-board', { model: {}, error: true }, 'alert', 'There was an unexpected error');
    await said('download-board', { model: {}, progress: {}, status_message: 'Step 1' }, 'status', 'Step 1');
    await said('download-board', { model: {}, progress: { result: {} }, finished: true, status_message: 'Done' }, 'status', 'Done');
    await said('download-board', { model: {}, errored: true, status_message: 'It failed' }, 'alert', 'It failed');
  });

  QUnit.test('the name of a pop-up window', async function(assert) {
    assert.expect(10);
    const name = () => {
      const dialog = this.element.querySelector('.modal[role="dialog"]');
      const title = document.getElementById(dialog.getAttribute('aria-labelledby'));
      return (title ? title.textContent : dialog.getAttribute('aria-label') || '').trim();
    };
    await render(hbs`<ModalDialog><div class="modal-header"><button type="button">x</button><h3>Rename Board</h3></div><h4>More</h4></ModalDialog>`);
    assert.strictEqual(name(), 'Rename Board', 'its own first heading');
    await render(hbs`<ModalDialog><span class="la-modal-header-label" id="mine">Find a Button</span></ModalDialog>`);
    assert.strictEqual(name(), 'Find a Button', 'a title that is not a heading, by the id it has');
    await render(hbs`<ModalDialog @labelledBy="second"><h3>First</h3><h3 id="second">Second</h3></ModalDialog>`);
    assert.strictEqual(name(), 'Second', 'the title the window asks for');
    await render(hbs`<ModalDialog @ariaLabel="Video preview"><h3>Not this</h3></ModalDialog>`);
    assert.strictEqual(name(), 'Video preview', 'the label the window asks for');
    for (const [template, data, expected] of [
      ['terms-agree', {}, 'Complete LingoLinq Registration'],
      ['about-lingolinq', { app_state: {} }, 'About LingoLinq'],
      ['timer', {}, "Time's Up!"],
      ['inline-book', { book_url: 'about:blank' }, 'Book preview'],
      ['inline-video', { model: { video: {} }, player: { error: true } }, 'Video preview'],
      ['which-home', {}, 'This board is not your standard home board. Would you like to temporarily use this board as your home board?']
    ]) {
      await this.draw(template, data);
      assert.strictEqual(name(), expected, template);
    }
  });

  QUnit.test('a pop-up window keeps its name when its title swaps', async function(assert) {
    assert.expect(10);
    const swaps = [
      ['confirm-org-action', 'set_home_board', { model: {} }],
      ['copy-board', 'model.for_editing', { model: EmberObject.create() }],
      ['enable-ai-features', 'blocked', { model: {} }],
      ['subscribe', 'model.user.really_expired', { model: EmberObject.create({ user: EmberObject.create() }) }],
      [confirmDeleteUnit, 'model.lesson', { model: EmberObject.create() }]
    ];
    for (const [template, flag, data] of swaps) {
      let drawn = null;
      await this.draw(template, Object.assign({ didInsertElement() { drawn = this; } }, data));
      const id = this.element.querySelector('.modal').getAttribute('aria-labelledby');
      const before = document.getElementById(id).textContent;
      drawn.set(flag, true);
      await settled();
      assert.ok(document.getElementById(id), flag + ': the name still points at a title');
      assert.notStrictEqual(document.getElementById(id).textContent, before, flag + ': and it is the new one');
    }
  });

  QUnit.test('which boards list is selected', async function(assert) {
    const model = { permissions: { edit: true, model: true } };
    this.owner.register('component:board-icon', Component.extend({ layout: hbs`` }));
    const boards = EmberObject.create({ model: model, board_list: { results: [{}] }, mine_selected: true, more_label: 'More' });
    await this.draw('available-boards-section', { boardsCtrl: boards, appState: { currentUser: {} }, boardsSectionOptions: [] });
    const current = () => Array.from(this.element.querySelectorAll('.ub-boards-page__tabs [aria-current="true"]')).map((el) => el.textContent.trim());
    assert.dom('.ub-boards-page__tabs').hasAttribute('aria-label', 'Boards section');
    assert.deepEqual(current(), ['My Boards']);
    boards.setProperties({ mine_selected: false, public_selected: true });
    await settled();
    assert.deepEqual(current(), ['Public Boards']);
    boards.setProperties({ public_selected: false, other_selected: true });
    await settled();
    assert.deepEqual(current(), ['More']);
  });

  QUnit.test('every link in a menu is a menu item', async function(assert) {
    assert.expect(32);
    const user = { user_name: 'example', preferences: {}, permissions: { delete: true } };
    this.stub_dialog();
    /* These load scripts from the network. */
    ['login-form', 'stats/recent-sessions', 'stats/sessions-per-week', 'stats/user-weeks', 'stats/word-cloud', 'stats/recent-goals'].forEach((name) => {
      this.owner.register('component:' + name, Component.extend({ layout: hbs`` }));
    });
    for (const [template, data, count] of [
      ['which-home', {}, 2],
      ['record-note', { text_note: true, all_note_templates: [{ title: 'Visit' }], model: {} }, 1],
      ['modeling-ideas', { current_activity: { real: true }, model: {}, app_state: {} }, 2],
      [userLogs, { model: { currently_premium_or_premium_supporter: true, permissions: { edit: true } }, all_logs: true, app_state: { currentUser: {} } }, 4],
      ['app-navbar-authenticated-inner', { appState: { currentUser: user }, application: { isMasquerading: true, showBetaFeedbackAdminLink: true, showDatabaseExplorerLink: true, showSystemSettingsLink: true }, isClassic: true }, 13],
      [room, { model: { adding_users: true, permissions: { view: true, view_stats: true, edit: true } }, organization: {}, app_state: {} }, 2],
      ['page-footer', { app_state: { index_or_landing_view: true, domain_settings: { blog_url: '#', twitter_url: '#', facebook_url: '#' } } }, 10],
      ['copy-just-this-board', { layout: hbs`<CopyJustThisBoard @parent={{this.parent}} />`, parent: { linked: true, in_board_set: true } }, 5]
    ]) {
      await this.draw(template, data);
      const label = typeof template === 'string' ? template : template.moduleName || String(count);
      const menu = this.element.querySelector('[role="menu"]');
      assert.ok(menu, label + ': the menu is drawn');
      if (!menu) { continue; }
      assert.dom('a[role="menuitem"]', menu).exists({ count: count }, label);
      assert.dom('a:not([role="menuitem"])', menu).doesNotExist(label);
      assert.dom('li:not([role="none"]):not([role="separator"])', menu).doesNotExist(label + ': no list items between the menu and its items');
    }
  });

  QUnit.test('the account menu and More Resources point at the button that opens them', async function(assert) {
    assert.expect(4);
    for (const [template, data, toggle] of [
      ['app-navbar-authenticated-inner', { appState: { currentUser: { user_name: 'example' } }, application: {} }, 'identity_button'],
      ['page-footer', { app_state: { index_or_landing_view: true, domain_settings: {} } }, 'more_resources_toggle']
    ]) {
      await this.draw(template, data);
      assert.dom('[role="menu"]', this.element).hasAttribute('aria-labelledby', toggle);
      assert.dom('#' + toggle + '[data-toggle="dropdown"]', this.element).exists({ count: 1 });
    }
  });

  QUnit.test('headings go down one level at a time', async function(assert) {
    assert.expect(12);
    const user = { user_name: 'example', preferences: {}, permissions: {} };
    for (const [template, data] of [
      [features, { app_state: { domain_settings: {} } }], [privacy, {}], [terms, {}],
      ['dashboard/authenticated-view', { appState: { currentUser: user, feature_flags: {} }, model: {} }]
    ]) {
      await this.draw(template, data);
      const levels = Array.from(this.element.querySelectorAll('h1, h2, h3, h4, h5, h6')).map((el) => parseInt(el.getAttribute('aria-level') || el.tagName[1], 10));
      assert.strictEqual(levels[0], 1, 'starts at 1');
      assert.ok(levels.length > 1, levels.join(' '));
      assert.ok(levels.every((level, i) => i === 0 || level <= levels[i - 1] + 1), levels.join(' '));
    }
  });

  QUnit.test('names in the language of the page', async function(assert) {
    assert.expect(5);
    const t = i18n.t;
    i18n.t = function(key) { return '*' + key; };
    try {
      this.stub_dialog();
      await this.draw('phrases', { category_phrases: [{ sentence: 'hi' }] });
      assert.deepEqual(Array.from(this.element.querySelectorAll('.la-phrases-action-btn')).map((el) => el.getAttribute('aria-label')), ['*phrase_move_up', '*phrase_move_down', '*remove']);
      await this.draw('page-footer', { app_state: { index_or_landing_view: true, domain_settings: {} } });
      assert.dom('.page-footer__language-icon[alt="*language"]').exists({ count: 2 });
      await this.draw(giftPurchase, { subscription: {}, app_state: {} });
      assert.dom('[role="group"][aria-label="*subscription_plan_group"]').exists();
      await this.draw('button-settings', { model: {}, state: 'sound', soundState: true, appState: {}, app_state: {} });
      assert.dom('img[alt="*record_sound"]').exists();
      assert.dom('img[alt="*upload_sound"]').exists();
    } finally {
      i18n.t = t;
    }
  });

  QUnit.test('tapping a field does not zoom Safari on an iPhone, and nothing else limits zoom', function(assert) {
    assert.expect(3);
    const viewport = document.querySelector('meta[name="viewport"]') || document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'viewport' }));
    const [content, system, installed] = [viewport.content, capabilities.system, capabilities.installed_app];
    const after = function(on, app) {
      viewport.content = 'width=device-width, initial-scale=1.0';
      capabilities.system = on;
      capabilities.installed_app = app;
      fieldZoom();
      fieldZoom();
      return viewport.content;
    };
    try {
      assert.strictEqual(after('iOS', false), 'width=device-width, initial-scale=1.0, maximum-scale=1.0');
      assert.strictEqual(after('iOS', true), 'width=device-width, initial-scale=1.0', 'the installed app');
      assert.strictEqual(after('Android', false), 'width=device-width, initial-scale=1.0', 'Android');
    } finally {
      viewport.content = content;
      capabilities.system = system;
      capabilities.installed_app = installed;
    }
  });
});
