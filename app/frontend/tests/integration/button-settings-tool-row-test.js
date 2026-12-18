import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled, click, clearRender } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import Button from 'frontend/utils/button';
import Utils from 'frontend/utils/misc';

/* Button Settings' Tool row read `user_integrations.content`, but the list is the plain array Utils.all_pages resolves
   (utils/misc.js), which has no `.content`: choosing "Activate a connected tool" showed neither the tools nor the
   "no tools" message (2026-12-16). The model is passed without `.button`, so didInsertElement skips the board setup
   and the test drives only the action switch and the tool list. */
module('Integration | Component | button-settings Tool row', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    // utils/content_grabbers is a Proxy over the content-grabbers service; a rendering test must look it up first
    // (as tests/integration/gif-search-runs-test.js does), or the template's webcam check reads undefined.
    this.grabbers = this.owner.lookup('service:content-grabbers');
    // Closing the dialog clears the grabbers that didInsertElement would have set up for a real button
    // (_runClosing -> contentGrabbers.clear); this test skips that setup, so skip the clear too.
    this.realClear = this.grabbers.clear;
    this.grabbers.clear = function() { };
    this.realAllPages = Utils.all_pages;
    var context = this;
    Utils.all_pages = function() { return RSVP.resolve(context.tools); };
    this.button = Button.create({ id: '1', label: 'Tools', buttonAction: 'talk' });
    // The component takes its settings from the modal service first (components/button-settings.js init); hand it
    // the button there, without `.button`, so didInsertElement skips the board setup.
    this.modalService = this.owner.lookup('service:modal');
    this.realGetSettingsFor = this.modalService.getSettingsFor;
    this.modalService.getSettingsFor = function() { return context.button; };
  });
  hooks.afterEach(function() {
    Utils.all_pages = this.realAllPages;
    this.modalService.getSettingsFor = this.realGetSettingsFor;
    this.grabbers.clear = this.realClear;
  });

  async function chooseTool(context) {
    await render(hbs`<ButtonSettings />`);
    // Through the Action menu, as a person does (updateModelButtonAction -> _apply_button_action), not by setting the
    // action directly: that path also sets other fields, which re-runs Button.updateAction (adversarial review).
    await click('#action');
    var option = Array.from(context.element.querySelectorAll('.bound-select__option')).find(function(o) { return o.textContent.trim() === 'Activate a connected tool'; });
    await click(option);
  }

  test('says no tools are connected when the list is empty', async function(assert) {
    this.tools = [];
    await chooseTool(this);
    assert.dom(this.element.querySelector('label[for="tool"]')).exists('the Tool row is shown');
    assert.ok(this.element.textContent.includes("You haven't connected any tools yet"), 'the no-tools message is shown');
    await clearRender();
  });

  test('lists the connected tools and shows the one picked', async function(assert) {
    this.tools = [EmberObject.create({ id: '7', name: 'Light switch' }), EmberObject.create({ id: '8', name: 'Music box' })];
    await chooseTool(this);
    assert.strictEqual(this.button.get('buttonAction'), 'integration', 'the action stays a connected tool once the tools load');
    assert.dom('#integration').exists('the Tool dropdown is shown');
    await click('#integration');
    var option = Array.from(this.element.querySelectorAll('.bound-select__option')).find(function(o) { return o.textContent.trim() === 'Music box'; });
    assert.ok(option, 'the tools are listed by name');
    await click(option);
    assert.dom('#integration').hasText('Music box', 'the picked tool stays shown');
    await clearRender();
  });

});
