import * as QUnit from 'qunit';
import RSVP from 'rsvp';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import Log from 'frontend/models/log';
import contentGrabbers from 'frontend/utils/content_grabbers';
import modal from 'frontend/utils/modal';

// A finished import used to close whatever dialog was open, for instance a note being typed.
QUnit.module('Unit | Model | log import dialog', function(hooks) {
  setupTest(hooks);
  let opened, open_dialog, closed, upload;

  hooks.beforeEach(function() {
    closed = 0;
    upload = RSVP.defer();
    stub(modal, 'open', function(name) { opened = open_dialog = name; });
    stub(modal, 'is_open', function(name) { return name === open_dialog; });
    stub(modal, 'close', function() { closed++; open_dialog = null; });
    stub(contentGrabbers, 'upload_for_processing', function() { return upload.promise; });
  });

  hooks.afterEach(function() {
    restoreStubs();
  });

  QUnit.test('a finished import closes its own dialog', async function(assert) {
    const done = Log.import({}, 'unspecified', '1_10');
    assert.strictEqual(opened, 'modals/importing-logs');
    upload.resolve(['1_1']);
    assert.deepEqual(await done, ['1_1']);
    assert.strictEqual(closed, 1);
  });

  QUnit.test('a finished import leaves a dialog opened after it was closed', async function(assert) {
    const done = Log.import({}, 'unspecified', '1_10');
    open_dialog = 'record-note';
    upload.resolve(['1_1']);
    await done;
    assert.strictEqual(closed, 0);
    assert.strictEqual(open_dialog, 'record-note');
  });
});
