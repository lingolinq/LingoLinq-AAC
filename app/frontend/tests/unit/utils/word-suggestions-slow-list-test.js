import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import $ from 'jquery';
import RSVP from 'rsvp';
import word_suggestions from 'frontend/utils/word_suggestions';

/* The English word list is a 5.9 MB download. Lookups used to wait for it, and a failed download left an
   empty list until the page was reloaded. */
module('Unit | Utility | word suggestions while the word list is slow', function(hooks) {
  setupTest(hooks);

  const STATE = ['ngrams', 'loading', 'watchers', 'error', 'local_failed', 'spelling_words', '_spelling_word_index',
    '_spelling_words_request', '_ngrams_check', '_ngrams_failures', '_ngrams_retry_at',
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
    $.ajax = (opts) => {
      if(/spelling_core_words/.test(opts.url)) { return RSVP.resolve({ words: ['wait', 'walk'] }); }
      const defer = RSVP.defer();
      this.list_requests.push({ opts: opts, defer: defer });
      return defer.promise;
    };
    word_suggestions._services.persistence = {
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
});
