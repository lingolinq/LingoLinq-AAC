import QUnit from 'qunit';
import Component, { getComponentTemplate } from '@ember/component';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, focus, triggerKeyEvent } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import download from 'frontend/templates/download';
import features from 'frontend/templates/features';
import goal from 'frontend/templates/goals/goal';
import profile from 'frontend/templates/profile';
import userEdit from 'frontend/templates/user/edit';
import userFocus from 'frontend/templates/user/focus';
import userPreferences from 'frontend/templates/user/preferences';
import utterance from 'frontend/templates/utterance';

/* EVERYTHING A MOUSE CAN PRESS, THE KEYBOARD CAN TOO (2026-12-30). Each control below was a plain box or picture with
 * a click handler, so Tab went past it. The real templates are drawn with only the data that shows the control; the
 * app-wide keyboard-activation initializer turns Enter and Space on a focused control into a click. */
const HANDLERS = ['languageAction', 'supportAction', 'onLinkedBoardKeydown', 'onNothing', 'onSavePreferences', 'onSaveProfile'];

QUnit.module('Integration | mouse-only controls work from the keyboard', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function(assert) {
    this.owner.register('component:modal-dialog', Component.extend({ tagName: '', layout: hbs`<div>{{yield}}</div>` }));
    const actions = [];
    /* Draws one real template with plain data in place of its component or controller, and notes the actions it sends. */
    this.draw = async function(template, data) {
      const layout = typeof template === 'string' ? getComponentTemplate(this.owner.factoryFor('component:' + template).class) : template;
      const handlers = {};
      HANDLERS.forEach(function(name) { handlers[name] = function() {}; });
      const note = function() {
        const bound = Array.from(arguments);
        return function() { actions.push(bound); };
      };
      this.set('drawn', Component.extend({ layout: layout, ctrlAction: note, ctrlActionEventValue: note }, handlers, data));
      await render(hbs`{{component this.drawn}}`);
    };
    /* Focus the control, press Enter, then Space: each has to send the control's action once. */
    this.check_keys = async function(selector, expected) {
      const control = this.element.querySelector(selector);
      assert.ok(control, 'the control is drawn: ' + selector);
      await focus(control);
      assert.strictEqual(document.activeElement, control, 'it takes the focus');
      assert.strictEqual(control.tabIndex, 0, 'Tab stops on it');
      actions.length = 0;
      await triggerKeyEvent(control, 'keydown', 'Enter');
      assert.deepEqual(actions, [expected], 'Enter');
      actions.length = 0;
      await triggerKeyEvent(control, 'keydown', ' ');
      assert.deepEqual(actions, [expected], 'Space');
    };
  });

  QUnit.test('settings for a sidebar shortcut', async function(assert) {
    const option = { name: 'Home' };
    await this.draw(userPreferences, { model: { permissions: { edit: true } }, app_state: { feature_flags: {} }, pending_preferences: { device: {} }, editing_sidebar: true, active_sidebar_options: [option] });
    await click('button[aria-label="Expand Sidebar and Shortcuts"]');
    await this.check_keys('.list-group-item [role="button"]', ['sidebar_button_settings', option]);
    assert.dom('.list-group-item [role="button"]').hasText('Home');
  });

  QUnit.test('hearing a shared message again, for someone who may reply', async function(assert) {
    const model = { sentence: 'I want juice', button_list: [{ label: 'juice', image: 'data:,' }], permissions: { reply: true } };
    await this.draw(utterance, { model: model, app_state: {} });
    await this.check_keys('#utterance', ['vocalize']);
    assert.dom('#utterance').hasAttribute('aria-label', 'Speak This Sentence');
    await this.draw(utterance, { model: Object.assign({}, model, { permissions: {} }), app_state: {}, speakable: true });
    assert.dom('#utterance').doesNotHaveAttribute('role', 'the public page has a Speak This Sentence button already');
  });

  QUnit.test('picking a tool to add', async function(assert) {
    const tool = { name: 'IFTTT', icon_url: 'data:,', description: 'Connects things' };
    await this.draw('add-tool', { model: { user: {} }, tools: [tool] });
    assert.dom('.well [role="button"] img').hasAttribute('alt', '', 'the name beside the icon says it');
    await this.check_keys('.well [role="button"]', ['select_tool', tool]);
    assert.dom('.well [role="button"]').hasText('IFTTT');
  });

  QUnit.test('sending a reaction', async function(assert) {
    const reaction = { text: 'laugh', url: 'data:,' };
    await this.draw('remote-model', { model: { user: { user_name: 'sam' } }, paired_with_current_user: true, reactions: [reaction], app_state: {} });
    await this.check_keys('.reactions img', ['send_reaction', reaction]);
    assert.dom('.reactions img').hasAttribute('role', 'button');
  });

  QUnit.test('details of an installed or connected tool', async function(assert) {
    const tool = { name: 'IFTTT', icon_url: 'data:,' };
    await this.draw(userEdit, { model: { permissions: { edit: true }, integrations: [tool] }, app_state: {}, tools: [tool], managing_connections: true });
    await this.check_keys('[role="button"]:has(> img[title="IFTTT"])', ['integration_details', tool]);
    await click('button[aria-label="Expand Integrations"]');
    await this.check_keys('.md-edit-profile__conn-item-info', ['integration_details', tool]);
  });

  QUnit.test('a ready-made goal', async function(assert) {
    const ready_made = { high_level_summary: 'Two words' };
    await this.draw('new-goal', { model: {}, browse_goals: true, goals: [ready_made] });
    await this.check_keys('.well.goal', ['select_goal', ready_made]);
    assert.dom('.well.goal').hasAttribute('role', 'button');
  });

  QUnit.test('an answer in a communicator profile', async function(assert) {
    const never = { id: 'never', label: 'Never' };
    const often = { id: 'often', label: 'Often', selected: true };
    const question = { label: 'Uses two words', answers: [never, often], answer_type: {} };
    await this.draw(profile, { profile: { questions_layout: [question], template: {} }, user: {}, model: {}, app_state: {} });
    await this.check_keys('.answer', ['select', question, never]);
    assert.deepEqual(Array.from(this.element.querySelectorAll('.answer')).map((el) => el.getAttribute('aria-pressed')), ['false', 'true'], 'and it says which one is picked');
    assert.dom('.answer_holder').hasAttribute('role', 'group');
    assert.dom('.answer_holder').hasAttribute('aria-label', 'Uses two words');
  });

  QUnit.test('renaming a device', async function(assert) {
    await this.draw('device-settings', { model: { devices: [{ id: '1_1', name: 'Sam\'s iPad' }] } });
    await this.check_keys('.la-devices-item__name', ['rename_device', '1_1']);
    assert.dom('.la-devices-item__name').hasAttribute('aria-label', 'Rename, Sam\'s iPad');
  });

  QUnit.test('a suggested icon, in board details and in the icon picker', async function(assert) {
    await this.draw('edit-board-details', { model: {}, appState: { feature_flags: {} }, iconUrls: [{ url: 'data:,', alt: 'house' }] });
    await this.check_keys('.la-edit-board-icon-option', ['pickImageUrl', 'data:,']);
    await this.draw('icon-select', { iconUrls: [{ url: 'data:,a', alt: 'house' }], included_icon_urls: ['data:,b'] });
    await this.check_keys('.icon_urls img:first-child', ['pick', 'data:,a']);
    await this.check_keys('.icon_urls img:last-child', ['pick', 'data:,b']);
    assert.dom('.icon_urls img[role="button"]').exists({ count: 2 });
  });

  QUnit.test('an extra focus word', async function(assert) {
    const word = { label: 'juice' };
    await this.draw(userFocus, { focus: { analysis: { found: [word] } }, analysis_extras: [word], app_state: {} });
    await this.check_keys('.analysis_extra', ['toggle', word]);
  });

  QUnit.test('a badge on a goal page', async function(assert) {
    const badge = { level: 2, image_url: 'data:,' };
    await this.draw(goal, { model: { template_or_unit: true, badges: [badge], permissions: {} }, mapped_badges: [badge] });
    await this.check_keys('.goal_badge [role="button"]', ['badge_popup', badge]);
    assert.dom('.goal_badge [role="button"]').hasAttribute('aria-label', 'Badge details, level 2');
    assert.dom('.goal_badge img').hasAttribute('alt', '');
  });

  QUnit.test('the Features and Download pages can take the focus, and Space still scrolls them', async function(assert) {
    assert.expect(6);
    for (const [template, selector, name] of [[features, '.la-wrapper--features', 'Why LingoLinq'], [download, '.md-download', 'Download LingoLinq']]) {
      await this.draw(template, { app_state: { domain_settings: {} } });
      const page = this.element.querySelector(selector);
      assert.strictEqual(page.tabIndex, 0, name + ': Tab stops on the page');
      assert.dom(page).hasAttribute('aria-label', name);
      page.focus();
      const space = new KeyboardEvent('keydown', { key: ' ', code: 'Space', keyCode: 32, bubbles: true, cancelable: true });
      page.dispatchEvent(space);
      assert.false(space.defaultPrevented, name + ': the browser gets the key');
    }
  });
});
