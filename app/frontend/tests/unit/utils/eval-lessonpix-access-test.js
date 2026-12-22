import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupTest } from '../../helpers';
import evaluation from 'frontend/utils/eval';

/* LESSONPIX IN THE EVAL'S SYMBOL ROTATION (docs/task-management/2026-12-07_lessonpix-own-account.md).
 * The symbols section ('auto' steps, utils/eval.js:1259-1262) rotates through every library NOT marked in
 * level.libraries_used (utils/eval.js:1556-1566). intro_board marks the libraries the account cannot use as
 * already used: PCS when the account has no PCS (eval.js:1101), but LessonPix when the account HAS LessonPix
 * (eval.js:1106), the opposite. So a LessonPix account never gets LessonPix and every other account does.
 * The account's access (evaluation.checks_for, eval.js:1403-1416) came from subscription.lessonpix, which the
 * own record never carries, and an online-only find_integration; it moves onto utils/symbol-access.js. */
module('Unit | Utility | eval LessonPix access', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.saved_checks = evaluation.checks_for;
    this.saved_app_state = evaluation._services.appState;
  });
  hooks.afterEach(function() {
    evaluation.checks_for = this.saved_checks;
    evaluation._services.appState = this.saved_app_state;
  });

  function libraries_skipped(user_id) {
    var level = [];
    evaluation.intro_board(level, { intro: 'symbols' }, user_id);
    return level.libraries_used || {};
  }

  test('the symbols section skips LessonPix for an account without it, and offers it to an account with it', function(assert) {
    evaluation.checks_for = { 'eval-lpx': { lessonpix: true }, 'eval-none': {} };
    assert.notOk(libraries_skipped('eval-lpx').lessonpix, 'an account with LessonPix gets LessonPix in the rotation');
    assert.true(!!libraries_skipped('eval-none').lessonpix, 'an account without LessonPix is not shown LessonPix');
  });

  test("the eval's library access comes from the shared helper", function(assert) {
    assert.strictEqual(typeof evaluation.library_checks_for, 'function', 'evaluation.library_checks_for exists');
    var checks_for = typeof evaluation.library_checks_for === 'function' ? evaluation.library_checks_for : function() { return undefined; };
    var lpx = EmberObject.create({ enabled_protected_sources: ['lessonpix'], subscription: {} });
    var extras = EmberObject.create({ enabled_protected_sources: ['lessonpix', 'pcs', 'symbolstix'], subscription: { extras_enabled: true } });
    var none = EmberObject.create({ enabled_protected_sources: [], subscription: {} });
    var cached = EmberObject.create({ subscription: { extras_enabled: true } });
    assert.deepEqual(checks_for(lpx), { lessonpix: true }, 'LessonPix only');
    assert.deepEqual(checks_for(extras), { lessonpix: true, pcs: true, pcs_hc: true, symbolstix: true }, 'extras');
    assert.deepEqual(checks_for(none), {}, 'neither');
    assert.deepEqual(checks_for(cached), { lessonpix: true, pcs: true, pcs_hc: true, symbolstix: true }, 'a record cached before the field');
  });

  /* The callback must fill checks_for from library_checks_for, not from subscription.lessonpix or an online-only
   * find_integration. The account below has subscription.lessonpix set and a find_integration that would answer
   * yes, but the server's list says no LessonPix; a second account has LessonPix only on the list. The callback
   * answers a non-premium account with its sign-in board, so the checks are made before that gate. */
  test('the eval callback takes the account\'s libraries from the reported list', function(assert) {
    var asked = 0;
    function account(attrs) {
      var u = EmberObject.create(Object.assign({ currently_premium_or_premium_supporter: false }, attrs));
      u.find_integration = function() { asked++; return RSVP.resolve({}); };
      return u;
    }
    var stale = account({ enabled_protected_sources: [], subscription: { lessonpix: true } });
    var listed = account({ enabled_protected_sources: ['lessonpix'], subscription: {} });
    var appState = EmberObject.create({ sessionUser: EmberObject.create({ id: 'eval-cb-1' }), currentUser: stale });
    evaluation._services.appState = appState;
    evaluation.checks_for = {};
    evaluation.callback('eval');
    assert.deepEqual(evaluation.checks_for['eval-cb-1'], {}, 'subscription.lessonpix is not read');
    appState.set('currentUser', listed);
    evaluation.callback('eval');
    assert.deepEqual(evaluation.checks_for['eval-cb-1'], { lessonpix: true }, 'the reported list is read, on every callback');
    assert.strictEqual(asked, 0, 'no find_integration request');
  });
});
