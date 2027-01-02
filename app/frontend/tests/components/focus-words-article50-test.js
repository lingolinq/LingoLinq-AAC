import RSVP from 'rsvp';
import EmberObject from '@ember/object';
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
import 'frontend/tests/helpers/ember_helper';
import persistence from '../../utils/persistence';
import modal from '../../utils/modal';
import i18n from '../../utils/i18n';

/**
 * Regression coverage for the EU AI Act Article 50(1) gate on the AI focus-word
 * generator.
 *
 * Before this, focus-words was the one AI ingress of five with no client-side
 * gate. The server-side backstop refused correctly (403
 * `article_50_disclosure_required`), but the failure handler assigned
 * `msg = resp.error` straight into `ai_generate_error`, which focus-words.hbs
 * renders verbatim -- so an EU or unknown-jurisdiction user saw the raw,
 * untranslated token `article_50_disclosure_required` in an alert with no way to
 * acknowledge from that screen.
 *
 * The two behaviours worth locking down are (a) no request is dispatched at all
 * when acknowledgement is needed, and (b) if the server refuses anyway (stale
 * client record), the raw error code never reaches the user.
 */
describe('focus-words Article 50 gate', function() {
  var component = null;
  var ajaxCalls = null;

  function makeUser(attrs) {
    return EmberObject.create(Object.assign({
      id: '1_1',
      article_50_disclosure_required: false,
      article_50_disclosure_shown: false,
      feature_flags: {article_50_disclosure: true}
    }, attrs || {}));
  }

  function setAppState(flagOn, user) {
    // Has to satisfy BOTH access styles the code actually uses, because they do
    // not resolve the same way: article50_gate calls appState.get('currentUser')
    // explicitly, while the component reads the Ember path
    // this.get('appState.currentUser'), and Ember's path get on a plain object
    // is a property lookup -- it never calls the object's own .get(). A stub with
    // only .get() silently hands the component `undefined` for currentUser.
    //
    // needsAcknowledgement reads the flag from the SUBJECT, not
    // appState.feature_flags. Keep the user's feature_flags in sync with flagOn
    // so setAppState(false, user) still means "flag off" after that change.
    if (user && typeof user.set === 'function') {
      user.set('feature_flags', {article_50_disclosure: flagOn});
    }
    component.set('appState', {
      currentUser: user,
      feature_flags: {article_50_disclosure: flagOn},
      get: function(key) {
        if(key === 'feature_flags.article_50_disclosure') { return flagOn; }
        if(key === 'currentUser') { return user; }
        return null;
      }
    });
  }

  /* SPEAK MODE, supporter modeling for a communicator. app-state's
     set_current_user has repointed currentUser at speakModeUser (the
     communicator) while sessionUser is still the authenticated supporter. The
     server's backstop judges the supporter, so the client has to as well. */
  function setSpeakModeAppState(flagOn, sessionUser, currentUser) {
    if (sessionUser && typeof sessionUser.set === 'function') {
      sessionUser.set('feature_flags', {article_50_disclosure: flagOn});
    }
    component.set('appState', {
      sessionUser: sessionUser,
      currentUser: currentUser,
      feature_flags: {article_50_disclosure: flagOn},
      get: function(key) {
        if(key === 'feature_flags.article_50_disclosure') { return flagOn; }
        if(key === 'sessionUser') { return sessionUser; }
        if(key === 'currentUser') { return currentUser; }
        return null;
      }
    });
  }


  /*
   * `modal.open` stub for the tests that expect the gate to RESOLVE — i.e. the
   * ones that assert focus-words is re-opened with its art50_resume payload.
   *
   * It has to record the acknowledgement on the user, because that is what a
   * genuine one does: ai-disclosure.js POSTs the ack, then sets
   * `article_50_disclosure_shown` on the user, and only THEN closes the modal —
   * so by the time the promise settles, needsAcknowledgement() is already false.
   *
   * A stub that resolves without setting it is not a lighter version of that
   * flow, it is a DIFFERENT one: a modal that closed with nothing recorded.
   * article50_gate#presentBlockingGate rejects that case on purpose — utils/modal#close
   * resolves the pending promise with its `success` argument, so a bare
   * `modal.close()` anywhere (app_state#check_scanning closes whatever is open)
   * used to satisfy the gate and let an AI request through for an EU user with no
   * Art.50(1) acknowledgement on record. Only `@uncloseable` on the template was
   * holding that shut.
   *
   * Scoped to the 'ai-disclosure' template so the re-opened 'modals/focus-words'
   * is recorded without being treated as another acknowledgement.
   */
  function stubModalOpenWithGenuineAck(opened, user) {
    stub(modal, 'open', function(template, opts) {
      opened.push({template: template, opts: opts});
      if(template === 'ai-disclosure') {
        user.set('article_50_disclosure_shown', true);
      }
      return RSVP.resolve({});
    });
  }

  beforeEach(function() {
    ajaxCalls = [];
    component = this.owner.factoryFor('component:focus-words').create();
    stub(persistence, 'get', function(key) {
      if(key === 'online') { return true; }
      return null;
    });
  });

  afterEach(function() {
    if(component && !component.isDestroyed) { component.destroy(); }
    component = null;
  });

  describe('pre-request gate', function() {
    it('does NOT dispatch the generate request when acknowledgement is needed, and opens the disclosure instead', function() {
      var opened = [];
      stub(persistence, 'ajax', function(url) {
        ajaxCalls.push(url);
        return RSVP.resolve({});
      });
      stub(modal, 'open', function(template, opts) {
        opened.push({template: template, opts: opts});
        return RSVP.resolve({});
      });
      setAppState(true, makeUser({
        article_50_disclosure_required: true,
        article_50_disclosure_shown: false
      }));
      component.set('model', {board: 'b1'});
      component.set('ai_prompt', 'the grinch');
      component.set('ai_word_count', 12);

      component.send('generate_focus_words_with_ai');

      // The whole point: no prompt reaches the provider.
      expect(ajaxCalls.length).toEqual(0);
      expect(component.get('ai_generating')).toEqual(false);
      expect(opened.length).toEqual(1);
      expect(opened[0].template).toEqual('ai-disclosure');
      // Opened scannable so switch-scanning users can reach the acknowledge
      // control (the modal.js scanner selector only walks .modal_targets).
      expect(opened[0].opts.scannable).toEqual(true);
    });

    it('re-opens focus-words with the typed description and count restored after acknowledgement', function() {
      var opened = [];
      stub(persistence, 'ajax', function(url) {
        ajaxCalls.push(url);
        return RSVP.resolve({});
      });
      // ai-disclosure resolves with no `replaced` marker on a genuine ack, AND
      // with the acknowledgement recorded — see stubModalOpenWithGenuineAck.
      var user = makeUser({
        article_50_disclosure_required: true,
        article_50_disclosure_shown: false
      });
      stubModalOpenWithGenuineAck(opened, user);
      setAppState(true, user);
      component.set('model', {board: 'b1'});
      component.set('ai_prompt', 'fractions lesson');
      component.set('ai_word_count', 30);

      component.send('generate_focus_words_with_ai');

      waitsFor(function() { return opened.length > 1; });
      runs(function() {
        var reopen = opened[1];
        expect(reopen.template).toEqual('modals/focus-words');
        // Original modal settings are preserved, not dropped on the floor.
        expect(reopen.opts.board).toEqual('b1');
        // And the user does not lose what they typed.
        expect(reopen.opts.art50_resume.ai_prompt).toEqual('fractions lesson');
        expect(reopen.opts.art50_resume.ai_word_count).toEqual(30);
      });
    });

    it('carries the re-use selection, list name, and words through the gate too', function() {
      var opened = [];
      stub(persistence, 'ajax', function(url) {
        ajaxCalls.push(url);
        return RSVP.resolve({});
      });
      var user = makeUser({
        article_50_disclosure_required: true,
        article_50_disclosure_shown: false
      });
      stubModalOpenWithGenuineAck(opened, user);
      setAppState(true, user);
      component.set('model', {board: 'b1'});
      component.set('ai_prompt', 'fractions lesson');
      component.set('ai_word_count', 30);
      // "Save for Re-Use" and its "Word List Name" input render on the same view
      // as the AI panel, so all of this can be filled in when the gate fires.
      component.set('reuse', true);
      component.set('title', 'Fractions Unit');
      component.set('words', 'half, third, quarter');
      component.set('existing', true);
      component.set('focus_id', 'set_9');
      component.set('ai_focus_word_set_id', 'lib_7');
      component.set('navigated', true);

      component.send('generate_focus_words_with_ai');

      waitsFor(function() { return opened.length > 1; });
      runs(function() {
        var resume = opened[1].opts.art50_resume;
        expect(resume.reuse).toEqual(true);
        expect(resume.title).toEqual('Fractions Unit');
        expect(resume.words).toEqual('half, third, quarter');
        expect(resume.existing).toEqual(true);
        expect(resume.focus_id).toEqual('set_9');
        expect(resume.ai_focus_word_set_id).toEqual('lib_7');
        // Authored text. Its derived counterpart `search` is correctly absent.
        expect(resume.navigated).toEqual(true);
        // Derived counterparts stay out of the payload.
        expect(resume.search).toEqual(undefined);
        expect(resume.browse).toEqual(undefined);
      });
    });

    it('does NOT re-open focus-words when the disclosure was bumped rather than acknowledged', function() {
      var opened = [];
      stub(persistence, 'ajax', function(url) {
        ajaxCalls.push(url);
        return RSVP.resolve({});
      });
      stub(modal, 'open', function(template, opts) {
        opened.push({template: template, opts: opts});
        // utils/modal#open resolves a BUMPED modal with {replaced: true}; that is
        // not an acknowledgement and must not let the gated action proceed.
        return RSVP.resolve({replaced: true});
      });
      setAppState(true, makeUser({
        article_50_disclosure_required: true,
        article_50_disclosure_shown: false
      }));
      component.set('model', {board: 'b1'});
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');

      waitsFor(function() { return opened.length >= 1; });
      runs(function() {
        expect(ajaxCalls.length).toEqual(0);
        expect(opened.length).toEqual(1);
        expect(opened[0].template).toEqual('ai-disclosure');
      });
    });

    it('dispatches normally when the flag resolves off for this user, so the non-EU and flag-off paths are unchanged (code-default path, not the production state)', function() {
      stub(persistence, 'ajax', function(url) {
        ajaxCalls.push(url);
        return RSVP.resolve({words: 'a,b,c'});
      });
      setAppState(false, makeUser({
        article_50_disclosure_required: true,
        article_50_disclosure_shown: false
      }));
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');

      expect(ajaxCalls.length).toEqual(1);
      expect(ajaxCalls[0]).toEqual('/api/v1/focus/generate_words');
    });

    it('dispatches normally when the user is already acknowledged', function() {
      stub(persistence, 'ajax', function(url) {
        ajaxCalls.push(url);
        return RSVP.resolve({words: 'a,b,c'});
      });
      setAppState(true, makeUser({
        article_50_disclosure_required: true,
        article_50_disclosure_shown: true
      }));
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');

      expect(ajaxCalls.length).toEqual(1);
    });
  });

  describe('server backstop 403 handling', function() {
    it('never renders the raw article_50_disclosure_required token to the user', function() {
      var reject = null;
      stub(persistence, 'ajax', function() {
        return new RSVP.Promise(function(resolve, innerReject) { reject = innerReject; });
      });
      // Flag reads OFF on this stale client record, which is exactly how the
      // request gets past the pre-request gate and reaches the server backstop.
      setAppState(false, makeUser());
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');
      reject({responseJSON: {error: 'article_50_disclosure_required'}});

      waitsFor(function() { return component.get('ai_generating') === false; });
      runs(function() {
        var shown = component.get('ai_generate_error');
        // makeUser() has no reload(), so there is no route to an accurate gate
        // state and the component says so instead of inviting a doomed retry.
        expect(shown).toEqual(i18n.t('ai_focus_words_disclosure_unavailable', "AI focus words need the AI transparency notice acknowledged first. You can review it in your Preferences."));
        expect(shown.indexOf('article_50_disclosure_required')).toEqual(-1);
      });
    });

    it('holds the action pending across the user refresh, then opens the notice itself', function() {
      var reject = null;
      var opened = [];
      var resolveReload = null;
      stub(persistence, 'ajax', function() {
        return new RSVP.Promise(function(resolve, innerReject) { reject = innerReject; });
      });
      stub(modal, 'open', function(template, opts) {
        opened.push({template: template, opts: opts});
        return RSVP.resolve({});
      });
      var user = makeUser();
      user.reload = function() {
        return new RSVP.Promise(function(res) {
          resolveReload = function() {
            user.set('article_50_disclosure_required', true);
            res(user);
          };
        });
      };
      // Flag ON, cached record says no disclosure needed. That is the exact state
      // of every already-signed-in user the moment the flag is enabled, and it is
      // how a request slips past the client gate into the server backstop.
      setAppState(true, user);
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');
      reject({responseJSON: {error: 'article_50_disclosure_required'}});

      waitsFor(function() { return !!resolveReload; });
      runs(function() {
        // The retry race. While the refresh is in flight the button stays
        // disabled; otherwise a second press re-sends and collects the same 403,
        // because needsAcknowledgement() is still reading the stale record.
        expect(component.get('ai_generating')).toEqual(true);
        expect(component.get('ai_generate_error')).toEqual(null);
        resolveReload();
      });
      waitsFor(function() { return opened.length > 0; });
      runs(function() {
        expect(component.get('ai_generating')).toEqual(false);
        // The user never has to press anything: the notice opens on its own.
        expect(opened[0].template).toEqual('ai-disclosure');
        expect(component.get('ai_generate_error')).toEqual(null);
      });
    });

    it('does not invite a retry when the user refresh itself fails', function() {
      var reject = null;
      stub(persistence, 'ajax', function() {
        return new RSVP.Promise(function(resolve, innerReject) { reject = innerReject; });
      });
      var user = makeUser();
      user.reload = function() { return RSVP.reject('offline'); };
      setAppState(true, user);
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');
      reject({responseJSON: {error: 'article_50_disclosure_required'}});

      waitsFor(function() { return component.get('ai_generating') === false; });
      runs(function() {
        var shown = component.get('ai_generate_error');
        expect(shown).toEqual(i18n.t('ai_focus_words_disclosure_refresh_failed', "We could not check your AI transparency settings. Check your connection, then try again."));
        // The record is still stale, so a retry would loop on the same 403. The
        // message must not promise that pressing Generate again opens anything.
        expect(shown.indexOf('again to open it')).toEqual(-1);
      });
    });

    it('does not latch ai_generating when the refresh never settles', function() {
      var reject = null;
      stub(persistence, 'ajax', function() {
        return new RSVP.Promise(function(resolve, innerReject) { reject = innerReject; });
      });
      var user = makeUser();
      // Never settles: network dropped after the 403, or a cold-start stall.
      user.reload = function() { return new RSVP.Promise(function() {}); };
      setAppState(true, user);
      component.set('art50_reload_timeout_ms', 20);
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');
      reject({responseJSON: {error: 'article_50_disclosure_required'}});

      waitsFor(function() { return component.get('ai_generating') === false; });
      runs(function() {
        // Without the bound the button stays disabled forever, still labelled
        // "Generating Focus Words...", and the only escape discards the draft.
        expect(component.get('ai_generate_error')).toEqual(i18n.t('ai_focus_words_disclosure_refresh_failed', "We could not check your AI transparency settings. Check your connection, then try again."));
      });
    });

    it('surfaces the refusal when the refresh succeeds but the record still asks for nothing', function() {
      var reject = null;
      stub(persistence, 'ajax', function() {
        return new RSVP.Promise(function(resolve, innerReject) { reject = innerReject; });
      });
      var user = makeUser();
      // Resolves without ever setting article_50_disclosure_required, so the gate
      // cannot be opened. The server's refusal must not be swallowed.
      user.reload = function() { return RSVP.resolve(user); };
      setAppState(true, user);
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');
      reject({responseJSON: {error: 'article_50_disclosure_required'}});

      waitsFor(function() { return component.get('ai_generating') === false; });
      runs(function() {
        expect(component.get('ai_generate_error')).toEqual(i18n.t('ai_focus_words_disclosure_unavailable', "AI focus words need the AI transparency notice acknowledged first. You can review it in your Preferences."));
      });
    });

    it('still surfaces other server errors verbatim, so this change does not swallow unrelated failures', function() {
      var reject = null;
      stub(persistence, 'ajax', function() {
        return new RSVP.Promise(function(resolve, innerReject) { reject = innerReject; });
      });
      setAppState(false, makeUser());
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');
      reject({responseJSON: {error: 'Feature not available'}});

      waitsFor(function() { return component.get('ai_generating') === false; });
      runs(function() {
        expect(component.get('ai_generate_error')).toEqual('Feature not available');
      });
    });
  });

  /* P1. The client gate and the server backstop have to name the SAME account.
     ApplicationController#article_50_disclosure_missing? evaluates @api_user,
     the token-authenticated user, which speak mode never changes; the client
     read appState.currentUser, which speak mode DOES change. */
  describe('speak mode: a supporter generating for a communicator', function() {
    it('gates on the authenticated supporter, not the communicator being spoken for', function() {
      var opened = [];
      stub(persistence, 'ajax', function(url) {
        ajaxCalls.push(url);
        return RSVP.resolve({});
      });
      var supporter = makeUser({
        id: 'supporter_1',
        article_50_disclosure_required: true,
        article_50_disclosure_shown: false
      });
      // Already acknowledged. Reading this record is what let a supporter's
      // unacknowledged request through the client gate straight into a 403.
      var communicator = makeUser({
        id: 'communicator_9',
        article_50_disclosure_required: true,
        article_50_disclosure_shown: true
      });
      stubModalOpenWithGenuineAck(opened, supporter);
      setSpeakModeAppState(true, supporter, communicator);
      component.set('model', {board: 'b1'});
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');

      // Wait for the whole flow: after the acknowledgement the component re-opens focus-words with the draft
      // (components/focus-words.js _presentArticle50Gate). Stopping at the disclosure let that re-open land after the
      // modal.open stub was restored, through the real utils/modal, leaving the dialog open for later tests.
      waitsFor(function() { return opened.length > 1; });
      runs(function() {
        expect(opened[0].template).toEqual('ai-disclosure');
        expect(opened[1].template).toEqual('modals/focus-words');
        // No request may be dispatched before the supporter acknowledges.
        expect(ajaxCalls.indexOf('/api/v1/focus/generate_words')).toEqual(-1);
        // And the acknowledgement lands on the supporter, never the communicator.
        expect(supporter.get('article_50_disclosure_shown')).toEqual(true);
      });
      // The acknowledged gate re-opens focus-words. Wait for it while modal.open is still stubbed: ending the test
      // first let the REAL modal.open run after the stubs were restored, and its flag (modal._component_based_template)
      // made modal.is_open() true for every later test.
      waitsFor(function() { return opened.length > 1; });
      runs(function() {
        expect(opened[1].template).toEqual('modals/focus-words');
      });
    });

    it('refreshes the authenticated supporter after a stale-client 403, not the communicator', function() {
      var reject = null;
      var opened = [];
      var reloaded = [];
      var resolveReload = null;
      stub(persistence, 'ajax', function() {
        return new RSVP.Promise(function(resolve, innerReject) { reject = innerReject; });
      });
      stub(modal, 'open', function(template, opts) {
        opened.push({template: template, opts: opts});
        return RSVP.resolve({});
      });
      var supporter = makeUser({id: 'supporter_1'});
      var communicator = makeUser({id: 'communicator_9'});
      supporter.reload = function() {
        reloaded.push('supporter');
        return new RSVP.Promise(function(res) {
          resolveReload = function() {
            supporter.set('article_50_disclosure_required', true);
            res(supporter);
          };
        });
      };
      communicator.reload = function() {
        reloaded.push('communicator');
        return RSVP.resolve(communicator);
      };
      setSpeakModeAppState(true, supporter, communicator);
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');
      reject({responseJSON: {error: 'article_50_disclosure_required'}});

      waitsFor(function() { return !!resolveReload; });
      runs(function() {
        // Reloading the communicator can never clear a 403 raised about the
        // supporter, so the supporter would have been dead-ended every time.
        expect(reloaded).toEqual(['supporter']);
        resolveReload();
      });
      waitsFor(function() { return opened.length > 0; });
      runs(function() {
        expect(opened[0].template).toEqual('ai-disclosure');
        expect(component.get('ai_generate_error')).toEqual(null);
      });
    });
  });

  /* P2. The description and count stay editable while the post-403 reload is in
     flight (only the Generate button is disabled), so anything typed during that
     window has to survive the modal round-trip. */
  describe('edits made during a slow post-403 refresh', function() {
    it('carries the edits typed during the refresh, not the pre-request snapshot', function() {
      var reject = null;
      var opened = [];
      var resolveReload = null;
      stub(persistence, 'ajax', function() {
        return new RSVP.Promise(function(resolve, innerReject) { reject = innerReject; });
      });
      var user = makeUser();
      user.reload = function() {
        return new RSVP.Promise(function(res) {
          resolveReload = function() {
            user.set('article_50_disclosure_required', true);
            res(user);
          };
        });
      };
      stubModalOpenWithGenuineAck(opened, user);
      setAppState(true, user);
      component.set('model', {board: 'b1'});
      component.set('ai_prompt', 'the grinch');
      component.set('ai_word_count', 12);

      component.send('generate_focus_words_with_ai');
      reject({responseJSON: {error: 'article_50_disclosure_required'}});

      waitsFor(function() { return !!resolveReload; });
      runs(function() {
        // The user keeps working while the refresh is in flight. These fields are
        // not disabled, so this is ordinary use, not an exotic race.
        component.set('ai_prompt', 'the grinch, kindergarten circle');
        component.set('ai_word_count', 25);
        resolveReload();
      });
      waitsFor(function() { return opened.length > 1; });
      runs(function() {
        var resume = opened[1].opts.art50_resume;
        expect(resume.ai_prompt).toEqual('the grinch, kindergarten circle');
        expect(resume.ai_word_count).toEqual(25);
      });
    });

    it('still carries the pre-request draft when nothing is edited during the refresh', function() {
      var reject = null;
      var opened = [];
      var resolveReload = null;
      stub(persistence, 'ajax', function() {
        return new RSVP.Promise(function(resolve, innerReject) { reject = innerReject; });
      });
      var user = makeUser();
      user.reload = function() {
        return new RSVP.Promise(function(res) {
          resolveReload = function() {
            user.set('article_50_disclosure_required', true);
            res(user);
          };
        });
      };
      stubModalOpenWithGenuineAck(opened, user);
      setAppState(true, user);
      component.set('model', {board: 'b1'});
      component.set('ai_prompt', 'the grinch');
      component.set('ai_word_count', 12);

      component.send('generate_focus_words_with_ai');
      reject({responseJSON: {error: 'article_50_disclosure_required'}});

      waitsFor(function() { return !!resolveReload; });
      runs(function() { resolveReload(); });
      waitsFor(function() { return opened.length > 1; });
      runs(function() {
        var resume = opened[1].opts.art50_resume;
        expect(resume.ai_prompt).toEqual('the grinch');
        expect(resume.ai_word_count).toEqual(12);
      });
    });
  });

  describe('opening() resume', function() {
    it('restores the AI form from art50_resume instead of clearing it', function() {
      component.set('model', {board: 'b1', art50_resume: {ai_prompt: 'the grinch', ai_word_count: 15}});
      component.set('modal', EmberObject.create({setComponent: function() {}}));

      component.send('opening');

      expect(component.get('ai_prompt')).toEqual('the grinch');
      expect(component.get('ai_word_count')).toEqual(15);
    });

    it('still clears the AI form on a normal open with no resume payload', function() {
      component.set('model', {board: 'b1'});
      component.set('modal', EmberObject.create({setComponent: function() {}}));
      component.set('ai_prompt', 'stale text');

      component.send('opening');

      expect(component.get('ai_prompt')).toEqual(null);
      expect(component.get('ai_word_count')).toEqual(20);
    });

    it('restores the re-use selection, list name, and words alongside the AI fields', function() {
      component.set('model', {board: 'b1', art50_resume: {
        ai_prompt: 'the grinch',
        ai_word_count: 15,
        words: 'grinch, sleigh, whoville',
        existing: true,
        reuse: true,
        title: 'Grinch Unit',
        focus_id: 'set_9',
        ai_focus_word_set_id: 'lib_7',
        navigated: true
      }});
      component.set('modal', EmberObject.create({setComponent: function() {}}));

      component.send('opening');

      // The gate has to be transparent: everything the user authored survives it.
      expect(component.get('reuse')).toEqual(true);
      expect(component.get('title')).toEqual('Grinch Unit');
      expect(component.get('words')).toEqual('grinch, sleigh, whoville');
      expect(component.get('existing')).toEqual(true);
      expect(component.get('focus_id')).toEqual('set_9');
      // Attribution for words an earlier generation produced. Without it,
      // record_ai_focus_usage() returns early and applying the retained list
      // records nothing.
      expect(component.get('ai_focus_word_set_id')).toEqual('lib_7');
      // pick_set sets navigated and existing together, so restoring one without
      // the other yields a state no user action can produce.
      expect(component.get('navigated')).toEqual(true);
      // Derived state stays cleared: restoring stale results next to a fresh
      // view is exactly the partial-preservation bug this invariant guards.
      expect(component.get('search')).toEqual(null);
      expect(component.get('browse')).toEqual(null);
      expect(component.get('analysis')).toEqual(null);
      // reuse_or_existing gates the "Word List Name" input's visibility, so a
      // restored title is unreachable in the UI unless this is true as well.
      expect(component.get('reuse_or_existing')).toEqual(true);
    });

    it('still clears the re-use selection and list name on a normal open', function() {
      component.set('model', {board: 'b1'});
      component.set('modal', EmberObject.create({setComponent: function() {}}));
      component.set('reuse', true);
      component.set('title', 'stale list');
      component.set('words', 'stale words');
      component.set('existing', true);
      component.set('focus_id', 'set_stale');

      component.send('opening');

      expect(component.get('reuse')).toEqual(null);
      expect(component.get('title')).toEqual(null);
      expect(component.get('words')).toEqual(null);
      expect(component.get('existing')).toEqual(null);
      expect(component.get('focus_id')).toEqual(null);
    });

    it('restores search_term in the arm where it is actually rendered', function() {
      // focus-words.hbs:121 {{#if this.reuse_or_existing}} renders the "Word List
      // Name" input at :124; its {{else}} at :127 renders the search input at
      // :130. They are mutually exclusive, so a search_term is only reachable
      // when reuse and existing are both falsy. Asserting it alongside
      // reuse:true would be verifying a restore with no user-visible effect.
      component.set('model', {board: 'b1', art50_resume: {
        ai_prompt: 'the grinch',
        ai_word_count: 15,
        search_term: 'winter words',
        reuse: null,
        existing: null
      }});
      component.set('modal', EmberObject.create({setComponent: function() {}}));

      component.send('opening');

      expect(component.get('search_term')).toEqual('winter words');
      expect(component.get('reuse_or_existing')).toBeFalsy();
    });

    it('reads art50_resume through the modal service, not just a hand-set model', function() {
      // The seam the whole mechanism rests on and that nothing else covers:
      // modal.open writes settingsFor[template] (services/modal.js:103), init()
      // reads it back via getSettingsFor (focus-words.js:49-54), and
      // didInsertElement invokes opening() (:710-720) because the service-based
      // modal system does not. Hand-injecting `model` skips all three.
      var settings = {board: 'b1', art50_resume: {ai_prompt: 'via the service', ai_word_count: 25}};
      var svc = EmberObject.create({
        setComponent: function() {},
        settingsFor: {'modals/focus-words': settings},
        getSettingsFor: function(template) { return this.get('settingsFor')[template] || {}; }
      });
      var built = this.owner.factoryFor('component:focus-words').create({modal: svc});

      built.didInsertElement();

      expect(built.get('model.art50_resume.ai_prompt')).toEqual('via the service');
      expect(built.get('ai_prompt')).toEqual('via the service');
      expect(built.get('ai_word_count')).toEqual(25);
      built.destroy();
    });
  });

  /* AI data-sharing consent (#1136) on the same gate. */
  describe('AI data-sharing consent', function() {
    function consentUser(attrs) {
      return makeUser(Object.assign({
        global_id: '1_1',
        ai_consent_required: true,
        ai_consent_route: 'self'
      }, attrs || {}));
    }

    it('does NOT dispatch the generate request when only consent is needed, and opens the notice instead', function() {
      var opened = [];
      stub(persistence, 'ajax', function(url) {
        ajaxCalls.push(url);
        return RSVP.resolve({});
      });
      stub(modal, 'open', function(template, opts) {
        opened.push({template: template, opts: opts});
        return RSVP.resolve({replaced: true});
      });
      setAppState(true, consentUser());
      component.set('model', {board: 'b1'});
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');

      expect(ajaxCalls.length).toEqual(0);
      expect(opened.length).toEqual(1);
      expect(opened[0].template).toEqual('ai-disclosure');
    });

    it('re-opens focus-words with the draft and the reason after "Not now", and never dispatches', function() {
      var opened = [];
      stub(persistence, 'ajax', function(url) {
        ajaxCalls.push(url);
        return RSVP.resolve({});
      });
      stub(modal, 'open', function(template, opts) {
        opened.push({template: template, opts: opts});
        // "Not now" closes the notice with nothing recorded: the user is unchanged.
        return RSVP.resolve({});
      });
      setAppState(true, consentUser());
      component.set('model', {board: 'b1'});
      component.set('ai_prompt', 'the grinch');
      component.set('ai_word_count', 12);

      component.send('generate_focus_words_with_ai');

      waitsFor(function() { return opened.length >= 2; });
      runs(function() {
        expect(ajaxCalls.length).toEqual(0);
        expect(opened[1].template).toEqual('modals/focus-words');
        expect(opened[1].opts.ai_consent_refused).toEqual(true);
        expect(opened[1].opts.art50_resume.ai_prompt).toEqual('the grinch');
        expect(opened[1].opts.art50_resume.ai_word_count).toEqual(12);
      });
    });

    it('does NOT re-open focus-words when the notice was bumped by another modal', function() {
      var opened = [];
      stub(persistence, 'ajax', function() { return RSVP.resolve({}); });
      stub(modal, 'open', function(template, opts) {
        opened.push({template: template, opts: opts});
        return RSVP.resolve({replaced: true});
      });
      setAppState(true, consentUser());
      component.set('model', {board: 'b1'});
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');

      waitsFor(function() { return opened.length >= 1; });
      runs(function() {
        expect(opened.length).toEqual(1);
      });
    });

    it('shows the reason on the re-opened modal (opening() with ai_consent_refused)', function() {
      setAppState(true, consentUser());
      component.set('model', {board: 'b1', ai_consent_refused: true, art50_resume: {ai_prompt: 'the grinch', ai_word_count: 15}});
      component.set('modal', EmberObject.create({setComponent: function() {}}));

      component.send('opening');

      expect(component.get('ai_prompt')).toEqual('the grinch');
      expect(component.get('ai_generate_error')).toEqual(i18n.t('ai_consent_off_self', "AI features are off until you agree to the AI data-sharing disclosure. You can agree in Preferences, under AI Features."));
    });

    it('a normal open shows no consent message', function() {
      setAppState(true, consentUser());
      component.set('model', {board: 'b1'});
      component.set('modal', EmberObject.create({setComponent: function() {}}));

      component.send('opening');

      expect(component.get('ai_generate_error')).toEqual(null);
    });

    it('does not gate a district-route account on the client, and turns the server 403 into the organization message', function() {
      var reject = null;
      var opened = [];
      stub(persistence, 'ajax', function(url) {
        ajaxCalls.push(url);
        return new RSVP.Promise(function(resolve, innerReject) { reject = innerReject; });
      });
      stub(modal, 'open', function(template) { opened.push(template); return RSVP.resolve({}); });
      setAppState(true, consentUser({ai_consent_route: 'organization'}));
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');
      expect(opened.length).toEqual(0);
      // The shape the $.ajax wrapper rejects with for a 403 carrying {error: ...}.
      reject({fakeXHR: {status: 403, responseJSON: {error: 'ai_consent_required', disclosures_version: 1}}, result: 'ai_consent_required'});

      waitsFor(function() { return component.get('ai_generating') === false; });
      runs(function() {
        var shown = component.get('ai_generate_error');
        expect(shown).toEqual(i18n.t('ai_consent_off_organization', "AI features are off because your organization has not turned them on yet. A manager of the organization needs to turn them on."));
        expect(shown.indexOf('ai_consent_required')).toEqual(-1);
      });
    });

    it('says a parent or guardian has to approve for a parent-route account', function() {
      var reject = null;
      stub(persistence, 'ajax', function() {
        return new RSVP.Promise(function(resolve, innerReject) { reject = innerReject; });
      });
      setAppState(true, consentUser({ai_consent_route: 'parent'}));
      component.set('ai_prompt', 'the grinch');

      component.send('generate_focus_words_with_ai');
      reject({responseJSON: {error: 'ai_consent_required'}});

      waitsFor(function() { return component.get('ai_generating') === false; });
      runs(function() {
        expect(component.get('ai_generate_error')).toEqual(i18n.t('ai_consent_off_parent', "AI features are off until a parent or guardian approves them for this account."));
      });
    });
  });
});
