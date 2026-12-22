import { module, test } from 'qunit';
import { setupTest } from '../../helpers';

/* AN href="#" LINK RUN BY THE APPLICATION CONTROLLER'S ctrlAction DOES NOT FOLLOW "#" (2026-12-21). #625 (2026-07-17)
 * moved templates/application.hbs from {{action}}, which prevented a link's default, to the controller's ctrlAction,
 * which does not. The browser then follows "#", and Ember's HistoryLocation answers that popstate with
 * router.handleURL, which cancels the page change the click started (touch, dwell and scanning clicks every time).
 * Only an <a href="#"> is stopped: a checkbox, a real link or a non-event argument must keep its default. */
module('Unit | Controller | application ctrlAction on href="#" links', function(hooks) {
  setupTest(hooks);
  var el, sent;

  hooks.beforeEach(function() {
    sent = [];
    el = document.createElement('div');
    document.getElementById('ember-testing').appendChild(el);
  });
  hooks.afterEach(function() { el.remove(); });

  function controller(context) {
    var ctrl = context.owner.lookup('controller:application');
    ctrl.send = function() { sent.push(Array.prototype.slice.call(arguments)); };
    return ctrl;
  }

  // Clicks `target` (inside `node`) with `handler` on `node`, as {{on "click" handler}} would; returns the event.
  function click_with(node, target, handler) {
    el.appendChild(node);
    node.addEventListener('click', handler);
    var seen = null;
    // Window bubble phase: sees whether the handler prevented the default, then keeps the test page from following a
    // link (a checkbox is left alone, since preventing its click would undo the toggle being checked).
    var after = function(e) { seen = e.defaultPrevented; if(e.target.closest('a')) { e.preventDefault(); } };
    window.addEventListener('click', after);
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    window.removeEventListener('click', after);
    return seen;
  }

  test('a click on an href="#" link runs the action and does not follow "#"', function(assert) {
    var ctrl = controller(this);
    var a = document.createElement('a');
    a.setAttribute('href', '#');
    var prevented = click_with(a, a, ctrl.ctrlAction('jump', 'tester/home', 'sidebar'));
    assert.deepEqual(sent, [['jump', 'tester/home', 'sidebar']], 'the action ran with its arguments, without the event');
    assert.true(prevented, 'the link did not follow "#"');
  });

  test('a click on a picture inside an href="#" link does not follow "#" either', function(assert) {
    var ctrl = controller(this);
    var a = document.createElement('a');
    a.setAttribute('href', '#');
    var img = document.createElement('img');
    a.appendChild(img);
    var prevented = click_with(a, img, ctrl.ctrlAction('home'));
    assert.deepEqual(sent, [['home']]);
    assert.true(prevented, 'the link did not follow "#"');
  });

  test('a real link, a checkbox and a button keep their default', function(assert) {
    var ctrl = controller(this);
    var link = document.createElement('a');
    link.setAttribute('href', '/about');
    assert.false(click_with(link, link, ctrl.ctrlAction('about')), 'a link to a page still opens it');
    var box = document.createElement('input');
    box.type = 'checkbox';
    assert.false(click_with(box, box, ctrl.ctrlAction('toggle')), 'a checkbox still toggles');
    assert.true(box.checked, 'the checkbox is checked');
    var button = document.createElement('button');
    button.type = 'button';
    assert.false(click_with(button, button, ctrl.ctrlAction('press')), 'a button is left alone');
    assert.deepEqual(sent, [['about'], ['toggle'], ['press']]);
  });

  test('an argument that is not an event is passed on and nothing is prevented', function(assert) {
    var ctrl = controller(this);
    ctrl.ctrlAction('pick')({ id: '1_1' });
    assert.deepEqual(sent, [['pick', { id: '1_1' }]]);
  });
});
