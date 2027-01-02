import { module, test } from 'qunit';
import $ from 'jquery';
import { setupTest } from '../../helpers';
import { queryLog } from 'frontend/tests/helpers/ember_helper';
import { saveHomeBoard } from 'frontend/utils/home_board';

/* A HOME BOARD SAVE THAT FAILS WHILE ONLINE (docs/task-management/2026-12-19_home-board-save-retry.md).
 * services/persistence.js#updateRecord keeps an offline save on the device for the next sync, but an online save that
 * fails only rejects, and saveHomeBoard (utils/home_board.js) gave up after one try with the new board left in memory
 * beside the error. These run the real record, the real adapter and the app's $.ajax wrapper (utils/extras.js); only
 * the network ($.realAjax) is replaced, by a small fake server that holds the user's stored home board, so each test sees
 * the error and the reload answers saveHomeBoard really gets. */
module('Unit | Utility | home board save retry', function(hooks) {
  setupTest(hooks);

  var original_real, original_real_lookup, original_online, persistence, server;

  var NEW = { id: '1_5', key: 'retrytest/new-home' };
  var OLD = { id: '1_4', key: 'retrytest/old-home' };
  var OTHER = { id: '1_6', key: 'retrytest/other-home' };
  var WAITS = [40, 40];

  /* Online without it reading as a reconnect (see preference-save-test.js#setOnline for why). */
  function setOnline(value) {
    if (persistence.stashes) { persistence.stashes._was_online = undefined; }
    persistence.set('online', value);
  }

  function board(b) {
    return { get: function(attr) { return attr === 'id' ? b.id : (attr === 'key' ? b.key : null); } };
  }

  function user_json() {
    return { user: { id: '1_81', user_name: 'retrytest', preferences: { home_board: server.home } } };
  }
  function ok_answer() {
    return $.Deferred().resolve(user_json(), 'success', { status: 200 }).promise();
  }
  /* jQuery's own failure shape: (xhr, textStatus, errorThrown). */
  function http_error(status) {
    var body = JSON.stringify({ error: 'failed ' + status });
    return $.Deferred().reject({ status: status, readyState: 4, responseText: body, responseJSON: JSON.parse(body) }, 'error', 'failed').promise();
  }
  function no_answer() {
    return $.Deferred().reject({ status: 0, readyState: 0 }, 'timeout', 'timeout').promise();
  }

  /* PUT answers, in turn (the last one repeats). Each gets the home board the PUT carried.
     'ok' stores it; 'dropped' answers 200 without storing it; a number fails with that status without storing;
     'commit500' stores it and still answers 500 (a Rack::Timeout after the save); 'none' is no answer at all.
     GET answers, in turn (default 'ok', the server's stored board): 'ok', a status number, 'none', or a function run
     first (to change something while the read is out) whose return value is then the answer.
     `after_first_put` runs 5 ms after the first PUT; `server.hook_ran` records that it did, so a test cannot pass
     without the change it makes. The session record saves to /users/self, which the server maps to the signed-in
     account (app/controllers/application_controller.rb:268), so both paths reach the same user here. */
  function serve(put_answers, after_first_put, get_answers) {
    $.realAjax = function(options) {
      if (/\/api\/v1\/users\/(1_81|self)(\?|$)/.test(options.url) && options.type === 'PUT') {
        var body = typeof options.data === 'string' ? JSON.parse(options.data) : options.data;
        var sent = body && body.user && body.user.preferences && body.user.preferences.home_board;
        var answer = put_answers[Math.min(server.puts.length, put_answers.length - 1)];
        server.puts.push(sent && sent.key);
        server.put_urls.push(options.url);
        if (server.puts.length === 1 && after_first_put) {
          setTimeout(function() { server.hook_ran = true; after_first_put(); }, 5);
        }
        if (answer === 'ok') { server.home = sent; return ok_answer(); }
        if (answer === 'dropped') { return ok_answer(); }
        if (answer === 'commit500') { server.home = sent; return http_error(500); }
        if (answer === 'none') { return no_answer(); }
        return http_error(answer);
      }
      if (/\/api\/v1\/users\//.test(options.url) && options.type === 'GET') {
        var list = get_answers || ['ok'];
        var get_answer = list[Math.min(server.gets.length, list.length - 1)];
        server.gets.push({ url: options.url, timeout: options.timeout, attempt: options.attempt });
        if (typeof get_answer === 'function') { get_answer = get_answer() || 'ok'; }
        if (get_answer === 'none') { return no_answer(); }
        if (typeof get_answer === 'number') { return http_error(get_answer); }
        return ok_answer();
      }
      return $.Deferred().reject({ status: 0, readyState: 0 }, 'error', 'unexpected request ' + options.type + ' ' + options.url).promise();
    };
  }

  function user_with_home(context, home_board) {
    server.home = home_board;
    var store = context.owner.lookup('service:store');
    store.push({ data: { id: '1_81', type: 'user', attributes: { user_name: 'retrytest', preferences: { home_board: home_board } } } });
    return store.peekRecord('user', '1_81');
  }
  /* The signed-in person's own record, as the app holds it: id 'self', the real id in `_actual_id`
     (serializers/application.js normalizeResponse). */
  function self_with_home(context, home_board) {
    server.home = home_board;
    var store = context.owner.lookup('service:store');
    store.push({ data: { id: 'self', type: 'user', attributes: { user_name: 'retrytest', _actual_id: '1_81', preferences: { home_board: home_board } } } });
    return store.peekRecord('user', 'self');
  }

  async function failure_of(promise) {
    try { await promise; } catch (e) { return e || 'rejected'; }
    return null;
  }

  hooks.beforeEach(function() {
    persistence = this.owner.lookup('service:persistence');
    original_online = persistence.get('online');
    original_real = $.realAjax;
    original_real_lookup = queryLog.real_lookup;
    queryLog.real_lookup = true; // the test adapter (tests/helpers/ember_helper.js) passes through to the real one
    server = { home: null, puts: [], put_urls: [], gets: [], hook_ran: false };
    setOnline(true);
  });

  hooks.afterEach(function() {
    $.realAjax = original_real;
    queryLog.real_lookup = original_real_lookup;
    setOnline(original_online);
  });

  test('a 5xx, then a save that works: tried again, and the board is kept', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([503, 'ok']);
    var saved = await saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS });
    assert.deepEqual(server.puts, [NEW.key, NEW.key], 'one failed PUT, then one that worked');
    assert.deepEqual(saved.get('preferences.home_board'), NEW);
  });

  test('a 429 is tried again too', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([429, 'ok']);
    await saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS });
    assert.strictEqual(server.puts.length, 2);
  });

  test('a 5xx every time: three tries, then the screen shows what the server has', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([500]);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'it fails');
    assert.strictEqual(server.puts.length, 3, 'the first try and two more');
    assert.deepEqual(user.get('preferences.home_board'), OLD, 'no board the server does not have');
  });

  test('a 500 that came after the server saved the board: no second PUT, and it succeeds', async function(assert) {
    var user = user_with_home(this, OLD);
    serve(['commit500']);
    var saved = await saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS });
    assert.strictEqual(server.puts.length, 1, 'the reload showed it was stored');
    assert.deepEqual(saved.get('preferences.home_board'), NEW);
  });

  test('a 4xx is not tried again, and the screen shows what the server has', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([400, 'ok']);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'it fails');
    assert.strictEqual(server.puts.length, 1, 'one PUT only');
    assert.deepEqual(user.get('preferences.home_board'), OLD);
  });

  /* utils/extras.js already sends a PUT that got no answer once more after 500 ms. Retrying here as well would multiply
     requests (learnings-archive/2026-12.md, "The ajax layer already retries once"). */
  test('no answer at all is resent by the ajax layer only, not again here', async function(assert) {
    var user = user_with_home(this, OLD);
    serve(['none']);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'it fails');
    assert.strictEqual(server.puts.length, 2, 'the try and the ajax layer\'s own resend');
    assert.deepEqual(user.get('preferences.home_board'), OLD);
  });

  test('a 200 that did not store the board is not tried again', async function(assert) {
    var user = user_with_home(this, OLD);
    serve(['dropped']);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    var error_name = err ? err.error : null;
    assert.strictEqual(error_name, 'home_board_not_saved');
    assert.strictEqual(server.puts.length, 1, 'one PUT only');
  });

  test('past the time limit, a 5xx is not tried again', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([503, 'ok']);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS, retry_budget_ms: 0 }));
    assert.ok(err, 'it fails');
    assert.strictEqual(server.puts.length, 1);
  });

  /* The copy flow reloads the user 100 ms after its job finishes (utils/edit_manager.js), so a reload can land in the
     pause and put the server's old board in memory. The retry must still send THIS board. */
  test('a reload during the pause: the retry still sends this board', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([503, 'ok'], function() { user.set('preferences', { home_board: { id: OLD.id, key: OLD.key } }); });
    var saved = await saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS });
    assert.true(server.hook_ran, 'the reload happened during the pause');
    assert.deepEqual(server.puts, [NEW.key, NEW.key], 'the second PUT carried this board, not the reloaded old one');
    assert.deepEqual(saved.get('preferences.home_board'), NEW);
  });

  /* The newer pick's own save has not reached the server yet (it still holds OLD), so only the in-memory check can tell:
     a reload here would replace the newer pick in memory, and a retry would send this board over it. */
  test('a newer pick during the pause is left alone: no retry over it, nothing put back', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([503, 'ok'], function() {
      user.set('preferences.home_board', OTHER);
    });
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'this pick fails');
    assert.true(server.hook_ran, 'the newer pick was made during the pause');
    assert.deepEqual(server.puts, [NEW.key], 'no retry over the newer pick');
    assert.deepEqual(user.get('preferences.home_board'), OTHER, 'the newer pick stays');
  });

  test('offline during the pause: no queued retry, and the earlier board is put back', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([503, 'ok'], function() { setOnline(false); });
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'it fails instead of reporting a queued save as done');
    assert.true(server.hook_ran, 'the device went offline during the pause');
    assert.strictEqual(server.puts.length, 1, 'no second PUT');
    assert.deepEqual(user.get('preferences.home_board'), OLD);
  });

  /* The signed-in person's own record (second review, finding 1): the server's answer carries the real id, so it must be
     read, not pushed into the store, or it lands on another record and this one keeps the board that failed. */
  test('own record, a 5xx every time: it fails, and the screen shows what the server has', async function(assert) {
    var user = self_with_home(this, OLD);
    serve([503]);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'it fails');
    assert.strictEqual(server.puts.length, 3, 'the first try and two more');
    assert.deepEqual(user.get('preferences.home_board'), OLD);
    assert.strictEqual(this.owner.lookup('service:store').peekRecord('user', '1_81'), null, 'no second copy of the user');
  });

  test('own record, a 4xx: it fails', async function(assert) {
    var user = self_with_home(this, OLD);
    serve([400]);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'it fails');
    assert.strictEqual(server.puts.length, 1);
    assert.deepEqual(user.get('preferences.home_board'), OLD);
  });

  test('own record, no answer: it fails', async function(assert) {
    var user = self_with_home(this, OLD);
    serve(['none']);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'it fails');
    assert.deepEqual(user.get('preferences.home_board'), OLD);
  });

  test('own record, a 500 after the server saved it: it succeeds with one PUT', async function(assert) {
    var user = self_with_home(this, OLD);
    serve(['commit500']);
    var saved = await saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS });
    assert.strictEqual(server.puts.length, 1);
    assert.deepEqual(saved.get('preferences.home_board'), NEW);
  });

  /* Finding 2: the read is one try with its own short limit, even once the time budget is spent (a limit of 0 would
     become 45 s in utils/persistence.js#ajax, and a negative one sets no timer at all). */
  test('the server read is one short try, to the real account', async function(assert) {
    var user = self_with_home(this, OLD);
    serve([503], null, ['none']);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS, retry_budget_ms: 0 }));
    assert.ok(err, 'it fails');
    assert.strictEqual(server.gets.length, 1, 'no resend of the read');
    assert.ok(/\/api\/v1\/users\/1_81$/.test(server.gets[0].url), 'the read names the real account, not self: ' + server.gets[0].url);
    assert.strictEqual(server.gets[0].attempt, 3, 'marked as the only attempt (utils/extras.js resends while attempt <= 2)');
    var limit = server.gets[0].timeout;
    assert.ok(limit > 0, 'a limit of its own, above 0: ' + limit);
    assert.ok(limit <= 8000, 'and at most 8 s: ' + limit);
  });

  test('a failed read during the pause: tried again anyway', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([503, 'ok'], null, [500, 'ok']);
    var saved = await saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS });
    assert.strictEqual(server.puts.length, 2);
    assert.deepEqual(saved.get('preferences.home_board'), NEW);
  });

  test('another board on the server by the end of the pause: no retry, and the screen shows it', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([503, 'ok'], function() { server.home = OTHER; });
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'this pick fails');
    assert.true(server.hook_ran);
    assert.strictEqual(server.puts.length, 1, 'no retry over the other board');
    assert.deepEqual(user.get('preferences.home_board'), OTHER);
  });

  test('a 4xx with another board on the server: the screen shows it', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([400], null, [function() { server.home = OTHER; }]);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'it fails');
    assert.deepEqual(user.get('preferences.home_board'), OTHER);
  });

  test('offline while the read is out: no retry that would be queued and reported as done', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([503, 'ok'], null, [function() { setOnline(false); return 'none'; }]);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'it fails');
    assert.strictEqual(server.puts.length, 1, 'no second PUT');
  });

  test('a newer pick while the read is out: no retry over it, and it stays', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([503, 'ok'], null, [function() { user.set('preferences.home_board', OTHER); }]);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'this pick fails');
    assert.strictEqual(server.puts.length, 1, 'no retry over the newer pick');
    assert.deepEqual(user.get('preferences.home_board'), OTHER);
  });

  /* Sign-out unloads the store (services/session.js); a retry after that would PUT to /users/self, which after the next
     sign-in is someone else (second review, finding 4). */
  test('signed out while the read is out: no further PUT', async function(assert) {
    var user = self_with_home(this, OLD);
    var store = this.owner.lookup('service:store');
    serve([503, 'ok'], null, [function() { store.unloadAll('user'); return 500; }]);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'it fails');
    assert.strictEqual(server.puts.length, 1, 'no PUT after the sign-out');
  });

  /* No answer to the PUT and none to the read: whether the board was stored is unknown, so memory is left as it was
     (as develop leaves it) rather than set back to a board the server may no longer hold. */
  test('no answer and the read fails too: memory is left alone', async function(assert) {
    var user = user_with_home(this, OLD);
    serve(['none'], null, ['none']);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'it fails');
    assert.deepEqual(user.get('preferences.home_board').key, NEW.key);
  });

  test('an error answer and the read fails: the earlier board is put back', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([400], null, [500]);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS }));
    assert.ok(err, 'it fails');
    assert.deepEqual(user.get('preferences.home_board'), OLD);
  });

  /* Re-picking the board that is already home, with another language (third review, finding 1): the same id and key are
     on the server either way, so only the language shows whether this save was stored (process_home_board in
     app/models/user.rb stores the locale as sent). */
  test('the same board in another language, a 5xx every time: it fails, and the stored language stays', async function(assert) {
    var user = user_with_home(this, { id: NEW.id, key: NEW.key, locale: 'en' });
    serve([503]);
    var err = await failure_of(saveHomeBoard(user, board(NEW), 'es', { retry_waits: WAITS }));
    assert.ok(err, 'it fails');
    assert.strictEqual(server.puts.length, 3, 'the first try and two more');
    assert.strictEqual(user.get('preferences.home_board.locale'), 'en');
  });

  test('the same board in another language, a 5xx then a save that works: tried again', async function(assert) {
    var user = user_with_home(this, { id: NEW.id, key: NEW.key, locale: 'en' });
    serve([503, 'ok']);
    var saved = await saveHomeBoard(user, board(NEW), 'es', { retry_waits: WAITS });
    assert.strictEqual(server.puts.length, 2, 'the read showed the old language, so the save was sent again');
    assert.strictEqual(saved.get('preferences.home_board.locale'), 'es');
  });

  /* R1 (whole-PR review 12-22; Codex review on PR #1629): the server holds this pick, but memory was meanwhile replaced
     by the server's unchanged old data (the copy flow's user.reload() in utils/edit_manager.js). A success must leave
     memory on this pick, or the next save of the user sends the old board back. */
  test('a 500 after the server saved it, with a reload during the pause: it succeeds, and memory shows this board', async function(assert) {
    var user = user_with_home(this, OLD);
    serve(['commit500'], function() { user.set('preferences', { home_board: { id: OLD.id, key: OLD.key } }); });
    await saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS });
    assert.true(server.hook_ran, 'the reload happened during the pause');
    assert.strictEqual(server.puts.length, 1, 'no second PUT');
    assert.strictEqual(user.get('preferences.home_board.key'), NEW.key, 'memory shows the board the server holds');
  });

  test('a 500 after the server saved it, with a reload while the last read is out: memory shows this board', async function(assert) {
    var user = user_with_home(this, OLD);
    var reloaded = false;
    serve(['commit500'], null, [function() { reloaded = true; user.set('preferences', { home_board: { id: OLD.id, key: OLD.key } }); }]);
    await saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS, retry_budget_ms: 0 });
    assert.true(reloaded, 'the reload happened while the read was out');
    assert.strictEqual(user.get('preferences.home_board.key'), NEW.key, 'memory shows the board the server holds');
  });

  /* R1, the same race the other way round: the reload answers after the server stored this pick, so memory already shows
     it (a copy, not this call's object). That is still this pick, not a newer one: the call succeeds. */
  test('a 500 after the server saved it, with a reload that shows it: it succeeds', async function(assert) {
    var user = user_with_home(this, OLD);
    serve(['commit500'], function() { user.set('preferences', { home_board: { id: NEW.id, key: NEW.key } }); });
    var saved = await saveHomeBoard(user, board(NEW), null, { retry_waits: WAITS });
    assert.true(server.hook_ran, 'the reload happened during the pause');
    assert.strictEqual(server.puts.length, 1, 'no second PUT');
    assert.strictEqual(saved.get('preferences.home_board.key'), NEW.key);
  });

  /* R3: no retry starts once the time budget is spent, even when it was not spent before the pause. */
  test('the budget runs out during the pause: no retry, and the screen shows what the server has', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([503, 'ok']);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: [500, 500], retry_budget_ms: 300 }));
    assert.ok(err, 'it fails');
    assert.strictEqual(server.puts.length, 1, 'no save started after the budget');
    assert.strictEqual(server.gets.length, 1, 'and no further read: the pause read is used');
    assert.strictEqual(user.get('preferences.home_board.key'), OLD.key);
  });

  test('the budget runs out during the pause and the read fails: no retry, and the earlier board is put back', async function(assert) {
    var user = user_with_home(this, OLD);
    serve([503, 'ok'], null, [500]);
    var err = await failure_of(saveHomeBoard(user, board(NEW), null, { retry_waits: [500, 500], retry_budget_ms: 300 }));
    assert.ok(err, 'it fails');
    assert.strictEqual(server.puts.length, 1, 'no save started after the budget');
    assert.deepEqual(user.get('preferences.home_board'), OLD);
  });
});
