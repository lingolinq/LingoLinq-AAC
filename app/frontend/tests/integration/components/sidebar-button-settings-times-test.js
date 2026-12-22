import EmberObject from '@ember/object';
import Service from '@ember/service';
import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, fillIn, clearRender } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import i18n from 'frontend/utils/i18n';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

// The times box is the text the server parses (app/models/user.rb, process_sidebar_boards), and the
// server only added 12 hours for a literal "pm". Translated am/pm text ("p.m", "PM") stored an
// afternoon 12 hours early, and reopening the dialog re-read its own 12-hour text as morning.
module('Integration | Component | sidebar-button-settings times', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    // The highlight settings show only with the geo_sidebar flag (sidebar-button-settings.hbs:57).
    this.appState = this.owner.lookup('service:app-state');
    this.priorUser = this.appState.get('currentUser');
    this.appState.set('currentUser', EmberObject.create({ feature_flags: { geo_sidebar: true } }));
    this.open = async (times) => {
      const button = { name: 'Test board', key: 'example/test', highlight_type: 'times', times: times };
      this.owner.register('service:modal', Service.extend({
        getSettingsFor: () => ({ button: button }),
        setComponent() { },
        close() { }
      }));
      await render(hbs`<SidebarButtonSettings />`);
      return button;
    };
    this.shown = () => this.element.querySelector('#times').value;
  });

  hooks.afterEach(function() {
    restoreStubs();
    this.appState.set('currentUser', this.priorUser);
  });

  test('stored 24-hour times show as 24-hour times', async function(assert) {
    await this.open([['15:00', '16:30'], ['08:05', '09:00']]);
    assert.strictEqual(this.shown(), '15:00-16:30;08:05-09:00');
  });

  test('reopening before saving keeps the afternoon', async function(assert) {
    await this.open('03:00pm-04:30pm');
    assert.strictEqual(this.shown(), '15:00-16:30', 'English 12-hour text');
  });

  test('am/pm written in other common ways is read as the hour it names', async function(assert) {
    await this.open('08:30a. m.-03:00p.m;12:30 a. m.-04:15 PM');
    assert.strictEqual(this.shown(), '08:30-15:00;00:30-16:15');
  });

  test('in Spanish, a picked afternoon time is kept as that hour', async function(assert) {
    stub(i18n, 'langs', { preferred: 'zz', fallback: 'zz', zz: { am: "a. m. [[ am", pm: "p.m [[ pm" } });
    const button = await this.open(null);
    const pickers = this.element.querySelectorAll('input[type="time"]');
    await fillIn(pickers[0], '15:00');
    await fillIn(pickers[1], '16:30');
    await click(pickers[1].closest('.col-sm-10').querySelector('button'));
    assert.strictEqual(this.shown(), '15:00-16:30');
    await clearRender();
    assert.deepEqual(button.times, [['15:00', '16:30']], 'stored as the server stores it');
  });

  test('closing the dialog stores what the box says, as 24-hour pairs', async function(assert) {
    const button = await this.open([['15:00', '16:30']]);
    await fillIn('#times', '9am-10:30am; 1:15 PM-2pm;not a time');
    await clearRender();
    assert.deepEqual(button.times, [['09:00', '10:30'], ['13:15', '14:00']]);
  });
});
