import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { click, render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import Component from '@ember/component';
import RSVP from 'rsvp';
import i18n from 'frontend/utils/i18n';
import progress_tracker from 'frontend/utils/progress_tracker';

const EXPIRY_MS = 55 * 60 * 1000;
const FAKE_BOARD_ID = 'example/fake-download-board';
const FAKE_DOWNLOAD_URL = 'https://example.test/fake-board-download.obf';

module('Integration | Component | download-board link expiry', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    this.owner.register('component:modal-dialog', Component.extend({
      tagName: '',
      layout: hbs`<div>{{yield}}</div>`
    }));

    const modal = this.owner.lookup('service:modal');
    modal.set('settingsFor', modal.get('settingsFor') || {});
    modal.settingsFor['download-board'] = {
      type: 'obf',
      has_links: true,
      id: FAKE_BOARD_ID
    };
    modal.close = function() {};

    this.persistence = this.owner.lookup('service:persistence');
    this.persistence.set('online', true);
    this.downloadCalls = [];
    this.originalAjax = this.persistence.ajax;
    const calls = this.downloadCalls;
    this.persistence.ajax = function(url) {
      calls.push(url);
      return RSVP.resolve({
        progress: { status_url: '/api/v1/progress/fake-download' }
      });
    };

    this.originalTrack = progress_tracker.track;
    this.finishedAt = new Date().toISOString();
    const finishedAt = this.finishedAt;
    progress_tracker.track = function(progress, callback) {
      callback({
        status: 'finished',
        finished_at: finishedAt,
        result: { download_url: FAKE_DOWNLOAD_URL }
      });
      return 'fake-track-id';
    };
    this.originalUntrack = progress_tracker.untrack;
    progress_tracker.untrack = function() {};

    this.expiryTimers = [];
    this.clearedTimerIds = [];
    this.originalSetTimeout = window.setTimeout;
    this.originalClearTimeout = window.clearTimeout;
    const expiryTimers = this.expiryTimers;
    const clearedTimerIds = this.clearedTimerIds;
    const originalSetTimeout = this.originalSetTimeout;
    const originalClearTimeout = this.originalClearTimeout;
    window.setTimeout = function(fn, delay) {
      if (delay > 60 * 1000 && delay <= EXPIRY_MS) {
        const id = { expiry: true, fn: fn, delay: delay };
        expiryTimers.push(id);
        return id;
      }
      return originalSetTimeout.apply(window, arguments);
    };
    window.clearTimeout = function(id) {
      if (id && id.expiry) {
        clearedTimerIds.push(id);
        id.cleared = true;
        return;
      }
      return originalClearTimeout.apply(window, arguments);
    };
  });

  hooks.afterEach(async function() {
    window.setTimeout = this.originalSetTimeout;
    window.clearTimeout = this.originalClearTimeout;
    this.persistence.ajax = this.originalAjax;
    progress_tracker.track = this.originalTrack;
    progress_tracker.untrack = this.originalUntrack;
    await render(hbs``);
  });

  async function finishDownload(choiceLabel) {
    await render(hbs`<DownloadBoard />`);
    await click(`button[title="${choiceLabel}"]`);
  }

  function fireExpiryTimers(expiryTimers) {
    expiryTimers.forEach(function(timer) {
      if (!timer.cleared && typeof timer.fn === 'function') {
        timer.fn();
      }
    });
  }

  test('after the timer fires, the link is replaced by the expired message and a button', async function(assert) {
    await finishDownload(i18n.t('download_just_this_board_tooltip', 'Download only this board as a single file, without linked sub-boards'));

    assert.dom('a.md-modal-link').exists('the ready link is shown when the file is ready');
    assert.dom('a.md-modal-link').hasAttribute('href', FAKE_DOWNLOAD_URL);
    assert.strictEqual(this.expiryTimers.length, 1, 'a 55-minute expiry timer is scheduled when the file is ready');

    fireExpiryTimers(this.expiryTimers);
    await settled();

    assert.dom('a.md-modal-link').doesNotExist('the expired link is removed');
    assert.dom().includesText(i18n.t('download_link_expired', 'This link has expired'));
    const restart = Array.from(this.element.querySelectorAll('button')).find(function(button) {
      return button.textContent.indexOf(i18n.t('start_download_again', 'Start download again')) !== -1;
    });
    assert.ok(restart, 'a button starts the download again');
    assert.dom(restart).includesText(i18n.t('start_download_again', 'Start download again'));
  });

  test('the button restarts the download with the same choice', async function(assert) {
    await finishDownload(i18n.t('download_all_boards_tooltip', 'Download this board and all linked sub-boards as a single archive'));

    assert.strictEqual(this.downloadCalls.length, 1, 'the first download was requested');
    assert.notStrictEqual(this.downloadCalls[0].indexOf('include=all'), -1, 'the first request asked for all linked boards');
    assert.notStrictEqual(this.downloadCalls[0].indexOf('type=obz'), -1, 'all linked boards uses the obz archive');

    fireExpiryTimers(this.expiryTimers);
    await settled();

    const restart = Array.from(this.element.querySelectorAll('button')).find(function(button) {
      return button.textContent.indexOf(i18n.t('start_download_again', 'Start download again')) !== -1;
    });
    assert.ok(restart, 'the restart button is shown after the link expires');
    await click(restart);

    assert.strictEqual(this.downloadCalls.length, 2, 'the restart starts the download again');
    assert.notStrictEqual(this.downloadCalls[1].indexOf('include=all'), -1, 'the restart uses the same all-linked-boards choice');
    assert.notStrictEqual(this.downloadCalls[1].indexOf('type=obz'), -1, 'the restart keeps the same archive type');
  });

  test('restarting a this-board download keeps include=this', async function(assert) {
    await finishDownload(i18n.t('download_just_this_board_tooltip', 'Download only this board as a single file, without linked sub-boards'));

    assert.notStrictEqual(this.downloadCalls[0].indexOf('include=this'), -1, 'the first request asked for this board only');
    assert.notStrictEqual(this.downloadCalls[0].indexOf('type=obf'), -1, 'this board only uses the obf file');

    fireExpiryTimers(this.expiryTimers);
    await settled();

    const restart = Array.from(this.element.querySelectorAll('button')).find(function(button) {
      return button.textContent.indexOf(i18n.t('start_download_again', 'Start download again')) !== -1;
    });
    assert.ok(restart, 'the restart button is shown after the link expires');
    await click(restart);

    assert.strictEqual(this.downloadCalls.length, 2, 'the restart starts the download again');
    assert.notStrictEqual(this.downloadCalls[1].indexOf('include=this'), -1, 'the restart uses the same this-board choice');
    assert.notStrictEqual(this.downloadCalls[1].indexOf('type=obf'), -1, 'the restart keeps the obf file type');
  });

  test('a PDF print link also expires and restarts with the same choice', async function(assert) {
    const modal = this.owner.lookup('service:modal');
    modal.settingsFor['download-board'] = {
      type: 'pdf',
      has_links: true,
      id: FAKE_BOARD_ID
    };

    await finishDownload(i18n.t('print_just_this_board_tooltip', 'Print only this board, without linked sub-boards'));

    assert.dom('a.md-modal-link').exists('the print link is shown when the file is ready');
    fireExpiryTimers(this.expiryTimers);
    await settled();

    assert.dom('a.md-modal-link').doesNotExist('the expired print link is removed');
    assert.dom().includesText(i18n.t('download_link_expired', 'This link has expired'));

    const restart = Array.from(this.element.querySelectorAll('button')).find(function(button) {
      return button.textContent.indexOf(i18n.t('start_download_again', 'Start download again')) !== -1;
    });
    assert.ok(restart, 'the restart button is shown after the print link expires');
    await click(restart);

    assert.strictEqual(this.downloadCalls.length, 2, 'the restart starts the print again');
    assert.notStrictEqual(this.downloadCalls[1].indexOf('include=this'), -1, 'the restart keeps print just this board');
    assert.notStrictEqual(this.downloadCalls[1].indexOf('type=pdf'), -1, 'the restart keeps the pdf type');
  });

  test('a link whose finished_at is already older than 55 minutes expires immediately', async function(assert) {
    const stale = new Date(Date.now() - (EXPIRY_MS + 60 * 1000)).toISOString();
    progress_tracker.track = function(progress, callback) {
      callback({
        status: 'finished',
        finished_at: stale,
        result: { download_url: FAKE_DOWNLOAD_URL }
      });
      return 'fake-track-id';
    };

    await finishDownload(i18n.t('download_just_this_board_tooltip', 'Download only this board as a single file, without linked sub-boards'));

    assert.dom('a.md-modal-link').doesNotExist('an already-stale link is not offered');
    assert.dom().includesText(i18n.t('download_link_expired', 'This link has expired'));
    assert.strictEqual(this.expiryTimers.length, 0, 'no further expiry timer is needed once the link is already stale');
  });

  test('the timer is cleared when the component is destroyed', async function(assert) {
    await finishDownload(i18n.t('download_just_this_board_tooltip', 'Download only this board as a single file, without linked sub-boards'));

    assert.strictEqual(this.expiryTimers.length, 1, 'a 55-minute expiry timer is scheduled when the file is ready');
    const timer = this.expiryTimers[0];

    await render(hbs``);

    assert.notStrictEqual(this.clearedTimerIds.indexOf(timer), -1, 'destroying the screen clears the expiry timer');
    assert.ok(timer.cleared, 'the scheduled expiry timer is marked cleared');
  });
});
