import * as QUnit from 'qunit';
import { setupTest } from '../../helpers';
import Log from 'frontend/models/log';

// Manual Log Session uploads what generate_obf returns. The server parses it as UTF-8, so a word
// with an accented letter, or a curly apostrophe from smart punctuation, must arrive as UTF-8.
QUnit.module('Unit | Model | log generate_obf', function(hooks) {
  setupTest(hooks);

  async function labels(file) {
    const text = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer());
    return JSON.parse(text).sessions[0].events.map((e) => e.label);
  }

  QUnit.test('an accented letter is uploaded as UTF-8', async function(assert) {
    const file = Log.generate_obf("café\nmamá", new Date('2026-12-30T10:00:00Z'));
    assert.strictEqual(file.type, 'text/plain');
    assert.deepEqual(await labels(file), ['café', 'mamá']);
  });

  QUnit.test('a curly apostrophe and other wide characters are uploaded as UTF-8', async function(assert) {
    const file = Log.generate_obf("it’s\n日本\n👍", new Date('2026-12-30T10:00:00Z'));
    assert.strictEqual(file.type, 'text/plain');
    assert.deepEqual(await labels(file), ['it’s', '日本', '👍']);
  });
});
