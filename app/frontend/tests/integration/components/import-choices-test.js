import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { click, fillIn, find, render, triggerEvent, triggerKeyEvent } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';

module('Integration | Component | Import choices', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(async function() {
    this.owner.lookup('service:app-state').set('currentUser', { feature_flags: { coughdrop_url_import: true } });
    await render(hbs`<ImportFromJsonBundle />`);
  });

  test('starts with three neutral choices and no upload or transfer controls', function(assert) {
    assert.dom('[data-import-choice]').exists({ count: 3 });
    assert.dom('#import-choices').doesNotIncludeText('CoughDrop');
    assert.dom('#import-choices').doesNotIncludeText('JSON');
    assert.dom('#transfer-bookmark').doesNotExist();
    assert.dom('#open-board-file').doesNotExist();
    assert.dom('#coughdrop-board-url').doesNotExist();
    assert.dom('#import_json_bundle_file').doesNotExist();
  });

  test('the app picker explains copying rights before either transfer path', async function(assert) {
    assert.dom('#import-permission').doesNotExist();
    await click('#import-app');
    assert.dom('#import-app-search').hasAttribute('aria-describedby', 'import-permission');
    assert.dom('#import-permission').isVisible().includesText('own or have permission to copy');
    assert.dom('#import-permission').includesText('A public link alone');
    await fillIn('#import-app-search', 'Example AAC');
    assert.dom('#import-permission').isVisible().includesText('open license');
    await click('#import-back');
    assert.dom('#import-permission').doesNotExist();
  });

  test('a different app gets export guidance, never the private transfer', async function(assert) {
    await click('#import-app');
    await fillIn('#import-app-search', 'Example AAC');
    assert.dom('#app-coughdrop').doesNotExist();
    await click('#app-other');
    assert.dom('#other-app-help').includesText('.obz');
    assert.dom('#other-app-help').includesText('.obf');
    assert.dom('#start-private-transfer').doesNotExist();
    await click('#use-exported-file');
    assert.dom('#open-board-file').isVisible();
    await click('#import-back');
    assert.dom('#other-app-help').isVisible();
    await click('#import-back');
    assert.dom('#import-app-search').hasValue('');
    await click('#import-back');
    assert.dom('#import-app').isFocused();
  });

  test('searching and pressing Enter only opens the chosen app instructions', async function(assert) {
    await click('#import-app');
    await fillIn('#import-app-search', '  CoUGH drop ');
    assert.dom('#app-coughdrop').isVisible();
    await triggerKeyEvent('#import-app-search', 'keydown', 'Enter');
    assert.dom('#transfer-bookmark').isVisible();
    assert.dom('#start-private-transfer').isNotDisabled();
    assert.dom('#stop-private-transfer').doesNotExist();
    assert.dom('#import_json_bundle_file').doesNotExist();
    assert.dom('#import-json-submit').doesNotExist();
    await click('#show-export-steps');
    assert.dom('#import_json_bundle_file').isVisible();
    await click('#show-export-steps');
    assert.dom('#import_json_bundle_file').doesNotExist();
    await click('#import-back');
    assert.dom('#transfer-bookmark').doesNotExist();
    assert.dom('#import-app-search').isFocused();
  });

  test('file exports remain reachable without choosing a provider', async function(assert) {
    await click('#import-file');
    await click('#import-saved-export');
    assert.dom('#import_json_bundle_file').isVisible();
    assert.dom('#transfer-bookmark').doesNotExist();
    const input = find('#import_json_bundle_file');
    const transfer = new DataTransfer();
    transfer.items.add(new File(['{}'], 'test.json'));
    input.files = transfer.files;
    await triggerEvent(input, 'change');
    assert.dom('#import-json-submit').isVisible();
    await click('#import-back');
    assert.dom('#open-board-file').isVisible();
    await click('#import-saved-export');
    assert.dom('#import-json-submit').doesNotExist();
    await click('#import-back');
    await click('#import-back');
    assert.dom('#import-file').isFocused();
    assert.strictEqual(find('#import_json_bundle_file'), null);
  });
});
