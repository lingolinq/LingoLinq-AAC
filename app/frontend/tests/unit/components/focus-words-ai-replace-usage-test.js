import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { waitUntil } from '@ember/test-helpers';
import { setupTest } from 'frontend/tests/helpers';
import 'frontend/tests/helpers/ember_helper';
import { stubOnPersistence } from 'frontend/tests/helpers/persistence-stub';
import { restoreStubs } from 'frontend/tests/helpers/jasmine';

/* Issue #852: pick a saved set that has an id, generate with AI over it, then
 * apply. The applied list is the AI list, so only generated_words_usage should
 * be recorded. On develop, leftover focus_id also POSTs /api/v1/focus/usage. */
module('Unit | Component | focus-words AI replace usage', function(hooks) {
  setupTest(hooks);

  hooks.afterEach(function() {
    restoreStubs();
    if (this.component && !this.component.isDestroyed) {
      this.component.destroy();
    }
    this.component = null;
  });

  test('applying AI words over a picked set with an id records only AI usage', async function(assert) {
    const ajaxCalls = [];
    this.owner.lookup('service:persistence').set('online', true);
    stubOnPersistence('ajax', function(url, opts) {
      ajaxCalls.push({ url: url, opts: opts || {} });
      if (url === '/api/v1/focus/generate_words') {
        return RSVP.resolve({
          words: 'apple, banana, cherry, date, elderberry',
          library_id: '1_ai_lib',
          title: 'Fake AI set'
        });
      }
      return RSVP.resolve({ accepted: true });
    });

    const user = EmberObject.create({
      id: '1_1',
      global_id: '1_1',
      user_name: 'fake-tester',
      feature_flags: { article_50_disclosure: false },
      article_50_disclosure_required: false,
      article_50_disclosure_shown: true,
      ai_consent_required: false
    });
    const appState = this.owner.lookup('service:app-state');
    appState.set('sessionUser', user);
    appState.set('currentUser', user);

    const component = this.owner.factoryFor('component:focus-words').create({
      model: { user: user }
    });
    this.component = component;
    component.send('opening');
    component.send('pick_set', {
      id: 'workshop-set-42',
      title: 'Fake saved set',
      words: 'go stop help'
    });
    assert.strictEqual(component.get('focus_id'), 'workshop-set-42', 'picked set id is stored');

    component.set('ai_prompt', 'fake snack lesson');
    component.set('ai_word_count', 5);
    component.send('generate_focus_words_with_ai');
    await waitUntil(function() {
      return component.get('ai_focus_word_set_id') === '1_ai_lib';
    });
    assert.strictEqual(component.get('words'), 'apple, banana, cherry, date, elderberry', 'AI words replaced the picked set');
    assert.strictEqual(component.get('focus_id'), null, 'AI replace clears the picked set id');
    assert.true(component.get('existing'), 'existing stays so Word List Name remains visible');
    assert.true(component.get('reuse_or_existing'), 'reuse_or_existing stays true after AI replace');

    component.send('set_focus_words');

    const usageCalls = ajaxCalls.filter(function(call) {
      return call.url === '/api/v1/focus/usage';
    });
    const aiUsageCalls = ajaxCalls.filter(function(call) {
      return call.url === '/api/v1/focus/generated_words_usage';
    });
    assert.strictEqual(usageCalls.length, 0, 'saved-set /focus/usage is not recorded after AI replace');
    assert.strictEqual(aiUsageCalls.length, 1, 'AI generated_words_usage is recorded');
    const aiUsagePayload = JSON.parse(aiUsageCalls[0].opts.data);
    assert.strictEqual(aiUsagePayload.library_id, '1_ai_lib');
    assert.strictEqual(aiUsagePayload.action, 'set_focus_words');
  });

  test('applying a picked set with an id still records saved-set usage', function(assert) {
    const ajaxCalls = [];
    this.owner.lookup('service:persistence').set('online', true);
    stubOnPersistence('ajax', function(url, opts) {
      ajaxCalls.push({ url: url, opts: opts || {} });
      return RSVP.resolve({ accepted: true });
    });

    const user = EmberObject.create({
      id: '1_1',
      global_id: '1_1',
      user_name: 'fake-tester'
    });
    const appState = this.owner.lookup('service:app-state');
    appState.set('sessionUser', user);
    appState.set('currentUser', user);

    const component = this.owner.factoryFor('component:focus-words').create({
      model: { user: user }
    });
    this.component = component;
    component.send('opening');
    component.send('pick_set', {
      id: 'workshop-set-42',
      title: 'Fake saved set',
      words: 'go stop help'
    });
    component.send('set_focus_words');

    const usageCalls = ajaxCalls.filter(function(call) {
      return call.url === '/api/v1/focus/usage';
    });
    const aiUsageCalls = ajaxCalls.filter(function(call) {
      return call.url === '/api/v1/focus/generated_words_usage';
    });
    assert.strictEqual(usageCalls.length, 1, 'saved-set /focus/usage is recorded when the picked list is applied');
    assert.strictEqual(usageCalls[0].opts.data.focus_id, 'workshop-set-42');
    assert.strictEqual(aiUsageCalls.length, 0, 'AI usage is not recorded for a picked set');
  });
});
