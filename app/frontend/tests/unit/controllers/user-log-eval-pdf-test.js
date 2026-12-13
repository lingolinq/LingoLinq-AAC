import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { setupTest } from '../../helpers';
import capabilities from '../../../utils/capabilities';

/* THE EVAL PDF DOWNLOAD POSTS THE TOKEN IN A FORM BODY, NEVER IN THE URL (audit LL-fc1fe3578e). A download
 * is a navigation, which cannot carry an Authorization header, so the token used to ride in the query
 * string, and request URLs reach Cloud Run request logs (#1033). The action now submits a hidden POST form
 * to the same path (utils/post_in_new_window.js); the server reads params['access_token'] from the body
 * (application_controller.rb:154) and accepts POST beside GET (config/routes.rb, logs eval_pdf). */
module('Unit | Controller | user/log eval PDF download', function(hooks) {
  setupTest(hooks);

  var saved_token, saved_submit, saved_window_open, submitted, opened;
  hooks.beforeEach(function() {
    saved_token = Object.getOwnPropertyDescriptor(capabilities, 'access_token');
    saved_submit = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'submit');
    saved_window_open = Object.getOwnPropertyDescriptor(capabilities, 'window_open');
    submitted = [];
    opened = [];
    // Record the form as it is submitted; the real submit would navigate the test page.
    Object.defineProperty(HTMLFormElement.prototype, 'submit', { configurable: true, writable: true, value: function() {
      var fields = {};
      Array.prototype.forEach.call(this.elements, function(el) { fields[el.name] = { type: el.type, value: el.value }; });
      submitted.push({ method: this.method, action: this.getAttribute('action'), target: this.target, fields: fields, attached: document.body.contains(this) });
    } });
    capabilities.window_open = function(url, target) { opened.push({ url: url, target: target }); };
  });
  hooks.afterEach(function() {
    Object.defineProperty(HTMLFormElement.prototype, 'submit', saved_submit);
    if(saved_window_open) { Object.defineProperty(capabilities, 'window_open', saved_window_open); } else { delete capabilities.window_open; }
    if(saved_token) { Object.defineProperty(capabilities, 'access_token', saved_token); } else { delete capabilities.access_token; }
  });

  test('posts the token in the form body to the PDF path, with no token in the URL', function(assert) {
    capabilities.access_token = 'session-token';
    var ctrl = this.owner.lookup('controller:user/log');
    ctrl.set('model', EmberObject.create({ id: '1_2' }));
    ctrl.send('eval_pdf_export');
    assert.deepEqual(opened, [], 'not opened as a URL');
    assert.strictEqual(submitted.length, 1);
    var sub = submitted[0];
    assert.strictEqual(sub.method, 'post');
    assert.strictEqual(sub.action, '/api/v1/logs/1_2/eval_pdf', 'the same path, nothing in the query');
    assert.strictEqual(sub.target, '_blank');
    assert.deepEqual(sub.fields, { access_token: { type: 'hidden', value: 'session-token' } });
    assert.true(sub.attached, 'submitted from the document, as browsers require');
    assert.strictEqual(document.querySelectorAll('body > form').length, 0, 'and removed afterwards');
  });

  test('with no token the form carries no token field', function(assert) {
    capabilities.access_token = null;
    var ctrl = this.owner.lookup('controller:user/log');
    ctrl.set('model', EmberObject.create({ id: '1_2' }));
    ctrl.send('eval_pdf_export');
    assert.strictEqual(submitted.length, 1);
    assert.deepEqual(submitted[0].fields, {});
  });
});
