import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  waitsFor,
  runs,
  stub
} from 'frontend/tests/helpers/jasmine';
import EmberObject from '@ember/object';
import progress_tracker from 'frontend/utils/progress_tracker';

describe('RegisterController', 'controller:register', function() {
  var testOwner;

  beforeEach(function() {
    testOwner = this.owner;
  });

  // A finished sign-up leaves this marker for the home page (routes/index.js). Left set, the next test to open the
  // home page is sent to the beta welcome page instead.
  afterEach(function() {
    sessionStorage.removeItem('ll_pending_beta_welcome');
  });

  it("should exist", function() {
    expect(this).not.toEqual(null);
    expect(this).not.toEqual(window);
  });

  // Two steps since the two-step signup redesign: 'about' (who the account
  // is for, birth month/year, language) then 'account'. Country is no longer
  // asked; the server takes it from the request.
  function aboutStep(controller, type, yearsOld) {
    controller.set('model', EmberObject.create({ preferences: {} }));
    if(type) { controller.send('select_registration_type', type); }
    if(yearsOld !== null && yearsOld !== undefined) {
      controller.set('birth_month', '1');
      controller.set('birth_year', ((new Date()).getFullYear() - yearsOld).toString());
    }
  }

  it("starts on the about step and moves communicators to the account step", function() {
    var controller = testOwner.lookup('controller:register');
    controller.set('model', EmberObject.create({ preferences: {} }));
    expect(controller.get('registrationStep')).toEqual('about');
    expect(controller.get('showAboutStep')).toEqual(true);

    controller.send('select_registration_type', 'communicator');
    expect(controller.get('registrationStep')).toEqual('about');
    expect(controller.get('registration_role')).toEqual('communicator');
    expect(controller.get('model.preferences.registration_type')).toEqual('communicator');

    controller.set('birth_month', '1');
    controller.set('birth_year', ((new Date()).getFullYear() - 20).toString());
    controller.send('continue_about');

    expect(controller.get('coppa_age_group')).toEqual('over_13');
    expect(controller.get('registrationStep')).toEqual('account');
    expect(controller.get('isUnder13')).toEqual(false);
  });

  it("shows the parent approval form on the account step for under-13 communicators", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, 'communicator', 0);
    controller.send('continue_about');

    expect(controller.get('coppa_age_group')).toEqual('under_13');
    expect(controller.get('registrationStep')).toEqual('account');
    expect(controller.get('isUnder13')).toEqual(true);
    controller.set('triedToSave', true);
    expect(controller.get('coppaParentEmailMissing')).toEqual(true);
  });

  it("does not ask for signup parent email for communicators aged 13–15", function() {
    var controller = testOwner.lookup('controller:register');
    // Age 14: under 16 (EU AI flag) but over COPPA under-13 signup gate.
    aboutStep(controller, 'communicator', 14);
    controller.send('continue_about');

    expect(controller.get('coppaConsentAge')).toEqual(13);
    expect(controller.get('coppa_age_group')).toEqual('over_13');
    expect(controller.get('registrationStep')).toEqual('account');
    expect(controller.get('isUnder13')).toEqual(false);
    expect(controller._classifyUnder16()).toEqual(true);
  });

  it("still routes under-13 communicators to the COPPA parent approval form", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, 'communicator', 10);
    controller.send('continue_about');

    expect(controller.get('coppa_age_group')).toEqual('under_13');
    expect(controller.get('isUnder13')).toEqual(true);
    expect(controller._classifyUnder16()).toEqual(true);
  });

  it("hides and turns off the product-improvement opt-in for under-16 communicators", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, 'communicator', 14);
    controller.set('productImprovementOptIn', true);
    controller.send('continue_about');

    expect(controller.get('under16Registration')).toEqual(true);
    expect(controller.get('showProductImprovementOptIn')).toEqual(false);
    expect(controller.get('productImprovementOptIn')).toEqual(false);
    expect(controller.get('model.preferences.cookies')).toEqual(false);
    expect(controller.get('model.preferences.telemetry_opt_in')).toEqual(false);
    expect(controller.get('model.preferences.comms_log_opt_in')).toEqual(false);
  });

  it("shows the product-improvement opt-in at 16 and over", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, 'communicator', 20);
    controller.send('continue_about');

    expect(controller.get('under16Registration')).toEqual(false);
    expect(controller.get('showProductImprovementOptIn')).toEqual(true);
  });

  it("switches the continue label when the birth date is under 13", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, 'communicator', null);

    expect(controller.get('showsParentApprovalContinue')).toEqual(false);

    controller.set('birth_month', '1');
    controller.set('birth_year', ((new Date()).getFullYear() - 20).toString());
    expect(controller.get('showsParentApprovalContinue')).toEqual(false);

    controller.set('birth_year', (new Date()).getFullYear().toString());
    expect(controller.get('showsParentApprovalContinue')).toEqual(true);
  });

  it("stores supporter subtypes without persisting the supporter grouping", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, null, 30);
    expect(controller.get('model.preferences.registration_type')).toEqual(undefined);

    controller.send('select_registration_type', 'teacher');
    expect(controller.get('registrationStep')).toEqual('about');
    controller.send('continue_about');
    expect(controller.get('registrationStep')).toEqual('account');
    expect(controller.get('registration_role')).toEqual('supporter');
    expect(controller.get('model.preferences.registration_type')).toEqual('teacher');
  });

  it("ignores an unknown registration type", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, 'parent', 30);
    controller.send('select_registration_type', 'supporter');

    expect(controller.get('model.preferences.registration_type')).toEqual('parent');
  });

  it("does not leave the about step without choosing who the account is for", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, null, 30);
    controller.send('continue_about');

    expect(controller.get('registrationStep')).toEqual('about');
    expect(controller.get('registrationTypeRequired')).toEqual(true);
  });

  it("does not leave the about step without a birth month and year", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, 'teacher', null);
    controller.send('continue_about');

    expect(controller.get('registrationStep')).toEqual('about');
    expect(controller.get('communicatorAgeRequired')).toEqual(true);
    expect(controller.get('model.preferences.registration_type')).toEqual('teacher');
  });

  it("shows the parent approval form for under-13 supporters and keeps Google off", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, 'parent', 0);
    controller.send('continue_about');

    expect(controller.get('coppa_age_group')).toEqual('under_13');
    expect(controller.get('registrationStep')).toEqual('account');
    expect(controller.get('isUnder13')).toEqual(true);
    expect(controller.get('model.preferences.registration_type')).toEqual('parent');
    controller.set('triedToSave', true);
    expect(controller.get('coppaParentEmailMissing')).toEqual(true);
    expect(controller.get('googleRegisterAllowed')).toEqual(false);
  });

  it("does not ask for signup parent email for supporters aged 13–15", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, 'teacher', 14);
    controller.send('continue_about');

    expect(controller.get('coppa_age_group')).toEqual('over_13');
    expect(controller.get('registrationStep')).toEqual('account');
    expect(controller._classifyUnder16()).toEqual(true);
    expect(controller.get('showProductImprovementOptIn')).toEqual(false);
    expect(controller.get('productImprovementOptIn')).toEqual(false);
  });

  it("clears a parent email when the birth date is changed to 13 or older", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, 'communicator', 0);
    controller.send('continue_about');
    controller.set('parent_consent_email', 'parent@example.com');
    controller.send('go_to_step', 'about');
    controller.set('birth_year', ((new Date()).getFullYear() - 20).toString());
    controller.send('continue_about');

    expect(controller.get('isUnder13')).toEqual(false);
    expect(controller.get('parent_consent_email')).toEqual('');
  });

  it("shows role-specific signup heading copy", function() {
    var controller = testOwner.lookup('controller:register');
    controller.set('model', EmberObject.create({ preferences: { registration_type: 'parent' } }));
    expect(controller.get('selectedRoleSignupHeading')).toEqual("Sign up as a parent today!");

    controller.set('model.preferences.registration_type', 'teacher');
    expect(controller.get('selectedRoleSignupHeading')).toEqual("Sign up as a teacher today!");

    controller.set('model.preferences.registration_type', 'other');
    expect(controller.get('selectedRoleSignupHeading')).toEqual("Sign up as another supporter today!");

    controller.set('model.preferences.registration_type', 'communicator');
    expect(controller.get('selectedRoleSignupHeading')).toEqual("Sign up as a communicator today!");
  });

  it("maps the optional product improvement checkbox to existing preferences", function() {
    var prefs = {};
    var controller = testOwner.lookup('controller:register');
    controller.set('model', EmberObject.create({ preferences: prefs }));
    controller.set('user', EmberObject.create({ preferences: prefs }));

    controller.send('toggle_product_improvement', true);
    expect(controller.get('model.preferences.cookies')).toEqual(true);
    expect(controller.get('model.preferences.telemetry_opt_in')).toEqual(true);
    expect(controller.get('model.preferences.comms_log_opt_in')).toEqual(true);

    controller.send('toggle_product_improvement', false);
    expect(controller.get('model.preferences.cookies')).toEqual(false);
    expect(controller.get('model.preferences.telemetry_opt_in')).toEqual(false);
    expect(controller.get('model.preferences.comms_log_opt_in')).toEqual(false);
  });

  it("requires username before Google completion can submit", function() {
    var controller = testOwner.lookup('controller:register');
    controller.set('googleSignupBusy', false);
    controller.set('googleSignupTerms', true);
    controller.set('age_attested', true);
    controller.set('googleSignupUserName', '');

    expect(controller.get('googleSignupSubmitDisabled')).toEqual(true);

    controller.set('googleSignupUserName', 'chosen-name');
    expect(controller.get('googleSignupSubmitDisabled')).toEqual(false);

    controller.set('googleSignupUserName', 'chosen name');
    expect(controller.get('googleSignupSubmitDisabled')).toEqual(true);
  });

  it("blocks Google completion when the OAuth link omitted terms attestation", function() {
    var controller = testOwner.lookup('controller:register');
    controller.set('googleSignupBusy', false);
    controller.set('googleSignupMissingLinkTerms', true);
    controller.set('googleSignupTerms', true);
    controller.set('googleSignupUserName', 'chosen-name');
    controller.set('age_attested', true);

    expect(controller.get('googleSignupSubmitDisabled')).toEqual(true);
  });

  it("requires username on staged email signup steps", function() {
    var controller = testOwner.lookup('controller:register');
    controller.set('model', EmberObject.create({ preferences: {}, terms_agree: true, user_name: '' }));
    controller.set('user', EmberObject.create({ user_name_check: { exists: false } }));
    controller.set('registrationStep', 'account');
    controller.set('triedToSave', true);

    expect(controller.get('userNameMissing')).toEqual(true);
    expect(controller.get('accountStepEmailSignupDisabled')).toEqual(true);

    controller.set('model.user_name', 'chosen-name');
    expect(controller.get('userNameMissing')).toEqual(false);
    expect(controller.get('accountStepEmailSignupDisabled')).toEqual(false);
  });

  it("ties the age attestation and terms to the one consent checkbox", function() {
    var controller = testOwner.lookup('controller:register');
    controller.set('model', EmberObject.create({ preferences: {}, terms_agree: false }));

    controller.set('combined_consent', true);
    expect(controller.get('model.terms_agree')).toEqual(true);
    expect(controller.get('age_attested')).toEqual(true);

    controller.set('combined_consent', false);
    expect(controller.get('model.terms_agree')).toEqual(false);
    expect(controller.get('age_attested')).toEqual(false);
  });

  it("offers Google on the account step only once terms are agreed", function() {
    var controller = testOwner.lookup('controller:register');
    aboutStep(controller, 'communicator', 20);
    controller.set('appState', EmberObject.create({ feature_flags: { google_sso: true } }));
    controller.set('persistence', EmberObject.create({ online: true }));
    controller.send('continue_about');
    controller.set('model.terms_agree', false);

    expect(controller.get('googleRegisterAllowed')).toEqual(false);
    controller.set('combined_consent', true);
    expect(controller.get('googleRegisterAllowed')).toEqual(true);
  });

  it("requires username, email, and password before the email step can submit", function() {
    var controller = testOwner.lookup('controller:register');
    controller.set('model', EmberObject.create({ preferences: {}, terms_agree: true, user_name: 'chosen-name', email: '', password: '' }));
    controller.set('user', EmberObject.create({ user_name_check: { exists: false } }));

    expect(controller.get('emailStepSignupDisabled')).toEqual(true);

    controller.set('model.email', 'person@example.com');
    expect(controller.get('emailStepSignupDisabled')).toEqual(true);

    controller.set('model.password', 'secret68');
    expect(controller.get('emailStepSignupDisabled')).toEqual(false);
  });

  it("posts Google register start so birth month/year is not on a GET query string", function() {
    var controller = testOwner.lookup('controller:register');
    controller.set('model', EmberObject.create({
      preferences: { registration_type: 'communicator', locale: 'en' },
      terms_agree: true,
      user_name: 'chosen-name',
      name: 'Ada'
    }));
    controller.set('registrationStep', 'account');
    controller.set('coppa_age_group', 'over_13');
    controller.set('birth_month', '1');
    controller.set('birth_year', '2000');
    controller.set('appState', EmberObject.create({ feature_flags: { google_sso: true } }));
    controller.set('persistence', { get: function(key) { return key === 'online'; } });

    var posted = null;
    controller._submitGoogleRegisterStart = function(fields, openBlank) {
      posted = { fields: fields, openBlank: openBlank };
    };
    controller.send('continue_with_google');

    expect(posted).not.toEqual(null);
    expect(posted.fields.flow).toEqual('register');
    expect(posted.fields.birth_month).toEqual('1');
    expect(posted.fields.birth_year).toEqual('2000');
    expect(posted.fields.terms_agree).toEqual('true');
    // The server takes the country from the request.
    expect(posted.fields.country).toEqual(undefined);
    expect(posted.openBlank).toEqual(false);
  });

  it("sends the start code with Google register start", function() {
    var controller = testOwner.lookup('controller:register');
    controller.set('model', EmberObject.create({
      preferences: { registration_type: 'communicator', locale: 'en' },
      terms_agree: true,
      start_code: ' 1101026 1417 726516 '
    }));
    controller.set('registrationStep', 'account');
    controller.set('coppa_age_group', 'over_13');
    controller.set('birth_month', '1');
    controller.set('birth_year', '2000');
    controller.set('appState', EmberObject.create({ feature_flags: { google_sso: true } }));
    controller.set('persistence', { get: function(key) { return key === 'online'; } });
    var posted = null;
    controller._submitGoogleRegisterStart = function(fields) { posted = fields; };
    controller.send('continue_with_google');

    expect(posted.start_code).toEqual('1101026 1417 726516');
  });

  it("says why Google sign-up was refused", function() {
    var controller = testOwner.lookup('controller:register');
    controller.set('google_error', null);
    expect(controller.get('googleStartErrorMessage')).toEqual(null);
    controller.set('google_error', 'start_code');
    expect(controller.get('googleStartErrorMessage')).toEqual("Please re-check the start code");
    controller.set('google_error', 'birthdate_required');
    expect(controller.get('googleStartErrorMessage')).toEqual("Please choose a birth month and year.");
    controller.set('google_error', 'something_else');
    expect(controller.get('googleStartErrorMessage')).toEqual("Google sign-in failed. Please try again.");

    // Continuing clears it.
    controller.set('model', EmberObject.create({ preferences: {} }));
    controller.send('select_registration_type', 'communicator');
    controller.set('birth_month', '1');
    controller.set('birth_year', ((new Date()).getFullYear() - 20).toString());
    controller.send('continue_about');
    expect(controller.get('googleStartErrorMessage')).toEqual(null);
  });

  it("suggests a username from the Google address and checks it like a typed one", function() {
    var controller = testOwner.lookup('controller:register');
    var model = EmberObject.create({ preferences: {} });
    controller.set('model', model);
    controller.set('user', model);
    controller.set('google_signup', 'nonce-1');
    // A synchronous thenable stands in for the GET /auth/google/signup reply.
    controller.set('persistence', { ajax: function() {
      return { then: function(ok) { ok({ email: 'Ada.Lovelace+x@example.com', terms_agree: true }); } };
    } });
    controller.loadGoogleSignup();

    expect(controller.get('googleSignupTerms')).toEqual(true);
    expect(controller.get('googleSignupUserName')).toEqual('adalovelacex');
    expect(controller.get('model.user_name')).toEqual('adalovelacex');
    expect(controller.get('googleSignupSubmitDisabled')).toEqual(false);

    model.set('user_name_check', { exists: true });
    expect(controller.get('googleSignupUserNameTaken')).toEqual(true);
    expect(controller.get('googleSignupSubmitDisabled')).toEqual(true);
  });

  it("waits for the username check before Google completion can submit", function() {
    var controller = testOwner.lookup('controller:register');
    var model = EmberObject.create({ preferences: {} });
    controller.set('model', model);
    controller.set('user', model);
    controller.set('googleSignupBusy', false);
    controller.set('googleSignupTerms', true);
    controller.set('age_attested', true);
    controller.send('set_google_user_name', 'chosen-name');

    model.set('user_name_check', { checking: true });
    expect(controller.get('googleSignupSubmitDisabled')).toEqual(true);
    model.set('user_name_check', { exists: false });
    expect(controller.get('googleSignupSubmitDisabled')).toEqual(false);
  });

  // Codex review of #1682: a start code's home board copy comes back as start_progress, and the
  // Google finish waits for it before signing in, as email signup does (routes/register.js).
  function googleFinish(controller, reply) {
    var model = EmberObject.create({ preferences: {} });
    controller.set('model', model);
    controller.set('user', model);
    controller.set('google_signup', 'nonce-1');
    controller.set('googleSignupTerms', true);
    controller.set('age_attested', true);
    controller.send('set_google_user_name', 'chosen-name');
    model.set('user_name_check', { exists: false });
    var signedIn = [];
    controller.set('session', { confirm_authentication: function(token) {
      signedIn.push(token);
      return { then: function() {} };
    } });
    controller.set('persistence', { ajax: function() {
      return { then: function(ok) { ok(reply); } };
    } });
    controller.send('saveGoogleSignup');
    return signedIn;
  }

  it("waits for a start code's home board copy before the Google finish signs in", function() {
    var controller = testOwner.lookup('controller:register');
    var tracked = [];
    var callback = null;
    stub(progress_tracker, 'track', function(progress, cb) { tracked.push(progress.status_url); callback = cb; return 1; });
    var signedIn = googleFinish(controller, { token: { access_token: 'tok' }, start_progress: { id: 'p1', status_url: '/api/v1/progress/p1' } });

    expect(tracked).toEqual(['/api/v1/progress/p1']);
    expect(signedIn.length).toEqual(0);
    expect(controller.get('googleSignupBusy')).toEqual(true);
    expect(controller.get('googleSignupInitializing')).toEqual(true);

    callback({ status: 'started' });
    expect(signedIn.length).toEqual(0);
    callback({ status: 'finished' });
    expect(signedIn.length).toEqual(1);
    expect(controller.get('googleSignupInitializing')).toEqual(false);
  });

  // The account and its sign-in exist either way, so a failed copy still signs the person in
  // (they can pick a home board) rather than leaving them on a stuck page.
  it("still signs in when the start code's home board copy fails", function() {
    var controller = testOwner.lookup('controller:register');
    var callback = null;
    stub(progress_tracker, 'track', function(progress, cb) { callback = cb; return 1; });
    var signedIn = googleFinish(controller, { token: { access_token: 'tok' }, start_progress: { id: 'p1', status_url: '/api/v1/progress/p1' } });
    callback({ status: 'errored' });
    callback({ status: 'errored' });
    expect(signedIn.length).toEqual(1);
  });

  it("signs in at once when the Google finish has no start code job", function() {
    var controller = testOwner.lookup('controller:register');
    var tracked = 0;
    stub(progress_tracker, 'track', function() { tracked++; return 1; });
    var signedIn = googleFinish(controller, { token: { access_token: 'tok' } });
    expect(tracked).toEqual(0);
    expect(signedIn.length).toEqual(1);
  });

  it("does not carry a suggested Google username into the email form after a restart", function() {
    var controller = testOwner.lookup('controller:register');
    var model = EmberObject.create({ preferences: {} });
    controller.set('model', model);
    controller.set('router', { transitionTo: function() {} });
    controller.send('set_google_user_name', 'adalovelace');
    controller.send('restart_google_signup');

    expect(controller.get('googleSignupUserName')).toEqual('');
    expect(controller.get('model.user_name')).toEqual('');
    expect(controller.get('registrationStep')).toEqual('about');
  });
});
// import Ember from 'ember';
// 
// export default EmberObjectController.extend({
//   title: "Register",
//   triedToSave: false,
//   badEmail: function() {
//     var email = this.get('email');
//     return (this.get('triedToSave') && !email);
//   }.property('email', 'triedToSave'),
//   passwordMismatch: function() {
//     var present = this.get('password');
//     var matches = !present || this.get('password') == this.get('password2');
//     return (present && !matches) || (this.get('triedToSave') && !matches);
//   }.property('password', 'password2', 'triedToSave'),
//   shortPassword: function() {
//     var password = this.get('password') || '';
//     var password2 = this.get('password2');
//     return (this.get('triedToSave') || password == password2) && password.length < 6;
//   }.property('password', 'password2', 'triedToSave'),
//   noName: function() {
//     var name = this.get('name');
//     var user_name = this.get('user_name');
//     return this.get('triedToSave') && !name && !user_name;
//   }.property('name', 'user_name', 'triedToSave')
// });