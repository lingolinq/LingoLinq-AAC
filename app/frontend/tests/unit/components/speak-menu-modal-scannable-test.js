import { setupTest } from 'frontend/tests/helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import * as QUnit from 'qunit';
import modalUtil from 'frontend/utils/modal';
import Button from 'frontend/utils/button';
import LingoLinq from 'frontend/app';

/*
 * LL-a0ec88c9c7: switch scanning stops inside the Big Button and GIF modals.
 *
 * Every modal open stops the scanner, and utils/modal.js#open (and services/modal.js#open)
 * restart it only when the modal has scannable targets AND was opened with
 * `scannable: true`. Big Button and GIF already have the `.modal_targets .btn` markup, so the
 * missing half was the flag: these openers passed `{ text, text_only }` or nothing at all,
 * and a switch user was left in a modal with nothing highlighted and no way to act.
 *
 * Each test drives the real opener and asserts on the options the modal was opened with,
 * because that object is exactly what the restart check reads.
 */
QUnit.module('Unit | Component | speak-menu modals keep switch scanning', function(hooks) {
  setupTest(hooks);
  hooks.afterEach(function() { restoreStubs(); });

  function captureOpens() {
    var opens = [];
    stub(modalUtil, 'open', function(template, options) {
      opens.push({ template: template, options: options });
    });
    stub(modalUtil, 'close', function() {});
    return opens;
  }

  function opened(opens, template) {
    return opens.filter(function(o) { return o.template === template; });
  }

  function speakMenu(owner) {
    var comp = owner.factoryFor('component:speak-menu').create();
    stub(comp.get('modal'), 'close', function() {});
    return comp;
  }

  QUnit.test('Speak Options "Big Button" opens it scannable', function(assert) {
    var opens = captureOpens();
    var comp = speakMenu(this.owner);
    comp.send('button_event', 'speakMenuSelect', 'menu_repeat_text', {});
    var hits = opened(opens, 'modals/big-button');
    assert.strictEqual(hits.length, 1, 'Big Button opened once');
    assert.true(!!(hits[0] && hits[0].options && hits[0].options.scannable),
      'opened with scannable: true so the scanner restarts inside it');
    comp.destroy();
  });

  QUnit.test('Repeat swiped south (Big Button) opens it scannable', function(assert) {
    var opens = captureOpens();
    var comp = speakMenu(this.owner);
    comp.send('button_event', 'speakMenuSelect', 'menu_repeat_button', { swipe_direction: 's' });
    var hits = opened(opens, 'modals/big-button');
    assert.strictEqual(hits.length, 1, 'Big Button opened once');
    assert.true(!!(hits[0] && hits[0].options && hits[0].options.scannable),
      'opened with scannable: true so the scanner restarts inside it');
    comp.destroy();
  });

  QUnit.test('Speak Options GIF opens it scannable', function(assert) {
    var opens = captureOpens();
    var comp = speakMenu(this.owner);
    comp.send('button_event', 'speakMenuSelect', 'menu_repeat_gif', {});
    var hits = opened(opens, 'modals/gif');
    assert.strictEqual(hits.length, 1, 'GIF modal opened once');
    assert.true(!!(hits[0] && hits[0].options && hits[0].options.scannable),
      'opened with scannable: true so the scanner restarts inside it');
    comp.destroy();
  });

  // Share Text is opened scannable from Speak Options, and its "Button" tile is the other way
  // a switch user reaches Big Button.
  QUnit.test('Share Text "Button" tile opens Big Button scannable', function(assert) {
    var opens = captureOpens();
    var comp = this.owner.factoryFor('component:share-utterance').create();
    comp.send('share_via', 'big_text');
    var hits = opened(opens, 'modals/big-button');
    assert.strictEqual(hits.length, 1, 'Big Button opened once');
    assert.true(!!(hits[0] && hits[0].options && hits[0].options.scannable),
      'opened with scannable: true so the scanner restarts inside it');
    comp.destroy();
  });

  // The board-button actions open the same GIF modal from speak mode.
  QUnit.test(':gif-search and :gif-lucky open the GIF modal scannable', function(assert) {
    assert.expect(4);
    var opens = captureOpens();
    Button.load_actions();
    [':gif-search', ':gif-lucky'].forEach(function(name) {
      var action = LingoLinq.special_actions.find(function(a) { return a.action === name; });
      action.trigger();
    });
    var hits = opened(opens, 'modals/gif');
    assert.strictEqual(hits.length, 2, 'both actions opened the GIF modal');
    hits.forEach(function(hit, idx) {
      assert.true(!!(hit.options && hit.options.scannable), 'action ' + idx + ' opened it with scannable: true');
    });
    assert.true(!!(hits[1] && hits[1].options && hits[1].options.lucky), ':gif-lucky still passes lucky: true');
  });
});
