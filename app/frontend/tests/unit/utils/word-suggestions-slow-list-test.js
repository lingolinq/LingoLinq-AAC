import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import EmberObject from '@ember/object';
import $ from 'jquery';
import RSVP from 'rsvp';
import word_suggestions from 'frontend/utils/word_suggestions';

/* The English word list is a 5.9 MB download. Lookups used to wait for it, and a failed download left an
   empty list until the page was reloaded. */
module('Unit | Utility | word suggestions while the word list is slow', function(hooks) {
  setupTest(hooks);

  const STATE = ['ngrams', 'loading', 'watchers', 'error', 'local_failed', 'spelling_words', '_spelling_word_index',
    '_spelling_words_request', '_spelling_words_retry_at', '_spelling_words_waited_for', '_spelling_words_wait', '_ngrams_check', '_ngrams_failures', '_ngrams_retry_at',
    'fallback_url', 'last_result', 'last_scope_key', 'last_finished_word', 'word_in_progress', 'second_to_last_word',
    'last_shift', 'last_time_bucket', 'last_topic_context', 'last_locale', 'last_searched_sig'];

  hooks.beforeEach(function() {
    this._orig = { ajax: $.ajax, services: Object.assign({}, word_suggestions._services), state: {} };
    STATE.forEach((key) => {
      this._orig.state[key] = word_suggestions[key];
      if(key !== 'fallback_url') { word_suggestions[key] = undefined; }
    });
    word_suggestions.fallback_url = function() { return RSVP.resolve('/images/square.svg'); };

    this.list_requests = [];
    this.stored = {};
    this.online = true;
    this.spelling_requests = 0;
    this.spelling_answer = null;
    $.ajax = (opts) => {
      if(/spelling_core_words/.test(opts.url)) {
        this.spelling_requests++;
        return this.spelling_answer ? this.spelling_answer() : RSVP.resolve({ words: ['wait', 'walk'] });
      }
      const defer = RSVP.defer();
      this.list_requests.push({ opts: opts, defer: defer });
      return defer.promise;
    };
    word_suggestions._services.persistence = {
      get: (key) => (key === 'online' ? this.online : null),
      find: (store, key) => (this.stored[key] ? RSVP.resolve(this.stored[key]) : RSVP.reject({ error: 'not found' })),
      store: (store, obj, key) => { this.stored[key] = obj; return RSVP.resolve(obj); }
    };
    word_suggestions._services.appState = {
      get: function(key) { return key === 'referenced_user.global_id' ? '1_1' : null; }
    };
  });

  hooks.afterEach(function() {
    $.ajax = this._orig.ajax;
    word_suggestions._services = this._orig.services;
    STATE.forEach((key) => { word_suggestions[key] = this._orig.state[key]; });
  });

  // The words of a lookup, or 'no answer' when it is still waiting after half a second.
  function words_for(options) {
    return RSVP.race([
      word_suggestions.lookup(options).then(function(list) { return list.map(function(w) { return w.word; }); }),
      pause(500).then(function() { return 'no answer'; })
    ]);
  }
  function pause(ms) {
    return new RSVP.Promise(function(resolve) { setTimeout(resolve, ms); });
  }

  test('an English lookup answers while the list is still downloading', async function(assert) {
    assert.deepEqual(await words_for({ word_in_progress: 'wa' }), ['wait', 'walk'], 'spelling words');
    assert.deepEqual((await words_for({ last_finished_word: 'good', word_in_progress: '' })).slice(0, 2), ['morning', 'night'], 'phrases');
    assert.strictEqual(this.list_requests.length, 1, 'the lookups share one download');
  });

  // models/board.js asks this way for the suggestion buttons on a board when no word is being typed.
  test('a lookup with no word in progress answers while the list is still downloading', async function(assert) {
    assert.deepEqual(await words_for({ last_finished_word: 'good', word_in_progress: null }),
      ['morning', 'night', 'job', 'idea']);
  });

  test('a lookup in another language neither waits for the list nor downloads it', async function(assert) {
    assert.deepEqual(await words_for({ last_finished_word: 'hola', locale: 'es' }), []);
    assert.strictEqual(this.list_requests.length, 0);
  });

  test('the download gets one long attempt', async function(assert) {
    await words_for({ word_in_progress: 'wa' });
    const opts = this.list_requests[0].opts;
    assert.strictEqual(opts.timeout, 180000);
    assert.strictEqual(opts.attempt, 3, 'the $.ajax wrapper (utils/extras.js) does not repeat a third attempt');
  });

  test('the same lookup uses the list once it has arrived', async function(assert) {
    await words_for({ word_in_progress: 'pol' });
    this.list_requests[0].defer.resolve({ suggestions: { '': [['police', -1]] }, meta: {} });
    await pause(20);
    assert.deepEqual(await words_for({ word_in_progress: 'pol' }), ['police']);

    // The next page load: nothing in memory, only what was stored.
    word_suggestions.ngrams = undefined;
    word_suggestions._ngrams_check = undefined;
    word_suggestions._spelling_word_index = undefined;
    assert.deepEqual(await words_for({ word_in_progress: 'pol' }), ['police'], 'from the stored list');
    assert.strictEqual(this.list_requests.length, 1, 'not downloaded again');
  });

  test('a list kept on the device is used by the first lookup, with no download', async function(assert) {
    this.stored['arpa-.trimmed.' + word_suggestions.pieces + '.json'] = {
      suggestions: { '': [['police', -1]], storageId: 'arpa-.trimmed.10.json', meta: {} }
    };
    assert.deepEqual(await words_for({ word_in_progress: 'pol' }), ['police']);
    assert.strictEqual(this.list_requests.length, 0);
  });

  test('a failed download is tried again later, three times at most', async function(assert) {
    assert.expect(8); // two for each of the four rounds
    for(let tries = 1; tries <= 4; tries++) {
      await words_for({ word_in_progress: 'wa' });
      const expected = Math.min(tries, 3);
      assert.strictEqual(this.list_requests.length, expected, 'downloads after wait ' + tries);
      this.list_requests[expected - 1].defer.reject({});
      await pause(20);
      await words_for({ word_in_progress: 'wal' });
      assert.strictEqual(this.list_requests.length, expected, 'not repeated straight away');
      word_suggestions._ngrams_retry_at = 0; // the wait is over
    }
  });

  test('time offline does not use up the tries', async function(assert) {
    this.online = false;
    for(let n = 0; n < 4; n++) { await words_for({ word_in_progress: 'wa' + n }); }
    assert.strictEqual(this.list_requests.length, 0, 'nothing is asked for while offline');

    this.online = true;
    await words_for({ word_in_progress: 'wal' });
    assert.strictEqual(this.list_requests.length, 1, 'asked for as soon as it is back online');

    this.online = false; // the connection drops during the download
    this.list_requests[0].defer.reject({});
    await pause(20);
    this.online = true;
    await words_for({ word_in_progress: 'wai' });
    assert.strictEqual(this.list_requests.length, 2, 'asked for again with no wait');
  });

  test('going offline gives a connection that kept failing new tries', async function(assert) {
    word_suggestions._ngrams_failures = 3;
    word_suggestions._ngrams_retry_at = Date.now() + 60000;
    await words_for({ word_in_progress: 'wa' });
    assert.strictEqual(this.list_requests.length, 0, 'given up');
    this.online = false;
    await words_for({ word_in_progress: 'wal' });
    this.online = true;
    await words_for({ word_in_progress: 'wai' });
    assert.strictEqual(this.list_requests.length, 1);
  });

  test('a list kept on the device is used while offline', async function(assert) {
    this.online = false;
    this.stored['arpa-.trimmed.' + word_suggestions.pieces + '.json'] = { suggestions: { '': [['police', -1]] } };
    assert.deepEqual(await words_for({ word_in_progress: 'pol' }), ['police']);
  });

  test('spelling words that failed to load are asked for again later', async function(assert) {
    this.spelling_answer = () => RSVP.reject({});
    assert.deepEqual(await words_for({ word_in_progress: 'wai' }), []);
    this.spelling_answer = null;
    await words_for({ word_in_progress: 'wal' });
    assert.strictEqual(this.spelling_requests, 1, 'not repeated straight away');
    word_suggestions._spelling_words_retry_at = 1; // the wait is over
    assert.deepEqual(await words_for({ word_in_progress: 'wai' }), ['wait'], 'the same lookup now has them');
  });

  test('spelling words that failed to load are asked for again after the list has arrived', async function(assert) {
    this.spelling_answer = () => RSVP.reject({});
    await words_for({ word_in_progress: 'wai' });
    this.list_requests[0].defer.resolve({ suggestions: { '': [['police', -1]] } });
    await pause(20);
    this.spelling_answer = null;
    word_suggestions._spelling_words_retry_at = 1;
    await words_for({ word_in_progress: 'pol' });
    assert.deepEqual(await words_for({ word_in_progress: 'wai' }), ['wait']);
    assert.strictEqual(this.spelling_requests, 2);
  });

  test('spelling words that are slow to load do not hold up a lookup', async function(assert) {
    const defer = RSVP.defer();
    this.spelling_answer = () => defer.promise;
    assert.deepEqual((await words_for({ last_finished_word: 'good', word_in_progress: '' })).slice(0, 2), ['morning', 'night']);
    assert.deepEqual(await words_for({ word_in_progress: 'wai' }), []);
    defer.resolve({ words: ['wait', 'walk'] });
    await pause(20);
    assert.deepEqual(await words_for({ word_in_progress: 'wai' }), ['wait'], 'used once they arrive');
  });

  // The board's own suggestion buttons (models/board.js), filled by appState.refresh_suggestions.
  function app_state_with(lookups) {
    const board = EmberObject.create({ suggestion_lookups: lookups });
    return EmberObject.create({
      suggestion_id: 'same sentence',
      refreshes: 0,
      referenced_user: { global_id: '1_1' },
      resolve_board_from_controller() { return board; },
      refresh_suggestions() { if(!this.get('suggestion_id')) { this.incrementProperty('refreshes'); } }
    });
  }

  test('empty suggestion buttons are filled when the list arrives', async function(assert) {
    const appState = word_suggestions._services.appState = app_state_with({});
    await words_for({ word_in_progress: null });
    this.list_requests[0].defer.resolve({ suggestions: { '': [['police', -1]] } });
    await pause(20);
    assert.strictEqual(appState.get('refreshes'), 1);
  });

  test('suggestion buttons that show words are left alone when the list arrives', async function(assert) {
    const appState = word_suggestions._services.appState = app_state_with({ 4: { word: 'morning' } });
    await words_for({ word_in_progress: null });
    this.list_requests[0].defer.resolve({ suggestions: { '': [['police', -1]] } });
    await pause(20);
    assert.strictEqual(appState.get('refreshes'), 0);
  });
});
