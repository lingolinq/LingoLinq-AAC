import Route from '@ember/routing/route';
import LingoLinq from '../app';
import progress_tracker from '../utils/progress_tracker';
import { inject as service } from '@ember/service';
import { AI_CONSENT_REGISTRATION_VERSION } from '../utils/article50_gate';
import signupError from '../utils/signup_error';

export default Route.extend({
  router: service(),
  store: service('store'),
  persistence: service('persistence'),
  appState: service('app-state'),
  session: service('session'),
  model: function(params) {
    var res = this.store.createRecord('user', {preferences: {}, referrer: LingoLinq.referrer, ad_referrer: LingoLinq.ad_referrer});
    res.set('watch_user_name_and_cookies', true);
    res.set('reg_params', params);
    return res;
  },
  setupController: function(controller, model) {
    controller.set('model', model);
    controller.set('user', model);
    controller.set('coppaWaitingParent', false);
    controller.set('registrationStep', 'about');
    controller.set('registration_role', '');
    controller.set('birth_month', '');
    controller.set('birth_year', '');
    controller.set('productImprovementOptIn', false);
    controller.set('coppa_age_group', null);
    controller.set('parent_consent_email', '');
    if(model.get('reg_params.code') && model.get('reg_params.v')) {
      controller.start_code_lookup();
    }
    // Google start refused the start code: open the field so it can be fixed.
    if(controller.get('google_error') === 'start_code') {
      controller.set('start_code', true);
    }
    if(!model.get('preferences')) {
      model.set('preferences', {});
    }
    if(!model.get('preferences.locale')) {
      model.set('preferences.locale', 'en');
    }
    // Most sign-ups are for a communicator, so step 1 starts with it chosen.
    // A type already on the model is kept, and selected the same way so the
    // role follows it.
    controller.send('select_registration_type', model.get('preferences.registration_type') || 'communicator');
    if(controller.get('google_signup')) {
      controller.loadGoogleSignup();
    }
    if(!this.appState.get('domain_settings.full_domain')) {
      this.appState.return_to_index();
      return;
    }
  },
  // google_error is a query param, and Ember keeps those between visits: clear it on
  // the way out so a later visit does not show an old refusal again.
  resetController: function(controller, isExiting) {
    this._super(...arguments);
    if(isExiting) {
      controller.set('google_error', null);
    }
  },
  actions: {
    saveProfile: function() {
      // TODO: add a "save pending..." status somewhere
      var controller = this.get('controller');
      var user = controller.get('model');
      var _this = this;
      controller.set('triedToSave', true);
      if(!user.get('terms_agree')) { return; }
      if(!_this.persistence.get('online')) { return; }
      if(controller.get('badEmail') || controller.get('passwordMismatch') || controller.get('shortPassword') || controller.get('userNameMissing') || controller.get('noSpacesName') || controller.get('userNameUnavailable') || controller.get('coppaBlocksSave') || controller.get('roleIncomplete')) {
        return;
      }
      // No country from the form: the server takes it from the request
      // (Api::UsersController#create, LingoLinq::Jurisdiction.country_from_request).
      user.set('country', null);
      var bm = parseInt(controller.get('birth_month'), 10);
      var by = parseInt(controller.get('birth_year'), 10);
      if(bm >= 1 && bm <= 12) { user.set('birth_month', bm); }
      if(by >= 1900) { user.set('birth_year', by); }
      // Birth is always sent so the server can enforce COPPA-13. There is no
      // jurisdiction declaration any more: the person no longer declares a
      // country, so the Compliance Kernel resolves it from the stored one.
      user.set('jurisdiction_declaration', null);
      user.set('under_16', !!controller._classifyUnder16());
      user.set('ai_disclosure_version', AI_CONSENT_REGISTRATION_VERSION);
      if(controller.get('coppa_age_group') === 'under_13') {
        user.set('coppa_under_13', true);
        user.set('parent_consent_email', (controller.get('parent_consent_email') || '').trim());
      } else {
        user.set('coppa_under_13', false);
        user.set('parent_consent_email', null);
      }
      controller.set('registering', {saving: true});
      // Under 16: never opt into product-improvement / telemetry at signup.
      var productImprovementOptIn = !!controller.get('productImprovementOptIn') && !controller.get('under16Registration');
      user.set('preferences.cookies', productImprovementOptIn);
      user.set('preferences.telemetry_opt_in', productImprovementOptIn);
      user.set('preferences.comms_log_opt_in', productImprovementOptIn);
      user.save().then(function(user) {
        controller.set('start_code', null);
        user.set('password', null);
        controller.set('triedToSave', false);
        var meta = _this.persistence.meta('user', null);
        var coppaPending = (meta && meta.coppa_parental_consent_pending) || user.get('coppa_parental_consent_pending');
        if(coppaPending) {
          controller.set('registering', null);
          controller.set('coppaWaitingParent', true);
          return;
        }
        var save_done = function() {
          controller.set('registering', null);
          var prefs = user.get('preferences') || {};
          // Default true for new registration when the API omits the key.
          var hasBetaAccess = prefs.beta_program_access !== false;
          // session.override() hard-reloads to `/`, so route transitions here
          // never run. Persist intent in sessionStorage and resume on boot
          // (see index.js afterModel). Home tour runs only after beta welcome.
          try {
            if (hasBetaAccess) {
              sessionStorage.setItem('ll_pending_beta_welcome', '1');
            } else {
              sessionStorage.setItem('ll_auto_open_home_tour', '1');
            }
          } catch (e) { /* private mode / disabled */ }
          if (!hasBetaAccess) {
            _this.appState.set('auto_open_home_tour', true);
          }
          if(meta && meta.access_token) {
            _this.get('session').override(meta);
          } else if(hasBetaAccess) {
            _this.router.transitionTo('beta-welcome-message');
          } else {
            _this.appState.return_to_index();
          }
        };
        if(user.get('start_progress')) {
          controller.set('registering', {saving: true, initializing: true})

          progress_tracker.track(user.get('start_progress'), function(event) {
            if(event.status == 'errored' || (event.status == 'finished' && event.result && event.result.translated === false)) {
              controller.set('registering', {error: {progress: true}});
            } else if(event.status == 'finished') {
              save_done();
            }
          });
        } else {
          save_done();
        }
      }, function(err) {
        controller.set('registering', {error: signupError(err)});
      });
    }
  }
});
