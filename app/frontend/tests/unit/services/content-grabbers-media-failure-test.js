import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import contentGrabbers from 'frontend/utils/content_grabbers';
import modal from 'frontend/utils/modal';

/* #1399 section 6. A failed upload or media-settings save opened a native alert(), which blocks the page
 * (it froze an automated test browser twice). Each one is now the app's error toast (modal.error ->
 * app_state.show_toast), kept up 8 seconds, saying what happened to the button. These cover the three
 * license-settings saves, which no other test reached; the upload failures are covered in
 * tests/utils/picture_grabber-test.js and video_grabber-test.js. */
module('Unit | Service | content-grabbers media failure notices', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.notices = [];
    this.blocked = false;
    this.originals = { error: modal.error, alert: window.alert };
    modal.error = (text, below_header, sticky, opts) => { this.notices.push([text, opts && opts.timeout]); };
    window.alert = () => { this.blocked = true; };
    contentGrabbers.pictureGrabber._activeImageSavePromise = null;
  });

  hooks.afterEach(function() {
    modal.error = this.originals.error;
    window.alert = this.originals.alert;
    contentGrabbers.pictureGrabber._activeImageSavePromise = null;
    contentGrabbers.unlink();
    contentGrabbers.videoGrabber.controller = null;
  });

  var settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  var failingMedia = (license) => EmberObject.create({ license: license, permissions: { edit: true }, save: () => RSVP.reject({}) });

  test('a picture license that does not save says so, names the button, and does not block', async function(assert) {
    var model = EmberObject.create({ id: '7', label: 'cup', image: failingMedia({ type: 'CC BY' }) });
    contentGrabbers.pictureGrabber.controller = EmberObject.create({ model: model, original_image_license: { type: 'private' } });
    contentGrabbers.pictureGrabber.save_pending();
    await settle();
    assert.deepEqual(this.notices, [["The license details for the picture on \"cup\" did not save. The picture itself is unchanged.", 8000]]);
    assert.false(this.blocked, 'no blocking alert');
  });

  test('a sound license that does not save says so and names the button', async function(assert) {
    var model = EmberObject.create({ id: '7', label: 'cup', sound: failingMedia({ type: 'CC BY' }) });
    contentGrabbers.soundGrabber.controller = EmberObject.create({ model: model, original_sound_license: { type: 'private' } });
    contentGrabbers.soundGrabber.save_pending();
    await settle();
    assert.deepEqual(this.notices, [["The license details for the sound on \"cup\" did not save. The sound itself is unchanged.", 8000]]);
    assert.false(this.blocked);
    assert.false(model.get('pending_sound'));
  });

  test('a button with no label gets the same message without a name', async function(assert) {
    var model = EmberObject.create({ id: '7', label: '', image: failingMedia({ type: 'CC BY' }) });
    contentGrabbers.pictureGrabber.controller = EmberObject.create({ model: model, original_image_license: { type: 'private' } });
    contentGrabbers.pictureGrabber.save_pending();
    await settle();
    assert.deepEqual(this.notices, [["The license details for the picture did not save. The picture itself is unchanged.", 8000]]);
  });

  test('a video license that does not save says so', async function(assert) {
    var controller = EmberObject.create({ video: failingMedia({ type: 'CC BY' }), original_video_license: { type: 'private' } });
    contentGrabbers.videoGrabber.controller = controller;
    contentGrabbers.videoGrabber.save_pending();
    await settle();
    assert.deepEqual(this.notices, [["The video's license details did not save. The video itself is unchanged.", 8000]]);
    assert.false(this.blocked);
    assert.false(controller.get('pending_video'));
  });

  test('if the message itself cannot be shown, the failure path still finishes', async function(assert) {
    modal.error = () => { throw "must call setup before trying to show a flash message"; };
    // The sound path raises its saving flag before the save and lowers it only after the notice.
    var model = EmberObject.create({ id: '7', label: 'cup', sound: failingMedia({ type: 'CC BY' }) });
    contentGrabbers.soundGrabber.controller = EmberObject.create({ model: model, original_sound_license: { type: 'private' } });
    contentGrabbers.soundGrabber.save_pending();
    await settle();
    assert.false(model.get('pending_sound'), 'the saving flag is still cleared');
    assert.false(this.blocked);
  });

  /* Adversarial review of 7b4b0b140: i18n.t escapes interpolated values and the toast escapes again, so
   * a label like don't showed as don&#39;t; and a license save that fails after the dialog moved to
   * another button named that other button. */
  test('a label with an apostrophe or quote shows exactly as typed', async function(assert) {
    var model = EmberObject.create({ id: '7', label: "don't say \"hi\" & go", image: failingMedia({ type: 'CC BY' }) });
    contentGrabbers.pictureGrabber.controller = EmberObject.create({ model: model, original_image_license: { type: 'private' } });
    contentGrabbers.pictureGrabber.save_pending();
    await settle();
    assert.deepEqual(this.notices, [["The license details for the picture on \"don't say \"hi\" & go\" did not save. The picture itself is unchanged.", 8000]]);
  });

  test('a license save that fails after the dialog moved on names the button it was for', async function(assert) {
    var save = RSVP.defer();
    var image = EmberObject.create({ license: { type: 'CC BY' }, permissions: { edit: true }, save: () => save.promise });
    var cup = EmberObject.create({ id: '7', label: 'cup', image: image });
    contentGrabbers.pictureGrabber.controller = EmberObject.create({ model: cup, original_image_license: { type: 'private' } });
    contentGrabbers.pictureGrabber.save_pending();
    // Button Settings moves to the next button (components/button-settings.js `move` -> contentGrabbers.setup).
    contentGrabbers.pictureGrabber.controller = EmberObject.create({ model: EmberObject.create({ id: '8', label: 'hat' }) });
    save.reject({});
    await settle();
    assert.deepEqual(this.notices, [["The license details for the picture on \"cup\" did not save. The picture itself is unchanged.", 8000]]);
  });
});
