import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import LingoLinq from '../app';
import { computed, observer } from '@ember/object';
import persistence from '../utils/persistence';
import capabilities from '../utils/capabilities';
import progress_tracker from '../utils/progress_tracker';
import i18n from '../utils/i18n';
import { AI_CONSENT_REGISTRATION_VERSION } from '../utils/article50_gate';

// TODO: Maybe a pretty img they can send/embed to share with users

// Signup parental-consent age for account activation (COPPA). Always 13 —
// not jurisdiction Art. 8 age 16. EU under-16 use Preferences AI parental
// consent after the account exists (settings['eu_ai_parental_consent']).
var SIGNUP_COPPA_CONSENT_AGE = 13;

var SUPPORTER_TYPE_IDS = ['therapist', 'parent', 'teacher', 'other'];

// Two steps: 'about' (who the account is for, birth month/year, language) and
// 'account' (how to sign in; an under-13 birth date shows the parent-approval
// form there instead). Country is not asked: the server takes it from the
// request (LingoLinq::Jurisdiction.country_from_request).
export default Controller.extend({
  stashes: service('stashes'),
  persistence: service('persistence'),
  appState: service('app-state'),
  session: service('session'),
  router: service('router'),
  title: "Register",
  queryParams: ['code', 'v', 'google_signup', 'google_error'],
  google_error: null,
  registrationStep: 'about',
  birth_month: '',
  birth_year: '',
  productImprovementOptIn: false,
  googleSignupProfile: null,
  googleSignupBusy: false,
  googleSignupInitializing: false,
  googleSignupError: null,
  googleSignupUserName: '',
  googleSignupRegistrationType: 'communicator',
  googleSignupTerms: false,
  googleSignupMissingLinkTerms: false,
  googleSignupProductImprovementOptIn: false,
  // After Google OAuth redirect, driven by server link payload (country/under_16).
  googleSignupShowProductImprovement: true,
  // Why google_start sent the person back (session_controller.rb#google_start
  // redirects to /register?google_error=...). They land on step 1.
  googleStartErrorMessage: computed('google_error', function() {
    var code = this.get('google_error');
    if(!code) { return null; }
    var map = {
      start_code: ['check_start_code', "Please re-check the start code"],
      birthdate_required: ['birthdate_required', "Please choose a birth month and year."],
      terms_required: ['terms_required_before_continue', "Agree to the Terms of Service before continuing."],
      coppa_age: ['google_signup_under_13', "Sign up with Google is for people 13 and older. Please sign up with email instead."]
    };
    var entry = map[code] || ['google_auth_failed', "Google sign-in failed. Please try again."];
    return i18n.t(entry[0], entry[1]);
  }),
  showGoogleSignup: computed('google_signup', 'googleSignupProfile', function() {
    return !!(this.get('google_signup') && this.get('googleSignupProfile'));
  }),
  // Under 16 → hide the product-improvement opt-in and send it off. The form
  // no longer knows the country, so this covers every under-16 rather than
  // only the EU ones; the server still forces it off for EU under-16
  // (User#process_params, create_from_google_signup!). It can be turned on
  // later in Preferences.
  under16Registration: computed('birth_month', 'birth_year', function() {
    return !!this._classifyUnder16();
  }),
  showProductImprovementOptIn: computed('under16Registration', function() {
    return !this.get('under16Registration');
  }),
  googleSignupUserNameMissing: computed('googleSignupUserName', function() {
    return (this.get('googleSignupUserName') || '').trim().length === 0;
  }),
  googleSignupUserNameInvalid: computed('googleSignupUserName', function() {
    return !!(this.get('googleSignupUserName') || '').match(/[\s\.'"]/);
  }),
  // The finish screen's username goes through the same live availability
  // check as the email form (model.user_name → user_name_check), so a taken
  // name is caught here instead of being silently suffixed by the server.
  googleSignupUserNameTaken: computed('googleSignupUserName', 'user.user_name', 'user.user_name_check.exists', function() {
    var name = (this.get('googleSignupUserName') || '').trim();
    return !!(name && this.get('user.user_name') === name && this.get('user.user_name_check.exists'));
  }),
  // Hold Create Account until the availability check for the name answers.
  googleSignupUserNameChecking: computed('user.user_name_check.checking', function() {
    return !!this.get('user.user_name_check.checking');
  }),
  googleSignupSubmitDisabled: computed('googleSignupBusy', 'googleSignupMissingLinkTerms', 'googleSignupTerms', 'googleSignupUserNameMissing', 'googleSignupUserNameInvalid', 'googleSignupUserNameTaken', 'googleSignupUserNameChecking', 'showCoppaConsent', 'age_attested', function() {
    if(this.get('googleSignupBusy')) { return true; }
    if(this.get('googleSignupMissingLinkTerms')) { return true; }
    if(!this.get('googleSignupTerms')) { return true; }
    if(this.get('googleSignupUserNameMissing')) { return true; }
    if(this.get('googleSignupUserNameInvalid')) { return true; }
    if(this.get('googleSignupUserNameTaken')) { return true; }
    if(this.get('googleSignupUserNameChecking')) { return true; }
    if(!this.get('showCoppaConsent') && !this.get('age_attested')) { return true; }
    return false;
  }),
  registration_types: LingoLinq.registrationTypes,
  // One radio group: communicator, or a supporter sub-type. `registration_role`
  // (communicator/supporter) is UI-only; the persisted value is always
  // model.preferences.registration_type, set by select_registration_type.
  supporter_types: LingoLinq.supporterTypes,
  registration_role: '',
  birthMonths: [
    {name: i18n.t('birth_month_placeholder', "Month"), id: ''},
    {name: i18n.t('month_january', "January"), id: '1'},
    {name: i18n.t('month_february', "February"), id: '2'},
    {name: i18n.t('month_march', "March"), id: '3'},
    {name: i18n.t('month_april', "April"), id: '4'},
    {name: i18n.t('month_may', "May"), id: '5'},
    {name: i18n.t('month_june', "June"), id: '6'},
    {name: i18n.t('month_july', "July"), id: '7'},
    {name: i18n.t('month_august', "August"), id: '8'},
    {name: i18n.t('month_september', "September"), id: '9'},
    {name: i18n.t('month_october', "October"), id: '10'},
    {name: i18n.t('month_november', "November"), id: '11'},
    {name: i18n.t('month_december', "December"), id: '12'}
  ],
  birthYears: computed(function() {
    var currentYear = (new Date()).getFullYear();
    var years = [{name: i18n.t('birth_year_placeholder', "Year"), id: ''}];
    for(var year = currentYear; year >= currentYear - 120; year--) {
      years.push({name: year.toString(), id: year.toString()});
    }
    return years;
  }),
  showAboutStep: computed('registrationStep', function() {
    return this.get('registrationStep') === 'about';
  }),
  showAccountStep: computed('registrationStep', function() {
    return this.get('registrationStep') === 'account';
  }),
  isUnder13: computed('coppa_age_group', function() {
    return this.get('coppa_age_group') === 'under_13';
  }),
  birthDateComplete: computed('birth_month', 'birth_year', function() {
    return !!(this.get('birth_month') && this.get('birth_year'));
  }),
  communicatorAgeRequired: computed('triedToSave', 'birthDateComplete', 'registrationStep', function() {
    if(!this.get('triedToSave') || this.get('birthDateComplete')) { return false; }
    return this.get('registrationStep') === 'about';
  }),
  registrationTypeChosen: computed('model.preferences.registration_type', function() {
    var type = this.get('model.preferences.registration_type');
    return type === 'communicator' || SUPPORTER_TYPE_IDS.indexOf(type) !== -1;
  }),
  registrationTypeRequired: computed('triedToSave', 'registrationStep', 'registrationTypeChosen', function() {
    return this.get('triedToSave') && this.get('registrationStep') === 'about' && !this.get('registrationTypeChosen');
  }),
  // Live label on the step-1 Continue. Incomplete or 13+ stays "Continue";
  // only a complete under-13 DOB switches copy.
  showsParentApprovalContinue: computed('birth_month', 'birth_year', function() {
    return this._classifyCommunicatorAge() === 'under_13';
  }),
  localeList: computed(function() {
    var list = i18n.get('locales');
    var res = [{name: i18n.t('english_default', "English (default)"), id: 'en'}];
    for(var key in list) {
      if(!key.match(/-|_/)) {
        var str = i18n.locales[key] || key;
        res.push({name: str, id: key});
      }
    }
    return res;
  }),
  roleIncomplete: computed('triedToSave', 'registration_role', 'model.preferences.registration_type', function() {
    if(!this.get('triedToSave')) { return false; }
    var role = this.get('registration_role');
    if(!role) { return true; }
    if(role === 'supporter') {
      return SUPPORTER_TYPE_IDS.indexOf(this.get('model.preferences.registration_type')) === -1;
    }
    return false;
  }),
  selectedRoleSignupHeading: computed('model.preferences.registration_type', function() {
    switch(this.get('model.preferences.registration_type')) {
      case 'parent':
        return i18n.t('register_signup_as_parent_today', "Sign up as a parent today!");
      case 'teacher':
        return i18n.t('register_signup_as_teacher_today', "Sign up as a teacher today!");
      case 'therapist':
        return i18n.t('register_signup_as_therapist_today', "Sign up as a therapist today!");
      case 'other':
        return i18n.t('register_signup_as_other_supporter_today', "Sign up as another supporter today!");
      case 'communicator':
      default:
        return i18n.t('register_signup_as_communicator_today', "Sign up as a communicator today!");
    }
  }),
  triedToSave: false,
  badEmail: computed('model.email', 'triedToSave', function() {
    var email = this.get('model.email');
    return (this.get('triedToSave') && !email);
  }),
  shortPassword: computed('model.password', 'model.password2', 'triedToSave', function() {
    var password = this.get('model.password') || '';
    var password2 = this.get('model.password2');
    return (this.get('triedToSave') || password == password2) && password.length < 8;
  }),
  noSpacesName: computed('model.user_name', function() {
    return !!(this.get('model.user_name') || '').match(/[\s\.'"]/);
  }),
  userNameBlank: computed('model.user_name', function() {
    return (this.get('model.user_name') || '').trim().length === 0;
  }),
  userNameMissing: computed('triedToSave', 'userNameBlank', function() {
    return this.get('triedToSave') && this.get('userNameBlank');
  }),
  userNameUnavailable: computed('user.user_name_check.exists', function() {
    return !!this.get('user.user_name_check.exists');
  }),
  showCoppaConsent: computed('appState.domain_settings', function() {
    var ds = this.get('appState.domain_settings');
    return !!(ds && ds.coppa_parental_consent);
  }),
  coppa_age_group: null,
  // Account-activation parental consent age (COPPA under-13 only).
  // Deliberately NOT raised to 16 for EU countries — GDPR Art. 8 for optional
  // AI enablement is handled post-signup via eu_ai_parental_consent, not by
  // blocking account creation. Domain_settings.coppa_consent_age / eu_consent_age
  // must not drive this signup gate.
  coppaConsentAge: computed(function() {
    return SIGNUP_COPPA_CONSENT_AGE;
  }),
  parent_consent_email: '',
  coppaParentEmailMissing: computed('triedToSave', 'coppa_age_group', 'parent_consent_email', function() {
    if(this.get('coppa_age_group') !== 'under_13') { return false; }
    return this.get('triedToSave') && !(this.get('parent_consent_email') || '').trim();
  }),
  coppaParentEmailSameAsAccount: computed('triedToSave', 'coppa_age_group', 'parent_consent_email', 'model.email', function() {
    if(this.get('coppa_age_group') !== 'under_13') { return false; }
    if(!this.get('triedToSave')) { return false; }
    var pe = (this.get('parent_consent_email') || '').trim().toLowerCase();
    var ce = (this.get('model.email') || '').trim().toLowerCase();
    return !!(pe && ce && pe === ce);
  }),
  coppaBlocksSave: computed('triedToSave', 'coppa_age_group', 'parent_consent_email', 'model.email', function() {
    if(!this.get('triedToSave')) { return false; }
    if(this.get('coppa_age_group') !== 'under_13') { return false; }
    var pe = (this.get('parent_consent_email') || '').trim();
    var ce = (this.get('model.email') || '').trim().toLowerCase();
    if(!pe) { return true; }
    if(pe.toLowerCase() === ce) { return true; }
    return false;
  }),
  age_attested: false,
  combined_consent: computed('age_attested', 'model.terms_agree', {
    get() {
      return !!this.get('age_attested') && !!this.get('model.terms_agree');
    },
    set(key, value) {
      var v = !!value;
      this.set('age_attested', v);
      this.set('model.terms_agree', v);
      return v;
    }
  }),
  combined_google_consent: computed('age_attested', 'googleSignupTerms', {
    get() {
      return !!this.get('age_attested') && !!this.get('googleSignupTerms');
    },
    set(key, value) {
      var v = !!value;
      this.set('age_attested', v);
      this.set('googleSignupTerms', v);
      return v;
    }
  }),
  ageAttestationRequired: computed('triedToSave', 'age_attested', 'showCoppaConsent', function() {
    if(this.get('showCoppaConsent')) { return false; }
    return this.get('triedToSave') && !this.get('age_attested');
  }),
  googleSsoEnabled: computed('appState.feature_flags.google_sso', function() {
    return !!this.get('appState.feature_flags.google_sso');
  }),
  // The Google button lives on the `account` step. The username is collected
  // AFTER Google returns (on the finish screen), so this is gated only on the
  // age/terms attestation.
  googleRegisterAllowed: computed('model.terms_agree', 'googleSsoEnabled', 'registrationStep', 'coppa_age_group', 'roleIncomplete', 'persistence.online', function() {
    if(!this.get('googleSsoEnabled')) { return false; }
    if(!this.persistence.get('online')) { return false; }
    if(!this.get('model.terms_agree')) { return false; }
    if(this.get('registrationStep') !== 'account') { return false; }
    if(this.get('coppa_age_group') === 'under_13') { return false; }
    if(this.get('roleIncomplete')) { return false; }
    return true;
  }),
  googleRegisterDisabled: computed('googleRegisterAllowed', function() {
    return !this.get('googleRegisterAllowed');
  }),
  // Under-13 (parent approval) form on the account step; email/password are
  // checked by saveProfile.
  accountStepEmailSignupDisabled: computed('registering.saving', 'model.terms_agree', 'userNameBlank', 'noSpacesName', 'userNameUnavailable', function() {
    return !!(this.get('registering.saving') || !this.get('model.terms_agree') || this.get('userNameBlank') || this.get('noSpacesName') || this.get('userNameUnavailable'));
  }),
  // "Create Account" for the 13+ email form: terms, a usable username, an
  // email, and an 8+ character password.
  emailStepSignupDisabled: computed('registering.saving', 'model.terms_agree', 'userNameBlank', 'noSpacesName', 'userNameUnavailable', 'model.email', 'model.password', function() {
    if(this.get('registering.saving')) { return true; }
    if(!this.get('model.terms_agree')) { return true; }
    if(this.get('userNameBlank') || this.get('noSpacesName') || this.get('userNameUnavailable')) { return true; }
    if(!(this.get('model.email') || '').trim()) { return true; }
    if((this.get('model.password') || '').length < 8) { return true; }
    return false;
  }),
  clear_start_code_ref: observer('model.start_code', 'start_code_ref', function() {
    if(this.get('model.start_code') && this.get('model.start_code') != this.get('start_code_ref.code')) {
      this.set('start_code_ref', null);
    }
  }),
  start_code_lookup: function() {
    var _this = this;
    _this.set('start_code', true);
    var code = this.get('model.reg_params.code');
    _this.set('model.start_code', code);
    persistence.ajax('/api/v1/start_code?code=' + encodeURIComponent(this.get('model.reg_params.code')) + '&v=' + this.get('model.reg_params.v'), {type: 'GET'}).then(function(res) {
      _this.set('start_code_ref', res);
    }, function(err) {
      
    });
  },
  loadGoogleSignup: function() {
    var _this = this;
    var nonce = this.get('google_signup');
    if(!nonce) { return; }
    this.set('googleSignupBusy', true);
    this.set('googleSignupError', null);
    this.set('googleSignupMissingLinkTerms', false);
    this.persistence.ajax('/auth/google/signup?nonce=' + encodeURIComponent(nonce), { type: 'GET' }).then(function(res) {
      if(_this.isDestroyed || _this.isDestroying) { return; }
      _this.set('googleSignupProfile', res);
      _this.set('googleSignupBusy', false);
      _this.set('googleSignupRegistrationType', res.registration_type || 'communicator');
      var linkTermsAgreed = !!res.terms_agree;
      _this.set('googleSignupMissingLinkTerms', !linkTermsAgreed);
      _this.set('googleSignupTerms', linkTermsAgreed);
      // The age/terms attestation was made on the method-chooser step before
      // the OAuth redirect (which resets in-memory controller state). Carry it
      // forward from the round-tripped terms_agree so the Google modal doesn't
      // have to re-ask, and Create Account enables once a username is entered.
      // When the link omitted terms, the safety-net checkbox cannot satisfy the
      // server — googleSignupMissingLinkTerms blocks submit and shows restart UI.
      _this.set('age_attested', linkTermsAgreed);
      var showPi = res.show_product_improvement_opt_in !== false;
      _this.set('googleSignupShowProductImprovement', showPi);
      _this.set('googleSignupProductImprovementOptIn', showPi ? !!res.product_improvement_opt_in : false);
      // Suggest a username from the Google address so finishing is usually
      // one click; it is checked for availability like a typed one.
      var suggested = res.user_name || ((res.email || '').split('@')[0] || '').replace(/[^A-Za-z0-9_-]/g, '').toLowerCase();
      _this.send('set_google_user_name', suggested);
    }, function() {
      if(_this.isDestroyed || _this.isDestroying) { return; }
      _this.set('googleSignupBusy', false);
      _this.set('googleSignupError', true);
    });
  },
  _classifyCommunicatorAge: function() {
    var month = parseInt(this.get('birth_month'), 10);
    var year = parseInt(this.get('birth_year'), 10);
    if(!month || !year) { return null; }
    var today = new Date();
    // Literal COPPA under-13 for account-activation parent email
    // (coppa_under_13). EU under-16 is classified separately via _classifyUnder16.
    var cutoffYear = today.getFullYear() - this.get('coppaConsentAge');
    var cutoffMonth = today.getMonth() + 1;
    // With month/year only, treat the cutoff month as under the threshold until
    // the exact birthday is known. This keeps Google off the ambiguous edge.
    if(year > cutoffYear || (year === cutoffYear && month >= cutoffMonth)) {
      return 'under_13';
    }
    return 'over_13';
  },
  // Fixed age-16 cutoff for the under_16 registration flag (EU AI prefer-gate).
  // Server sets eu_under_16 from country + this flag. Does NOT trigger signup
  // parent email. Same month/year ambiguity rule as _classifyCommunicatorAge.
  _classifyUnder16: function() {
    var month = parseInt(this.get('birth_month'), 10);
    var year = parseInt(this.get('birth_year'), 10);
    if(!month || !year) { return null; }
    var today = new Date();
    var cutoffYear = today.getFullYear() - 16;
    var cutoffMonth = today.getMonth() + 1;
    if(year > cutoffYear || (year === cutoffYear && month >= cutoffMonth)) {
      return true;
    }
    return false;
  },
  // POST /auth/google/start so birth month/year is not on a GET query string
  // (history, proxy logs, referrer). Login start stays GET.
  _submitGoogleRegisterStart: function(fields, openBlank) {
    if(typeof document === 'undefined' || !document.body) { return; }
    var form = document.createElement('form');
    form.method = 'POST';
    form.action = '/auth/google/start';
    form.acceptCharset = 'UTF-8';
    if(openBlank) { form.target = '_blank'; }
    var keys = Object.keys(fields || {});
    for(var i = 0; i < keys.length; i++) {
      var input = document.createElement('input');
      input.type = 'hidden';
      input.name = keys[i];
      input.value = fields[keys[i]] == null ? '' : String(fields[keys[i]]);
      form.appendChild(input);
    }
    document.body.appendChild(form);
    form.submit();
  },
  _setProductImprovementPrefs: function(value) {
    var enabled = !!value;
    // Signup model is the user record (route createRecord); do not require a
    // separate controller.user — EU under-16 auto-opt-out runs before that
    // alias exists and Ember set() errors if the preferences path is missing.
    if(!this.get('model.preferences')) {
      this.set('model.preferences', {});
    }
    this.set('model.preferences.cookies', enabled);
    this.set('model.preferences.telemetry_opt_in', enabled);
    this.set('model.preferences.comms_log_opt_in', enabled);
    if(this.get('user.preferences')) {
      this.set('user.preferences.cookies', enabled);
    }
  },
  init() {
    this._super(...arguments);
    var self = this;
    this.ctrlAction = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function() {
        var args = bound.concat(Array.prototype.slice.call(arguments));
        var evt = args[args.length - 1];
        if (evt && typeof evt.preventDefault === 'function' && (evt.type || evt.target)) {
          if (evt.preventDefault) { evt.preventDefault(); }
          args.pop();
        }
        self.send.apply(self, [actionName].concat(args));
      };
    };
    // Named so no-orphaned-action sees 'toggle_product_improvement'. Do not
    // use ctrlAction here: that preventDefaults and would block the checkbox.
    this.onProductImprovementChange = function(event) {
      var checked = !!(event && event.target && event.target.checked);
      self.send('toggle_product_improvement', checked);
    };
    this.onGoogleUserNameInput = function(event) {
      self.send('set_google_user_name', (event && event.target && event.target.value) || '');
    };
  },
  actions: {
    go_to_step: function(step) {
      this.set('triedToSave', false);
      this.set('registrationStep', step);
    },
    select_registration_type: function(type) {
      if(type === 'communicator') {
        this.set('registration_role', 'communicator');
      } else if(SUPPORTER_TYPE_IDS.indexOf(type) !== -1) {
        this.set('registration_role', 'supporter');
      } else {
        return;
      }
      this.set('model.preferences.registration_type', type);
    },
    continue_about: function() {
      this.set('triedToSave', true);
      if(!this.get('registrationTypeChosen')) { return; }
      var ageGroup = this._classifyCommunicatorAge();
      if(!ageGroup) { return; }
      this.set('triedToSave', false);
      this.set('google_error', null);
      this.set('coppa_age_group', ageGroup);
      if(ageGroup !== 'under_13') {
        this.set('parent_consent_email', '');
      }
      if(this.get('under16Registration')) {
        this.set('productImprovementOptIn', false);
        this._setProductImprovementPrefs(false);
      }
      this.set('registrationStep', 'account');
    },
    set_google_user_name: function(value) {
      this.set('googleSignupUserName', value || '');
      if(this.get('model')) {
        this.set('model.user_name', (value || '').trim());
      }
    },
    toggle_product_improvement: function(value) {
      if(this.get('under16Registration')) {
        this.set('productImprovementOptIn', false);
        this._setProductImprovementPrefs(false);
        return;
      }
      this.set('productImprovementOptIn', !!value);
      this._setProductImprovementPrefs(value);
    },
    allow_start_code: function() {
      this.set('start_code', !this.get('start_code'));
    },
    restart_google_signup: function() {
      this.set('googleSignupProfile', null);
      this.set('googleSignupMissingLinkTerms', false);
      this.set('googleSignupBusy', false);
      this.set('googleSignupError', null);
      this.set('googleSignupTerms', false);
      this.set('googleSignupUserName', '');
      // The suggestion was also written to model.user_name for the availability
      // check; clear it so it does not prefill the email form.
      if(this.get('model')) { this.set('model.user_name', ''); }
      this.set('age_attested', false);
      this.set('googleSignupProductImprovementOptIn', false);
      this.set('googleSignupShowProductImprovement', true);
      // The OAuth round trip reloaded the page, so step 1's answers are gone.
      this.set('registrationStep', 'about');
      this.router.transitionTo('register', { queryParams: { google_signup: null } });
    },
    continue_with_google: function() {
      if(!this.get('googleRegisterAllowed') || !this.persistence.get('online')) { return; }
      var under16 = !!this._classifyUnder16();
      var optIn = under16 ? false : !!this.get('productImprovementOptIn');
      var fields = {
        flow: 'register',
        device_id: capabilities.device_id(),
        return_origin: window.location.origin,
        registration_type: this.get('model.preferences.registration_type') || 'communicator',
        user_name: (this.get('model.user_name') || '').trim(),
        terms_agree: this.get('model.terms_agree') ? 'true' : 'false',
        product_improvement_opt_in: optIn ? 'true' : 'false',
        under_16: under16 ? 'true' : 'false',
        birth_month: this.get('birth_month') || '',
        birth_year: this.get('birth_year') || '',
        locale: (this.get('model.preferences.locale') || 'en').trim(),
        // Checked on google_start and applied once the account exists.
        start_code: (this.get('model.start_code') || '').trim()
      };
      try {
        sessionStorage.setItem('ll_signup_name', (this.get('model.name') || '').trim());
      } catch (e) { /* sessionStorage unavailable */ }
      if(capabilities.installed_app) {
        fields.app = 'true';
        fields.popout_id = (new Date()).getTime() + 'T' + Math.round(Math.random() * 999999);
      }
      this._submitGoogleRegisterStart(fields, !!capabilities.installed_app);
    },
    saveGoogleSignup: function() {
      var _this = this;
      if(_this.get('googleSignupSubmitDisabled')) { return; }
      _this.set('googleSignupBusy', true);
      _this.set('googleSignupError', null);
      var optIn = _this.get('googleSignupShowProductImprovement') && _this.get('googleSignupProductImprovementOptIn');
      _this.persistence.ajax('/auth/google/signup', {
        type: 'POST',
        data: {
          nonce: _this.get('google_signup'),
          user_name: (_this.get('googleSignupUserName') || '').trim(),
          registration_type: _this.get('googleSignupRegistrationType') || 'communicator',
          terms_agree: _this.get('googleSignupTerms') ? 'true' : 'false',
          ai_disclosure_version: AI_CONSENT_REGISTRATION_VERSION,
          product_improvement_opt_in: optIn ? 'true' : 'false',
          signup_name: (function() {
            try { return sessionStorage.getItem('ll_signup_name') || ''; }
            catch (e) { return ''; }
          })()
        }
      }).then(function(res) {
        if(_this.isDestroyed || _this.isDestroying) { return; }
        if(!res.token) {
          _this.set('googleSignupBusy', false);
          return;
        }
        var signIn = function() {
          _this.set('googleSignupBusy', false);
          _this.set('googleSignupInitializing', false);
          try {
            sessionStorage.setItem('ll_pending_beta_welcome', '1');
          } catch (e) { /* sessionStorage unavailable */ }
          _this.session.confirm_authentication(res.token).then(function() {
            _this.appState.return_to_index();
          }, function() {
            _this.set('googleSignupError', true);
          });
        };
        if(!res.start_progress) { signIn(); return; }
        // The start code's home board copy (start_progress, as users#create answers): wait for it
        // before signing in, as email signup does (routes/register.js), so a home board picked
        // meanwhile is not overwritten. The account exists either way, so a failed copy still
        // signs in and leaves the home board to be picked.
        _this.set('googleSignupInitializing', true);
        var done = false;
        progress_tracker.track(res.start_progress, function(event) {
          if(done || !progress_tracker.is_terminal(event)) { return; }
          done = true;
          if(_this.isDestroyed || _this.isDestroying) { return; }
          signIn();
        });
      }, function(xhr) {
        if(_this.isDestroyed || _this.isDestroying) { return; }
        _this.set('googleSignupBusy', false);
        var err = xhr && xhr.responseJSON && xhr.responseJSON.error;
        if(err === 'terms_required') {
          _this.set('googleSignupMissingLinkTerms', true);
        } else {
          _this.set('googleSignupError', true);
        }
      });
    }
  }
});
