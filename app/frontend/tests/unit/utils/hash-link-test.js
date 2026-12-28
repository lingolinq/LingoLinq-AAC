import { module, test } from 'qunit';
import { stopHashLinkNavigation } from 'frontend/utils/hash-link';

/* utils/hash-link.js stops only a CLICK whose handler sits on an <a href="#">. A key press on that link must keep its
 * default (preventing keydown would stop Tab and typing, the BoundSelect lesson of 2026-08-26), and so must a link to
 * a real address, an in-page anchor and any other element. */
module('Unit | Utility | hash-link', function(hooks) {
  var el;
  hooks.beforeEach(function() {
    el = document.createElement('div');
    document.getElementById('ember-testing').appendChild(el);
  });
  hooks.afterEach(function() { el.remove(); });

  // Fires `evt` at `target`, with the helper listening on `node`; returns whether the default was prevented. The
  // observer on the test's own container runs after the helper (bubble phase), records the result, keeps the test
  // page from following a link, and stops the event there: past it, the app's document listeners (raw_events'
  // keydown) would read whatever app-state an earlier test left behind.
  function fire(node, target, evt) {
    el.appendChild(node);
    node.addEventListener(evt.type, stopHashLinkNavigation);
    var seen = null;
    var observe = function(e) { seen = e.defaultPrevented; if(e.type === 'click') { e.preventDefault(); } e.stopPropagation(); };
    el.addEventListener(evt.type, observe);
    target.dispatchEvent(evt);
    el.removeEventListener(evt.type, observe);
    return seen;
  }
  function link(href) { var a = document.createElement('a'); a.setAttribute('href', href); return a; }
  function click() { return new MouseEvent('click', { bubbles: true, cancelable: true }); }

  test('a click on an href="#" link is stopped, also from a picture inside it', function(assert) {
    var a = link('#');
    assert.true(fire(a, a, click()));
    var b = link('#');
    var img = document.createElement('img');
    b.appendChild(img);
    assert.true(fire(b, img, click()));
  });

  test('a key press on an href="#" link keeps its default', function(assert) {
    var a = link('#');
    assert.false(fire(a, a, new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })));
  });

  test('other links and elements keep their default', function(assert) {
    var real = link('/about');
    assert.false(fire(real, real, click()), 'a link to a page');
    var anchor = link('#top');
    assert.false(fire(anchor, anchor, click()), 'an in-page anchor');
    var bare = document.createElement('a');
    assert.false(fire(bare, bare, click()), 'a link without href');
    var button = document.createElement('button');
    button.type = 'button';
    assert.false(fire(button, button, click()), 'a button');
  });

  test('a missing or non-event argument is ignored', function(assert) {
    stopHashLinkNavigation();
    stopHashLinkNavigation(null);
    stopHashLinkNavigation({ type: 'click' });
    assert.ok(true, 'nothing threw');
  });
});
