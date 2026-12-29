import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { click, render, settled, triggerKeyEvent } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import EmberObject from '@ember/object';
import { setOwner } from '@ember/application';
import modal from 'frontend/utils/modal';

function page(id, next) {
  return {
    id, key: 'example/' + id, copy_id: id === 'root' ? null : 'root',
    grid: { order: [[1]] }, buttons: [{ id: 1, load_board: { id: next, key: 'example/' + next } }]
  };
}

module('Integration | Component | Board import status', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    const user = EmberObject.create({ id: 'self', global_id: '1_10', retrieved: Date.now(), feature_flags: { coughdrop_url_import: true } });
    this.state = this.owner.lookup('service:app-state');
    this.state.setProperties({ currentUser: user, sessionUser: user });
    this.status = this.owner.lookup('service:board-import-status');
    this.session = EmberObject.create({ isAuthenticated: true, user_id: '1_10' });
    this.status.set('session', this.session);
    this.job = EmberObject.create({ progress: { percent: 0.3 } });
    this.status.begin(this.job);
  });

  hooks.afterEach(function() {
    if (this.modalState) { Object.assign(modal, this.modalState); }
  });

  test('Continue in background keeps reporting through completion and only opens on request', async function(assert) {
    this.owner.lookup('service:modal').settingsFor['importing-boards'] = this.job;
    await render(hbs`<ImportingBoards /><BoardImportStatus />`);
    assert.dom('[data-import-status]').doesNotExist();
    await click('.md-modal-btn--secondary');
    assert.dom('[data-import-status]').includesText('Finishing your board set');
    assert.dom('[data-import-status] [role="status"]').hasAttribute('aria-live', 'polite');
    assert.dom('[data-open-import]').doesNotExist();
    const root = page('root', 'one');
    root.media_fallback_buttons = 1;
    assert.true(this.status.finish(this.job, [root, page('one', 'two'), page('two', 'root')], 2));
    await settled();
    assert.dom('[data-import-status]').includesText('ready to use').includesText('3 boards connected');
    assert.dom('[data-import-status]').includesText('protected boards (2)').includesText('Check 1 button');
    assert.dom('[data-open-import]').isVisible();
    await click('[data-dismiss-import]');
    assert.dom('[data-import-status]').doesNotExist();
  });

  test('off-grid links, wrong groups and duplicate IDs cannot report a complete set', async function(assert) {
    await render(hbs`<BoardImportStatus />`);
    const root = page('root', 'one');
    root.buttons.push({ id: 2, load_board: { id: 'two' } });
    for (const boards of [
      [root, page('one', 'root'), page('two', 'root')],
      [root, { ...page('one', 'root'), copy_id: 'other' }],
      [root, page('one', 'root'), page('one', 'root')]
    ]) {
      const job = EmberObject.create();
      this.status.begin(job);
      job.set('import_dismissed_to_background', true);
      this.status.finish(job, boards);
      await settled();
      assert.dom('[data-import-status]').includesText('Check your board set').doesNotIncludeText('ready to use');
      await click('[data-dismiss-import]');
    }
  });

  test('keeps speech clear, queues results and drops stale account callbacks', async function(assert) {
    this.job.set('import_dismissed_to_background', true);
    // Rendering tests have no application route to set up Speak Mode notices.
    this.modalState = { route: modal.route, settings_for: modal.settings_for, controller_for: modal.controller_for };
    const route = {};
    setOwner(route, this.owner);
    modal.setup(route);
    this.state.set('speak_mode', true);
    await render(hbs`<BoardImportStatus />`);
    this.status.finish(this.job, [page('root', 'root')]);
    assert.dom('[data-import-status]').doesNotExist();
    this.state.set('speak_mode', false);
    await settled();
    assert.dom('[data-import-status]').includesText('Your board is ready to use');
    const next = EmberObject.create();
    this.status.begin(next);
    next.set('import_dismissed_to_background', true);
    await settled();
    assert.dom('[data-import-status]').includesText('Finishing your board set');
    this.status.finish(next, { error: { protected: true } });
    await settled();
    assert.dom('[data-import-status]').includesText('Protected Materials').doesNotIncludeText('ready to use');
    await click('[data-dismiss-import]');
    assert.dom('[data-import-status]').includesText('Your board is ready to use');
    const late = EmberObject.create();
    this.status.begin(late);
    this.session.set('user_id', '1_20');
    await settled();
    assert.true(this.status.finish(late, [page('root', 'root')]));
    this.session.set('user_id', '1_10');
    await settled();
    assert.dom('[data-import-status]').doesNotExist();
  });

  test('a second correct path does not mask a mismatched button', async function(assert) {
    const root = page('root', 'one');
    root.grid.order[0].push(2);
    root.buttons.push({ id: 2, load_board: { id: 'one', key: 'example/stale' } });
    this.job.set('import_dismissed_to_background', true);
    this.status.finish(this.job, [root, page('one', 'root')]);
    await render(hbs`<BoardImportStatus />`);
    assert.dom('[data-import-status]').includesText('Check your board set').doesNotIncludeText('ready to use');
  });

  test('unresolved buttons require a check even if every imported page is reachable', async function(assert) {
    const root = page('root', 'one');
    root.grid.order[0].push(2);
    root.buttons.push({ id: 2, load_board: { id: 'missing', key: 'example/missing' } });
    this.job.set('import_dismissed_to_background', true);
    this.status.finish(this.job, [root, page('one', 'root')]);
    await render(hbs`<BoardImportStatus />`);
    assert.dom('[data-import-status]').includesText('Check your board set').doesNotIncludeText('ready to use');
  });

  test('retains the shortcut until opening the imported root succeeds', async function(assert) {
    assert.expect(4);
    this.job.set('import_dismissed_to_background', true);
    this.status.finish(this.job, [page('root', 'one'), page('one', 'root')]);
    const router = this.owner.lookup('service:router');
    const transition = router.transitionTo;
    const calls = [];
    try {
      router.transitionTo = (...args) => {
        calls.push(args.slice(1));
        return calls.length === 1 ? Promise.reject(new Error('Test navigation failed')) : Promise.resolve();
      };
      await render(hbs`<BoardImportStatus />`);
      assert.strictEqual(calls.length, 0);
      await click('[data-open-import]');
      assert.dom('[data-open-import]').isVisible();
      await click('[data-open-import]');
      assert.deepEqual(calls, [['example', 'root'], ['example', 'root']]);
      assert.dom('[data-import-status]').doesNotExist();
    } finally {
      router.transitionTo = transition;
    }
  });

  test('modeling hides a pending result until returning to the signed-in account', async function(assert) {
    this.job.set('import_dismissed_to_background', true);
    await render(hbs`<BoardImportStatus />`);
    assert.dom('[data-import-status]').includesText('Finishing your board set');
    this.state.set('currentUser', EmberObject.create({ id: '1_30', feature_flags: {} }));
    await settled();
    assert.dom('[data-import-status]').doesNotExist();
    assert.true(this.status.finish(this.job, [page('root', 'root')]));
    this.state.set('currentUser', this.state.get('sessionUser'));
    await settled();
    assert.dom('[data-import-status]').includesText('Your board is ready to use');
  });

  test('a flag refresh leaves the foreground completion handler in charge', function(assert) {
    const dialog = this.owner.lookup('service:modal');
    dialog.setProperties({ currentTemplate: 'importing-boards', currentOptions: this.job });
    this.state.get('currentUser').set('feature_flags', {});
    assert.false(this.status.finish(this.job, [page('root', 'root')]), 'let the caller finish its own dialog');
    assert.strictEqual(this.status.get('jobs.length'), 0);
    const next = EmberObject.create();
    this.status.begin(next);
    assert.notOk(next.trackingImport, 'later imports respect the refreshed flag');
    dialog.setProperties({ currentTemplate: null, currentOptions: null });
  });

  test('a suppressed completion closes only its own import window', async function(assert) {
    const dialog = this.owner.lookup('service:modal');
    const late = EmberObject.create();
    this.status.begin(late);
    dialog.setProperties({ currentTemplate: 'importing-boards', currentOptions: this.job });
    this.session.set('user_id', '1_20');
    assert.true(this.status.finish(late, null));
    assert.strictEqual(dialog.get('currentOptions'), this.job, 'a different import stays open');
    assert.true(this.status.finish(this.job, null));
    await settled(); // Modal.close also schedules highlight cleanup.
    assert.strictEqual(dialog.get('currentTemplate'), null);
    assert.notOk(this.status.get('current'));
  });

  test('preserves foreground handling and the flag-off path', function(assert) {
    assert.false(this.status.finish(this.job, [page('root', 'root')]));
    this.state.set('currentUser', { global_id: '1_10', feature_flags: {} });
    const job = EmberObject.create();
    this.status.begin(job);
    job.set('import_dismissed_to_background', true);
    assert.false(this.status.finish(job, [page('root', 'root')]));
  });

  for (const [name, leave] of [
    ['Close', () => click('.md-modal-footer a.btn')],
    ['the X', () => click('.la-modal-close')],
    ['Escape', () => triggerKeyEvent('.la-modal-close', 'keydown', 'Escape')],
    ['going to another page', test => test.owner.lookup('service:modal').close()] // what app-state does on a route change
  ]) {
    test(name + ' leaves the import running in the background, even while uploading', async function(assert) {
      const dialog = this.owner.lookup('service:modal');
      await render(hbs`{{#if this.dialog.currentTemplate}}<ImportingBoards />{{/if}}<BoardImportStatus />`);
      this.set('dialog', dialog);
      // Open it as the app does. Escape closes through utils/modal, which finds the service by its route.
      const { route, settings_for, controller_for, last_promise } = modal;
      this.modalState = { route, settings_for, controller_for, last_promise };
      const appRoute = {};
      setOwner(appRoute, this.owner);
      modal.setup(appRoute);
      modal.open('importing-boards', this.job).catch(() => {}); // Escape rejects it
      await settled();
      this.job.set('progress', null); // "Continue in background" is not offered yet
      await settled();
      assert.dom('.la-modal-close').exists();
      assert.dom('.md-modal-btn--secondary').doesNotExist();
      await leave(this);
      await settled();
      assert.dom('[data-import-status]').includesText('Finishing your board set');
      assert.true(this.status.finish(this.job, [page('root', 'root')]), 'the caller must not open the board');
      await settled();
      assert.dom('[data-import-status]').includesText('Your board is ready to use');
    });
  }

  test('an import that finishes with its dialog open still opens its board', async function(assert) {
    const dialog = this.owner.lookup('service:modal');
    dialog.setProperties({ currentTemplate: 'importing-boards', currentOptions: this.job });
    await settled();
    this.job.set('status', { finished: true });
    assert.false(this.status.finish(this.job, [page('root', 'root')]));
    dialog.close();
    await settled();
    assert.notOk(this.job.import_dismissed_to_background);
  });

  test('a pending import can be hidden, and its result still arrives', async function(assert) {
    this.job.set('import_dismissed_to_background', true);
    await render(hbs`<BoardImportStatus />`);
    await click('[data-hide-import]');
    assert.dom('[data-import-status]').doesNotExist();
    assert.true(this.status.finish(this.job, [page('root', 'root')]));
    await settled();
    assert.dom('[data-import-status]').includesText('Your board is ready to use');
    assert.strictEqual(this.status.get('completed'), 1, 'My Boards is told');
  });

  test('a link to a board that was already saved is not a problem', async function(assert) {
    const root = page('root', 'saved');
    root.outside_links = ['saved'];
    this.job.set('import_dismissed_to_background', true);
    this.status.finish(this.job, [root]);
    await render(hbs`<BoardImportStatus />`);
    assert.dom('[data-import-status]').includesText('Your board is ready to use');
  });

  test('a single board that lost a link is not called a set', async function(assert) {
    const root = page('root', 'root');
    root.dropped_links = 1;
    this.job.set('import_dismissed_to_background', true);
    this.status.finish(this.job, [root]);
    await render(hbs`<BoardImportStatus />`);
    assert.dom('[data-import-status]').includesText('Check your board').includesText('1 button').doesNotIncludeText('board set');
  });

  test('folder buttons that lost their board are counted, not called ready', async function(assert) {
    const root = page('root', 'one');
    root.dropped_links = 2;
    this.job.set('import_dismissed_to_background', true);
    this.status.finish(this.job, [root, page('one', 'root')]);
    await render(hbs`<BoardImportStatus />`);
    assert.dom('[data-import-status]').includesText('Check your board set').includesText('2 buttons')
      .doesNotIncludeText('ready to use').doesNotIncludeText('could not verify').doesNotIncludeText('2 of 2');
  });

  test('losing contact with the server is not reported as a failed import', async function(assert) {
    this.job.setProperties({ import_dismissed_to_background: true, progress: { status: 'errored', sub_status: 'server_unresponsive' } });
    this.status.finish(this.job, null);
    await render(hbs`<BoardImportStatus />`);
    assert.dom('[data-import-status]').includesText('We lost the connection').doesNotIncludeText('failed');
  });
});
