import {
  describe,
  it,
  itAsync,
  expect,
  beforeEach,
  afterEach,
  stub
} from 'frontend/tests/helpers/jasmine';
import 'frontend/tests/helpers/ember_helper';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import modalUtil from '../../utils/modal';
import persistence from '../../utils/persistence';
import editManager from '../../utils/edit_manager';
import speecher from '../../utils/speecher';
import { settled } from '@ember/test-helpers';

/*
 * create-board-new component coverage — Scot #3 (High) pre-merge review.
 *
 * Targets the high-value computed gates around the Create Board flow:
 *   - createBoardDisabled (the Save/Create button enabled-state)
 *   - ai_button_count_over_limit (112-button cap warning gate)
 *   - ai_generate_disabled ("Generate with AI" button enabled-state)
 *
 * These computeds gate the destructive create-board action and the
 * AI-generation network call respectively; a regression in either is
 * a user-visible blocker. Tests use direct property sets on a stub
 * model rather than full Ember Data integration — matches the existing
 * test style in this codebase (see tests/controllers/user/index-test.js).
 *
 * See docs/task-management/2026-05-27-pr281-test-coverage.md.
 */
describe('CreateBoardNewComponent', 'component:create-board-new', function() {
  var testOwner;

  // Every component a test makes is destroyed when the test ends. Typing labels schedules a
  // 450 ms debounced colour lookup (create-board-new.js _request_label_colors); left alive, it
  // fired inside whatever test ran next, against that test's stubs. Once destroyed, the lookup
  // returns early (it checks isDestroying).
  var created_components = [];
  beforeEach(function() {
    testOwner = this.owner;
  });

  afterEach(function() {
    created_components.forEach(function(component) {
      if(!component.isDestroyed && !component.isDestroying) { component.destroy(); }
    });
    created_components = [];
  });

  function makeComponent() {
    var component = testOwner.factoryFor('component:create-board-new').create();
    created_components.push(component);
    // Bypass init's createRecord call (would require a real store) by
    // overwriting the model with a plain stub. The component reads via
    // .get('model.*'), so a plain EmberObject is sufficient.
    component.set('model', EmberObject.create({
      name: '',
      description: '',
      grid: EmberObject.create({ rows: 5, columns: 6, labels: '' }),
      license: { type: 'private' }
    }));
    component.set('status', null);
    component.set('ai_mode', false);
    component.set('ai_labels_generated', false);
    component.set('ai_generating', false);
    return component;
  }

  describe('createBoardDisabled', function() {
    it('returns true when board name is empty', function() {
      var c = makeComponent();
      c.set('model.name', '');
      expect(c.get('createBoardDisabled')).toEqual(true);
    });

    it('returns true when board name is whitespace-only', function() {
      var c = makeComponent();
      c.set('model.name', '   ');
      expect(c.get('createBoardDisabled')).toEqual(true);
    });

    it('returns false in regular mode when name is set', function() {
      var c = makeComponent();
      c.set('model.name', 'My Board');
      expect(c.get('createBoardDisabled')).toEqual(false);
    });

    it('returns true while status.saving is true (even with name set)', function() {
      var c = makeComponent();
      c.set('model.name', 'My Board');
      c.set('status', EmberObject.create({ saving: true }));
      expect(c.get('createBoardDisabled')).toEqual(true);
    });

    it('AI mode: returns true when description is empty', function() {
      var c = makeComponent();
      c.set('model.name', 'My Board');
      c.set('ai_mode', true);
      c.set('model.description', '');
      c.set('ai_labels_generated', false);
      expect(c.get('createBoardDisabled')).toEqual(true);
    });

    it('AI mode: returns true when ai_labels_generated is false (even with description)', function() {
      var c = makeComponent();
      c.set('model.name', 'My Board');
      c.set('ai_mode', true);
      c.set('model.description', 'A board for elementary math.');
      c.set('ai_labels_generated', false);
      expect(c.get('createBoardDisabled')).toEqual(true);
    });

    it('AI mode: returns false when description AND ai_labels_generated are set', function() {
      var c = makeComponent();
      c.set('model.name', 'My Board');
      c.set('ai_mode', true);
      c.set('model.description', 'A board for elementary math.');
      c.set('ai_labels_generated', true);
      expect(c.get('createBoardDisabled')).toEqual(false);
    });
  });

  /* Step 1's Next gate. The required field differs by path, and the step-1
     markup already says so: Name carries `required`/`aria-required`, while
     Description shows a "required" pill in AI mode and an "optional" pill
     otherwise. The gate follows those labels -- name on "create my own",
     description on "create with AI". */
  describe('wizard_next_disabled (step 1 Next gate)', function() {
    it('create my own: is true until a name is given, even with a description', function() {
      var c = makeComponent();
      c.set('wizard_step', 1);
      c.set('model.name', '');
      c.set('model.description', 'A board for the playground.');
      expect(c.get('wizard_next_disabled')).toEqual(true);
    });

    it('create my own: is false as soon as a name is given, with no description', function() {
      var c = makeComponent();
      c.set('wizard_step', 1);
      c.set('model.name', 'Playground');
      c.set('model.description', '');
      expect(c.get('wizard_next_disabled')).toEqual(false);
    });

    it('create my own: treats a whitespace-only name as no name', function() {
      var c = makeComponent();
      c.set('wizard_step', 1);
      c.set('model.name', '   ');
      expect(c.get('wizard_next_disabled')).toEqual(true);
    });

    it('AI mode: is true until a description is given, even with a name', function() {
      var c = makeComponent();
      c.set('ai_mode', true);
      c.set('wizard_step', 1);
      c.set('model.name', 'Playground');
      c.set('model.description', '');
      expect(c.get('wizard_next_disabled')).toEqual(true);
    });

    it('AI mode: is false as soon as a description is given, with no name', function() {
      var c = makeComponent();
      c.set('ai_mode', true);
      c.set('wizard_step', 1);
      c.set('model.name', '');
      c.set('model.description', 'A board for the playground.');
      expect(c.get('wizard_next_disabled')).toEqual(false);
    });

    it('never blocks past step 1, in either mode', function() {
      var c = makeComponent();
      c.set('model.name', '');
      c.set('model.description', '');
      c.set('wizard_step', 2);
      expect(c.get('wizard_next_disabled')).toEqual(false);
      c.set('ai_mode', true);
      c.set('wizard_step', 4);
      expect(c.get('wizard_next_disabled')).toEqual(false);
    });
  });

  describe('wizard_hint (Basics header caption)', function() {
    it('captions step 2 with the grid-size line, not the step 1 line', function() {
      var c = makeComponent();
      c.set('wizard_step', 2);
      expect(c.get('wizard_hint')).toEqual('Choose the grid size of your board.');
    });

    it('captions step 1 with the name/description line', function() {
      var c = makeComponent();
      c.set('wizard_step', 1);
      expect(c.get('wizard_hint')).toEqual('Give your board a name and brief description.');
    });

    it('captions step 3 with the core-words line', function() {
      var c = makeComponent();
      c.set('wizard_step', 3);
      expect(c.get('wizard_hint')).toEqual('Choose whether to include core words.');
    });

    /* `user_options` and `show_user_options` are both computeds, so the toggle's
       visibility is driven the only way it can be: through the session user the
       supervisee list is derived from. */
    it('gives step 4 no caption when the supervisee toggle does not apply', function() {
      var c = makeComponent();
      c.set('wizard_step', 4);
      c.set('appState.sessionUser', EmberObject.create({ known_supervisees: [], supporter_role: false }));
      expect(c.get('show_user_options')).toEqual(false);
      expect(c.get('wizard_hint')).toEqual('');
    });

    it('captions step 4 with the audience line when the supervisee toggle applies', function() {
      var c = makeComponent();
      c.set('wizard_step', 4);
      c.set('appState.sessionUser', EmberObject.create({
        known_supervisees: [{ id: '1', user_name: 'kid' }],
        supporter_role: true
      }));
      expect(c.get('show_user_options')).toEqual(true);
      expect(c.get('wizard_hint')).toEqual('Choose who this board is for.');
    });
  });

  /* `wizard_done` is the handover flag: it CLOSES the Basics section (the wizard's own
     container) and opens Board Labels + Advanced below it, all three gated on this one
     boolean. These lock the transition that drives that swap. */
  describe('wizard_done (Basics closes, the rest opens)', function() {
    it('starts false, so Basics is open and the sections below are not', function() {
      var c = makeComponent();
      expect(c.get('wizard_done')).toEqual(false);
      expect(c.get('wizard_step')).toEqual(1);
    });

    it('stays false while there are steps left', function() {
      var c = makeComponent();
      c.set('model.name', 'Playground');
      c.send('wizard_next');
      expect(c.get('wizard_step')).toEqual(2);
      expect(c.get('wizard_done')).toEqual(false);
    });

    // Step 4 ("for someone else?") exists only for a supporter with someone to choose
    // (2026-10-02), so this path now needs one; without, see the no-supervisees cases below.
    it('create my own: Next steps 1 -> 2 -> 4, skipping the AI-only core-words step', function() {
      var c = makeComponent();
      c.set('appState.sessionUser', EmberObject.create({ known_supervisees: [{ id: '1', user_name: 'kid' }], supporter_role: true }));
      c.set('model.name', 'Playground');
      c.send('wizard_next');
      c.send('wizard_next');
      expect(c.get('wizard_step')).toEqual(4);
      expect(c.get('wizard_done')).toEqual(false);
    });

    /* NO ONE TO CHOOSE, NO STEP 4 (requested 2026-10-02: "if the supporter doesn't have at least
       one communicator they supervise, skip that step and default the board creation for
       themselves"). Step 4 rendered nothing for them -- a blank step between the grid and the
       editor. The step before it becomes the last: its Next opens the editor (or, generating
       with AI, Core Words offers Generate), and the board is for themselves. */
    it('no supervisees, create my own: Next on the grid step opens the editor', function() {
      var c = makeComponent();
      c.set('appState.sessionUser', EmberObject.create({ known_supervisees: [], supporter_role: true }));
      c.set('model.name', 'Playground');
      c.send('wizard_next');
      expect(c.get('wizard_step')).toEqual(2);
      expect(c.get('wizard_on_last_step')).toEqual(true);
      c.send('wizard_next');
      expect(c.get('wizard_done')).toEqual(true);
      expect(c.get('wizard_step')).toEqual(2);
      expect(c.get('creating_for_someone_else')).toEqual(false);
    });

    it('no supervisees, generating with AI: Core Words is the last step', function() {
      var c = makeComponent();
      c.set('appState.sessionUser', EmberObject.create({ known_supervisees: [], supporter_role: true }));
      c.set('ai_mode', true);
      c.set('model.description', 'Playground words');
      c.send('wizard_next');
      c.send('wizard_next');
      expect(c.get('wizard_step')).toEqual(3);
      expect(c.get('wizard_on_last_step')).toEqual(true);
    });

    it('Next on the last step sets wizard_done instead of advancing', function() {
      var c = makeComponent();
      c.set('wizard_step', 4);
      c.send('wizard_next');
      expect(c.get('wizard_done')).toEqual(true);
      expect(c.get('wizard_step')).toEqual(4);
    });

    /* The REAL wizard_generate runs, with only its downstream collaborator replaced --
       `generate_labels_with_ai` makes the network call and is not what is under test.
       Generate starts the request but no longer hands off: the step stays on screen until
       the labels arrive (2026-11-13, Traci: no blank card while generating or after a
       failure). The hand-off on success is covered in
       tests/integration/create-board-ai-generate-test.js. */
    it('the AI path starts generating from Generate and keeps the step on screen', function() {
      var c = makeComponent();
      c.set('ai_mode', true);
      c.set('wizard_step', 4);
      var generated = 0;
      c.actions = Object.create(c.actions);
      c.actions.generate_labels_with_ai = function() { generated++; };
      c.send('wizard_generate');
      expect(c.get('wizard_done')).toEqual(false);
      expect(generated).toEqual(1);
    });

    /* The post-handoff page (Board Labels + save) needs its own way back, because the
       wizard's own Back went with Basics. Clearing the flag is the whole action --
       `wizard_step` was never reset, so the wizard reopens where it handed off. */
    it('wizard_reopen returns to the wizard at the step it handed off from', function() {
      var c = makeComponent();
      c.set('wizard_step', 4);
      c.send('wizard_next');
      expect(c.get('wizard_done')).toEqual(true);
      c.send('wizard_reopen');
      expect(c.get('wizard_done')).toEqual(false);
      expect(c.get('wizard_step')).toEqual(4);
    });

    it('wizard_reopen keeps the work already entered', function() {
      var c = makeComponent();
      c.set('model.name', 'Playground');
      c.set('model.grid.rows', 7);
      c.set('wizard_done', true);
      c.send('wizard_reopen');
      expect(c.get('model.name')).toEqual('Playground');
      expect(c.get('model.grid.rows')).toEqual(7);
    });

    it('Back does not reopen Basics once the wizard has handed off', function() {
      var c = makeComponent();
      c.set('wizard_step', 4);
      c.send('wizard_next');
      expect(c.get('wizard_done')).toEqual(true);
      c.send('wizard_back');
      expect(c.get('wizard_done')).toEqual(true);
    });
  });

  /* The Board Labels preview follows the user's app-wide view style: Basic mode
     ("classic" in code -- there is no 'basic' string) previews the board-alt look,
     Modern previews board-detail. Read off `effective_view_user`, NOT `currentUser`:
     while modelling, currentUser is the SUPERVISOR, so reading it would show a
     Basic-view communicator the Modern preview. */
  describe('preview_is_basic (which board the preview imitates)', function() {
    function asUser(style, id) {
      return EmberObject.create({ id: id || 'u1', preferences: { board_view_style: style } });
    }

    /* The ROUTE resolves the view style before this page is entered and passes it in
       (routes/create-board-new.js#setupController). That value wins over the live read:
       the live chain ends at `preferences.board_view_style`, and `preferences` is a plain
       object whose in-place mutation Ember cannot observe, so a computed evaluated before
       the user hydrated could stay stale at "modern". */
    it('prefers the route-resolved entryViewStyle over the live app-state read', function() {
      var c = makeComponent();
      c.set('appState.currentUser', asUser('modern'));
      c.set('entryViewStyle', 'classic');
      expect(c.get('preview_is_basic')).toEqual(true);
    });

    it('honours a route-resolved Modern even if app-state later reads classic', function() {
      var c = makeComponent();
      c.set('appState.currentUser', asUser('classic'));
      c.set('entryViewStyle', 'modern');
      expect(c.get('preview_is_basic')).toEqual(false);
    });

    /* The non-standalone modal has no route of its own to resolve the value. */
    it('falls back to the live read when no entryViewStyle was supplied', function() {
      var c = makeComponent();
      c.set('appState.currentUser', asUser('classic'));
      expect(c.get('entryViewStyle')).toEqual(undefined);
      expect(c.get('preview_is_basic')).toEqual(true);
    });

    /* The per-device mirror has to be cleared explicitly. `effective_view_style` falls
       back to `localStorage['ll_board_view_style']` when the preference is ABSENT
       (utils/view_style_state.js, consumed at app-state.js:5194), which is what keeps a
       cold load from flashing the wrong shell -- but it also means "no preference" only
       reads as Modern on a device that has never stored one. Without this the assertion
       passes or fails depending on which test ran before it. */
    it('is false when no view style is set -- Modern is the default', function() {
      var c = makeComponent();
      try { window.localStorage.removeItem('ll_board_view_style'); } catch(e) { }
      c.set('appState.currentUser', EmberObject.create({ id: 'u1', preferences: {} }));
      expect(c.get('preview_is_basic')).toEqual(false);
    });

    /* THE BUG THIS GUARDS (found in review, 2026-09-23). `is_classic()` bails to false
       for any user that is not an Ember object (`utils/view_style.js:22` --
       `typeof user.get !== 'function'`), and `services/app-state.js:5166-5171` states
       that `currentUser` IS assigned a plain object in several places, which is why
       `effective_view_user` itself uses `emberGet`. Reading the pref through
       `is_classic` therefore made a Basic-view user silently preview as Modern.
       `appState.effective_view_style` resolves it with a PATH get, which works through
       a plain object, and is the same value that drives `body.ll-view-basic` -- so the
       preview and the body class can no longer disagree. */
    it('is true for a Basic-view user held as a PLAIN object, not an Ember record', function() {
      var c = makeComponent();
      c.set('appState.currentUser', { id: 'u1', preferences: { board_view_style: 'classic' } });
      expect(c.get('preview_is_basic')).toEqual(true);
    });

    it('is false for a Modern-view user held as a plain object', function() {
      var c = makeComponent();
      c.set('appState.currentUser', { id: 'u1', preferences: { board_view_style: 'modern' } });
      expect(c.get('preview_is_basic')).toEqual(false);
    });

    it('is true when the effective view user is in Basic view', function() {
      var c = makeComponent();
      c.set('appState.currentUser', asUser('classic'));
      expect(c.get('preview_is_basic')).toEqual(true);
    });

    it('is false when the effective view user is in Modern view', function() {
      var c = makeComponent();
      c.set('appState.currentUser', asUser('modern'));
      expect(c.get('preview_is_basic')).toEqual(false);
    });

    /* INVERTED 2026-09-23. This used to assert that the preview followed the PAGE OWNER --
       a supervisor on a communicator's page got the communicator's preview -- driven through
       the `page_user` branch of `effective_view_user`. That branch was removed on request: the
       view is now absolute and follows the session account everywhere except live modelling,
       because flipping the whole shell as someone clicked between people was the reported bug.
       Kept as an inverted assertion rather than deleted, so the old behaviour cannot return
       unnoticed. */
    it('keeps the session user\'s view on someone else\'s page', function() {
      var c = makeComponent();
      c.set('appState.currentUser', asUser('modern', 'u1'));
      c.set('appState.page_user', asUser('classic', 'u2'));
      c.set('appState.current_route', 'user.boards');
      expect(c.get('appState.effective_view_user.preferences.board_view_style')).toEqual('modern');
      expect(c.get('preview_is_basic')).toEqual(false);
    });
  });

  describe('ai_button_count_over_limit (112-button cap)', function() {
    it('is false at exactly 112 buttons (boundary — recommended max)', function() {
      var c = makeComponent();
      c.set('model.grid.rows', 14);
      c.set('model.grid.columns', 8);
      expect(c.get('ai_button_count')).toEqual(112);
      expect(c.get('ai_button_count_over_limit')).toEqual(false);
    });

    it('is true at 113 buttons (one over the boundary)', function() {
      var c = makeComponent();
      c.set('model.grid.rows', 14);
      c.set('model.grid.columns', 9);
      expect(c.get('ai_button_count')).toEqual(126);
      expect(c.get('ai_button_count_over_limit')).toEqual(true);
    });

    it('handles non-numeric rows/columns gracefully (parseInt falls to 0)', function() {
      var c = makeComponent();
      c.set('model.grid.rows', 'asdf');
      c.set('model.grid.columns', 'asdf');
      expect(c.get('ai_button_count')).toEqual(0);
      expect(c.get('ai_button_count_over_limit')).toEqual(false);
    });
  });

  describe('ai_generate_disabled', function() {
    it('is true when description is empty', function() {
      var c = makeComponent();
      c.set('model.description', '');
      expect(c.get('ai_generate_disabled')).toEqual(true);
    });

    it('is true when ai_generating is true (in-flight)', function() {
      var c = makeComponent();
      c.set('model.description', 'A board for elementary math.');
      c.set('ai_generating', true);
      expect(c.get('ai_generate_disabled')).toEqual(true);
    });

    it('is true when button count exceeds the 112 cap', function() {
      var c = makeComponent();
      c.set('model.description', 'A board for elementary math.');
      c.set('model.grid.rows', 14);
      c.set('model.grid.columns', 9);  // 126 > 112
      expect(c.get('ai_generate_disabled')).toEqual(true);
    });

    it('is false when description is set, not generating, and within button cap', function() {
      var c = makeComponent();
      c.set('model.description', 'A board for elementary math.');
      c.set('model.grid.rows', 5);
      c.set('model.grid.columns', 6);  // 30 buttons, well under cap
      c.set('ai_generating', false);
      expect(c.get('ai_generate_disabled')).toEqual(false);
    });
  });

  function stubEnglishFirstAppState(flagOn) {
    return EmberObject.create({
      feature_flags: EmberObject.create({ english_first_board_generation: !!flagOn }),
      currentUser: null,
      sessionUser: null
    });
  }

  // #1399 section 10. A symbol lookup that FAILED (503, timeout, blocked) used to be cached
  // exactly like a word with no symbol, so it was never searched again and the preview kept a
  // placeholder. A failure is now searched again on the next lookup pass. Save does not wait on
  // it a second time: the word goes out with suggest_symbol and the server fills it
  // (Board#process_suggested_symbols). A word that genuinely has no symbol is not searched again.
  describe('failed symbol lookups', function() {
    function symbolStub(answers) {
      var calls = [];
      stub(persistence, 'ajax', function(url) {
        if(String(url).indexOf('/search/symbols') !== -1) {
          calls.push(String(url));
          var answer = answers[Math.min(calls.length, answers.length) - 1];
          return answer === 'fail' ? RSVP.reject({ status: 503 }) : RSVP.resolve(answer);
        }
        return RSVP.resolve({});
      });
      return calls;
    }

    itAsync('searches a failed word again on the next lookup pass and keeps the picture it finds', async function() {
      var c = makeComponent();
      c.set('model.grid.labels', 'hat');
      var calls = symbolStub(['fail', [{ image_url: 'https://example.com/hat.png' }]]);
      await c._lookup_label_images();
      expect(c.get('_label_images.hat.image_url')).toEqual(null);
      await c._lookup_label_images();
      expect(calls.length).toEqual(2);
      expect(c.get('_label_images.hat.image_url')).toEqual('https://example.com/hat.png');
    });

    itAsync('does not hold Save on a word whose lookup failed', async function() {
      var c = makeComponent();
      c.set('model.grid.labels', 'hat');
      var calls = symbolStub(['fail', [{ image_url: 'https://example.com/hat.png' }]]);
      await c._lookup_label_images();
      await c._ensure_label_images_before_save();
      expect(calls.length).toEqual(1);
    });

    // Each label edit starts a lookup pass, so an uncapped retry searched every failed word again on
    // every edit during an outage (n words cost about n(n+1)/2 searches against the one shared
    // symbol-service token). A failed word is tried twice in all; Save leaves it to the server.
    itAsync('searches a failed word at most twice, however many lookup passes run', async function() {
      var c = makeComponent();
      c.set('model.grid.labels', 'hat');
      var calls = symbolStub(['fail', 'fail', [{ image_url: 'https://example.com/hat.png' }]]);
      await c._lookup_label_images();
      await c._lookup_label_images();
      await c._lookup_label_images();
      await c._lookup_label_images();
      expect(calls.length).toEqual(2);
      expect(c.get('_label_images.hat.image_url')).toEqual(null);
    });

    itAsync('does not search again for a word that has no symbol', async function() {
      var c = makeComponent();
      c.set('model.grid.labels', 'hat');
      var calls = symbolStub([[]]);
      await c._lookup_label_images();
      await c._lookup_label_images();
      await c._ensure_label_images_before_save();
      expect(calls.length).toEqual(1);
      expect(c.get('_label_images.hat.image_url')).toEqual(null);
    });
  });

  describe('bilingual English lookup on create', function() {
    itAsync('previews legacy symbol URLs before saving', async function() {
      var c = makeComponent();
      c.set('appState', stubEnglishFirstAppState(true));
      c.set('model.locale', 'en');
      c.set('model.grid.labels', 'hat');
      stub(persistence, 'ajax', function(url) {
        if(String(url).indexOf('/search/symbols') !== -1) {
          return RSVP.resolve([{ url: 'https://example.com/hat.png', public: true }]);
        }
        return RSVP.resolve({});
      });
      await c._lookup_label_images();
      expect(c.get('_label_images.hat.image_url')).toEqual('https://example.com/hat.png');
      expect(c.get('preview_grid')[0][0].image_url).toEqual('https://example.com/hat.png');
      expect(c.get('_label_images.hat.preview_only')).toEqual(true);
    });

    itAsync('keeps legacy preview symbols on the server-selected save path', async function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({
        currentUser: EmberObject.create({ id: '1' }),
        arm_board_load_overlay: function() {}
      }));
      c.set('router', { transitionTo: function() {} });
      c.set('_label_images', { hat: { image_url: 'https://example.com/hat.png', preview_only: true } });
      c.set('_label_colors', { hat: { fill: 'green' } });
      var saved;
      c.set('model', EmberObject.create({
        name: 'Hat', locale: 'en', id: '1_1', key: 'example/hat',
        grid: EmberObject.create({ rows: 1, columns: 1, labels: 'hat', labels_order: 'rows' }),
        save: function() { saved = RSVP.resolve(this); return saved; }
      }));
      stub(modalUtil, 'close', function() {});
      stub(editManager, 'auto_edit', function() {});
      c._completeSaveBoard();
      await saved;
      var button = c.get('model.buttons')[0];
      expect(button).toEqual({
        id: 1, label: 'hat', suggest_symbol: true, hidden: false,
        hide_label: false, background_color: 'green'
      });
    });

    itAsync('keeps labels-only saving when legacy previews have no colors', async function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({
        currentUser: EmberObject.create({ id: '1' }),
        arm_board_load_overlay: function() {}
      }));
      c.set('router', { transitionTo: function() {} });
      c.set('_label_images', { hat: { image_url: 'https://example.com/hat.png', preview_only: true } });
      c.set('_label_colors', {});
      c.set('_painted_colors', {});
      var saved;
      c.set('model', EmberObject.create({
        name: 'Hat', locale: 'en', id: '1_1', key: 'example/hat',
        grid: EmberObject.create({ rows: 1, columns: 1, labels: 'hat', labels_order: 'rows' }),
        save: function() { saved = RSVP.resolve(this); return saved; }
      }));
      stub(modalUtil, 'close', function() {});
      stub(editManager, 'auto_edit', function() {});
      c._completeSaveBoard();
      await saved;
      expect(c.get('model.buttons')).toEqual(undefined);
      expect(c.get('model.grid.labels')).toEqual('hat');
      expect(c.get('model.grid.order')).toEqual(undefined);
    });

    it('keeps non-variant legacy previews intact with an active skin preference', function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({
        sessionUser: EmberObject.create({ preferences: { skin: 'medium' } })
      }));
      c.set('model.grid.labels', 'hat');
      c.set('_label_images', { hat: { image_url: 'https://example.com/hat.png', preview_only: true } });
      expect(c.get('preview_grid')[0][0].image_url).toEqual('https://example.com/hat.png');
    });

    itAsync('searches symbols with the English translation and keeps the Spanish label', async function() {
      var c = makeComponent();
      c.set('appState', stubEnglishFirstAppState(true));
      c.set('model.locale', 'es');
      c.set('model.grid.labels', 'sombrero');
      var symbolUrls = [];
      stub(persistence, 'ajax', function(url) {
        if(String(url).indexOf('/users/self/translate') !== -1) {
          return RSVP.resolve({ translations: { sombrero: 'hat' } });
        }
        if(String(url).indexOf('/search/symbols') !== -1) {
          symbolUrls.push(String(url));
          return RSVP.resolve([{ image_url: 'https://example.com/hat.png' }]);
        }
        if(String(url).indexOf('batch_parts_of_speech') !== -1) {
          return RSVP.resolve({ results: { hat: { types: ['noun'] } } });
        }
        return RSVP.resolve({});
      });
      await c._lookup_label_images();
      expect(c.get('parsed_labels')).toEqual(['sombrero']);
      expect(c.get('_label_english.sombrero')).toEqual('hat');
      expect(symbolUrls.length).toEqual(1);
      expect(symbolUrls[0].indexOf('q=hat') !== -1).toEqual(true);
      expect(symbolUrls[0].indexOf('locale=en') !== -1).toEqual(true);
      expect(symbolUrls[0].indexOf('q=sombrero') !== -1).toEqual(false);
      expect(c.get('_label_images.sombrero.image_url')).toEqual('https://example.com/hat.png');
    });

    function translated_words(c) {
      var words = [];
      stub(persistence, 'ajax', function(url, opts) {
        if(String(url).indexOf('/users/self/translate') !== -1) {
          words = words.concat(opts.data.words);
          return RSVP.resolve({ translations: {} });
        }
        return RSVP.resolve([]);
      });
      return c._ensure_label_images_before_save().then(function() { return words; });
    }

    itAsync('does not send the name of a blank board for translation', async function() {
      var c = makeComponent();
      c.set('appState', stubEnglishFirstAppState(true));
      c.set('model.locale', 'es');
      c.set('model.name', 'Mi tablero');
      expect(await translated_words(c)).toEqual([]);
    });

    itAsync('sends the board name for translation when the board has labels', async function() {
      var c = makeComponent();
      c.set('appState', stubEnglishFirstAppState(true));
      c.set('model.locale', 'es');
      c.set('model.name', 'Mi tablero');
      c.set('model.grid.labels', 'sombrero');
      expect((await translated_words(c)).indexOf('Mi tablero') !== -1).toEqual(true);
    });

    itAsync('does not call translate when authoring in English', async function() {
      var c = makeComponent();
      c.set('appState', stubEnglishFirstAppState(true));
      c.set('model.locale', 'en');
      c.set('model.grid.labels', 'hat');
      var translateCalled = false;
      var symbolUrls = [];
      stub(persistence, 'ajax', function(url) {
        if(String(url).indexOf('/users/self/translate') !== -1) {
          translateCalled = true;
          return RSVP.resolve({ translations: {} });
        }
        if(String(url).indexOf('/search/symbols') !== -1) {
          symbolUrls.push(String(url));
          return RSVP.resolve([{ image_url: 'https://example.com/hat.png' }]);
        }
        return RSVP.resolve({});
      });
      await c._lookup_label_images();
      expect(translateCalled).toEqual(false);
      expect(symbolUrls.length).toEqual(1);
      expect(symbolUrls[0].indexOf('q=hat') !== -1).toEqual(true);
    });

    it('saves both locales on the create payload', function() {
      var c = makeComponent();
      c.set('appState', stubEnglishFirstAppState(true));
      c.set('model.locale', 'es');
      c.set('model.name', 'Mi tablero');
      c.set('_label_english', { sombrero: 'hat' });
      c.set('_board_name_english', 'My board');
      var blob = c._build_authoring_translations([
        { id: 1, label: 'sombrero' }
      ]);
      expect(blob.default).toEqual('es');
      expect(blob.current_label).toEqual('es');
      expect(blob['1'].es.label).toEqual('sombrero');
      expect(blob['1'].en.label).toEqual('hat');
      expect(blob.board_name.es).toEqual('Mi tablero');
      expect(blob.board_name.en).toEqual('My board');
    });

    it('clears translation caches when the supervisee locale root changes', function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({
        feature_flags: EmberObject.create({ english_first_board_generation: true }),
        sessionUser: EmberObject.create({
          known_supervisees: [
            { id: 'u-es', locale: 'es' },
            { id: 'u-fr', locale: 'fr' }
          ]
        })
      }));
      c.set('model.locale', 'es');
      c.set('_label_english', { sombrero: 'hat' });
      c.set('_board_name_english', 'My board');
      c.set('_label_colors', { sombrero: { fill: '#f00' } });
      c.set('_label_images', { sombrero: { image_url: 'https://example.com/hat.png' } });
      c._apply_supervisee_authoring_locale('u-fr');
      expect(c.get('model.locale')).toEqual('fr');
      expect(c.get('_label_english')).toEqual({});
      expect(c.get('_board_name_english')).toEqual(null);
      expect(c.get('_label_colors')).toEqual({});
      expect(c.get('_label_images')).toEqual({});
    });

    it('keeps translation caches when the supervisee locale root is unchanged', function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({
        feature_flags: EmberObject.create({ english_first_board_generation: true }),
        sessionUser: EmberObject.create({
          known_supervisees: [
            { id: 'u-es', locale: 'es' },
            { id: 'u-es-mx', locale: 'es_MX' }
          ]
        })
      }));
      c.set('model.locale', 'es');
      c.set('_label_english', { sombrero: 'hat' });
      c._apply_supervisee_authoring_locale('u-es-mx');
      expect(c.get('model.locale')).toEqual('es_MX');
      expect(c.get('_label_english.sombrero')).toEqual('hat');
    });

    it('sends the language header without the English lookup, so the server keeps the language', function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({ feature_flags: EmberObject.create({}) }));
      c.set('model.locale', 'es');
      c.set('model.name', 'Mi tablero');
      var blob = c._build_authoring_translations([{ id: 1, label: 'sombrero' }]);
      expect(blob.default).toEqual('es');
      expect(blob.current_vocalization).toEqual('es');
      expect(blob['1']).toEqual(undefined);
    });

    it('applies the language the server sends for a supervisee', function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({
        feature_flags: EmberObject.create({ english_first_board_generation: true }),
        sessionUser: EmberObject.create({ known_supervisees: [{ id: 'u-es', locale: 'es' }] })
      }));
      c.set('model.locale', 'en');
      c.send('setForUserId', 'u-es');
      expect(c.get('model.locale')).toEqual('es');
      expect(c.get('language_from_owner')).toEqual(true);
    });

    it('stops crediting the owner once the person picks a language', function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({
        feature_flags: EmberObject.create({ english_first_board_generation: true }),
        sessionUser: EmberObject.create({ known_supervisees: [{ id: 'u-es', locale: 'es' }] })
      }));
      c.set('model.locale', 'en');
      c.send('setForUserId', 'u-es');
      c.send('setLocale', 'fr');
      expect(c.get('language_from_owner')).toEqual(false);
      expect(c.get('model.locale')).toEqual('fr');
    });

    itAsync('leaves board speech working after teardown without speech recognition', async function() {
      var priorRecognition = window.webkitSpeechRecognition;
      var priorReady = speecher.get('ready');
      window.webkitSpeechRecognition = undefined;
      speecher.set('ready', true);
      try {
        makeComponent().destroy();
        await settled();
        expect(speecher.get('ready')).toEqual(true);
      } finally {
        window.webkitSpeechRecognition = priorRecognition;
        speecher.set('ready', priorReady);
      }
    });

    it('rechecks the no-voice notice when voices arrive', function() {
      var c = makeComponent();
      var priorVoices = speecher.get('voices');
      var available = false;
      stub(speecher, 'has_voice_for', function() { return available; });
      c.set('model.locale', 'es');
      expect(c.get('shows_no_voice_notice')).toEqual(true);
      available = true;
      speecher.set('voices', [{ lang: 'es-ES', voiceURI: 'a', name: 'a' }]);
      expect(c.get('shows_no_voice_notice')).toEqual(false);
      speecher.set('voices', priorVoices);
    });

    it('says the words stay when the language changes after labels exist', function() {
      var c = makeComponent();
      c.set('model.locale', 'es');
      c.set('model.grid.labels', 'hello');
      c._set_authoring_locale('fr');
      expect(c.get('language_changed_after_labels')).toEqual(true);
    });

    it('leaves out people the creator cannot make a board for', function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({
        sessionUser: EmberObject.create({ known_supervisees: [
          { id: 'u-edit', user_name: 'can', edit_permission: true },
          { id: 'u-model', user_name: 'cannot', edit_permission: false }
        ] })
      }));
      expect(c.get('user_options')).toEqual([{ id: 'u-edit', name: 'can' }]);
    });

    it('does not carry one supervisee language over to the next', function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({
        feature_flags: EmberObject.create({ english_first_board_generation: true }),
        sessionUser: EmberObject.create({ known_supervisees: [{ id: 'u-es', locale: 'es' }, { id: 'u-none' }] })
      }));
      c.set('preferred_communicator_locale', 'en');
      c.set('model.locale', 'en');
      c.send('setForUserId', 'u-es');
      c.send('setForUserId', 'u-none');
      expect(c.get('model.locale')).toEqual('en');
      expect(c.get('language_from_owner')).toEqual(false);
    });

    it('lets the owner dropdown write its selection back', function() {
      // ModernSelect sets `selection` before calling its action, and a write to a computed
      // with no setter throws, so the action never ran and the board kept no owner.
      var c = makeComponent();
      expect(function() { c.set('for_user_id', 'u-es'); }).not.toThrow();
    });

    it('notes when the device has no voice for the chosen language', function() {
      var c = makeComponent();
      stub(speecher, 'has_voice_for', function(locale) { return locale !== 'es'; });
      c.set('model.locale', 'en');
      expect(c.get('shows_no_voice_notice')).toEqual(false);
      c.set('model.locale', 'es');
      expect(c.get('shows_no_voice_notice')).toEqual(true);
    });

    it('does not build translations for an English authoring locale', function() {
      var c = makeComponent();
      c.set('appState', stubEnglishFirstAppState(true));
      c.set('model.locale', 'en');
      expect(c._build_authoring_translations([{ id: 1, label: 'hat' }])).toEqual(null);
    });

    itAsync('looks up Fitzgerald colors from the English word', async function() {
      var c = makeComponent();
      c.set('appState', stubEnglishFirstAppState(true));
      c.set('model.locale', 'es');
      c.set('model.grid.labels', 'sombrero');
      var posWords = null;
      stub(persistence, 'ajax', function(url, opts) {
        if(String(url).indexOf('/users/self/translate') !== -1) {
          return RSVP.resolve({ translations: { sombrero: 'hat' } });
        }
        if(String(url).indexOf('batch_parts_of_speech') !== -1) {
          posWords = opts && opts.data && opts.data.words;
          return RSVP.resolve({ results: {} });
        }
        return RSVP.resolve({});
      });
      await c._lookup_label_colors();
      expect(posWords).toEqual('hat');
    });

    itAsync('bakes translations on save and does not open translation-select', async function() {
      var c = makeComponent();
      var opened = [];
      var origOpen = modalUtil.open;
      var origClose = modalUtil.close;
      var origAuto = editManager.auto_edit;
      modalUtil.open = function(template) { opened.push(template); };
      modalUtil.close = function() {};
      editManager.auto_edit = function() {};
      c.set('appState', EmberObject.create({
        feature_flags: EmberObject.create({ english_first_board_generation: true }),
        currentUser: EmberObject.create({ id: '1' }),
        arm_board_load_overlay: function() {}
      }));
      c.set('router', { transitionTo: function() {} });
      c.set('_label_english', { sombrero: 'hat' });
      c.set('_label_images', { sombrero: { image_url: 'https://example.com/hat.png' } });
      var saved = RSVP.resolve();
      c.set('model', EmberObject.create({
        name: 'Mi tablero',
        locale: 'es',
        grid: EmberObject.create({ rows: 1, columns: 1, labels: 'sombrero', labels_order: 'rows' }),
        license: { type: 'private' },
        key: 'example/mi-tablero',
        id: '1_1',
        save: function() {
          saved = RSVP.resolve(this);
          return saved;
        }
      }));
      try {
        c._completeSaveBoard();
        await saved;
        expect(c.get('model.locale')).toEqual('es');
        var trans = c.get('model.translations') || {};
        expect(trans['1'].es.label).toEqual('sombrero');
        expect(trans['1'].en.label).toEqual('hat');
        expect(opened.indexOf('translation-select')).toEqual(-1);
      } finally {
        modalUtil.open = origOpen;
        modalUtil.close = origClose;
        editManager.auto_edit = origAuto;
      }
    });

    function saveWithLabels(c, labels) {
      var saved = RSVP.resolve();
      c.set('appState', EmberObject.create({
        feature_flags: EmberObject.create({ english_first_board_generation: true }),
        currentUser: EmberObject.create({ id: '1' }),
        arm_board_load_overlay: function() {}
      }));
      c.set('router', { transitionTo: function() {} });
      c.set('model', EmberObject.create({
        name: 'Mi tablero',
        locale: 'es',
        grid: EmberObject.create({ rows: 1, columns: 1, labels: labels, labels_order: 'rows' }),
        license: { type: 'private' },
        key: 'example/mi-tablero',
        id: '1_1',
        save: function() {
          saved = RSVP.resolve(this);
          return saved;
        }
      }));
      stub(modalUtil, 'close', function() {});
      stub(editManager, 'auto_edit', function() {});
      c._completeSaveBoard();
      return saved;
    }

    itAsync('keeps the authoring language on a board saved with no labels', async function() {
      var c = makeComponent();
      stub(c.stashes, 'persist', function() {});
      c.set('_board_name_english', 'My board');
      await saveWithLabels(c, '');
      var trans = c.get('model.translations') || {};
      // boards_controller#create rewrites locale to en when translations are blank.
      expect(trans.default).toEqual('es');
      expect(trans.current_label).toEqual('es');
      expect(trans.current_vocalization).toEqual('es');
      expect(trans.board_name.es).toEqual('Mi tablero');
      expect(trans.board_name.en).toEqual(undefined);
    });

    itAsync('leaves the session language to Switch Languages', async function() {
      var c = makeComponent();
      var persisted = {};
      stub(c.stashes, 'persist', function(key, value) { persisted[key] = value; });
      await saveWithLabels(c, 'sombrero');
      expect(persisted.label_locale).toEqual(undefined);
      expect(persisted.vocalization_locale).toEqual(undefined);
      expect(c.get('appState.vocalization_locale')).toEqual('es');
    });

    it('clears translations left by an earlier attempt when the language goes back to English', function() {
      var c = makeComponent();
      stub(c.stashes, 'persist', function() {});
      c.set('appState', EmberObject.create({
        feature_flags: EmberObject.create({ english_first_board_generation: true }),
        currentUser: EmberObject.create({ id: '1' })
      }));
      c.set('model.locale', 'en');
      c.set('model.translations', { default: 'es' });
      c.set('model.save', function() { return RSVP.defer().promise; });
      c._completeSaveBoard();
      expect(c.get('model.translations')).toEqual(null);
    });

    it('keeps dropped images and drops looked-up ones when the language changes', function() {
      var c = makeComponent();
      c.set('_label_images', {
        sombrero: { image_url: 'https://example.com/mine.png', dropped: true },
        gato: { image_url: 'https://example.com/found.png' }
      });
      c._invalidate_authoring_locale_caches();
      expect(c.get('_label_images')).toEqual({ sombrero: { image_url: 'https://example.com/mine.png', dropped: true } });
    });

    it('says labels go to Google only when the board needs the English lookup', function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({
        feature_flags: EmberObject.create({ english_first_board_generation: true })
      }));
      c.set('model.locale', 'en');
      expect(c.get('shows_translation_notice')).toEqual(false);
      c.set('model.locale', 'es');
      expect(c.get('shows_translation_notice')).toEqual(true);
    });

    it('never stores a blank language from the picker placeholder rows', function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({
        feature_flags: EmberObject.create({ english_first_board_generation: true })
      }));
      c.set('preferred_communicator_locale', 'fr');
      c.set('model.locale', 'es');
      c.send('setLocale', '');
      expect(c.get('model.locale')).toEqual('fr');
    });

    it('keeps a language the person picked when the board owner changes', function() {
      var c = makeComponent();
      c.set('appState', EmberObject.create({
        feature_flags: EmberObject.create({ english_first_board_generation: true })
      }));
      c.set('preferred_communicator_locale', 'en');
      c.set('model.locale', 'en');
      c.send('setLocale', 'es');
      c._apply_supervisee_authoring_locale('self');
      expect(c.get('model.locale')).toEqual('es');
    });

    it('previews speech in the language the board is being made in', function() {
      var c = makeComponent();
      var spoken = [];
      stub(speecher, 'speak_text', function(text, collection, opts) { spoken.push(opts); });
      c.set('model.locale', 'es');
      c.send('speak_word', 'sombrero', null);
      c.send('speak_sentence');
      expect(spoken.length).toEqual(2);
      expect(spoken[0].locale).toEqual('es');
      expect(spoken[1].locale).toEqual('es');
    });
  });

  describe('_ensure_label_images_before_save waits for manual image drops', function() {
    // Jasmine helper has no mocha-style `done` callback — use itAsync + await.
    itAsync('resolves only after pending drop uploads settle', async function() {
      var c = makeComponent();
      var settled = false;
      var deferredResolve;
      var pending = new Promise(function(resolve) { deferredResolve = resolve; });
      c._pending_label_image_uploads = [pending];
      c._lookup_label_images = function() { return Promise.resolve(); };
      var ensurePromise = c._ensure_label_images_before_save();
      // Not settled yet — drop still in flight.
      expect(settled).toEqual(false);
      settled = true;
      deferredResolve();
      await ensurePromise;
      expect(settled).toEqual(true);
    });
  });

  describe('AI enable intercept', function() {
    var originalOpen;

    beforeEach(function() {
      originalOpen = modalUtil.open;
    });

    afterEach(function() {
      modalUtil.open = originalOpen;
    });

    function stubUser(prefs, extras) {
      extras = extras || {};
      return EmberObject.create({
        preferences: prefs || {},
        eu_under_16: !!extras.eu_under_16,
        eu_ai_parental_consent_active: !!extras.eu_consent_active,
        coppa_parental_consent_pending: !!extras.coppa_pending,
        eu_ai_parental_consent_parent_email: extras.parentEmail || ''
      });
    }

    function stubAppState(flagOn, user) {
      if(user && user.set) { user.set('feature_flags', { ai_board_generation: flagOn }); }
      return EmberObject.create({
        feature_flags: EmberObject.create({ ai_board_generation: flagOn }),
        currentUser: user, sessionUser: user
      });
    }

    itAsync('opens enable-ai-features and stays on the chooser when prefs are unset', async function() {
      var c = makeComponent();
      c.set('show_create_chooser', true);
      c.set('ai_mode', false);
      c.set('appState', stubAppState(true, stubUser({})));
      var opened = null;
      modalUtil.open = function(template, options) {
        opened = {
          template: template,
          options: options,
          chooserVisible: c.get('show_create_chooser')
        };
        return RSVP.reject({ reason: 'force close' });
      };
      await c._requestEnterAiMode();
      expect(opened.template).toEqual('enable-ai-features');
      expect(opened.options.triggeredPref).toEqual('ai_board_generation');
      expect(opened.chooserVisible).toEqual(false);
      expect(c.get('ai_mode')).toEqual(false);
      expect(c.get('show_create_chooser')).toEqual(true);
    });

    itAsync('enters AI mode after enabling board generation', async function() {
      var c = makeComponent();
      c.set('show_create_chooser', true);
      c.set('ai_mode', false);
      c.set('appState', stubAppState(true, stubUser({})));
      modalUtil.open = function() {
        return RSVP.resolve({
          saved: true,
          requested_features: { ai_board_generation: true }
        });
      };
      await c._requestEnterAiMode();
      expect(c.get('ai_mode')).toEqual(true);
      expect(c.get('show_create_chooser')).toEqual(false);
    });

    itAsync('stays on the chooser when save omits board generation', async function() {
      var c = makeComponent();
      c.set('show_create_chooser', true);
      c.set('ai_mode', false);
      c.set('appState', stubAppState(true, stubUser({})));
      modalUtil.open = function() {
        return RSVP.resolve({
          saved: true,
          requested_features: { ai_board_generation: false, ai_word_prediction: true }
        });
      };
      await c._requestEnterAiMode();
      expect(c.get('ai_mode')).toEqual(false);
      expect(c.get('show_create_chooser')).toEqual(true);
    });

    itAsync('opens the EU parental-consent modal instead of self-enable', async function() {
      var c = makeComponent();
      c.set('show_create_chooser', true);
      c.set('ai_mode', false);
      c.set('appState', stubAppState(true, stubUser({}, { eu_under_16: true })));
      var opened = null;
      modalUtil.open = function(template, options) {
        opened = { template: template, options: options };
        return RSVP.resolve({ sent: true });
      };
      await c._requestEnterAiMode();
      expect(opened.template).toEqual('eu-ai-parental-consent');
      expect(c.get('ai_mode')).toEqual(false);
      expect(c.get('show_create_chooser')).toEqual(true);
    });

    itAsync('opens a blocked enable modal when the rollout flag is off', async function() {
      var c = makeComponent();
      c.set('show_create_chooser', true);
      c.set('ai_mode', false);
      c.set('appState', stubAppState(false, stubUser({
        ai_features_enabled: true,
        ai_board_generation: true
      })));
      var opened = null;
      modalUtil.open = function(template, options) {
        opened = { template: template, options: options };
        return RSVP.resolve();
      };
      await c._requestEnterAiMode();
      expect(opened.template).toEqual('enable-ai-features');
      expect(opened.options.blocked).toEqual(true);
      expect(opened.options.blockedReason).toEqual('flag');
      expect(c.get('ai_mode')).toEqual(false);
    });

    itAsync('skips the popup when board generation is already explicitly on', async function() {
      var c = makeComponent();
      c.set('show_create_chooser', true);
      c.set('ai_mode', false);
      c.set('appState', stubAppState(true, stubUser({
        ai_features_enabled: true,
        ai_board_generation: true
      })));
      var opened = false;
      modalUtil.open = function() {
        opened = true;
        return RSVP.resolve();
      };
      await c._requestEnterAiMode();
      expect(opened).toEqual(false);
      expect(c.get('ai_mode')).toEqual(true);
    });

    itAsync('generate_labels_with_ai does not continue when opt-in is cancelled', async function() {
      var c = makeComponent();
      c.set('model.description', 'A board for elementary math.');
      c.set('appState', stubAppState(true, stubUser({})));
      persistence.set('online', true);
      var ensureCalled = false;
      c._ensureAiBoardGenerationAccess = function() {
        ensureCalled = true;
        return RSVP.resolve({ proceed: false });
      };
      var fn = (c.actions && c.actions.generate_labels_with_ai) || c.generate_labels_with_ai;
      await fn.call(c);
      expect(ensureCalled).toEqual(true);
      expect(c.get('ai_labels_generated')).toEqual(false);
    });
  });

  /* SAVE BOARD COMPLETENESS GATE.
   *
   * `attemptSave` already refused to save when a REQUIRED field was missing. This gate is a
   * different question -- everything required is present, but is the board FINISHED? -- and
   * the answer is the person's to give, so every one of these paths ends in them choosing.
   *
   * The dialog is stubbed at `modalUtil.open`, which is the seam the component actually
   * calls; the gate itself runs for real, so the grid maths, the model writes and the
   * resolve/reject contract are all under test. */
  describe('Save Board completeness gate', function() {
    /* Labels and size are set independently: typing never reshapes the grid (#1399 section 4),
       so any grid with room to spare, or too little room, is reachable just by typing. */
    function savableComponent(labels, rows, columns, order) {
      var c = makeComponent();
      c.set('model.name', 'Test Board');
      if(order) { c.set('model.grid.labels_order', order); }
      c.set('model.grid.labels', labels);
      c.set('model.grid.rows', rows);
      c.set('model.grid.columns', columns);
      return c;
    }

    /** Runs the gate and reports which way it went, without the caller needing to know
     *  that "cancel" is expressed as a rejection. */
    function settle(c) {
      return c._confirm_grid_completeness().then(function() { return 'proceed'; },
                                                 function() { return 'cancel'; });
    }

    itAsync('a completely filled grid saves with no dialog at all', async function() {
      var c = savableComponent('a,b,c,d', 2, 2);
      var opened = [];
      stub(modalUtil, 'open', function(template) {
        opened.push(template);
        return RSVP.resolve();
      });
      var outcome = await settle(c);
      expect(outcome).toEqual('proceed');
      expect(opened.length).toEqual(0);
    });

    itAsync('an empty grid asks before saving a blank board', async function() {
      var c = savableComponent('', 3, 4);
      var seen = null;
      stub(modalUtil, 'open', function(template, options) {
        seen = { template: template, options: options };
        return RSVP.resolve('save_blank');
      });
      var outcome = await settle(c);
      expect(outcome).toEqual('proceed');
      expect(seen.template).toEqual('confirm-blank-board');
      expect(seen.options.rows).toEqual(3);
      expect(seen.options.columns).toEqual(4);
    });

    itAsync('dismissing the blank-board dialog does not save', async function() {
      var c = savableComponent('', 3, 4);
      stub(modalUtil, 'open', function() { return RSVP.resolve(); });
      var outcome = await settle(c);
      expect(outcome).toEqual('cancel');
    });

    itAsync('a partly filled grid reports its real counts to the dialog', async function() {
      // 3x3 with five words: four cells short, and no row or column is empty end to end.
      var c = savableComponent('a,b,c,d,e', 3, 3);
      var seen = null;
      stub(modalUtil, 'open', function(template, options) {
        seen = { template: template, options: options };
        return RSVP.resolve('save_as_is');
      });
      var outcome = await settle(c);
      expect(outcome).toEqual('proceed');
      expect(seen.template).toEqual('confirm-partial-board');
      expect(seen.options.filled).toEqual(5);
      expect(seen.options.total).toEqual(9);
      expect(seen.options.can_fit).toEqual(true);
      expect([seen.options.fit_rows, seen.options.fit_columns]).toEqual([2, 3]);
    });

    /* #1399 section 4, the case in the issue: the default 5 x 6 left alone and four words typed.
       Both choices come with a picture of the board they would make. */
    itAsync('four words on the default 5 x 6 offer Keep 5 x 6 or Shrink to 2 x 2, each with a preview', async function() {
      var c = savableComponent('cup,hat,go,eat', 5, 6);
      var seen = null;
      stub(modalUtil, 'open', function(template, options) {
        seen = { template: template, options: options };
        return RSVP.resolve('save_as_is');
      });
      var outcome = await settle(c);
      expect(outcome).toEqual('proceed');
      expect(seen.template).toEqual('confirm-partial-board');
      expect([seen.options.fit_rows, seen.options.fit_columns]).toEqual([2, 2]);
      expect(seen.options.keep_cells.length).toEqual(5);
      expect(seen.options.keep_cells[0]).toEqual(['cup', 'hat', 'go', 'eat', '', '']);
      expect(seen.options.fit_cells).toEqual([['cup', 'hat'], ['go', 'eat']]);
      expect(c.get('model.grid.rows')).toEqual(5, 'keeping saves the size that was there');
      expect(c.get('model.grid.columns')).toEqual(6);
    });

    itAsync('no smaller near-square grid holds the words, so no shrink is offered', async function() {
      // 2x2 with three words: the near-square grid for three words is 2x2 itself.
      var c = savableComponent('a,b,c', 2, 2);
      var seen = null;
      stub(modalUtil, 'open', function(template, options) {
        seen = { template: template, options: options };
        return RSVP.resolve('save_as_is');
      });
      await settle(c);
      expect(seen.template).toEqual('confirm-partial-board');
      expect(seen.options.can_fit).toEqual(false);
    });

    itAsync('choosing Shrink saves the near-square grid that holds the words', async function() {
      var c = savableComponent('a,b,c,d,e,f', 3, 3);
      stub(modalUtil, 'open', function(template, options) {
        expect([options.fit_rows, options.fit_columns]).toEqual([2, 3]);
        return RSVP.resolve('save_fit');
      });
      var outcome = await settle(c);
      expect(outcome).toEqual('proceed');
      expect(c.get('model.grid.rows')).toEqual(2);
      expect(c.get('model.grid.columns')).toEqual(3);
      expect(c.get('model.grid.labels')).toEqual('a,b,c,d,e,f');
    });

    itAsync('Shrink keeps the gaps the person typed between words', async function() {
      var c = savableComponent('a,b,,c', 3, 3);
      stub(modalUtil, 'open', function() { return RSVP.resolve('save_fit'); });
      var outcome = await settle(c);
      expect(outcome).toEqual('proceed');
      expect([c.get('model.grid.rows'), c.get('model.grid.columns')]).toEqual([2, 2]);
      expect(c.get('model.grid.labels')).toEqual('a,b,,c');
    });

    /* More words than spaces: the save used to drop the words past the grid
       (`_completeSaveBoard` places a button only when row < rows && col < cols). */
    itAsync('words past the end of the grid offer to grow it, with a preview', async function() {
      var c = savableComponent('a,b,c,d,e,f,g,h,i,j', 2, 2);
      var seen = null;
      stub(modalUtil, 'open', function(template, options) {
        seen = { template: template, options: options };
        return RSVP.resolve('save_grown');
      });
      var outcome = await settle(c);
      expect(outcome).toEqual('proceed');
      expect(seen.template).toEqual('confirm-grow-board');
      expect(seen.options.words).toEqual(10);
      expect(seen.options.total).toEqual(4);
      expect([seen.options.grow_rows, seen.options.grow_columns]).toEqual([3, 4]);
      expect(seen.options.grow_cells.length).toEqual(3);
      expect([c.get('model.grid.rows'), c.get('model.grid.columns')]).toEqual([3, 4]);
    });

    itAsync('going back from the grow dialog saves nothing and leaves the grid', async function() {
      var c = savableComponent('a,b,c,d,e,f,g,h,i,j', 2, 2);
      stub(modalUtil, 'open', function() { return RSVP.reject({ reason: 'force close' }); });
      var outcome = await settle(c);
      expect(outcome).toEqual('cancel');
      expect([c.get('model.grid.rows'), c.get('model.grid.columns')]).toEqual([2, 2]);
    });

    itAsync('a full 20 x 20 grid has nowhere to grow, so it saves with no dialog as before', async function() {
      var many = [];
      for(var i = 0; i < 405; i++) { many.push('w' + i); }
      var c = savableComponent(many.join(','), 20, 20);
      var opened = [];
      stub(modalUtil, 'open', function(template) { opened.push(template); return RSVP.resolve(); });
      var outcome = await settle(c);
      expect(outcome).toEqual('proceed');
      expect(opened.length).toEqual(0);
    });

    itAsync('keeping the grid saves it at the size that was chosen', async function() {
      var c = savableComponent('a,b,c,d,e,f', 3, 3);
      stub(modalUtil, 'open', function() { return RSVP.resolve('save_as_is'); });
      var outcome = await settle(c);
      expect(outcome).toEqual('proceed');
      expect(c.get('model.grid.rows')).toEqual(3);
      expect(c.get('model.grid.columns')).toEqual(3);
    });

    itAsync('cancelling the partial dialog leaves the grid exactly as it was', async function() {
      var c = savableComponent('a,b,c,d,e,f', 3, 3);
      stub(modalUtil, 'open', function() { return RSVP.reject({ reason: 'force close' }); });
      var outcome = await settle(c);
      expect(outcome).toEqual('cancel');
      expect(c.get('model.grid.rows')).toEqual(3);
      expect(c.get('model.grid.columns')).toEqual(3);
      expect(c.get('model.grid.labels')).toEqual('a,b,c,d,e,f');
    });

    /* The REAL attemptSave runs; only the gate and the downstream save are replaced. If
       attemptSave ever stopped consulting the gate, or started saving on a cancel, one of
       these two fails. */
    itAsync('attemptSave saves only once the gate has agreed', async function() {
      var c = savableComponent('a,b,c,d', 2, 2);
      var saved = 0;
      c.actions = Object.create(c.actions);
      c.actions.saveBoard = function() { saved++; };
      c._confirm_grid_completeness = function() { return RSVP.resolve(); };
      c.send('attemptSave');
      await RSVP.resolve().then(function() {}).then(function() {});
      expect(saved).toEqual(1);
    });

    itAsync('attemptSave does not save when the gate says cancel', async function() {
      var c = savableComponent('a,b,c,d', 2, 2);
      var saved = 0;
      c.actions = Object.create(c.actions);
      c.actions.saveBoard = function() { saved++; };
      c._confirm_grid_completeness = function() { return RSVP.reject({ reason: 'cancelled' }); };
      c.send('attemptSave');
      await RSVP.resolve().then(function() {}).then(function() {});
      expect(saved).toEqual(0);
    });
  });

  /* THE GRID SIZE MUST SURVIVE TYPING LABELS.
   *
   * An `autoFitGrid` observer used to re-shape the board to the tightest near-square that held
   * the labels whenever nobody had picked a size, so the default 5 x 6 with four words typed
   * became 2 x 2 (#1399 section 4). Typing now never changes the size, chosen or not; the
   * near-square shape is offered at Create instead (the completeness gate above). */
  describe('grid size chosen by the user', function() {
    function namedComponent() {
      var c = makeComponent();
      c.set('model.name', 'Test Board');
      return c;
    }

    it('typing labels never changes a size nobody chose', function() {
      var c = namedComponent();
      c.set('model.grid.labels', 'a,b,c,d,e');
      expect(c.get('model.grid.rows')).toEqual(5);
      expect(c.get('model.grid.columns')).toEqual(6);
    });

    it('keeps a size picked in the grid step when labels are added', function() {
      var c = namedComponent();
      c.send('setGridSize', 6, 7);
      c.set('model.grid.labels', 'a,b,c,d,e');
      expect(c.get('model.grid.rows')).toEqual(6);
      expect(c.get('model.grid.columns')).toEqual(7);
    });

    it('keeps a size typed into the rows stepper', function() {
      var c = namedComponent();
      c.send('setGridRows', { target: { value: '4' } });
      c.set('model.grid.labels', 'a,b,c,d,e,f,g,h,i');
      expect(c.get('model.grid.rows')).toEqual('4');
      expect(c.get('model.grid.columns')).toEqual(6, 'the untouched dimension is left alone too');
    });

    it('keeps a size typed into the columns stepper', function() {
      var c = namedComponent();
      c.send('setGridColumns', { target: { value: '8' } });
      c.set('model.grid.labels', 'a,b,c');
      expect(c.get('model.grid.columns')).toEqual('8');
      expect(c.get('model.grid.rows')).toEqual(5);
    });

    it('keeps the chosen size across repeated label edits', function() {
      var c = namedComponent();
      c.send('setGridSize', 6, 7);
      c.set('model.grid.labels', 'a');
      c.set('model.grid.labels', 'a,b,c,d,e,f,g,h,i,j,k,l');
      c.set('model.grid.labels', 'a,b');
      expect(c.get('model.grid.rows')).toEqual(6);
      expect(c.get('model.grid.columns')).toEqual(7);
    });

    it('does not resize when labels overflow the chosen grid', function() {
      // Overflow is the existing `too_many_labels` warning's job. Silently growing the board
      // would be the same overrule this fixes, just in the other direction.
      var c = namedComponent();
      c.send('setGridSize', 2, 2);
      c.set('model.grid.labels', 'a,b,c,d,e,f,g,h,i,j');
      expect(c.get('model.grid.rows')).toEqual(2);
      expect(c.get('model.grid.columns')).toEqual(2);
      expect(c.get('too_many_labels')).toEqual(true);
    });

    it('a size picked at Create is not changed by later label edits', function() {
      var c = namedComponent();
      c.set('model.grid.labels', 'a,b,c,d,e,f');
      c.set('model.grid.rows', 3);
      c.set('model.grid.columns', 3);
      stub(modalUtil, 'open', function() { return RSVP.resolve('save_fit'); });
      return c._confirm_grid_completeness().then(function() {
        expect(c.get('model.grid.rows')).toEqual(2);
        expect(c.get('model.grid.columns')).toEqual(3);
        // A later label edit must not undo the size the person just agreed to.
        c.set('model.grid.labels', 'a,b,c,d,e,f,g');
        expect(c.get('model.grid.rows')).toEqual(2);
        expect(c.get('model.grid.columns')).toEqual(3);
      });
    });

    it('leaves the mid-edit guard in place', function() {
      // Auto-fit already skipped while an inline cell edit is open, so the input is not
      // pulled out from under the caret. That guard is independent of the chosen-size one.
      var c = namedComponent();
      c.set('_editIdx', 0);
      c.set('model.grid.labels', 'a,b,c,d,e');
      expect(c.get('model.grid.rows')).toEqual(5);
      expect(c.get('model.grid.columns')).toEqual(6);
    });
  });

  // A dictated word showed a blank square until its image arrived, which read as an image that
  // failed to load (lingolinq_mobile PR #11 device test, 2026-12-06). A tile with no image yet says it
  // is finding one while a search is waiting or running, and stops however the search settles.
  describe('finding an image', function() {
    function cell(c, label) {
      return c.get('preview_grid')[0].find(function(x) { return x.label === label; });
    }

    itAsync('shows finding on each new label until its search settles, found or failed', async function() {
      var c = makeComponent();
      var searches = {};
      stub(persistence, 'ajax', function(url) {
        var word = decodeURIComponent((String(url).match(/[?&]q=([^&]*)/) || [])[1] || '');
        searches[word] = RSVP.defer();
        return searches[word].promise;
      });
      c.set('model.grid.labels', 'apple\nball');
      expect(cell(c, 'apple').finding).toEqual(true);
      // Runs the search now and cancels the 700ms debounce, so nothing outlives the test.
      var done = c._ensure_label_images_before_save();
      await new RSVP.Promise(function(r) { setTimeout(r, 10); });
      expect(cell(c, 'apple').finding).toEqual(true);
      expect(cell(c, 'ball').finding).toEqual(true);
      searches.apple.resolve([{ image_url: 'https://example.com/apple.png' }]);
      searches.ball.reject({ status: 503 });
      await done;
      expect(cell(c, 'apple').finding).toEqual(false);
      expect(cell(c, 'apple').image_url).toEqual('https://example.com/apple.png');
      expect(cell(c, 'ball').finding).toEqual(false);
      expect(cell(c, 'ball').image_url).toEqual(null);
    });

    // A search that failed once is tried again on the next lookup (_lookup_label_images_with_english),
    // so the tile says it is finding an image during that retry, then shows the square if it fails again.
    itAsync('shows finding while a failed search is retried', async function() {
      var c = makeComponent();
      var searches = {};
      stub(persistence, 'ajax', function(url) {
        var word = decodeURIComponent((String(url).match(/[?&]q=([^&]*)/) || [])[1] || '');
        searches[word] = RSVP.defer();
        return searches[word].promise;
      });
      c.set('model.grid.labels', 'ball');
      var first = c._ensure_label_images_before_save();
      await new RSVP.Promise(function(r) { setTimeout(r, 10); });
      searches.ball.reject({ status: 503 });
      await first;
      expect(cell(c, 'ball').finding).toEqual(false);
      var retry = c._lookup_label_images();
      await new RSVP.Promise(function(r) { setTimeout(r, 10); });
      expect(cell(c, 'ball').finding).toEqual(true);
      searches.ball.reject({ status: 503 });
      await retry;
      expect(cell(c, 'ball').finding).toEqual(false);
    });

    // The tile loop has no key, so each flag flip rebuilds every tile (and drops an inline edit's focus).
    // Removing a word whose image is already in place needs no search, so neither flag moves.
    itAsync('does not set the finding flags when no label needs a search', async function() {
      var c = makeComponent();
      var searches = {};
      stub(persistence, 'ajax', function(url) {
        var word = decodeURIComponent((String(url).match(/[?&]q=([^&]*)/) || [])[1] || '');
        searches[word] = RSVP.defer();
        return searches[word].promise;
      });
      c.set('model.grid.labels', 'apple\nball');
      var first = c._ensure_label_images_before_save();
      await new RSVP.Promise(function(r) { setTimeout(r, 10); });
      searches.apple.resolve([{ image_url: 'https://example.com/apple.png' }]);
      searches.ball.resolve([{ image_url: 'https://example.com/ball.png' }]);
      await first;
      c.set('model.grid.labels', 'apple');
      expect(c.get('_image_lookup_waiting')).toEqual(false);
      var running = [];
      var again = c._ensure_label_images_before_save();
      running.push(c.get('_image_lookups_running'));
      await again;
      expect(running).toEqual([0]);
      expect(cell(c, 'apple').finding).toEqual(false);
    });
  });
});
