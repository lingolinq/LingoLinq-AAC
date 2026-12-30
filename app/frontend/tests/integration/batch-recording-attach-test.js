import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled, click, fillIn, waitUntil } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import modalUtil from 'frontend/utils/modal';
import editManager from 'frontend/utils/edit_manager';
import LingoLinq from 'frontend/app';
import Utils from 'frontend/utils/misc';
import { persistenceTarget, contentGrabbersTarget } from 'frontend/tests/helpers/service-stub';
import { has_live_media, reset_pending_media, cancel_pending_media } from 'frontend/utils/pending_media';

/*
 * Batch Recording over a board (components/batch-recording.js): a recording made for one of the
 * board's buttons must reach that button. While the board is open in edit mode it goes through
 * the editor and board Save waits for its upload; otherwise it is saved on the button directly.
 * The recorder is driven the way the sound grabber drives it in recorder mode
 * (services/content-grabbers.js select_sound_preview): model.pending_sound up, then model.sound,
 * then model.pending_sound down.
 */
QUnit.module('Integration | batch-recording attaches a board recording', function(hooks) {
  setupRenderingTest(hooks);

  var saved = [];
  var swap = function(obj, key, fn) {
    saved.push([obj, key, obj[key]]);
    obj[key] = fn;
  };
  var ajax_calls, changes, prior_controller, opened_with, restore_people;

  hooks.beforeEach(function() {
    modalUtil.last_template = null;
    modalUtil._component_based_template = null;
    modalUtil.last_promise = null;
    modalUtil.last_any_template = null;
    const svc = this.owner.lookup('service:modal');
    if (svc && svc.set) { svc.set('currentTemplate', null); }
    // utils/content_grabbers.js is a proxy for this service (window.cg), set when it is created.
    this.owner.lookup('service:content-grabbers');
    ajax_calls = [];
    changes = [];
    prior_controller = editManager.controller;
    swap(persistenceTarget(), 'ajax', function(url, opts) {
      ajax_calls.push({url: url, opts: opts});
      if (url.match(/^\/api\/v1\/boards\//)) { return RSVP.resolve({board: {id: '1_7'}}); }
      return RSVP.resolve({});
    });
    swap(contentGrabbersTarget().soundGrabber, 'record_sound', function() {});
    swap(editManager, 'change_button', function(id, opts) { changes.push({id: id, opts: opts}); });
    swap(editManager, 'find_button', function(id) {
      return String(id) === '3' ? EmberObject.create({id: 3}) : null;
    });
  });

  hooks.afterEach(function() {
    while (saved.length) {
      var s = saved.pop();
      s[0][s[1]] = s[2];
    }
    if (restore_people) { restore_people(); restore_people = null; }
    editManager.controller = prior_controller;
    reset_pending_media();
  });

  var open_phrase = async function(owner, buttons, recordings) {
    buttons = buttons || [{id: 3, board_id: '1_7', board_key: 'tester/home', label: 'cat'}];
    var board = EmberObject.create({
      id: '1_7',
      user_name: 'tester',
      load_button_set: function() {
        return RSVP.resolve({redepth: function() {
          return buttons;
        }});
      }
    });
    await render(hbs`<ModalContainer />`);
    opened_with = {user: EmberObject.create({id: '1_1'}), board: board};
    if (recordings) { opened_with.recordings = recordings; }
    owner.lookup('service:modal').open('batch-recording', opened_with);
    await settled();
    await waitUntil(function() { return document.querySelector('.la-batch-recording-list-item'); });
    await click('.la-batch-recording-list-item');
    await waitUntil(function() { return document.querySelector('.la-batch-recording-list-item'); });
    await click('.la-batch-recording-list-item');
    return contentGrabbersTarget().soundGrabber.controller;
  };

  var fake_sound = function(id) {
    return EmberObject.create({
      id: id,
      url: 'https://example.com/' + id + '.mp3',
      save: function() { return RSVP.resolve(this); },
      check_transcription: function() {}
    });
  };

  var board_puts = function() {
    return ajax_calls.filter(function(c) { return c.url === '/api/v1/boards/1_7'; });
  };

  var button_by_text = function(text) {
    return Array.from(document.querySelectorAll('button')).find(function(b) { return b.textContent.trim() === text; });
  };
  var view_mode = function() {
    // A board open in view mode still has an editing controller; only its edit_mode is off.
    editManager.controller = EmberObject.create({model: EmberObject.create({id: '1_7'}), edit_mode: false});
  };
  var two_phrases = [
    {id: 3, board_id: '1_7', board_key: 'tester/home', label: 'cat'},
    {id: 4, board_id: '1_7', board_key: 'tester/home', label: 'dog'}
  ];

  // Accepting a recording saves its tag, then attaches it again (decide_on_recording). Next Phrase is back on
  // screen as soon as the upload lands, so the phrase can change before that save returns; the recording must
  // still land on the phrase it was recorded for.
  QUnit.test('an accepted recording lands on its own phrase even after moving to the next one', async function(assert) {
    view_mode();
    var recorder = await open_phrase(this.owner, two_phrases);
    var landing = RSVP.defer();
    var sound = fake_sound('s5');
    sound.save = function() { return landing.promise; };
    recorder.set('model.pending_sound', true);
    recorder.set('model.sound', sound);
    recorder.set('model.pending_sound', false);
    await settled();
    var next = button_by_text('Next Phrase');
    assert.ok(next, 'Next Phrase is on screen while the tag save is still out');
    await click(next);
    landing.resolve(sound);
    await settled();
    var targets = board_puts().map(function(c) { return String(c.opts.data.button.id); });
    assert.ok(targets.length >= 1, 'the recording was saved');
    assert.deepEqual(targets.filter(function(id) { return id !== '3'; }), [], 'never on the next phrase\'s button');
  });

  var phrase_with_sound = [{id: 3, board_id: '1_7', board_key: 'tester/home', label: 'cat', sound_id: '1_old'}];
  // The button's current sound loads when its phrase opens (batch-recording.js select_phrase); every other lookup
  // still goes to the real store.
  var with_loaded_sound = function() {
    var store = LingoLinq.store;
    var real = store.findRecord;
    swap(store, 'findRecord', function(type, id) {
      return type === 'sound' ? RSVP.resolve(fake_sound(id)) : real.apply(store, arguments);
    });
  };

  QUnit.test('Clear Sound removes the sound from its button outside edit mode', async function(assert) {
    view_mode();
    with_loaded_sound();
    await open_phrase(this.owner, phrase_with_sound);
    await waitUntil(function() { return button_by_text('Clear Sound'); });
    await click(button_by_text('Clear Sound'));
    assert.deepEqual(board_puts().map(function(c) { return c.opts.data.button; }), [{id: 3, sound_id: ''}], 'the button\'s sound is removed on the server');
    assert.strictEqual(changes.length, 0, 'not through the editor');
  });

  QUnit.test('Clear Sound removes the sound from its button through the editor in edit mode', async function(assert) {
    editManager.controller = EmberObject.create({model: EmberObject.create({id: '1_7'}), edit_mode: true});
    with_loaded_sound();
    await open_phrase(this.owner, phrase_with_sound);
    await waitUntil(function() { return button_by_text('Clear Sound'); });
    await click(button_by_text('Clear Sound'));
    assert.strictEqual(changes.length, 1, 'applied once through the editor');
    assert.strictEqual(String(changes[0].id), '3');
    assert.strictEqual(changes[0].opts.sound_id, null);
    assert.strictEqual(board_puts().length, 0, 'no direct save behind the editor\'s back');
  });

  // A recording whose upload never finished has no url: there is nothing to play, so the phrase must be
  // recordable (#1492). The real record_sound raises sound_recording.ready; this does the same without a microphone.
  var ready_recorder = function() {
    var grabber = contentGrabbersTarget().soundGrabber;
    swap(grabber, 'record_sound', function() { grabber.controller.set('sound_recording', {ready: true}); });
  };
  var saved_recording = function(id, transcription, url, tags) {
    var sound = fake_sound(id);
    sound.setProperties({transcription: transcription, url: url, tags: tags || []});
    return sound;
  };
  var ERROR_TEXT = 'unexpected error getting ready to record audio';

  [['its words match', []], ['it was accepted for the phrase', ['board_buttons:tester/home:3']]].forEach(function(how) {
    QUnit.test('a saved recording with no file does not block the phrase (' + how[0] + ')', async function(assert) {
      view_mode();
      ready_recorder();
      await open_phrase(this.owner, null, [saved_recording('s7', 'cat', null, how[1])]);
      assert.false(document.body.textContent.includes(ERROR_TEXT), 'no dead end');
      assert.ok(button_by_text('Start Recording'), 'the phrase can be recorded');
    });
  });

  QUnit.test('a saved recording with a file is still suggested, over one without', async function(assert) {
    view_mode();
    ready_recorder();
    await open_phrase(this.owner, null, [saved_recording('s8', 'cat', 'https://example.com/s8.mp3'), saved_recording('s7', 'cat', null)]);
    assert.ok(button_by_text('Accept Recording'), 'the playable recording is offered');
  });

  QUnit.test('a custom phrase whose recording has no file is still listed', async function(assert) {
    view_mode();
    ready_recorder();
    await open_phrase(this.owner, null, [saved_recording('s9', 'good morning', null, ['board_buttons:tester/home'])]);
    await click('.la-batch-recording-back-btn');
    var item = Array.from(document.querySelectorAll('.la-batch-recording-list-item')).find(function(b) { return b.textContent.includes('good morning'); });
    assert.ok(item, 'the phrase is in the list');
    await click(item);
    assert.ok(button_by_text('Start Recording'), 'and can be recorded');
  });

  QUnit.test('a button whose own sound has no file can be recorded, and keeps that sound until it is', async function(assert) {
    view_mode();
    ready_recorder();
    swap(LingoLinq.store, 'findRecord', function(type, id) { return RSVP.resolve(saved_recording(id, 'cat', null)); });
    await open_phrase(this.owner, phrase_with_sound);
    await settled();
    assert.false(document.body.textContent.includes(ERROR_TEXT), 'no dead end');
    assert.ok(button_by_text('Start Recording'), 'the phrase can be recorded');
    assert.strictEqual(board_puts().length, 0, 'opening it changes nothing on the board');
    assert.strictEqual(changes.length, 0, 'nor in the editor');
  });

  QUnit.test('a slow-loading sound lands on its own phrase, not the one opened since', async function(assert) {
    view_mode();
    ready_recorder();
    var slow = RSVP.defer();
    swap(LingoLinq.store, 'findRecord', function(type, id) {
      return id === '1_slow' ? slow.promise : RSVP.resolve(fake_sound(id));
    });
    await open_phrase(this.owner, [
      {id: 3, board_id: '1_7', board_key: 'tester/home', label: 'cat', sound_id: '1_slow'},
      {id: 4, board_id: '1_7', board_key: 'tester/home', label: 'dog', sound_id: '1_ok'}
    ]);
    await click(button_by_text('Next Phrase'));
    assert.ok(button_by_text('Clear Sound'), 'the second phrase shows its own sound');
    slow.resolve(saved_recording('1_slow', 'cat', null));
    await settled();
    assert.ok(button_by_text('Clear Sound'), 'and still does once the first phrase\'s sound arrives');
  });

  // After a failed upload the record keeps its local data: url for the rest of the session (save_record in
  // services/content-grabbers.js); the server still has no file. A stored data: url that is not pending is a file.
  QUnit.test('a recording whose upload just failed counts as no file', async function(assert) {
    view_mode();
    ready_recorder();
    var failed = saved_recording('s10', 'cat', 'data:audio/webm;base64,AAAA');
    failed.set('pending', true);
    await open_phrase(this.owner, null, [failed]);
    assert.ok(button_by_text('Start Recording'), 'the phrase can be recorded');
    assert.notOk(button_by_text('Accept Recording'), 'the failed one is not offered');
  });

  QUnit.test('a recording stored as data is still suggested', async function(assert) {
    view_mode();
    ready_recorder();
    await open_phrase(this.owner, null, [saved_recording('s11', 'cat', 'data:audio/webm;base64,AAAA')]);
    assert.ok(button_by_text('Accept Recording'), 'it is offered');
  });

  var second_has_sound = function(first_sound_id) {
    return [
      {id: 3, board_id: '1_7', board_key: 'tester/home', label: 'cat', sound_id: first_sound_id},
      {id: 4, board_id: '1_7', board_key: 'tester/home', label: 'dog', sound_id: '1_ok'}
    ];
  };

  QUnit.test('Next Phrase shows the next phrase\'s own recording, not a blank recorder', async function(assert) {
    view_mode();
    ready_recorder();
    with_loaded_sound();
    await open_phrase(this.owner, second_has_sound(null));
    assert.ok(button_by_text('Start Recording'), 'the first phrase shows the recorder');
    await click(button_by_text('Next Phrase'));
    assert.ok(button_by_text('Clear Sound'), 'the second phrase shows its sound');
    assert.notOk(button_by_text('Start Recording'), 'and not the recorder');
  });

  QUnit.test('Next Phrase does not hide a recorder that is recording', async function(assert) {
    view_mode();
    ready_recorder();
    with_loaded_sound();
    var recorder = await open_phrase(this.owner, second_has_sound(null));
    recorder.set('sound_recording', {ready: true, recording: true});
    await settled();
    await click(button_by_text('Next Phrase'));
    assert.ok(button_by_text('Stop Recording'), 'it can still be stopped');
  });

  QUnit.test('a sound that fails to load marks its own phrase, not the one opened since', async function(assert) {
    view_mode();
    ready_recorder();
    var slow = RSVP.defer(), slow_loads = 0;
    swap(LingoLinq.store, 'findRecord', function(type, id) {
      if (id !== '1_slow') { return RSVP.resolve(fake_sound(id)); }
      slow_loads++; // reopening the phrase loads it again; that load never settles, so only the first can mark it
      return slow_loads === 1 ? slow.promise : RSVP.defer().promise;
    });
    await open_phrase(this.owner, second_has_sound('1_slow'));
    await click(button_by_text('Next Phrase'));
    slow.reject({error: 'not found'});
    await settled();
    assert.ok(button_by_text('Clear Sound'), 'the second phrase still shows its sound');
    await click('.la-batch-recording-back-btn');
    await click('.la-batch-recording-list-item');
    assert.true(document.body.textContent.includes('unexpected error loading the recorded audio'), 'the first phrase says it did not load');
  });

  // A phrase the person typed, and every Message Bank phrase, has no button: its recording is saved and tagged,
  // and there is nothing to put on a board.
  var record_without_a_button = async function(id) {
    var errors = [];
    swap(modalUtil, 'error', function(text) { errors.push(text); });
    var recorder = contentGrabbersTarget().soundGrabber.controller;
    var sound = fake_sound(id);
    recorder.set('model.pending_sound', true);
    recorder.set('model.sound', sound);
    recorder.set('model.pending_sound', false);
    await settled();
    return {tag: sound.get('tag'), errors: errors, board_saves: board_puts().length};
  };

  QUnit.test('recording a typed phrase, which has no button, shows no error', async function(assert) {
    view_mode();
    await open_phrase(this.owner, null, [saved_recording('s12', 'good morning', null, ['board_buttons:tester/home'])]);
    await click('.la-batch-recording-back-btn');
    await click(Array.from(document.querySelectorAll('.la-batch-recording-list-item')).find(function(b) { return b.textContent.includes('good morning'); }));
    assert.deepEqual(await record_without_a_button('s13'), {tag: 'board_buttons:tester/home', errors: [], board_saves: 0}, 'kept for its phrase, no error, no board save');
  });

  QUnit.test('a phrase the person adds is listed at once and can be recorded', async function(assert) {
    view_mode();
    ready_recorder();
    await open_phrase(this.owner);
    await click('.la-batch-recording-back-btn');
    await click('.la-batch-recording-list-item--add');
    await fillIn('#custom_phrase_text', 'see you soon');
    await click('.la-batch-recording-add-btn');
    var listed = Array.from(document.querySelectorAll('button.la-batch-recording-list-item'));
    var added = listed.find(function(b) { return b.textContent.includes('see you soon'); });
    assert.ok(listed.some(function(b) { return b.textContent.includes('cat'); }), 'the board\'s own phrase is still listed');
    assert.ok(added, 'the added phrase is listed');
    await click(added || listed[0]);
    assert.true(document.querySelector('.la-batch-recording-phrase-title').textContent.includes('see you soon'), 'it opens');
    assert.ok(button_by_text('Start Recording'), 'and can be recorded');
  });

  QUnit.test('recording a Message Bank phrase, which has no button, shows no error', async function(assert) {
    swap(persistenceTarget(), 'ajax', function(url, opts) {
      ajax_calls.push({url: url, opts: opts});
      if (!url.match(/message_bank_suggestions$/)) { return RSVP.resolve({}); }
      return RSVP.resolve([{id: 'bank', name: 'Bank', categories: [{id: 'greetings', name: 'Greetings', phrases: [{id: 'p1', text: 'hello'}]}]}]);
    });
    await render(hbs`<ModalContainer />`);
    this.owner.lookup('service:modal').open('batch-recording', {user: EmberObject.create({id: '1_1'}), recordings: []});
    await waitUntil(function() { return document.querySelector('.la-batch-recording-list-item'); });
    await click('.la-batch-recording-list-item');
    await waitUntil(function() { return document.querySelector('.la-batch-recording-list-item'); });
    await click('.la-batch-recording-list-item');
    assert.deepEqual(await record_without_a_button('s14'), {tag: 'bank:greetings:p1', errors: [], board_saves: 0}, 'kept for its phrase, no error, no board save');
  });

  var rows_named = function(text) {
    return Array.from(document.querySelectorAll('button.la-batch-recording-list-item')).filter(function(b) { return b.textContent.includes(text); });
  };
  var add_phrase = async function(text) {
    await click('.la-batch-recording-back-btn');
    await click('.la-batch-recording-list-item--add');
    await fillIn('#custom_phrase_text', text);
    await click('.la-batch-recording-add-btn');
  };
  // The person's saved recordings arrive whenever they arrive; a test resolves this to make them.
  var slow_recordings = function() {
    var loading = RSVP.defer();
    swap(Utils, 'all_pages', function() { return loading.promise; });
    return loading;
  };

  QUnit.test('an added phrase stays listed when the saved recordings load after it', async function(assert) {
    view_mode();
    ready_recorder();
    var loading = slow_recordings();
    await open_phrase(this.owner);
    await add_phrase('see you soon');
    assert.strictEqual(rows_named('see you soon').length, 1, 'listed to begin with');
    loading.resolve([]);
    await settled();
    assert.strictEqual(rows_named('see you soon').length, 1, 'still listed');
  });

  QUnit.test('an added phrase that was recorded is listed once when the saved recordings load after it', async function(assert) {
    view_mode();
    var loading = slow_recordings();
    await open_phrase(this.owner);
    await add_phrase('see you soon');
    await click(rows_named('see you soon')[0]);
    var recorder = contentGrabbersTarget().soundGrabber.controller;
    recorder.set('model.pending_sound', true);
    recorder.set('model.sound', fake_sound('s15'));
    recorder.set('model.pending_sound', false);
    await settled();
    await click('.la-batch-recording-back-btn');
    loading.resolve([saved_recording('s15', 'see you soon', 'https://example.com/s15.mp3', ['board_buttons:tester/home'])]);
    await settled();
    assert.strictEqual(rows_named('see you soon').length, 1);
  });

  QUnit.test('a saved phrase with a recording is listed once on a board linked to others', async function(assert) {
    view_mode();
    await open_phrase(this.owner, [
      {id: 3, board_id: '1_7', board_key: 'tester/home', label: 'cat'},
      {id: 4, board_id: '1_8', board_key: 'tester/food', label: 'apple'},
      {id: 5, board_id: '1_9', board_key: 'tester/toys', label: 'ball'}
    ], [saved_recording('s16', 'good morning', 'https://example.com/s16.mp3', ['board_buttons:tester/home'])]);
    await click('.la-batch-recording-back-btn');
    assert.strictEqual(rows_named('good morning').length, 1);
  });

  QUnit.test('a saved phrase with a recording is listed once in the Message Bank', async function(assert) {
    swap(persistenceTarget(), 'ajax', function(url) {
      if (!url.match(/message_bank_suggestions$/)) { return RSVP.resolve({}); }
      return RSVP.resolve([{id: 'bank', name: 'Bank', categories: [{id: 'greetings', name: 'Greetings', phrases: [{id: 'p1', text: 'hello'}]}]}]);
    });
    await render(hbs`<ModalContainer />`);
    this.owner.lookup('service:modal').open('batch-recording', {user: EmberObject.create({id: '1_1'}),
      recordings: [saved_recording('s17', 'good morning', 'https://example.com/s17.mp3', ['bank:greetings'])]});
    await waitUntil(function() { return document.querySelector('.la-batch-recording-list-item'); });
    await click('.la-batch-recording-list-item');
    assert.strictEqual(rows_named('good morning').length, 1);
  });

  // "Recording For": a supporter with two communicators. Recordings are per person, by user id.
  var as_supporter = function(owner, recordings_for) {
    var app_state = owner.lookup('service:app-state');
    var prior = {currentUser: app_state.get('currentUser'), sessionUser: app_state.get('sessionUser')};
    var people = [{id: '1_2', user_name: 'ann', edit_permission: true}, {id: '1_3', user_name: 'ben', edit_permission: true}];
    var user = EmberObject.create({id: '1_1', user_name: 'sam', supervisees: people, known_supervisees: people});
    app_state.set('sessionUser', user);
    app_state.set('currentUser', user);
    restore_people = function() {
      app_state.set('sessionUser', prior.sessionUser);
      app_state.set('currentUser', prior.currentUser);
    };
    swap(Utils, 'all_pages', function(type, opts) { return RSVP.resolve(recordings_for[opts.user_id] || []); });
  };
  var record_for = async function(name) {
    // the dropdown ignores a second opening within 250 ms (bound-select.js toggle), so keep asking
    await waitUntil(function() {
      document.querySelector('#for_user_id').click();
      return document.querySelector('.bound-select__option');
    });
    await click(Array.from(document.querySelectorAll('.bound-select__option')).find(function(o) { return o.textContent.trim() === name; }));
  };
  var recorded = function(text) { return rows_named(text).map(function(b) { return b.textContent.includes('\u2713'); }); };
  var sams = function() {
    return [
      saved_recording('s20', 'cat', 'https://example.com/s20.mp3', ['board_buttons:tester/home:3']),
      saved_recording('s21', 'good morning', 'https://example.com/s21.mp3', ['board_buttons:tester/home'])
    ];
  };
  var anns = function() {
    return [saved_recording('s22', 'dog', 'https://example.com/s22.mp3', ['board_buttons:tester/home:4'])];
  };

  QUnit.test('Recording For shows only that person\'s recordings', async function(assert) {
    view_mode();
    as_supporter(this.owner, {'1_1': sams(), '1_2': anns()});
    await open_phrase(this.owner, two_phrases);
    await click('.la-batch-recording-back-btn');
    var shown = function() { return {cat: recorded('cat'), dog: recorded('dog'), added: recorded('good morning')}; };
    assert.deepEqual(shown(), {cat: [true], dog: [false], added: [true]}, 'the supporter\'s own');
    await record_for('ann');
    assert.deepEqual(shown(), {cat: [false], dog: [true], added: []}, 'the communicator\'s');
    await record_for('ben');
    assert.deepEqual(shown(), {cat: [false], dog: [false], added: []}, 'one with none');
    await record_for('me');
    assert.deepEqual(shown(), {cat: [true], dog: [false], added: [true]}, 'and back');
  });

  QUnit.test('a recording just made for one person is not shown for the next', async function(assert) {
    view_mode();
    as_supporter(this.owner, {});
    await open_phrase(this.owner);
    await add_phrase('see you soon');
    await click(rows_named('see you soon')[0]);
    contentGrabbersTarget().soundGrabber.controller.set('model.sound', fake_sound('s23'));
    await settled();
    await record_for('ann');
    assert.notOk(document.querySelector('.la-batch-recording-phrase-title').textContent.includes('see you soon'), 'its phrase is closed');
    assert.strictEqual(rows_named('see you soon').length, 0, 'and not listed');
  });

  QUnit.test('Recording For keeps what is not one person\'s: a button\'s sound, and an added phrase not yet recorded', async function(assert) {
    view_mode();
    as_supporter(this.owner, {});
    await open_phrase(this.owner, phrase_with_sound);
    await add_phrase('see you soon');
    await record_for('ann');
    assert.deepEqual(recorded('cat'), [true], 'the sound is on the board\'s button, whoever it is for');
    assert.strictEqual(rows_named('see you soon').length, 1);
  });

  QUnit.test('recordings that load after the person changed are not shown for the new person', async function(assert) {
    view_mode();
    as_supporter(this.owner, {});
    var slow = RSVP.defer();
    swap(Utils, 'all_pages', function(type, opts) { return opts.user_id === '1_1' ? slow.promise : RSVP.resolve([]); });
    await open_phrase(this.owner, two_phrases);
    await click('.la-batch-recording-back-btn');
    await record_for('ann');
    slow.resolve(sams());
    await settled();
    assert.deepEqual(recorded('cat'), [false]);
    assert.strictEqual(rows_named('good morning').length, 0);
  });

  // From a communicator's Recordings page (controllers/user/recordings.js), which passes that person in.
  var open_for = async function(owner, options) {
    await render(hbs`<ModalContainer />`);
    owner.lookup('service:modal').open('batch-recording', options);
    await settled();
  };
  // A Recordings page's person carries the signed-in person's rights on them (permissions.edit).
  var ann = function(edit) { return EmberObject.create({id: '1_2', user_name: 'ann', permissions: {supervise: true, edit: edit !== false}}); };

  QUnit.test('Message Bank opened from a communicator\'s page is for that communicator', async function(assert) {
    var bank = function(id, text, phrase) { return saved_recording(id, text, 'https://example.com/' + id + '.mp3', ['bank:greetings:' + phrase]); };
    as_supporter(this.owner, {'1_1': [bank('s30', 'hello', 'p1')], '1_2': [bank('s31', 'goodbye', 'p2')]});
    swap(persistenceTarget(), 'ajax', function(url) {
      if (!url.match(/message_bank_suggestions$/)) { return RSVP.resolve({}); }
      return RSVP.resolve([{id: 'bank', name: 'Bank', categories: [{id: 'greetings', name: 'Greetings', phrases: [{id: 'p1', text: 'hello'}, {id: 'p2', text: 'goodbye'}]}]}]);
    });
    await open_for(this.owner, {user: ann(), recordings: [bank('s31', 'goodbye', 'p2')]});
    await waitUntil(function() { return document.querySelector('.la-batch-recording-list-item'); });
    assert.strictEqual(document.querySelector('#for_user_id').textContent.trim(), 'ann', 'the dropdown says so');
    await click('.la-batch-recording-list-item');
    assert.deepEqual([recorded('hello'), recorded('goodbye')], [[false], [true]], 'it shows their recordings');
    await click(rows_named('hello')[0]);
    assert.strictEqual(contentGrabbersTarget().soundGrabber.controller.get('user_id'), '1_2', 'and records for them');
  });

  QUnit.test('opened for yourself, Recording For says me', async function(assert) {
    view_mode();
    as_supporter(this.owner, {});
    await open_phrase(this.owner);
    assert.strictEqual(document.querySelector('#for_user_id').textContent.trim(), 'me');
  });

  // The signed-in user's record can have the id 'self' (serializers/application.js), while your own page, loaded
  // cold, holds a record with your real id; models/user.js says to compare global_id.
  QUnit.test('on your own page, Recording For says me whichever id your records have', async function(assert) {
    as_supporter(this.owner, {});
    var app_state = this.owner.lookup('service:app-state');
    app_state.get('currentUser').setProperties({id: 'self', global_id: '1_1'});
    var you = EmberObject.create({id: '1_1', global_id: '1_1', user_name: 'sam', permissions: {supervise: true, edit: true}});
    await open_for(this.owner, {user: you, recordings: null, single: true});
    assert.strictEqual(document.querySelector('#for_user_id').textContent.trim(), 'me');
  });

  QUnit.test('Record Message from a communicator\'s page records for that communicator', async function(assert) {
    as_supporter(this.owner, {});
    await open_for(this.owner, {user: ann(), recordings: null, single: true});
    assert.strictEqual(contentGrabbersTarget().soundGrabber.controller.get('user_id'), '1_2');
  });

  // KAN-168: Record Message has no phrase, so the saved recording has no phrase to go on. Writing it to one raised an
  // error that cut the grabber's save short (services/content-grabbers.js select_sound_preview).
  QUnit.test('Record Message, which has no phrase, closes on save without an error', async function(assert) {
    as_supporter(this.owner, {});
    ready_recorder();
    await open_for(this.owner, {user: ann(), recordings: null, single: true});
    var recorder = contentGrabbersTarget().soundGrabber.controller;
    var raised = null, closed = [];
    swap(modalUtil, 'close', function(name) { closed.push(name); });
    assert.ok(button_by_text('Start Recording'), 'the recorder is open');
    recorder.set('model.pending_sound', true);
    try {
      recorder.set('model.sound', fake_sound('s40'));
    } catch(e) { raised = e.message; }
    assert.strictEqual(raised, null, 'saving raises nothing');
    assert.strictEqual(recorder.get('sound_recording'), null, 'the recorder is cleared');
    recorder.set('model.pending_sound', false);
    await settled();
    assert.deepEqual(closed, ['batch-recording'], 'the dialog closes, once');
  });

  QUnit.test('changing the person goes back to the list, so the recorder never covers their recording', async function(assert) {
    view_mode();
    as_supporter(this.owner, {'1_1': sams(), '1_2': [saved_recording('s32', 'cat', 'https://example.com/s32.mp3', ['board_buttons:tester/home:3'])]});
    ready_recorder();
    await open_phrase(this.owner, two_phrases);
    await record_for('ann');
    assert.deepEqual(recorded('cat'), [true], 'the list shows their recording');
    await click(rows_named('cat')[0]);
    assert.ok(button_by_text('Clear Sound'), 'and opening it shows it');
  });

  // A view-only supporter may see a communicator's recordings but not tag them (the server checks edit on the sound's
  // owner), so the dialog records into their own account, as it always has for them.
  QUnit.test('a view-only supporter on a communicator\'s page records for themselves', async function(assert) {
    var asked = [];
    as_supporter(this.owner, {});
    swap(Utils, 'all_pages', function(type, opts) { asked.push(opts.user_id); return RSVP.resolve([]); });
    await open_for(this.owner, {user: ann(false), recordings: [saved_recording('s33', 'goodbye', 'https://example.com/s33.mp3')], single: true});
    assert.strictEqual(document.querySelector('#for_user_id').textContent.trim(), 'me', 'the dropdown says so');
    assert.strictEqual(contentGrabbersTarget().soundGrabber.controller.get('user_id'), '1_1', 'and records for them');
    assert.deepEqual(asked, ['1_1'], 'with their own recordings, not the page\'s');
  });

  QUnit.test('changing the person while a recording uploads keeps its phrase open', async function(assert) {
    view_mode();
    as_supporter(this.owner, {});
    var recorder = await open_phrase(this.owner);
    recorder.set('model.pending_sound', true);
    await settled();
    await record_for('ann');
    assert.true(document.querySelector('.la-batch-recording-phrase-title').textContent.includes('cat'), 'the upload is not dropped');
  });

  var record_again = async function(id) {
    var recorder = contentGrabbersTarget().soundGrabber.controller;
    recorder.set('model.pending_sound', true);
    recorder.set('model.sound', fake_sound(id));
    recorder.set('model.pending_sound', false);
    await settled();
  };

  QUnit.test('an added phrase that is cleared and recorded again is still listed', async function(assert) {
    view_mode();
    await open_phrase(this.owner);
    await add_phrase('see you soon');
    await click(rows_named('see you soon')[0]);
    await record_again('s24');
    await click(button_by_text('Clear Sound'));
    await record_again('s25');
    await click('.la-batch-recording-back-btn');
    assert.deepEqual(recorded('see you soon'), [true]);
  });

  QUnit.test('Clear Sound still removes an added phrase', async function(assert) {
    view_mode();
    await open_phrase(this.owner);
    await add_phrase('see you soon');
    await click(rows_named('see you soon')[0]);
    await record_again('s26');
    await click(button_by_text('Clear Sound'));
    await click('.la-batch-recording-back-btn');
    assert.strictEqual(rows_named('see you soon').length, 0);
  });

  // While a recording uploads, leaving the phrase would drop it or let it land on another phrase.
  QUnit.test('while a recording uploads, Back is disabled and the recorder says it is uploading', async function(assert) {
    view_mode();
    var recorder = await open_phrase(this.owner);
    recorder.set('model.pending_sound', true);
    await settled();
    assert.true(document.querySelector('.la-batch-recording-back-btn').disabled, 'Back is disabled');
    assert.true(document.body.textContent.includes('Uploading...'), 'the recorder says it is uploading');
    recorder.set('model.sound', fake_sound('s6'));
    recorder.set('model.pending_sound', false);
    await settled();
    assert.false(document.querySelector('.la-batch-recording-back-btn').disabled, 'Back works again once it lands');
  });

  QUnit.test('outside edit mode, the recording is saved on its button', async function(assert) {
    editManager.controller = null;
    var recorder = await open_phrase(this.owner);
    assert.strictEqual(typeof (recorder || {}).get, 'function', 'the recorder is on screen');
    recorder.set('model.pending_sound', true);
    recorder.set('model.sound', fake_sound('s1'));
    recorder.set('model.pending_sound', false);
    await settled();
    assert.strictEqual(board_puts().length, 1, 'one save to the board');
    assert.deepEqual(board_puts()[0].opts.data.button, {id: 3, sound_id: 's1'});
    assert.strictEqual(changes.length, 0, 'not through the editor');
    assert.false(has_live_media());
    // the opener waits for this save before reloading the board (board-actions.js batch_recording)
    assert.strictEqual((opened_with.button_saves || []).length, 1, 'the save is kept on the modal options');
  });

  QUnit.test('in edit mode on this board, Save waits for the upload and it lands through the editor', async function(assert) {
    editManager.controller = EmberObject.create({model: EmberObject.create({id: '1_7'}), edit_mode: true});
    var recorder = await open_phrase(this.owner);
    recorder.set('model.pending_sound', true);
    assert.true(has_live_media(), 'board Save waits while it uploads');
    recorder.set('model.sound', fake_sound('s2'));
    recorder.set('model.pending_sound', false);
    await settled();
    assert.false(has_live_media(), 'the wait ends when it lands');
    assert.strictEqual(changes.length, 1, 'applied once through the editor');
    assert.strictEqual(String(changes[0].id), '3');
    assert.strictEqual(changes[0].opts.sound_id, 's2');
    assert.strictEqual(board_puts().length, 0, 'no direct save behind the editor\'s back');
  });

  // A board opened by its key keeps the key as its id and the server id on _actual_id
  // (serializers/application.js); the button-set phrase carries the server id.
  QUnit.test('in edit mode on a board opened by its key, the recording still lands through the editor', async function(assert) {
    var opened_by_key = this.owner.lookup('service:store').createRecord('board', {id: 'tester/home', _actual_id: '1_7'});
    editManager.controller = EmberObject.create({model: opened_by_key, edit_mode: true});
    var recorder = await open_phrase(this.owner);
    recorder.set('model.pending_sound', true);
    assert.true(has_live_media(), 'board Save waits while it uploads');
    recorder.set('model.sound', fake_sound('s3'));
    recorder.set('model.pending_sound', false);
    await settled();
    assert.false(has_live_media(), 'the wait ends when it lands');
    assert.strictEqual(changes.length, 1, 'applied once through the editor');
    assert.strictEqual(changes[0].opts.sound_id, 's3');
    assert.strictEqual(board_puts().length, 0, 'no direct save behind the editor\'s back');
  });

  // Leaving edit mode (or "Save without it") cancels every running upload (pending_media
  // cancel_pending_media): one that lands afterwards is dropped, never saved behind the editor.
  QUnit.test('in edit mode, a recording whose edit session ended before it landed is not saved anywhere', async function(assert) {
    var controller = EmberObject.create({model: EmberObject.create({id: '1_7'}), edit_mode: true});
    editManager.controller = controller;
    var recorder = await open_phrase(this.owner);
    recorder.set('model.pending_sound', true);
    assert.true(has_live_media());
    cancel_pending_media();
    controller.set('edit_mode', false);
    recorder.set('model.sound', fake_sound('s4'));
    recorder.set('model.pending_sound', false);
    await settled();
    assert.strictEqual(board_puts().length, 0, 'no direct save to the board');
    assert.strictEqual(changes.length, 0, 'not through the editor either');
    assert.false(has_live_media());
  });

  QUnit.test('in edit mode, a failed upload ends the wait and attaches nothing', async function(assert) {
    editManager.controller = EmberObject.create({model: EmberObject.create({id: '1_7'}), edit_mode: true});
    var recorder = await open_phrase(this.owner);
    recorder.set('model.pending_sound', true);
    assert.true(has_live_media());
    recorder.set('model.pending_sound', false);
    await settled();
    assert.false(has_live_media());
    assert.strictEqual(changes.length, 0);
    assert.strictEqual(board_puts().length, 0);
  });
});
