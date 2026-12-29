import { module, test } from 'qunit';
import { protected_picture, walk_stores_picture } from 'frontend/utils/database_picture';

/* Which pictures the sync's board walk queues (2026-12-16, docs/task-management/2026-12-13_sync-rewritten-symbol-url.md).
 * A saved picture is not queued again, except that the Sync button queues a saved PROTECTED picture again, so a
 * picture saved while LessonPix access had lapsed (the server's fallback) is replaced once access is back.
 */
module('Unit | Utility | database_picture', function() {
  var PROTECTED = 'https://app.example.org/api/v1/users/1_1/protected_image/lessonpix/123?user_token=1_1-200-def';
  var PICTURE = 'https://example.com/pictures/dog.png';

  test('a protected picture is one our server answers for a user', function(assert) {
    assert.true(protected_picture(PROTECTED));
    assert.false(protected_picture(PICTURE));
    assert.false(protected_picture(null));
  });

  test('a picture with no saved copy is queued', function(assert) {
    assert.true(walk_stores_picture(false, PICTURE, false));
    assert.true(walk_stores_picture(false, PROTECTED, false));
  });

  test('a saved picture is not queued by an automatic sync', function(assert) {
    assert.false(walk_stores_picture(true, PICTURE, false));
    assert.false(walk_stores_picture(true, PROTECTED, null));
  });

  test('the Sync button queues a saved protected picture again, and only a protected one', function(assert) {
    assert.true(walk_stores_picture(true, PROTECTED, true));
    assert.true(walk_stores_picture(true, PROTECTED, 'all_reload'));
    assert.false(walk_stores_picture(true, PICTURE, true));
  });
});
