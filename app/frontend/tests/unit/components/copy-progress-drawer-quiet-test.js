import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { setupTest } from '../../helpers';

/* A QUIET COPY STAYS OUT OF SPEAK MODE (P11, docs/task-management/2026-12-13_start-talking-at-once.md). "Start talking
   now" reports its background copy of the starter board in the copy drawer as `quiet`: nothing may cover the board
   while the person speaks (Traci, 2026-11-16: nothing interrupts Speak Mode), so the drawer shows it only outside
   Speak Mode. Every other copy shows as before. */
module('Unit | Component | copy-progress-drawer quiet', function(hooks) {
  setupTest(hooks);

  function drawer(owner, speaking) {
    owner.unregister('service:app-state');
    owner.register('service:app-state', Service.extend({ speak_mode: speaking }));
    return owner.factoryFor('component:copy-progress-drawer').create();
  }

  test('a quiet copy shows outside Speak Mode and not in it; a normal copy shows in both', function(assert) {
    var progress = this.owner.lookup('service:copy-progress');
    var token = progress.minimize({ board_key: 'Vocal Flair 60', quiet: true });
    assert.true(progress.get('quiet'), 'recorded as quiet');
    assert.strictEqual(progress.get('percent'), null, 'no percentage');
    assert.false(drawer(this.owner, true).get('shown'), 'quiet, in Speak Mode: hidden');
    assert.true(drawer(this.owner, false).get('shown'), 'quiet, outside Speak Mode: shown');
    progress.dismiss(token);
    assert.false(progress.get('quiet'), 'dismiss clears it');
    progress.minimize({ board_key: 'a/b' });
    assert.false(progress.get('quiet'), 'a copy from the copy window is not quiet');
    assert.true(drawer(this.owner, true).get('shown'), 'normal copy, in Speak Mode: shown as before');
    progress.dismiss();
    assert.false(drawer(this.owner, false).get('shown'), 'nothing to report: hidden');
  });

  test('complete and fail clear the quiet mark', function(assert) {
    var progress = this.owner.lookup('service:copy-progress');
    var a = progress.minimize({ board_key: 'x', quiet: true });
    progress.complete(a, 'done', EmberObject.create({ key: 'a/b' }));
    assert.false(progress.get('quiet'));
    var b = progress.minimize({ board_key: 'x', quiet: true });
    progress.fail(b, 'no');
    assert.false(progress.get('quiet'));
    progress.dismiss();
  });
});
