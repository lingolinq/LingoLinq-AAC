import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled, click, fillIn, triggerEvent, triggerKeyEvent } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { setOwner } from '@ember/application';
import RSVP from 'rsvp';
import * as QUnit from 'qunit';
import RESTAdapter from '@ember-data/adapter/rest';
import modalUtil from 'frontend/utils/modal';
import { persistenceTarget } from 'frontend/tests/helpers/service-stub';

/* Edit and Delete on User Recordings (controllers/user/recordings.js) opened `edit-sound` and `confirm-delete-sound`,
 * which nothing drew, while the app counted a dialog as open. These run the real container, dialogs and records; only
 * the adapter's answer is replaced. */
QUnit.module('Integration | edit and delete a recording', function(hooks) {
  setupRenderingTest(hooks);

  let requests, was_online, was_route, outcomes;

  const reset_modal = function(owner) {
    modalUtil.last_template = null;
    modalUtil._component_based_template = null;
    modalUtil.last_promise = null;
    modalUtil.last_any_template = null;
    owner.lookup('service:modal').set('currentTemplate', null);
  };

  hooks.beforeEach(function() {
    reset_modal(this.owner);
    requests = [];
    outcomes = [];
    const request = function(kind) {
      return function(store, type, snapshot) {
        const deferred = RSVP.defer();
        requests.push({ kind: kind, attributes: snapshot.attributes(), deferred: deferred });
        return deferred.promise;
      };
    };
    this.owner.register('adapter:sound', RESTAdapter.extend({ updateRecord: request('update'), deleteRecord: request('delete') }));
    was_route = modalUtil.route;
    const route = {}; // app-state gives utils/modal a route at boot; it finds the modal service through the route's owner
    setOwner(route, this.owner);
    modalUtil.route = route;
    was_online = persistenceTarget().get('online');
    persistenceTarget().set('online', true);
    this.sound = this.owner.lookup('service:store').push({ data: { id: '1_950', type: 'sound', attributes: {
      name: 'Good morning', transcription: 'good morning', url: 'data:audio/wav;base64,', created: '2020-01-01T00:00:00Z'
    } } });
    this.show = async function(name) {
      await render(hbs`<ModalContainer />`);
      modalUtil.open(name, { sound: this.sound }).then((res) => outcomes.push(res), (err) => outcomes.push({ rejected: err }));
      await settled();
    };
  });

  hooks.afterEach(function() {
    persistenceTarget().set('online', was_online);
    modalUtil.route = was_route;
    reset_modal(this.owner);
  });

  // What a failed request looks like here (utils/extras.js), not Ember Data's own error objects.
  const failure = (status) => ({ fakeXHR: { status: status }, message: 'error', result: 'failed' });

  const answer = async function(how, value) {
    requests[requests.length - 1].deferred[how](value);
    await settled();
  };

  const DIALOGS = {
    'edit-sound': { kind: 'update', title: 'Edit Recording Details', go: 'button[type="submit"]' },
    'confirm-delete-sound': { kind: 'delete', title: 'Remove this Sound', go: '.md-modal-btn--danger' }
  };

  Object.keys(DIALOGS).forEach(function(name) {
    const dialog = DIALOGS[name];

    QUnit.test(name + ' is drawn, and Cancel and X close it', async function(assert) {
      for (const closer of ['.md-modal-btn--cancel', '.la-modal-close']) {
        await this.show(name);
        assert.dom('.md-modal-title').hasText(dialog.title);
        await click(closer);
        assert.dom('.modal').doesNotExist();
        assert.notOk(modalUtil.is_open(), 'no dialog is counted as open');
      }
      assert.strictEqual(requests.length, 0, 'nothing was sent');
    });

    QUnit.test(name + ' cannot be closed while it is working', async function(assert) {
      await this.show(name);
      await click(dialog.go);
      assert.strictEqual(requests.length, 1);
      assert.dom(dialog.go).isDisabled();
      await triggerKeyEvent('.modal-content', 'keydown', 'Escape');
      await triggerEvent('.modal', 'mousedown');
      await triggerEvent('.modal', 'mouseup', { clientX: 2, clientY: 2 });
      await triggerEvent('.la-modal-close', 'click');
      assert.dom('.md-modal-title').hasText(dialog.title, 'Escape, the backdrop and X leave it open');
      await answer('resolve', null);
      assert.dom('.modal').doesNotExist();
    });

    QUnit.test(name + ' sends one request when it is activated twice', async function(assert) {
      await this.show(name);
      const go = document.querySelector(dialog.go);
      go.click();
      go.click();
      await settled();
      assert.strictEqual(requests.length, 1);
      await answer('resolve', null);
    });

    QUnit.test(name + ' shows a failure and can be tried again', async function(assert) {
      await this.show(name);
      await click(dialog.go);
      await answer('reject', failure(500));
      assert.dom('[role="alert"]').includesText('There was an');
      assert.notOk(this.sound.get('isDeleted'), 'the recording is not left marked as deleted');
      assert.notOk(this.sound.get('hasDirtyAttributes'), 'nothing unsaved is left on it');
      await click(dialog.go);
      assert.strictEqual(requests.length, 2);
      assert.dom('[role="alert"]').doesNotExist();
      await answer('resolve', null);
      assert.dom('.modal').doesNotExist();
    });

    QUnit.test(name + ' undoes a failure that arrives after it is gone, and leaves the next dialog open', async function(assert) {
      await this.show(name);
      if (name === 'edit-sound') { await fillIn('#edit-sound-name', 'Changed'); }
      await click(dialog.go);
      modalUtil.close(); // what leaving the page does (services/app-state.js)
      await settled();
      await this.show('confirm-delete-logs');
      await answer('reject', failure(500));
      assert.notOk(this.sound.get('isDeleted'));
      assert.strictEqual(this.sound.get('name'), 'Good morning');
      assert.ok(modalUtil.is_open('confirm-delete-logs'), 'the other dialog is still open');
    });

    QUnit.test(name + ' that succeeds after it is gone leaves the next dialog open', async function(assert) {
      await this.show(name);
      await click(dialog.go);
      modalUtil.close();
      await settled();
      await this.show('confirm-delete-logs');
      await answer('resolve', null);
      assert.ok(modalUtil.is_open('confirm-delete-logs'));
    });

    QUnit.test(name + ' says it needs a connection and sends nothing offline', async function(assert) {
      persistenceTarget().set('online', false);
      await this.show(name);
      await click(dialog.go);
      assert.dom('[role="alert"]').includesText('Internet connection');
      assert.strictEqual(requests.length, 0);
      assert.notOk(this.sound.get('isDeleted'));
      persistenceTarget().set('online', true);
      await click(dialog.go);
      assert.strictEqual(requests.length, 1, 'works once the connection is back');
      await answer('resolve', null);
    });
  });

  QUnit.test('typing changes the recording only when it is saved', async function(assert) {
    await this.show('edit-sound');
    assert.dom('#edit-sound-name').hasValue('Good morning');
    assert.dom('#edit-sound-transcription').hasValue('good morning');
    await fillIn('#edit-sound-name', 'Morning');
    await fillIn('#edit-sound-transcription', 'morning all');
    assert.strictEqual(this.sound.get('name'), 'Good morning', 'the list behind the dialog keeps the saved name');
    await click('.md-modal-btn--cancel');
    assert.strictEqual(this.sound.get('transcription'), 'good morning');

    await this.show('edit-sound');
    assert.dom('#edit-sound-name').hasValue('Good morning', 'the abandoned text is not offered again');
    await fillIn('#edit-sound-name', 'Morning');
    await fillIn('#edit-sound-transcription', 'morning all');
    await click('button[type="submit"]');
    assert.strictEqual(requests[0].attributes.name, 'Morning');
    assert.strictEqual(requests[0].attributes.transcription, 'morning all');
    await answer('resolve', null);
    assert.strictEqual(this.sound.get('name'), 'Morning');
    assert.deepEqual(outcomes[outcomes.length - 1], { updated: true });
  });

  QUnit.test('a failed save keeps the typed text in the dialog', async function(assert) {
    await this.show('edit-sound');
    await fillIn('#edit-sound-name', 'Morning');
    await click('button[type="submit"]');
    await answer('reject', failure(500));
    assert.dom('#edit-sound-name').hasValue('Morning');
    assert.strictEqual(this.sound.get('name'), 'Good morning', 'the list shows what is saved');
    await click('.md-modal-btn--cancel');
  });

  QUnit.test('each field in the edit dialog has its own label', async function(assert) {
    await this.show('edit-sound');
    const labelled = Array.from(document.querySelectorAll('.modal label')).map((el) => [el.textContent.trim(), document.getElementById(el.getAttribute('for')).tagName]);
    assert.deepEqual(labelled, [['Name', 'INPUT'], ['Transcription', 'INPUT']]);
    assert.dom('.modal audio').hasAttribute('aria-label', 'Sound');
  });

  QUnit.test('deleting reports the deletion, also when the server says it is already gone', async function(assert) {
    await this.show('confirm-delete-sound');
    assert.dom('.modal').includesText('Good morning');
    assert.dom('.modal').includesText('will no longer work.');
    await click('.md-modal-btn--danger');
    await answer('reject', failure(404));
    assert.dom('.modal').doesNotExist();
    assert.deepEqual(outcomes, [{ deleted: true }]);
  });
});
