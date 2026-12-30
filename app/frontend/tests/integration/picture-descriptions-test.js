import QUnit from 'qunit';
import Component, { getComponentTemplate } from '@ember/component';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import bulkPurchase from 'frontend/templates/bulk_purchase';
import goal from 'frontend/templates/goals/goal';
import goalsIndex from 'frontend/templates/goals/index';
import lesson from 'frontend/templates/lesson';
import trends from 'frontend/templates/trends';
import userEdit from 'frontend/templates/user/edit';
import userFocus from 'frontend/templates/user/focus';
import userGoals from 'frontend/templates/user/goals';
import userPreferences from 'frontend/templates/user/preferences';
import userSubscription from 'frontend/templates/user/subscription';

/* PICTURES SAY WHAT THEY SHOW (2026-12-30). A picture with no alt at all can be read out as its file address. Where the
 * words beside it already say the same thing, alt is empty and the picture is skipped; where the picture is the only
 * sign of something, alt says it. The real templates are drawn with only the data that shows the picture. */
/* {{on}} refuses a missing handler, so the ones these templates name get one that does nothing. */
const HANDLERS = ['onSaveProfile', 'languageAction', 'supportAction', 'onLinkedBoardKeydown', 'onNothing', 'onSavePreferences',
  'onCloseCompanySidebar', 'onCloseDrawer', 'onCloseDrawerAndGoUpgrade', 'onCloseDrawerAndInvalidateSession',
  'onCloseDrawerAndLanguage', 'onCloseDrawerAndNewBoard', 'onCloseDrawerAndOpenBetaFeedback', 'onCloseDrawerAndStartTour',
  'onCloseDrawerAndStopMasquerading', 'onCloseDrawerAndSupport', 'onInvalidateSession', 'onNewBoard',
  'onOpenCompanySidebar', 'onOpenLanguage', 'onOpenSupport', 'onSelectThemeModeDark', 'onSelectThemeModeDefault',
  'onSelectThemeModeLight', 'onSelectThemeModeMidDay', 'onStopMasquerading', 'onToggleDrawer'];
const nothing = function() { return function() {}; };

/* An empty inline drawing, so these pictures need no network. The part after # tells two pictures apart. */
const pic = (name) => 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E#' + name;

QUnit.module('Integration | picture descriptions', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    this.owner.register('component:modal-dialog', Component.extend({ tagName: '', layout: hbs`<div>{{yield}}</div>` }));
    /* The charts on the Trends page load Google's chart script. */
    ['stats/core-usage', 'stats/modeling-frequency', 'stats/word-cloud'].forEach((name) => {
      this.owner.register('component:' + name, Component.extend({ tagName: '', layout: hbs`` }));
    });
    /* Draws one real template with plain data in place of its component or controller. */
    this.draw = async function(template, data) {
      const layout = typeof template === 'string' ? getComponentTemplate(this.owner.factoryFor('component:' + template).class) : template;
      const handlers = {};
      HANDLERS.forEach(function(name) { handlers[name] = function() {}; });
      this.set('drawn', Component.extend({ layout: layout, ctrlAction: nothing, ctrlActionEventValue: nothing, ctrlActionNoBubble: nothing,
        sendAction: nothing, eventAction: nothing, selfEventAction: nothing, selfActionNoBubble: nothing }, handlers, data));
      await render(hbs`{{component this.drawn}}`);
    };
    /* `expected` lists, for each picture by the end of its address, every description it should have, in page order. */
    this.says = function(expected) {
      Object.keys(expected).forEach((name) => {
        const pictures = Array.from(this.element.querySelectorAll('img')).filter((img) => (img.getAttribute('src') || '').endsWith(name));
        this.assert.deepEqual(pictures.map((img) => img.getAttribute('alt')), expected[name], name);
      });
    };
  });

  const tests = {
    'a spinner beside its own words': [
      ['importing-boards', { model: { status: {} } }, { 'spinner.gif': [''] }],
      ['importing-recordings', { model: { status: {} } }, { 'spinner.gif': [''] }],
      ['importing-logs', { model: { status: {} } }, { 'spinner.gif': [''] }],
    ],
    'an icon or heading picture beside its own words': [
      ['add-tool', { selected_tool: { name: 'Calendar', icon_url: pic('tool') } }, { '#tool': [''] }],
      ['add-tool', { tools: [{ name: 'Calendar', icon_url: pic('tool') }] }, { '#tool': [''] }],
      ['board-intro', { model: {} }, { 'learn.png': [''] }],
      ['timer', { model: {} }, { 'alarm.svg': [''] }],
      ['repairs', { buttons: [{}] }, { 'delete.svg': [''] }],
    ],
    'a person\'s picture beside their name': [
      ['pending-consent-requests', { has_pending: true, pending_requests: [{ requester_name: 'sam', requester_avatar_url: pic('sam') }] }, { '#sam': [''] }],
      ['stats/user-weeks', { communicators_with_stats: [{ user_name: 'sam', avatar_url: pic('sam'), week_stats: [] }] }, { '#sam': [''] }],
      ['user-status', { model: { user: { user_name: 'sam', avatar_url: pic('sam') } }, statuses: [] }, { '#sam': [''] }],
      ['focus-words', { model: { user: { user_name: 'sam', avatar_url_with_fallback: pic('sam') } } }, { '#sam': [''] }],
      ['share-bar', { utterance: {}, user: { supervisors: [{ user_name: 'sam', avatar_url: pic('sam') }] } }, { '#sam': [''] }],
      ['confirm-notify-user', { model: { user: { user_name: 'sam', avatar_url: pic('sam') } } }, { '#sam': [''] }],
      ['supervision-settings', { inline: true, show_supervisees: true, model: { supervisors_or_managing_org: true, permissions: {}, supervisors: [{ user_name: 'sam', avatar_url: pic('sam') }], known_supervisees: [{ user_name: 'lee', avatar_url: pic('lee') }] }, appState: { feature_flags: {} } }, { '#sam': [''], '#lee': [''] }],
      ['user-select', { buttons: true, filtered_users: [{ id: '1_1', name: 'sam', image: pic('sam') }], should_show_extras: true, extra_user: { user_name: 'lee', avatar_url: pic('lee') }, extra_users: [{ user_name: 'kim', avatar_url: pic('kim') }] }, { '#sam': [''], '#lee': [''], '#kim': [''] }],
      ['user-select', { for_user_image: pic('sam'), users_with_extras: [{ id: '1_1', name: 'sam' }], selection: '1_1' }, { '#sam': [''] }],
      [bulkPurchase, { gift: { gift_types: { multi_code: true }, codes: [{ redeemed: true, receiver: { user_name: 'sam', avatar_url: pic('sam') } }] } }, { '#sam': [''] }],
      [bulkPurchase, { gift: { gift_types: { discount: true }, activations: [{ receiver: { user_name: 'sam', avatar_url: pic('sam') } }] } }, { '#sam': [''] }],
      [lesson, { model: { user: { avatar_url: pic('sam') } } }, { '#sam': [''] }],
      [userFocus, { focus: { user: { user_name: 'sam', avatar_url_with_fallback: pic('sam') } } }, { '#sam': [''] }],
    ],
    'a person\'s picture that is the only sign of who it is': [
      ['masquerade', { model: { user: { user_name: 'sam', avatar_url_with_fallback: pic('sam') } } }, { '#sam': ['sam'] }],
      ['remote-model', { model: { user: { user_name: 'sam', avatar_url_with_fallback: pic('sam') } }, app_state: {} }, { '#sam': ['sam'] }],
      ['download-log', { model: { user: { user_name: 'sam', avatar_url_with_fallback: pic('sam') } }, status: { downloading: true } }, { '#sam': ['sam'] }],
    ],
    'the current profile picture, and the contacts on the same page': [
      ['pick-avatar', { model: { user: { avatar_url: pic('me') } }, avatar_options: [] }, { '#me': ['Current Picture'] }],
      [userEdit, { model: { permissions: { edit: true }, avatar_url_with_fallback: pic('me'), contacts: [{ name: 'Grandma', image_url: pic('contact') }] }, app_state: { feature_flags: { new_speak_menu: true } } }, { '#me': ['Current Picture'], '#contact': [''] }],
    ],
    'word pictures under their words': [
      ['focus-words', { model: {}, analysis: { found: [1] }, analysis_subset: [{ label: 'go', focus_image: pic('go'), sequence: { buttons: [{ label: 'actions', focus_image: pic('actions') }] } }, { label: 'dog', focus_image: pic('dog') }] }, { '#go': [''], '#actions': [''], '#dog': [''] }],
      ['focus-words', { model: {}, browse: { category: {}, items: [{ title: 'Snack time', image_url: pic('set') }] } }, { '#set': [''] }],
      ['focus-words', { model: {}, search: { results: [{ title: 'Snack time', image_url: pic('set') }] } }, { '#set': [''] }],
      [userFocus, { focus: { analysis: { found: [1] } }, analysis_subset: [{ label: 'go', focus_image: pic('go'), sequence: { buttons: [{ label: 'actions', focus_image: pic('actions') }] } }, { label: 'dog', focus_image: pic('dog') }] }, { '#go': [''], '#actions': [''], '#dog': [''] }],
    ],
    'Button Stash: the picture speaks only when the label is hidden': [
      ['button-stash', { model: {}, appState: { currentUser: {} }, button_stashes: [{ label: 'cat', local_image_url: pic('cat') }, { label: 'dog', hide_label: true, local_image_url: pic('dog') }, { label: 'sun', pending: true, text_only: true }] }, { '#cat': [''], '#dog': ['dog'], 'spinner.gif': ['Loading...'] }],
    ],
    'the new picture for a button, and the picture search\'s credit': [
      ['button-settings', { model: { image: {} }, image_preview: { url: pic('new'), search_term: 'dog' } }, { '#new': ['dog'] }],
      ['button-settings', { model: { image: {} }, image_preview: { url: pic('new') } }, { '#new': ['Preview'] }],
      ['button-settings', { model: { image: {} }, image_search: { previews: [{}] }, current_library: { giphy_asl: true } }, { 'giphy.png': ['Powered by GIPHY'] }],
      ['button-settings', { model: { image: {} }, image_search: {}, current_library: { giphy_asl: true } }, { 'giphy.png': ['Powered by GIPHY'] }],
    ],
    'badges: the picture says it is earned where nothing else does': [
      [userGoals, { app_state: { currentUser: {} }, badges_loaded: true, any_goal: true, goals: [1], model: { currently_premium: true, user_name: 'sam', permissions: {} },
        primary_goal: { id: '1', current_badge: { earned: true, image_url: pic('primary') } },
        secondary_goals: [{ id: '2', current_badge: { earned: true, image_url: pic('goal') } }, { id: '3', current_badge: { image_url: pic('goal') } }, { id: '4', badge_image_url: pic('goal') }],
        past_goals: [{ id: '5', current_badge: { earned: true, image_url: pic('past') } }, { id: '6', current_badge: { image_url: pic('past') } }, { id: '7', badge_image_url: pic('past') }] },
      { '#primary': ['Badge Awarded!'], '#goal': ['Badge Awarded!', 'Badge In Progress', ''], '#past': ['Badge Awarded!', 'Badge In Progress', ''] }],
      [userGoals, { app_state: { currentUser: {} }, badges_loaded: true, goals: [], model: { currently_premium: true, user_name: 'sam', permissions: {} }, primary_goal: { id: '1', current_badge: { image_url: pic('primary') } } }, { '#primary': ['Badge In Progress'] }],
      [userGoals, { app_state: { currentUser: {} }, badges_loaded: true, goals: [], model: { currently_premium: true, user_name: 'sam', permissions: {} }, primary_goal: { id: '1', badge_image_url: pic('primary') } }, { '#primary': [''] }],
      ['badge-earned', { badge: { name: 'Star', image_url: pic('star') } }, { '#star': ['Star'] }],
      ['badge-earned', { badge: {} }, { 'badge-fallback.png': ['Badge Awarded!'] }],
    ],
    'badge pictures beside the goal or level they belong to': [
      [goal, { model: { template_or_unit: true, badges: [1], permissions: {} }, status: {}, mapped_badges: [{ level: 1, image_url: pic('level') }] }, { '#level': [''] }],
      ['new-goal', { model: {}, selected_goal: { badge_image_url: pic('goal'), current_template: {} } }, { '#goal': [''] }],
      ['new-goal', { model: {}, browse_goals: true, goals: [{ badge_image_url: pic('goal') }] }, { '#goal': [''] }],
      [goalsIndex, { app_state: { currentUser: { permissions: { admin_support_actions: true } } }, goals: [{ id: '1', badge_image_url: pic('goal') }], global_goals: [{ id: '2', badge_image_url: pic('goal') }] }, { '#goal': ['', ''] }],
      [trends, { trends: {}, goals: [{ id: '1', name: 'Two words', image_url: pic('goal') }], badges: [{ name: 'Star', image_url: pic('badge') }] }, { '#goal': [''], '#badge': [''] }],
    ],
    'the premium symbols logo': [
      [userSubscription, { model: { subscription: true }, show_premium_symbols: true, subscription: { user: { subscription: {} } } }, { 'pcs.png': ['PCS Symbols by Tobii Dynavox'] }],
    ],
  };
  Object.keys(tests).forEach(function(name) {
    QUnit.test(name, async function(assert) {
      this.assert = assert;
      assert.expect(tests[name].reduce((sum, row) => sum + Object.keys(row[2]).length, 0));
      for (const [template, data, expected] of tests[name]) {
        await this.draw(template, data);
        this.says(expected);
      }
    });
  });

  QUnit.test('skin tones and sidebar buttons in Preferences', async function(assert) {
    this.assert = assert;
    assert.expect(5);
    await this.draw(userPreferences, { model: { permissions: { edit: true } }, app_state: { feature_flags: { skin_tones: true } }, pending_preferences: { device: {} }, editing_sidebar: true,
      current_skin: { label: 'Dark Skin Tone', image_urls: [pic('now')], options: [{ label: 'Dark', image_url: pic('mix') }] }, skin_options: [{ id: 'dark', label: 'Dark Skin Tone', image_url: pic('choice') }],
      active_sidebar_options: [{ name: 'Home', image: pic('on') }], disabled_sidebar_options_or_prior_sidebar_boards: true, disabled_sidebar_options: [{ name: 'Alert', image: pic('off') }] });
    this.says({ '#now': [''], '#choice': [''], '#mix': [''] });
    await click('button[aria-label="Expand Sidebar and Shortcuts"]');
    this.says({ '#on': [''], '#off': [''] });
  });

  QUnit.test('connected tools on the profile page', async function(assert) {
    this.assert = assert;
    assert.expect(1);
    await this.draw(userEdit, { model: { permissions: { edit: true }, integrations: [{ name: 'Calendar', icon_url: pic('tool') }] }, app_state: {}, managing_connections: true });
    await click('button[aria-label="Expand Integrations"]');
    this.says({ '#tool': [''] });
  });
});
