import QUnit from 'qunit';
import Component from '@ember/component';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import { standInGlobals } from 'frontend/tests/helpers/stand-in-globals';
import modal from 'frontend/utils/modal';
import { primePersistenceService, stubOnPersistence } from 'frontend/tests/helpers/persistence-stub';
import organization from 'frontend/templates/organization';
import room from 'frontend/templates/organization/room';
import rooms from 'frontend/templates/organization/rooms';

/* THE BUTTONS IN A ROOM'S PEOPLE TABLES (2026-12-31). The two Rooms pages gave the table the NAMES of their actions as
 * text, so Remove User, the profile and status buttons and the reload after a note threw "is not a function". The fault
 * was in the page templates, so the real templates are drawn here with the real controllers. A test that hands the
 * table a function of its own passes on the broken pages. */
QUnit.module('Integration | the buttons on the Rooms pages', function(hooks) {
  setupRenderingTest(hooks);
  standInGlobals(hooks, {
    store: () => ({ findRecord: (type, id) => RSVP.resolve({ id: id, user_name: 'sam' }) })
  });

  hooks.beforeEach(function() {
    const store = this.owner.lookup('service:store');
    const people = {
      supervisors: [{ id: '1_2', user_name: 'slp_ana', profile_state: 'due' }],
      communicators: [{ id: '1_3', user_name: 'sam', org_status: { state: 'no-boards' } }]
    };
    this.org = EmberObject.create({ id: '1_1', premium: true, permissions: { view: true, edit: true } });
    this.unit = store.push({ data: { id: '1_10', type: 'unit', attributes: Object.assign({
      name: 'Blue Room', permissions: { view: true, edit: true, delete: true },
      org_profile: true, org_supervisor_profile: true, org_communicator_profile: true
    }, people) } });

    /* The charts load a script from the network. */
    ['stats/recent-sessions', 'stats/sessions-per-week', 'stats/recent-goals'].forEach((name) => {
      this.owner.register('component:' + name, Component.extend({ layout: hbs`` }));
    });

    /* What each save of the room sends as its add or removal. */
    this.sent = [];
    this.save_fails = false;
    stub(store.adapterFor('unit'), 'updateRecord', (s, type, snapshot) => {
      this.sent.push(snapshot.attr('management_action'));
      return this.save_fails ? RSVP.reject(new Error('refused')) : RSVP.resolve({ unit: Object.assign({ id: '1_10', name: snapshot.attr('name') }, people) });
    });

    /* Each dialog that opens, and how the person leaves it. */
    this.opened = [];
    this.answer = undefined;
    stub(modal, 'open', (template, options) => { this.opened.push([template, options]); return RSVP.resolve(this.answer); });
    this.errors = 0;
    stub(modal, 'error', () => { this.errors++; });
    primePersistenceService(this.owner);
    /* Only the reading is faked: really going offline starts the app's reconnect timers. */
    this.online = true;
    const service = this.owner.lookup('service:persistence');
    const real_get = service.get;
    stubOnPersistence('get', (key) => key === 'online' ? this.online : real_get.call(service, key));

    this.draw = async function(page) {
      const controller = this.owner.lookup('controller:organization/' + page);
      this.reloads = 0;
      const data = { ctrlAction: controller.ctrlAction, ctrlActionNoBubble: controller.ctrlActionNoBubble };
      if (page === 'rooms') {
        controller.set('model', this.org);
        controller.set('units', [this.unit]);
        this.unit.set('expanded', true);
        stub(controller, 'refresh_units', () => { this.reloads++; });
        Object.assign(data, { layout: rooms, model: this.org, canEditOrg: true, units: [this.unit], filteredUnits: [this.unit] });
      } else {
        controller.set('model', this.unit);
        controller.set('organization', this.org);
        stub(this.unit, 'load_data', () => { this.reloads++; });
        Object.assign(data, { layout: room, model: this.unit, organization: this.org, app_state: {} });
      }
      this.set('drawn', Component.extend(data));
      await render(hbs`{{component this.drawn}}`);
      this.controller = controller;
    };
    /* A person's row, in the table that has a control for them. */
    this.row = function(user_name) {
      return Array.from(this.element.querySelectorAll('tr')).find((tr) => tr.textContent.includes(user_name) && tr.querySelector('.glyphicon-remove'));
    };
    this.remove = async function(user_name) { await click(this.row(user_name).querySelector('a:has(.glyphicon-remove)')); };
  });

  hooks.afterEach(function() {
    restoreStubs();
    /* Bootstrap puts a tooltip under <body> for the button that was clicked, and leaves it there when the table goes. */
    document.querySelectorAll('body > .tooltip').forEach((el) => el.remove());
  });

  for (const page of ['rooms', 'room']) {
    QUnit.test(page + ': Remove User asks about that person and that room, then removes them', async function(assert) {
      this.answer = { confirmed: true };
      await this.draw(page);
      await this.remove('slp_ana');
      await this.remove('sam');
      assert.deepEqual(this.opened.map(([template]) => template), ['modals/confirm-org-action', 'modals/confirm-org-action']);
      assert.deepEqual(this.opened.map(([, options]) => [options.unit_member_name, options.unit_name]), [['slp_ana', 'Blue Room'], ['sam', 'Blue Room']]);
      assert.deepEqual(this.sent, ['remove_supervisor-1_2', 'remove_communicator-1_3']);
    });

    QUnit.test(page + ': Cancel removes nobody', async function(assert) {
      await this.draw(page);
      await this.remove('sam');
      assert.strictEqual(this.opened.length, 1, 'the question was asked');
      assert.deepEqual(this.sent, []);
    });

    QUnit.test(page + ': a saved note reloads the activity and a cancelled one does not', async function(assert) {
      await this.draw(page);
      const note = () => click(this.row('sam').querySelector('button:has(.glyphicon-file)'));
      await note();
      assert.strictEqual(this.opened[0][0], 'record-note');
      assert.strictEqual(this.reloads, 0, 'cancelled');
      this.answer = true;
      await note();
      assert.strictEqual(this.reloads, 1, 'saved');
    });

    QUnit.test(page + ': each Remove control names its person', async function(assert) {
      await this.draw(page);
      const names = Array.from(this.element.querySelectorAll('a:has(.glyphicon-remove)')).map((el) => el.textContent.trim());
      assert.deepEqual(names, ['Remove slp_ana', 'Remove sam']);
    });

    QUnit.test(page + ': an add or a removal is sent once, not again by the next save of the room', async function(assert) {
      this.answer = { confirmed: true };
      await this.draw(page);
      await this.remove('sam');
      this.unit.set('name', 'Green Room');
      await this.unit.save();
      this.unit.set('communicator_user_name', 'sam');
      this.controller.send.apply(this.controller, page === 'rooms' ? ['add_unit_user', this.unit, 'communicator'] : ['add_unit_user', 'communicator']);
      await settled();
      this.unit.rollbackAttributes(); // Cancel in Edit Room
      await this.unit.save();
      assert.deepEqual(this.sent.map((action) => action || null), ['remove_communicator-1_3', null, 'add_communicator-sam', null]);
    });

    QUnit.test(page + ': a refused removal is not tried again by the next save', async function(assert) {
      this.answer = { confirmed: true };
      this.save_fails = true;
      await this.draw(page);
      await this.remove('sam');
      assert.strictEqual(this.errors, 1, 'the person is told');
      this.save_fails = false;
      this.unit.set('name', 'Green Room');
      await this.unit.save();
      assert.deepEqual(this.sent.map((action) => action || null), ['remove_communicator-1_3', null]);
    });

    QUnit.test(page + ': with no connection a removal is refused out loud, not dropped', async function(assert) {
      this.answer = { confirmed: true };
      await this.draw(page);
      this.online = false;
      await this.remove('sam');
      assert.deepEqual(this.sent, [], 'the save is not left to a sync that never sends rooms');
      assert.strictEqual(this.errors, 1, 'the person is told');
      this.online = true;
      await this.unit.save();
      assert.deepEqual(this.sent.map((action) => action || null), [null], 'and it does not go out later');
    });

    QUnit.test(page + ': a note saved with no connection leaves the page as it is', async function(assert) {
      this.answer = true;
      await this.draw(page);
      this.online = false;
      await click(this.row('sam').querySelector('button:has(.glyphicon-file)'));
      assert.strictEqual(this.opened[0][0], 'record-note');
      assert.strictEqual(this.reloads, 0);
    });
  }

  QUnit.test('room: the profile and status buttons open their dialogs', async function(assert) {
    await this.draw('room');
    await click(this.row('slp_ana').querySelector('button:has(.glyphicon-lamp)'));
    await click(this.row('sam').querySelector('button:has(.glyphicon-lamp)'));
    await click(this.row('sam').querySelector('.org_state'));
    assert.deepEqual(this.opened.map(([template, options]) => [template, options.type, options.user.user_name]), [
      ['modals/profiles', 'supervisor', 'slp_ana'], ['modals/profiles', 'communicator', 'sam'], ['modals/user-status', 'communicator', 'sam']
    ]);
  });

  QUnit.test('the question says who and which room, and is read out with the dialog', async function(assert) {
    const service = this.owner.lookup('service:modal');
    stub(service, 'settingsFor', { 'modals/confirm-org-action': { action: 'remove_unit_user', unit_user_name: '1_3', unit_member_name: 'sam', unit_name: "Ana's <b>Room</b>" } });
    await render(hbs`<ConfirmOrgAction />`);
    const text = document.getElementById(this.element.querySelector('[role="dialog"]').getAttribute('aria-describedby'));
    assert.dom(text).includesText('remove the user from the room?');
    assert.dom(text).includesText('sam');
    assert.dom(text).includesText("Ana's <b>Room</b>", 'typed text, not markup');
  });

  /* What a screen reader calls a control that points at other elements for its name. */
  const name_of = (el) => el.getAttribute('aria-labelledby').split(' ').map((id) => {
    const part = document.getElementById(id);
    return part.getAttribute('aria-label') || part.textContent.trim().replace(/\s+/g, ' ');
  }).join(' ');

  QUnit.test('rooms: a card is a group with the name of its room, and so are its buttons', async function(assert) {
    await this.draw('rooms');
    const card = this.element.querySelector('[role="group"]');
    assert.strictEqual(name_of(card), 'Blue Room');
    assert.dom('h3', card).hasText('Blue Room');
    assert.deepEqual(Array.from(card.querySelectorAll('a[aria-labelledby], button[aria-labelledby]')).map(name_of),
      ['(more details) Blue Room', 'Add Users Blue Room', 'Delete Room Blue Room', 'collapse report Blue Room']);
  });

  QUnit.test('the buttons that open a part of the page say whether it is open', async function(assert) {
    await this.draw('rooms');
    const states = () => Array.from(this.element.querySelectorAll('[role="group"] [aria-expanded]')).map((el) => el.getAttribute('aria-expanded'));
    assert.deepEqual(states().slice(0, 1).concat(states().slice(-1)), ['false', 'true'], 'Add Users closed, the report open');
    this.unit.set('adding_users', true);
    this.unit.set('expanded', false);
    await settled();
    assert.deepEqual(states().slice(0, 1).concat(states().slice(-1)), ['true', 'false']);
    this.unit.set('adding_users', false);
    this.unit.set('permissions', { view: true, view_stats: true, edit: true, delete: true });
    await this.draw('room');
    const add = Array.from(this.element.querySelectorAll('button')).find((el) => el.textContent.trim() === 'Add Users');
    assert.dom(add).hasAttribute('aria-expanded', 'false');
    this.unit.set('adding_users', true);
    await settled();
    assert.dom(add).hasAttribute('aria-expanded', 'true');
  });

  QUnit.test('the Rooms list has one level-2 heading in each layout, above the level-3 room names', async function(assert) {
    assert.expect(2);
    for (const focused of [true, false]) {
      this.set('drawn', Component.extend({ layout: organization, model: this.org, roomsPageActive: true, focusedRoomsLabel: focused, ctrlAction: () => () => {}, ctrlActionNoBubble: () => () => {} }));
      await render(hbs`{{component this.drawn}}`);
      const headings = Array.from(this.element.querySelectorAll('h2')).map((el) => el.textContent.trim().split(/ -/)[0]);
      assert.deepEqual(headings, ['Rooms'], focused ? 'Focused' : 'the default layout');
    }
  });
});
