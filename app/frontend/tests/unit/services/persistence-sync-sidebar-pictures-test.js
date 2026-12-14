import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import Button from 'frontend/utils/button';
import { placeholder_picture, sidebar_pictures_without_boards } from 'frontend/utils/sidebar_pictures';

/* The sidebar's "Alert" button opens no board, so the sync, which saves a sidebar picture only when it visits that
 * entry's board, never saved its picture: offline it showed a placeholder, and on a shared device (no offline app
 * copy) a broken-picture icon, because the placeholder itself was not on the device either. Seen on dev 2026-12-07
 * (sarah_chen_slp, Android emulator, Crisis Vocabulary open offline). */
module('Unit | Service | persistence sync sidebar pictures', function(hooks) {
  setupTest(hooks);

  var ALERT = 'https://example.com/libraries/arasaac/to%20sound.png';
  function service(owner, download) {
    var p = owner.lookup('service:persistence');
    p.set('optional_picture_ms', 50);
    p.store_url_quick_check = function() { return false; };
    p.store_url_now = function() { return RSVP.resolve({}); }; // the profile picture (none here)
    p.store_url = download;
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
      { name: 'Twice', special: true, image: 'https://example.com/b.png' },
      { name: 'Twice again', special: true, image: 'https://example.com/b.png' }
    ]);
    assert.deepEqual(sidebar_pictures_without_boards(u), ['https://example.com/b.png']);
    assert.deepEqual(sidebar_pictures_without_boards(user(undefined)), [], 'no sidebar');
  });

  test('the placeholder is saved, under the address a broken picture is swapped for', async function(assert) {
    var asked = [];
    var p = service(this.owner, function(url) { asked.push(url); return RSVP.resolve({ url: url }); });
    await p.sync_user(user([]), []);
    assert.true(asked.includes(placeholder_picture()), 'saved');
    var img = document.createElement('img');
    img.src = 'https://example.com/missing.png';
    Button.broken_image(img);
    assert.strictEqual(img.getAttribute('src'), placeholder_picture(), 'the same address broken_image uses');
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
    p.store_url = function() { return new RSVP.Promise(function() { }); };
    assert.strictEqual(await rejects(p.sync_user(user(default_sidebar), [])), null, 'no answer');
  });

  test('a full device still fails it', async function(assert) {
    var p = service(this.owner, function() { return RSVP.reject({ quota_maxed: true }); });
    var err = await rejects(p.sync_user(user(default_sidebar), []));
    assert.ok(err, 'it failed');
    assert.strictEqual(err.error, 'failed to save user avatar, storage is full');
  });
});
