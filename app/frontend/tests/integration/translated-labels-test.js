import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import caseloadTemplate from 'frontend/templates/caseload';
import i18n from 'frontend/utils/i18n';
import persistence from 'frontend/utils/persistence';

/* Labels that stayed in English, or showed a raw placeholder, once a translation was loaded. i18n.t fills only the
   placeholders written in the template's own English text (utils/i18n.js t), so a key whose translation holds %{un}
   needs %{un} in the template too. The Spanish values below have the same form as public/locales/es.json. */
module('Integration | translated labels', function(hooks) {
  setupRenderingTest(hooks);

  var priorLangs, priorToken;
  hooks.beforeEach(function() {
    priorLangs = i18n.langs;
    i18n.langs = { preferred: 'es', fallback: 'es', es: {
      usage_reports_for: "Informes de %{un} [[ %{un}'s Reports",
      username: "Nombre de usuario [[ Username",
      password: "Contraseña [[ Password"
    } };
    // Without a browser token the form keeps checking for one (login-form.js check_for_missing_token) and never settles.
    priorToken = persistence.get('browserToken');
    persistence.set('browserToken', 'test-browser-token');
  });
  hooks.afterEach(function() {
    i18n.langs = priorLangs;
    persistence.set('browserToken', priorToken);
  });

  async function renderCaseload(context) {
    var noop = function() { return function() { }; };
    var supervisee = { user_name: 'test_student', name: 'Test Student' };
    context.setProperties({
      supervisees: [supervisee],
      listedSupervisees: [supervisee],
      filteredSupervisees: [supervisee],
      ctrlAction: noop,
      ctrlActionNoBubble: noop
    });
    await render(caseloadTemplate);
  }

  test('the caseload reports button names the communicator in a translated language', async function(assert) {
    await renderCaseload(this);
    assert.dom('a.md-caseload__quick-action--reports').hasAttribute('aria-label', 'Informes de test_student');
  });

  test('the caseload reports button names the communicator in English', async function(assert) {
    i18n.langs = { preferred: 'en', fallback: 'en' };
    await renderCaseload(this);
    assert.dom('a.md-caseload__quick-action--reports').hasAttribute('aria-label', "test_student's Reports");
  });

  test('the sign-in boxes show translated hints', async function(assert) {
    await render(hbs`<LoginForm />`);
    assert.dom('#identification').hasAttribute('placeholder', 'Nombre de usuario');
    assert.dom('#password').hasAttribute('placeholder', 'Contraseña');
  });

  test('the Google account-link username box shows a translated hint', async function(assert) {
    await render(hbs`<LoginForm @google_link_nonce="test-nonce" @google_link_state={{hash mode="manual_link"}} />`);
    assert.dom('#google_link_user_name').hasAttribute('placeholder', 'Nombre de usuario');
  });
});
