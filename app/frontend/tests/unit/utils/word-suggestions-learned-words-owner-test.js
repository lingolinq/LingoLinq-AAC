import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import { replaceLocalStorage } from 'frontend/tests/helpers/ember_helper';
import RSVP from 'rsvp';
import word_suggestions from 'frontend/utils/word_suggestions';

/* The words someone picks from the prediction rail move those words up the rail for that person.
   Each communicator has their own list, on a device several people use and while a supervisor
   models, where the picks are the communicator's.

   The rail starts in the order we, you, i. One person picks "you", then the next person looks. */
module('Unit | Utility | word_suggestions learned words belong to one person', function(hooks) {
  setupTest(hooks);

  const NOW = 1790000000000; // a fixed clock, so no score depends on when the test runs
  const MEMO = ['last_finished_word', 'last_result', 'word_in_progress', 'second_to_last_word', 'last_shift',
    'last_time_bucket', 'last_topic_context', 'last_locale', 'last_scope_key', 'last_searched_sig'];
  const PATCHED = ['ngrams', 'fallback_url', 'log_prediction_telemetry'];

  hooks.beforeEach(function() {
    this.restoreLocalStorage = replaceLocalStorage();
    this.appState = word_suggestions._services.appState;
    this.saved = PATCHED.map((key) => [key, Object.getOwnPropertyDescriptor(word_suggestions, key)]);
    MEMO.forEach((key) => { word_suggestions[key] = null; });
    word_suggestions.ngrams = {
      '': [['we', -1.0], ['you', -1.1], ['i', -1.2]],
      'can': [['we', -1.0], ['you', -1.1], ['i', -1.2]]
    };
    word_suggestions.fallback_url = () => RSVP.resolve('data:,');
    word_suggestions.log_prediction_telemetry = () => {};
  });

  hooks.afterEach(function() {
    word_suggestions.cancel_sync_flush();
    word_suggestions._services.appState = this.appState;
    this.saved.forEach(([key, descriptor]) => {
      if(descriptor) { Object.defineProperty(word_suggestions, key, descriptor); } else { delete word_suggestions[key]; }
    });
    MEMO.forEach((key) => { word_suggestions[key] = null; });
    this.restoreLocalStorage();
  });

  /* `communicator` is whose words are being spoken (referenced_user), `signed_in` whose session it is. */
  const use_as = (communicator, signed_in) => {
    const values = {
      'referenced_user': communicator && {},
      'referenced_user.global_id': communicator,
      'referenced_user.id': communicator,
      'sessionUser.global_id': signed_in || communicator
    };
    word_suggestions._services.appState = { get: (key) => values[key] };
  };
  const pick = (word, prefix) => {
    [0, 1, 2].forEach((n) => word_suggestions.record_selection(word, NOW + n, prefix, 'en'));
  };
  const rail = async (last_finished_word) => {
    const list = await word_suggestions.lookup({
      word_in_progress: '', last_finished_word: last_finished_word, time_of_day: 'afternoon', now_ms: NOW + 1000
    });
    return list.map((item) => item.word.toLowerCase());
  };
  const stored = () => {
    const all = [];
    for(let i = 0; i < localStorage.length; i++) { all.push(localStorage.key(i) + '=' + localStorage.getItem(localStorage.key(i))); }
    return all.join('\n');
  };

  test('one person\'s picks do not reorder the next person\'s rail on the same device', async function(assert) {
    assert.expect(4);
    use_as('1_201');
    assert.strictEqual((await rail())[0], 'we', 'guard: nothing learned yet');
    pick('you');

    use_as('1_202');
    assert.strictEqual((await rail())[0], 'we', 'the next person has their own order');

    use_as('1_201');
    assert.strictEqual((await rail())[0], 'you', 'the person who picked it keeps what they taught the rail');
    assert.true((await rail()).includes('we'), 'with the other words still offered');
  });

  test('picks that follow a word stay with the person who made them too', async function(assert) {
    assert.expect(3);
    use_as('1_202');
    const before = await rail('can');
    use_as('1_201');
    pick('you', 'can');
    assert.strictEqual((await rail('can'))[0], 'you', 'moved up for the person who picked it');

    use_as('1_202');
    assert.deepEqual(await rail('can'), before, 'unchanged for the next person');
    assert.notStrictEqual(before[0], 'you', 'guard: it was not first to begin with');
  });

  test('picks made while modeling belong to the communicator, not the supervisor', async function(assert) {
    assert.expect(3);
    use_as('1_201', '1_900');
    pick('you');
    assert.strictEqual((await rail())[0], 'you', 'the communicator\'s rail learned it');

    use_as('1_900');
    assert.strictEqual((await rail())[0], 'we', 'the supervisor\'s own rail did not');

    use_as('1_202', '1_900');
    assert.strictEqual((await rail())[0], 'we', 'nor did the next communicator they model for');
  });

  test('nothing is learned while the person is not known yet', async function(assert) {
    assert.expect(2);
    use_as('self');
    pick('you', 'can');
    assert.strictEqual(stored(), '', 'nothing was stored');
    assert.strictEqual((await rail())[0], 'we', 'and nothing moved');
  });

  test('a pick is kept on the device and not queued for the server', async function(assert) {
    assert.expect(3);
    use_as('1_201');
    pick('you', 'can');
    /* Before any look at the rail: reading it removes the old queue, which would hide a new one. */
    assert.strictEqual(localStorage.getItem('lingolinq_prediction_sync_queue'), null, 'nothing is waiting to be sent');
    assert.false(word_suggestions.sync_flush_scheduled(), 'and no send is scheduled');
    assert.strictEqual((await rail('can'))[0], 'you', 'guard: the pick was learned');
  });

  test('a list kept for the whole device is not used for anyone, and is removed', async function(assert) {
    assert.expect(2);
    const list = JSON.stringify({ v: 1, entries: { you: { s: 9, t: NOW } } });
    localStorage.setItem('lingolinq_word_freq', list);
    localStorage.setItem('lingolinq_word_bigrams', JSON.stringify({ v: 1, entries: { 'can->you': { s: 9, t: NOW, prefix: 'can', word: 'you' } } }));
    localStorage.setItem('lingolinq_prediction_sync_queue', JSON.stringify([{ prefix: 'can', next_word: 'you' }]));
    use_as('1_201');
    assert.strictEqual((await rail())[0], 'we', 'not used');
    assert.strictEqual(stored(), '', 'removed by the first look at the rail');
  });
});
