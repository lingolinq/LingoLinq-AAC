import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import LingoLinq from 'frontend/app';
import editManager from 'frontend/utils/edit_manager';
import word_suggestions from 'frontend/utils/word_suggestions';
import BoardDetailController from 'frontend/controllers/user/board-detail';

/* services/app-state.js says the word in `suggestion_lookups` when a suggestion button is pressed. A lookup
   that finds fewer words than there are buttons used to leave the earlier words there, so a button that
   showed nothing still said one. */
module('Unit | Model | board suggestion buttons', function(hooks) {
  setupTest(hooks);

  function pause(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  hooks.beforeEach(function() {
    this._orig = {
      lookup: word_suggestions.lookup,
      load_vocabulary_button_sets: word_suggestions.load_vocabulary_button_sets,
      controller: editManager.controller
    };
    word_suggestions.lookup = () => this.answer();
    word_suggestions.load_vocabulary_button_sets = () => RSVP.resolve([]);
    editManager.controller = null;

    this.el = document.createElement('div');
    this.el.className = 'board';
    this.el.setAttribute('data-id', '1_1');
    ['s1', 's2'].forEach((id) => {
      const btn = document.createElement('div');
      btn.className = 'button';
      btn.setAttribute('data-id', id);
      btn.innerHTML = '<img class="symbol" src="/images/square.svg?authored"><span class="button-label"></span>';
      this.el.appendChild(btn);
    });
    document.body.appendChild(this.el);

    this.board = LingoLinq.store.createRecord('board', { id: '1_1' });
    this.board.set('appState', EmberObject.create({
      speak_mode: true, referenced_user: EmberObject.create({ preferences: { word_suggestions: true } })
    }));
    this.board.set('stashes', EmberObject.create({ working_vocalization: [] }));
    this.board.set('persistence', { find_url: () => RSVP.reject({}) });
    this.board.set('grid', { order: [['s1', 's2']] });
    this.board.contextualized_buttons = () => ['s1', 's2'].map((id) => ({ id: id, label: '', vocalization: ':suggestion' }));
    this.suggest = async (words) => {
      this.found = (words || []).map((w) => ({ word: w, image: '/images/' + w + '.png' }));
      this.answer = () => (words ? RSVP.resolve(this.found) : RSVP.reject({}));
      this.board.clear_real_time_changes();
      this.board.load_word_suggestions([]);
      await pause(20);
    };
    // What pressing each button says.
    this.says = () => ['s1', 's2'].map((id) => ((this.board.get('suggestion_lookups') || {})[id] || {}).word);
    this.shows = () => Array.from(this.el.querySelectorAll('.button-label')).map((l) => l.innerText);
    this.pictures = () => Array.from(this.el.querySelectorAll('img')).map((i) => i.getAttribute('src').split('/').pop());
  });

  hooks.afterEach(function() {
    word_suggestions.lookup = this._orig.lookup;
    word_suggestions.load_vocabulary_button_sets = this._orig.load_vocabulary_button_sets;
    editManager.controller = this._orig.controller;
    this.el.remove();
    this.board.unloadRecord();
  });

  test('a button with no new word forgets its last one', async function(assert) {
    await this.suggest(['morning', 'night']);
    assert.deepEqual(this.says(), ['morning', 'night']);
    assert.deepEqual(this.pictures(), ['morning.png', 'night.png']);
    await this.suggest(['dog']);
    assert.deepEqual(this.says(), ['dog', undefined]);
    assert.deepEqual(this.pictures(), ['dog.png', 'square.svg?authored']);
    assert.deepEqual(this.shows(), ['dog', '']);
    await this.suggest([]);
    assert.deepEqual(this.says(), [undefined, undefined]);
    assert.deepEqual(this.shows(), ['', '']);
  });

  // The word lookup calls image_update when it finds a word's picture, which can be after the word was shown.
  test('a button whose picture came late still goes back to blank', async function(assert) {
    await this.suggest(['morning', 'night']);
    this.found[1].image_update();
    await pause(20);
    assert.deepEqual(this.shows(), ['morning', 'night']);
    await this.suggest(['dog']);
    assert.deepEqual(this.shows(), ['dog', '']);
  });

  test('a picture that arrives after its word was dropped does not bring the word back', async function(assert) {
    await this.suggest(['morning', 'night']);
    const earlier = this.found;
    await this.suggest(['dog']);
    earlier.forEach((sugg) => sugg.image_update());
    await pause(20);
    assert.deepEqual(this.says(), ['dog', undefined]);
    assert.deepEqual(this.shows(), ['dog', '']);
  });

  test('of two overlapping lookups, the second leaves no word of the first', async function(assert) {
    const first = RSVP.defer(), second = RSVP.defer(), answers = [first, second];
    this.answer = () => answers.shift().promise;
    for(let n = 0; n < 2; n++) { this.board.clear_real_time_changes(); this.board.load_word_suggestions([]); }
    await pause(20);
    first.resolve([{ word: 'morning' }, { word: 'night' }]);
    await pause(20);
    second.resolve([{ word: 'dog' }]);
    await pause(20);
    assert.deepEqual(this.says(), ['dog', undefined]);
    assert.deepEqual(this.shows(), ['dog', '']);
  });

  test('a lookup that fails forgets the last words too', async function(assert) {
    await this.suggest(['morning', 'night']);
    await this.suggest(null);
    assert.deepEqual(this.says(), [undefined, undefined]);
  });

  test('a board-detail button goes back to its own label', async function(assert) {
    const svc = () => EmberObject.create({});
    const c = BoardDetailController.create({
      app_state: this.board.get('appState'), stashes: svc(), persistence: svc(), router: svc(), appState: this.board.get('appState')
    });
    c._suggestion_lookup_board_ids = () => [];
    c._find_local_image_for_label = () => null;
    const slot = (id) => ({ id: id, label: '', suggestion_slot: true });
    c.set('ordered_buttons', [[slot('s1'), slot('s2'), { id: 'x', label: 'night' }]]);
    editManager.controller = c;
    const labels = () => c.get('ordered_buttons')[0].map((b) => b.label);

    await this.suggest(['morning', 'night']);
    assert.deepEqual(labels(), ['morning', 'night', 'night']);
    await this.suggest(['dog']);
    assert.deepEqual(labels(), ['dog', '', 'night'], 'only the suggestion button changes');
    assert.notOk(c.get('ordered_buttons')[0][1].image_url);
    c.destroy();
  });
});
