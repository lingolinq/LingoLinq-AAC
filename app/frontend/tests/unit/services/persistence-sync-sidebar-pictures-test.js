import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { sidebar_pictures_without_boards } from 'frontend/utils/sidebar_pictures';

/* The sidebar's "Alert" button opens no board, so the sync, which saves a sidebar picture only when it visits that
 * entry's board, never saved its picture: offline it showed a placeholder, and on a shared device (no offline app
 * copy) a broken-picture icon. Seen on dev 2026-12-07
 * (sarah_chen_slp, Android emulator, Crisis Vocabulary open offline). */
module('Unit | Service | persistence sync sidebar pictures', function(hooks) {
  setupTest(hooks);

  var ALERT = 'https://example.com/libraries/arasaac/to%20sound.png';
  function service(owner, download) {
    var p = owner.lookup('service:persistence');
    p.set('optional_picture_ms', 50);
    p.store_url_quick_check = function() { return false; };
    p.store_url_now = download; // a timed step's direct download (the profile picture, and the sidebar pictures through save_or_join)
    p.store_url = function() { throw new Error('the queued store_url is not used inside "sync user data"'); };
    return p;
  }
  function user(sidebar) {
    return EmberObject.create({ id: '9921_1', user_name: 'sam', fresh: true, sync_stamp: 's', preferences: { sidebar_boards: sidebar } });
  }
  var default_sidebar = [
    { name: 'Yes/No', key: 'example/yesno', image: 'https://example.com/yes.png' },
    { name: 'Alert', special: true, alert: true, image: ALERT }
  ];
  async function rejects(promise) {
    try { await promise; return null; } catch(e) { return e || {}; }
  }

  test('the Alert button\'s picture is saved and kept', async function(assert) {
    var asked = [];
    var p = service(this.owner, function(url) { asked.push(url); return RSVP.resolve({ url: url }); });
    var ids = [];
    await p.sync_user(user(default_sidebar), ids);
    assert.true(asked.includes(ALERT), 'saved');
    assert.true(ids.includes('dataCache_' + ALERT), 'kept');
  });

  test('a sidebar board\'s picture is left to that board\'s visit', async function(assert) {
    var asked = [];
    var p = service(this.owner, function(url) { asked.push(url); return RSVP.resolve({ url: url }); });
    await p.sync_user(user(default_sidebar), []);
    assert.false(asked.includes('https://example.com/yes.png'));
  });

  test('a hidden entry\'s picture is not saved; neither is one that is not a web address', function(assert) {
    var u = user([
      { name: 'Alert', alert: true, special: true, hidden: true, image: ALERT },
      { name: 'Local', special: true, image: 'data:image/png;base64,AAAA' },
      { name: 'Not text', special: true, image: { url: 'https://example.com/c.png' } },
      { name: 'Twice', special: true, image: 'https://example.com/b.png' },
      { name: 'Twice again', special: true, image: 'https://example.com/b.png' }
    ]);
    assert.deepEqual(sidebar_pictures_without_boards(u), ['https://example.com/b.png']);
    assert.deepEqual(sidebar_pictures_without_boards(user(undefined)), [], 'no sidebar');
  });

  test('a picture already on the device is not asked for again, and is still kept', async function(assert) {
    var asked = [];
    var p = service(this.owner, function(url) { asked.push(url); return RSVP.resolve({ url: url }); });
    p.store_url_quick_check = function() { return true; };
    var ids = [];
    await p.sync_user(user(default_sidebar), ids);
    assert.deepEqual(asked, []);
    assert.true(ids.includes('dataCache_' + ALERT));
  });

  test('a sidebar picture that fails or never answers does not fail "sync user data"', async function(assert) {
    var p = service(this.owner, function() { return RSVP.reject({ error: 'URL lookup failed during proxy' }); });
    assert.strictEqual(await rejects(p.sync_user(user(default_sidebar), [])), null, 'failed picture');
    p.store_url_now = function() { return new RSVP.Promise(function() { }); };
    assert.strictEqual(await rejects(p.sync_user(user(default_sidebar), [])), null, 'no answer');
  });

  test('two accounts syncing at once download the same Alert picture once', async function(assert) {
    var asked = [];
    var p = service(this.owner, function(url) {
      asked.push(url);
      return new RSVP.Promise(function(resolve) { setTimeout(function() { resolve({ url: url }); }, 20); });
    });
    await RSVP.all([p.sync_user(user(default_sidebar), []), p.sync_user(user(default_sidebar), [])]);
    assert.deepEqual(asked, [ALERT]);
  });

  test('on a first sync, with the profile picture to save too, a full device still fails it', async function(assert) {
    var p = service(this.owner, function(url) { return url === ALERT ? RSVP.reject({ quota_maxed: true }) : RSVP.resolve({ url: url }); });
    var u = user(default_sidebar);
    u.set('avatar_url', 'https://example.com/me.png');
    var err = await rejects(p.sync_user(u, []));
    assert.ok(err, 'it failed');
    assert.strictEqual(err.error, 'failed to save user avatar, storage is full');
  });

  test('a full device still fails it', async function(assert) {
    var p = service(this.owner, function() { return RSVP.reject({ quota_maxed: true }); });
    var err = await rejects(p.sync_user(user(default_sidebar), []));
    assert.ok(err, 'it failed');
    assert.strictEqual(err.error, 'failed to save user avatar, storage is full');
  });
});
