import Controller from '@ember/controller';
import { confirm_view_style_change } from '../../utils/view_style';
import RSVP from 'rsvp';
import $ from 'jquery';
import boundClasses from '../../utils/bound_classes';
import word_suggestions from '../../utils/word_suggestions';
import editManager, { fastHtmlHasRenderableContent } from '../../utils/edit_manager';
import LingoLinq from '../../app';
import capabilities from '../../utils/capabilities';
import { buttonSpacingScaledHalfPx, buttonBorderPx } from '../../utils/display_prefs';
import { safe_top_px, safe_sides_px, topbar_px } from '../../utils/safe_area';
import { inject as service } from '@ember/service';
import i18n from '../../utils/i18n';
import modal from '../../utils/modal';
import { save_after_media } from '../../utils/save_after_media';
import { cancel_pending_media } from '../../utils/pending_media';
import { check_for_share_approval as runShareApprovalCheck } from '../../utils/share_approval';
import paint_view_switch_overlay from '../../utils/view_switch_overlay';
import { sync_current_board_state as runBoardStateSync } from '../../utils/board_state_sync';
import { reload_on_connect as runReloadOnConnect } from '../../utils/reload_on_connect';
import { bg_class as computeBgClass, bg_style as computeBgStyle, bg_img_style as computeBgImgStyle } from '../../utils/board_background';
import Button from '../../utils/button';
import obf from '../../utils/obf';
import frame_listener from '../../utils/frame_listener';
import { set as emberSet, get as emberGet } from '@ember/object';
import { htmlSafe } from '@ember/template';
import { later as runLater, cancel as cancelLater } from '@ember/runloop';
import { observer } from '@ember/object';
import { computed } from '@ember/object';
import { alias } from '@ember/object/computed';
import prefClasses from '../../mixins/pref-classes';
import buildEventAction from '../../utils/event_action';
var cached_images = {};
var last_redraw = (new Date()).getTime();

export default Controller.extend(prefClasses, {
  appState: service('app-state'),
  app_state: alias('appState'),
  stashes: service('stashes'),
  persistence: service('persistence'),
  router: service('router'),
  // The user's saved board-UI preference. 'modern' = the board-detail
  // panelled experience; 'classic' = this board-alt grid. Defaults to
  // 'modern'. Drives the edit-mode view toggle's active state + the
  // conditional "open the other view" jump link.
  board_view_style: computed('appState.effective_view_user.preferences.board_view_style', function() {
    return this.get('appState.effective_view_user.preferences.board_view_style') === 'classic' ? 'classic' : 'modern';
  }),
  /* Broken/unsynced board recovery (classic speak shell). Same roles as
     board-detail: Home/Back for everyone; Exit Speak for supervisors. */
  error_show_home: computed(
    'appState.referenced_user.preferences.home_board.key',
    'appState.currentUser.preferences.home_board.key',
    'stashes.root_board_state.key',
    'stashes.temporary_root_board_state.key',
    function() {
      if(this.get('appState.referenced_user.preferences.home_board.key')) { return true; }
      if(this.get('appState.currentUser.preferences.home_board.key')) { return true; }
      if(this.get('stashes.temporary_root_board_state.key')) { return true; }
      return !!this.get('stashes.root_board_state.key');
    }
  ),
  error_show_back: computed('appState.empty_board_history', function() {
    return !this.get('appState.empty_board_history');
  }),
  error_show_exit_speak: computed(
    'appState.speak_mode',
    'appState.currentUser.supporter_role',
    'appState.modeling',
    function() {
      if(!this.get('appState.speak_mode')) { return false; }
      return !!(this.get('appState.currentUser.supporter_role') || this.get('appState.modeling'));
    }
  ),
  title: computed('model.name', function() {
    var name = this.get('model.name');
    var title = "Board";
    if(name) {
      title = title + " - " + name;
    }
    return title;
  }),
  // The template checks `this.board.grid` (and this.board.* throughout), but the
  // controller only ever had `model` set — `this.board` resolved to undefined,
  // so any board whose grid isn't reached some other way rendered "Grid not
  // defined!". Surfaced by the eval (client-built obf boards) after the Ember
  // 5.12 upgrade removed the implicit-`this` template fallback that used to let
  // bare `{{board.grid}}` reach the model. Alias it to the current model.
  board: alias('model'),
  ordered_buttons: null,
  suggestions: null,
  word_prediction_locale: function() {
    return this.appState.get('label_locale') ||
      this.get('model.locale') ||
      this.appState.get('currentBoardState.default_locale') ||
      'en';
  },
  set_suggestions: function(updates) {
    /* Every write to `suggestions` funnels through here, and three of `updateSuggestions`'
       continuations reach it asynchronously: the `.then` and rejection handler of
       `lookup_with_ai`, and the 200ms follow-up timer. Each can land after this controller is
       gone. Guarding the funnel covers all three at the single point where the write happens,
       rather than repeating the same line at each call site. */
    if(this.isDestroyed || this.isDestroying) { return; }
    var current = this.get('suggestions') || {};
    this.set('suggestions', Object.assign({}, current, updates));
  },
  processButtons: observer('appState.board_reload_key', function(ignore_fast_html) {
    var _vb = (window.LingoLinq || {}).verboseDebug;
    if (_vb) { console.log('[BOARD-DEBUG] board/index processButtons() start', { hasModel: !!(this && this.get && this.get('model')), modelKey: this && this.get && this.get('model.key') }); }
    if(!this || typeof this.get !== 'function' || !this.appState) { if (_vb) { console.log('[BOARD-DEBUG] board/index processButtons() early return (no this/appState)'); } return; }
    if(!this.get('model')) { if (_vb) { console.log('[BOARD-DEBUG] board/index processButtons() early return (no model - route likely torn down)'); } return; }
    this.update_button_symbol_class();
    boundClasses.add_rules(this.get('model.buttons'));
    this.computeHeight();
    if (this.appState.get('speak_mode')) { runLater(() => { this._setupSpeakBarObserver(); }, 200); }
    if (_vb) { console.log('[BOARD-DEBUG] board/index processButtons() calling editManager.process_for_displaying'); }
    editManager.process_for_displaying(ignore_fast_html);
    if (_vb) { console.log('[BOARD-DEBUG] board/index processButtons() done'); }
  }),
  check_for_share_approval: observer(
    'model.id',
    'appState.currentUser.pending_board_shares',
    'appState.default_mode',
    'appState.speak_mode',
    function() { runShareApprovalCheck(this, this.appState); }
  ),
  // In-place eval pause (utils/eval.js sets appState.eval_paused). The overlay
  // blocks input; here we freeze the board's own timers: cancel the pending
  // audio reprompt on pause, and on resume shift `rendered` forward by the
  // paused span so the per-item response clock (time_to_select = now - rendered)
  // excludes the pause.
  eval_pause_watcher: observer('appState.eval_paused', function() {
    if(!this.appState.get('eval_mode')) { return; }
    var board = this.get('model');
    if(!board || !board.get) { return; }
    if(this.appState.get('eval_paused')) {
      if(board.get('reprompt_wait')) {
        cancelLater(board.get('reprompt_wait'));
        board.set('reprompt_wait', null);
      }
    } else {
      var ms = this.appState.get('eval_last_pause_ms') || 0;
      if(ms && board.get('rendered')) {
        board.set('rendered', board.get('rendered') + ms);
      }
    }
  }),
  updateSuggestions: observer(
    'appState.button_list',
    'appState.button_list.[]',
    'appState.currentUser',
    'appState.referenced_user.preferences.word_suggestions',
    'appState.shift',
    'appState.inflection_shift',
    'appState.label_locale',
    'appState.vocalization_locale',
    'model.locale', 'appState.router.currentRouteName',
    'model.translations',
    function() {
      // Word prediction is governed by the global user preference (only an
      // explicit true is on; null/undefined = off), not a per-board flag — it
      // behaves identically on the classic board-alt and modern board-detail
      // speak pages.
      // Eval boards (obf/eval*) are a controlled assessment — word prediction
      // would interfere and its symbols aren't part of the test — so suppress
      // the lookup (and the bar below) whenever eval_mode is active.
      if(this.appState.get('referenced_user.preferences.word_suggestions') !== true || !this.appState.get('speak_mode') || this.appState.get('eval_mode') || this.modern_view_active()) { return; }
      var _this = this;
      var button_list = this.get('appState.button_list');
      var last_button = button_list[button_list.length - 1];
      var current_button = null;
      if(last_button && last_button.in_progress) {
        current_button = last_button;
        last_button = button_list[button_list.length - 2];
      }
      var last_finished_word = ((last_button && (last_button.vocalization || last_button.label)) || "").toLowerCase();
      var word_in_progress = ((current_button && (current_button.vocalization || current_button.label)) || "").toLowerCase();
      if(capabilities.system == 'Android') {
        _this.set_suggestions({ pending: true, ready: false });
      } else {
        _this.set_suggestions({ ready: false });
      }
      runLater(function() {
        /* Separate from the guard in `set_suggestions`, and NOT redundant with it: this body runs
           BEFORE any write, and issues the lookup itself. Without this, a controller destroyed
           between the observer firing and this flush still reads `model`, `stashes` and the
           `appState.referenced_user` computed, and still sends a prediction request — measured at
           2 lookups per destroyed controller — for a board the user has already left. */
        if(_this.isDestroyed || _this.isDestroying) { return; }
        var sentence = button_list.map(function(b) {
          return (b.vocalization || b.label || '').replace(/^:/, '');
        }).join(' ').trim();
        word_suggestions.lookup_with_ai({
          last_finished_word: last_finished_word,
          word_in_progress: word_in_progress,
          topic_context: (_this.get('model') && _this.get('model.name')) || '',
          sentence: sentence,
          locale: _this.word_prediction_locale(),
          board_locale: (_this.get('model') && _this.get('model.locale')) || 'en',
          translations: (_this.get('model') && _this.get('model.translations')) || null,
          /* `referenced_user`, NOT `currentUser`. Under "Model for" the logged-in account is the
             SUPERVISOR: set_speak_mode_user's keep_as_self branch nulls `speakModeUser`
             (services/app-state.js:2333), so the guard at :2608 is false and the
             `currentUser := speakModeUser` assignment at :2609 never fires, while
             `referenced_user` resolves to the communicator (services/app-state.js:3946-3957).
             The gate on this same observer (:165) already reads `referenced_user`; this makes the
             lookup agree with the gate that enables it.

             This list is not inert. It is read at utils/word_suggestions.js:840, where each id is
             resolved and walked by `process_buttonset`, which stamps a symbol onto the matching
             suggestion (:807); the `complete_word` action below copies that url onto the utterance
             button and speaks it. Searching the supervisor's home board therefore put one person's
             symbols into another person's sentence. (`board_ids` has other readers inside `lookup`
             -- the memo key at :509 and the gate at :729 -- so this is not its only consumer, just
             the one that produces the symbol.)

             NOT changed to the shared `word_suggestions.lookup_board_ids`: that helper also pushes
             `root_board_state` (word_suggestions.js:1448), which on the top-nav Speak Mode path IS
             the supervisor's home board (services/app-state.js:1435 -> toggle_mode's
             `override_state` -> :1714 -> :1726), so delegating would re-introduce here exactly what
             this line removes.

             SCOPE -- this corrects entry 1 ONLY. Entry 2, `temporary_root_board_state`, is written
             by set_speak_mode_user (services/app-state.js:2364) and can be the SUPERVISOR's own
             board whenever that call passes `jump_home` false -- which includes the top-nav picker
             and every `switch-communicators` path, since that component derives `jump_home` from
             `model.stay !== true` (components/switch-communicators.js:46). So this is NOT "the
             classic speak page no longer leaks": entry 2 is a separate unit, owned by app-state.
             The last test in tests/unit/controllers/board-index-prediction-scope-test.js
             characterises that residual. */
          board_ids: [_this.appState.get('referenced_user.preferences.home_board.id'), _this.stashes.get('temporary_root_board_state.id')]
        }).then(function(result) {
          // this delay prevents a weird use case on android
          // where it hits the next button before listeners are
          // attached and triggers a HashChangeEvent which causes
          // navigation back to the index page
          runLater(function() {
            _this.set_suggestions({ pending: null });
          }, 200);
          _this.set_suggestions({ ready: true, list: result || [] });
        }, function() {
          _this.set_suggestions({ ready: true, list: [] });
        });
      });
    }
  ),
  /* Board Save waits for pictures and sounds still uploading (utils/save_after_media.js). Leaving
     edit mode (Save, Cancel, a route change: anything that clears appState.edit_mode) cancels the
     uploads still running, so none lands on the board afterwards; the counter tells a deferred
     save that the session it was waiting for is over. A board change counts as a new session. */
  _edit_session: 0,
  _media_on_edit_mode_change: observer('appState.edit_mode', function() {
    if(!this.get('appState.edit_mode')) { cancel_pending_media(); }
    this.incrementProperty('_edit_session');
  }),
  _media_on_board_change: observer('model.id', function() {
    this.incrementProperty('_edit_session');
  }),
  saveButtonChanges: function() {
    var _this = this; if(this.get('board_saving')) { return; } // a Save already with the server: start_basic_save, end of this file
    // A picture or sound still uploading: wait for it, then come back here. The identity check
    // runs while still in edit mode, before start_basic_save sets board_saving.
    if(save_after_media({
      owner: this,
      identity: function() {
        return [_this.get('model.id'), _this.get('_edit_session'), _this.get('appState.currentUser.id')].join('|');
      },
      save: function() { _this.saveButtonChanges(); },
      failed: function() {
        modal.error(i18n.t('save_waiting_failed', "A picture or recording did not upload, so the board was not saved."));
      }
    })) { return; } start_basic_save(this); }, _save_button_changes: function() { var _this = this; // called only by start_basic_save
    var orderedButtons = this.get('ordered_buttons') || [];

    var state = editManager.process_for_saving();

    if(this.get('model.license')) {
      this.set('model.license.copyright_notice_url', LingoLinq.licenseOptions.license_url(this.get('model.license.type')));
    }

    var button_locale = this.get('model.button_locale') || this.appState.get('label_locale');
    var update_locale = false;
    var needs_redraw = false;
    // If editing for a non-default locale, we
    // will need to revert all the localized values and
    // apply them as a translation instead
    if(button_locale && button_locale != this.get('model.locale')) {
      var changes = this.get('model').changedAttributes();
      update_locale = button_locale;
      if(changes.name && changes.name[0] != changes.name[1]) {
        var trans = this.get('model.translations') || {};
        trans.board_name = trans.board_name || {};
        trans.board_name[button_locale] = changes.name[1];
        trans.board_name[this.get('model.locale')] = trans.board_name[this.get('model.locale')] || changes.name[0];
        this.set('model.name', changes.name[0]);
        this.set('model.translations', trans);
      }
      var old_name = this.get('model.name');
      if(old_name)
      needs_redraw = true;
      var _this = this;
      state.buttons.forEach(function(btn) {
        // Record the button changes as a translation
        btn.translations = btn.translations || []
        var btn_trans = btn.translations.find(function(t) { return t.locale == button_locale} );
        if(!btn_trans) {
          btn_trans = {
            code: button_locale,
            locale: button_locale,
          };
          btn.translations.push(btn_trans);
        }
        emberSet(btn_trans, 'label', btn_trans.label || btn.label);
        emberSet(btn_trans, 'vocalization', btn_trans.vocalization || btn.vocalization);
        emberSet(btn_trans, 'inflections', btn_trans.inflections || btn.inflections);

        // Revert the actual button value to what it was before
        var trans = btn.translations.find(function(t) { return t.locale == _this.get('model.locale')})
        trans = trans || ((_this.get('model.translations') || {})[btn.id] || {})[_this.get('model.locale')];
        if(trans) {
          // Either find it in the translations hash...
          /* NOT a special vocalization. ':suggestion', '+q', ':shift' and ':space' are
             ACTIONS with no translation, so the source-locale entry below holds a label and
             no vocalization — nulling first and restoring from it deletes the action. This
             runs AFTER process_for_saving, so without the check it overwrites that guard and
             the loss is what gets persisted. */
          if(!/^[:+]/.test(String(emberGet(btn, 'vocalization') || ''))) {
            emberSet(btn, 'vocalization', null);
          }
          emberSet(btn, 'inflections', null);
          for(var key in trans) {
            if(key != 'code' && key != 'locale') {
              emberSet(btn, key, trans[key]);
            }
          }
        } else {
          // Or on the original button itself
          var old_btn = _this.get('model.buttons').find(function(b) { return b.id == btn.id; });
          if(old_btn) {
            emberSet(btn, 'label', old_btn.label);
            emberSet(btn, 'vocalization', old_btn.vocalization);
            emberSet(btn, 'inflections', old_btn.inflections);  
          }
        }
      });
    }

    this.set('model.buttons', state.buttons);
    this.set('model.grid', state.grid);
    boundClasses.setup(true);
    this.processButtons();

    if(this.appState.get('currentBoardState.id') && this.stashes.get('copy_on_save') == this.appState.get('currentBoardState.id')) {
      this.set('board_saving', false); this.appState.controller.send('tweakBoard', {update_locale: update_locale});
      return;
    }
    // Edit mode is left only once the server has the board: finish_basic_save in the save's then below.

    var board = this.get('model');
    var needs_refresh = board.get('update_visibility_downstream');
    // Preserve image_urls before save - server response can be incomplete for newly-created/edited boards,
    // causing images to disappear after save. Merge our local URLs back in so display stays correct.
    var imageUrlsBeforeSave = board.get('image_urls') ? Object.assign({}, board.get('image_urls')) : {};
    // Include URLs from ordered_buttons for any images not yet in image_urls (newly added in-session)
    (orderedButtons || []).forEach(function(btnRow) {
      (btnRow || []).forEach(function(btn) {
        var imgId = btn && (btn.get ? btn.get('image_id') : btn.image_id);
        if(imgId && !imageUrlsBeforeSave[imgId]) {
          var url = (btn.get ? btn.get('local_image_url') : btn.local_image_url) || (btn.get ? btn.get('image_url') : btn.image_url);
          if(url) {
            imageUrlsBeforeSave[imgId] = url;
          }
        }
      });
    });
    // Ensure images are pushed/available before save so backend can resolve all image_ids
    var pushPromise = (this.persistence.get('online') && board.get && board.find_content_locally) ?
      (board.set('fetched', false), board.find_content_locally()) : RSVP.resolve();
    pushPromise.catch(function() {
      return RSVP.resolve();
    }).then(function() {
      return board.save();
    }).then(function(brd) { finish_basic_save(_this, true);
      var fromServer = brd.get('image_urls') || {};
      var merged = Object.assign({}, fromServer, imageUrlsBeforeSave);
      brd.set('image_urls', merged);
      if(update_locale) {
        _this.stashes.persist('label_locale', update_locale);
        _this.appState.set('label_locale', update_locale);
        _this.stashes.persist('vocalization_locale', update_locale);
        _this.appState.set('vocalization_locale', update_locale);
      }
      board.set('update_visibility_downstream', false); _drop_cached_copies(brd); // the board cache: see _drop_cached_copies at the end of this file
      if(needs_refresh) {
        _this.appState.set('board_reload_key', Math.random() + "-" + (new Date()).getTime());
      }
      editManager.process_for_displaying();
      if(brd.get('protected_material') && brd.get('visibility') != 'private') {
        modal.notice(i18n.t('remember_fallbacks', "This board has premium content, any users who access it without premium access will see free alternatives instead."), true, false, {timeout: 5000});
      }
    }, function(err) { finish_basic_save(_this, false);
      console.error(err);
      modal.error(i18n.t('board_save_failed', "Failed to save board"));
    });
  },
  valid_fast_html: computed(
    'model.fast_html',
    'appState.currentBoardState.level',
    'model.fast_html.width',
    'width',
    'model.fast_html.height',
    'height',
    'model.focus_id',
    'model.fast_html.focus_id',
    'model.fast_html.revision',
    'model.current_revision',
    'model.fast_html.inflection_prefix',
    'appState.inflection_prefix',
    'model.fast_html.inflection_shift',
    'appState.inflection_shift',
    'model.fast_html.label_locale',
    'appState.label_locale',
    'appState.referenced_user.preferences.skin',
    'appState.referenced_user.preferences.preferred_symbols',
    function() {
      var fast = this.get('model.fast_html');
      var res = !!(fast && fastHtmlHasRenderableContent(fast) && fast.width == this.get('width')
            && fast.height == this.get('height')
            && this.get('model.current_revision') == fast.revision
            && fast.label_locale == this.appState.get('label_locale')
            && fast.display_level == this.get('model.display_level')
            && this.appState.get('inflection_prefix') == fast.inflection_prefix
            && this.appState.get('inflection_shift') == fast.inflection_shift
            && this.appState.get('referenced_user.preferences.skin') == fast.skin
            && this.appState.get('referenced_user.preferences.preferred_symbols') == fast.symbols
            && this.get('model.focus_id') == fast.focus_id);
      return res;
    }
  ),
  has_rendered_material: computed(
    'ordered_buttons',
    'valid_fast_html',
    'model.fast_html',
    'appState.currentBoardState.level',
    'model.fast_html.width',
    'width',
    'model.fast_html.height',
    'height',
    'model.focus_id',
    'model.fast_html.focus_id',
    'model.fast_html.revision',
    'model.current_revision',
    'model.fast_html.inflection_prefix',
    'appState.inflection_prefix',
    'model.fast_html.inflection_shift',
    'appState.inflection_shift',
    'model.fast_html.label_locale',
    'appState.label_locale',
    'appState.referenced_user.preferences.skin',
    'appState.referenced_user.preferences.preferred_symbols',
    function() {
      var res = !!(this.get('ordered_buttons') || this.get('valid_fast_html'));
      return res;
    }
  ),
  check_for_updated_board: observer(
    'appState.currentBoardState.reload_token',
    'has_rendered_material',
    'appState.speak_mode',
    function() {
      // When you exit out of speak mode, go ahead and try to reload the board, that
      // will give people a consistent, reliable way to check for updates in case
      // their board got out of sync.
    var persistenceService = this.persistence;
      if(persistenceService && typeof persistenceService.get === 'function' && persistenceService.get('online') && this.get('has_rendered_material') && this.get('appState.currentBoardState.reload_token') && !this.get('appState.speak_mode')) {
        var _this = this;
        _this.set('appState.currentBoardState.reload_token', null);
        var reload_started = Date.now(); _this.get('model').reload().then(function(brd) { clear_if_server_answered(brd, reload_started); // utils/old_copy_gate.js
          if(brd && brd.get('permissions.view')) {
            _this.set('model.fast_html', null);
            editManager.process_for_displaying();
          }
        }, function() { });
      }
    }
  ),
  update_current_board_state: observer(
    'model.id',
    'model.global_id',
    'model.integration',
    'model.integration_name',
    'model.locale',
    'model.locales',
    function() { runBoardStateSync(this, this.appState); }
  ),
  height: 400,
  computeHeight: observer(
    'appState.speak_mode',
    'appState.edit_mode',
    'appState.revision_id',
    'appState.focus_words.list',
    'appState.referenced_user.preferences.word_suggestions',
    'model.description',
    'model.focus_id',
    'appState.sidebar_visible',
    'long_description',
    'appState.currentUser.preferences.word_suggestion_images',
    'text_position',
    'stashes.board_level',
    'appState.inflection_prefix',
    'appState.inflection_shift',
    'appState.flipped',
    function() {
      var inner_width = window.innerWidth;    
      var height = window.innerHeight;
      if(capabilities.system == 'iOS') {
        inner_width = $("header").width() || window.innerWidth;
      } else if(this.appState.get('current_route') === 'user.board-alt.index') { inner_width = inner_width - safe_sides_px(); } // Basic's notch padding (app.scss, "held sideways"); iOS's header width already leaves it out
      var width = inner_width;
      // Sidebar width tracks the buttons when they are small. "Small" is measured
      // by column_width (full width / columns) — the same signal skinny_sidebar
      // already uses. The sidebar is sized ~10% wider than a button but never
      // wider than the per-breakpoint cap (75 ≤768px, else 100), so it only ever
      // narrows below the cap, never grows past the sizes we already ship.
      // Tracking column_width (not the post-subtraction button width) avoids a
      // feedback loop: a narrower sidebar widens the board, but column_width is
      // independent of the sidebar. Published as --sidebar-width so #sidebar (CSS)
      // and the board-width reservation below stay in lockstep off one value
      // (resolves the old "make sidebar size configurable" TODO).
      var columns = this.get('current_grid.columns') || this.get('model.grid.columns') || 1;
      var column_width = inner_width / columns;
      this.appState.set('skinny_sidebar', column_width < 160);
      var sidebar_cap = window.innerWidth <= 767 ? 75 : 100;
      // Floor at 44px. The sidebar holds real tap targets, so tracking the button
      // width all the way down produces an unusable rail on many-column boards (a
      // 24-column board at 768px would otherwise give a ~35px sidebar). 44px is the
      // WCAG 2.5.5 / AAC minimum touch target — the same reasoning behind
      // board-detail's 45px "buttons are too small" landscape prompt. Clamped below
      // the cap so the floor can never push the sidebar wider than we already ship.
      var sidebar_width = Math.min(Math.max(Math.round(column_width * 1.1), 44), sidebar_cap);
      document.documentElement.style.setProperty('--sidebar-width', sidebar_width + 'px');
      // Reserve the width whenever the sidebar is VISIBLE, not merely when it is pinned.
      // #sidebar is position:absolute (app.scss, the `#sidebar` rule), so this subtraction is the only
      // thing that makes room for it. Gating it on a narrower condition than the one that
      // RENDERS the sidebar (services/app-state.js:3823) left every show-without-pinning
      // path -- the sidebar tease, and the speak-menu "Show Sidebar" item at
      // controllers/application.js:784 -- drawing the sidebar on top of the board.
      if(this.appState.get('sidebar_visible')) {
        width = inner_width - sidebar_width;
      }
      this.set('window_inner_width', inner_width);
      this.appState.set('window_inner_width', inner_width);
      this.appState.set('window_inner_height', height);
      var show_description = !this.appState.get('edit_mode') && !this.appState.get('speak_mode') && this.get('long_description');
      // Fixed top offset the board height must reserve. Normally header_height + 5. EXCEPTIONS, board-alt
      // (classic) only; /board (board-view) is unchanged. SPEAK MODE: the fixed outer <header> overlays the
      // content and #content clears it via padding-top. The header height varies with the user's
      // vocalization_height (legacy `header.speaking.<size>`), so no constant is correct.
      // _updateFromSpeakBarResize measures the real fixed-header height and publishes it as
      // `speak_header_height` (+ the matching `--speak-header-height` CSS var the #content rule reads).
      // Reserve EXACTLY that so the grid clears the header with no clipped top row and no dead strip; CSS
      // and JS stay in lockstep off the same measurement. Fall back to header_height until the first
      // measurement lands. NORMAL MODE: the toolbar sits below the status bar and #content's padding grows
      // by the same --safe-top (app.scss `#within_ember.board-alt-view #content`), so the grid gives it up
      // too. It is 0 in a browser.
      var header_base = this.appState.get('header_height') + 5;
      if(this.appState.get('speak_mode') && this.appState.get('current_route') === 'user.board-alt.index') {
        var measured = this.appState.get('speak_header_height');
        if(measured && measured > 0) {
          // speak_header_height already includes extra_header_height
          // (it's the full measured header), so do NOT add extra again.
          header_base = measured - (this.appState.get('extra_header_height') || 0);
        }
      } else if(!this.appState.get('speak_mode') && this.appState.get('current_route') === 'user.board-alt.index') {
        header_base = header_base + safe_top_px();
      }
      var topHeight = header_base + (this.appState.get('extra_header_height') || 0);
      var sidebarTopHeight = topHeight;
      this.set('show_word_suggestions', (this.appState.get('referenced_user.preferences.word_suggestions') === true) && this.appState.get('speak_mode') && !this.appState.get('eval_mode'));
      if(this.get('show_word_suggestions')) {
        var style = this.get('get_style');
        var position = this.get('text_position');
        var with_images = this.get('appState.currentUser.preferences.word_suggestion_images') !== false && position != 'text_only';
        this.set('show_word_suggestion_images', with_images);
        // THIS RESERVATION AND THE RAIL'S CSS HEIGHT ARE ONE NUMBER IN TWO PLACES. Whatever is
        // added here is the strip the board subtracts from its own height, so if it exceeds the
        // rail's rendered height the board comes up short and leaves dead space beneath the last
        // row; if it is less, the board runs under the rail.
        //
        // BOARD-ALT'S RAIL IS SHORTER (2026-09-22). It is styled down to a flat 66px there --
        // `#within_ember.board-alt-view #word_suggestions.with_images` in app.scss -- against
        // the shared 55 + 50 = 105 the classic board uses, and the board was still reserving
        // 105, which is exactly the ~39px gap this fixes.
        //
        // The text-size adjustments below are deliberately NOT applied on board-alt: that
        // stylesheet pins the height at 66px whatever the text style, so tracking the style
        // here would re-introduce the same disagreement in the other direction.
        if(with_images && this.appState.get('current_route') === 'user.board-alt.index') {
          topHeight = topHeight + 66;
        } else {
          topHeight = topHeight + 55;
          if(style == 'text_small') { topHeight = topHeight - 4; }
          else if(style == 'text_large') { topHeight = topHeight + 4; }
          else if(style == 'text_huge') { topHeight = topHeight + 17; }
          if(with_images) { topHeight = topHeight + 50; }
        }
      }
      if(this.appState.controller && this.appState.controller.get('setup_footer')) {
        height = height - 56;
      }
      if((!this.get('model.public') || this.get('model.license.type') != 'private') && !this.appState.get('edit_mode') && this.stashes.get('current_mode') != 'speak') {
        show_description = show_description || this.get('model.name');
        if(!this.get('model.public')) {
          if(this.get('model.protected_material')) {
            show_description = show_description + " - protected";
          } else {
            show_description = show_description + " - private";
          }
        }
      } else if(this.get('model.has_fallbacks') && !this.appState.get('speak_mode')) {
        show_description = (show_description || "") + " - fallback resources used";
      }
      if(show_description) {
        topHeight = topHeight + 30;
      }
      if(this.appState.controller) {
        this.appState.controller.set('sidebar_style', htmlSafe("height: " + (height - sidebarTopHeight + 20) + "px;"));
      }
      this.setProperties({
        'height': height - topHeight,
        'width': width,
        'teaser_description': show_description
      });
      if(this.get('model.fast_html') && (
            this.get('model.fast_html.width') != this.get('width') 
            || this.get('model.fast_html.height') != this.get('height') 
            || this.get('model.fast_html.revision') != this.get('model.current_revision') 
            || this.get('model.fast_html.inflection_prefix') != this.appState.get('inflection_prefix') 
            || this.get('model.fast_html.inflection_shift') != this.appState.get('inflection_shift') 
            || this.get('model.fast_html.skin') != this.appState.get('referenced_user.preferences.skin') 
            || this.get('model.fast_html.symbols') != this.appState.get('referenced_user.preferences.preferred_symbols') 
            || this.get('model.focus_id') != this.get('model.fast_html.focus_id'))) {
        this.appState.set('suggestion_id', null);
        this.set('model.fast_html', null);
        editManager.process_for_displaying();
        var _thisCtrl = this;
        runLater(function() {
          if(_thisCtrl && _thisCtrl.appState && typeof _thisCtrl.appState.refresh_suggestions === 'function') {
            _thisCtrl.appState.refresh_suggestions();
          }
        });
      } else if(this.appState.get('speak_mode') && this.get('model') && this.get('model.grid')) {
        // First layout can run before speak bar height is final (ResizeObserver / extra_header_height).
        // Without a re-run, fast_html/ordered_buttons may never match viewport → "Loading" until a full route refresh (e.g. Back).
        var nw = this.get('width');
        var nh = this.get('height');
        if(nw > 0 && nh > 0) {
          var layoutKey = (this.get('model.id') || '') + '|' + nw + '|' + nh;
          if(this._lastSpeakLayoutProcessKey !== layoutKey) {
            this._lastSpeakLayoutProcessKey = layoutKey;
            var _dimCtrl = this;
            runLater(function() {
              if(_dimCtrl.isDestroyed || !_dimCtrl.get('model')) { return; }
              editManager.process_for_displaying();
            });
          }
        }
      }
    }
  ),
  _speakBarObserver: null,
  _watchSpeakMode: observer('appState.speak_mode', function() {
    var _this = this;
    if (_this.appState.get('speak_mode')) {
      _this.set('_lastSpeakLayoutProcessKey', null);
      runLater(function() { _this._setupSpeakBarObserver(); }, 100);
    } else {
      // Clear Speak Mode's measurement. Back on the Basic board, the same observer then
      // measures the toolbar's wrap instead (#1480). A fresh observer gives the first reading of
      // the normal-mode toolbar.
      _this.reset_header_measurement();
      _this._watch_basic_toolbar();
    }
  }),
  _setupSpeakBarObserver() {
    if (this._speakBarObserver) { this._on_header_resize(); return; }
    var _this = this;
    var innerHeader = document.getElementById('inner_header');
    if (!innerHeader) { return; }
    this._speakBarObserver = new ResizeObserver(function() {
      _this._on_header_resize();
    });
    this._speakBarObserver.observe(innerHeader);
    this._on_header_resize();
  },
  _teardownSpeakBarObserver() {
    if (this._speakBarObserver) {
      this._speakBarObserver.disconnect();
      this._speakBarObserver = null;
    }
  },
  _updateFromSpeakBarResize() {
    var innerHeader = document.getElementById('inner_header');
    if (!innerHeader || !this.appState.get('speak_mode')) { return; }
    var actualHeight = innerHeader.offsetHeight;
    // :root's --topbar-height, measured (utils/safe_area.js): its calc() does not parseFloat on iOS < 16.4.
    var topbarHeight = topbar_px()
      || this.appState.get('header_height') || 0;
    var extra = Math.max(0, actualHeight - topbarHeight);
    // The element that actually overlays the content is the fixed outer
    // <header> (position: fixed, top: 0 — see _header_sizing.scss and
    // app.scss `#within_ember > header`). Its height is what #content
    // must reserve. It varies with the user's vocalization_height
    // (legacy `header.speaking.<size>` heights), so NO constant (34,
    // --topbar-height, header_height) reserves the right amount across
    // sizes — measure it. Fall back to inner_header if the outer header
    // isn't found.
    var outerHeader = innerHeader.closest('header') || innerHeader;
    var measuredHeader = Math.round(outerHeader.getBoundingClientRect().height) || actualHeight;
    // Previously this subtracted an 8px "SPEAK_BAR_BOTTOM_PADDING"
    // from the measured header on the theory that the 8px padding
    // BELOW the speak-bar card was decorative and could be left
    // unreserved by #content (the header bg would peek through as a
    // thin slate hairline). In practice the outer header bg is now
    // charcoal-blue (board-alt-specific rule, app.scss ~line 1628),
    // so that 8px reads as a dark band sitting ON TOP of the first
    // 8px of the button grid — user-reported as the speak bar
    // "overlapping the top row." Reserving the FULL measured header
    // height lines the grid up flush with the bottom of the header
    // and pushes the buttons cleanly below it.
    var headerHeight = Math.max(0, measuredHeader);
    var prevExtra = this.appState.get('extra_header_height') || 0;
    var prevHeaderHeight = this.appState.get('speak_header_height') || 0;
    if (prevExtra === extra && prevHeaderHeight === headerHeight) { return; }
    this.appState.set('extra_header_height', extra);
    this.appState.set('speak_header_height', headerHeight);
    document.documentElement.style.setProperty('--speak-bar-extra', extra + 'px');
    // Both #content padding (CSS) and the board height (computeHeight)
    // reserve EXACTLY this measured height, so the grid clears the
    // header with no dead strip and no clipped top row.
    document.documentElement.style.setProperty('--speak-header-height', headerHeight + 'px');
    this.computeHeight();
  },
  // Clears what the header measurement published. Also run when the Basic board is left (#1480).
  reset_header_measurement() {
    this._teardownSpeakBarObserver();
    this.appState.set('extra_header_height', 0);
    this.appState.set('speak_header_height', 0);
    document.documentElement.style.removeProperty('--speak-bar-extra');
    document.documentElement.style.removeProperty('--speak-header-height');
  },
  board_style: computed('height', 'model.background.color', function() {
    var str = "position: relative; height: " + (this.get('height') + 5) + "px;";
    if(this.get('model.background.color') && window.tinycolor) {
      var clr = window.tinycolor(this.get('model.background.color'));
      if(clr && clr.toRgbString()) {
        str = str + " background: " + clr.toRgbString();
      }
    }
    return htmlSafe(str);
  }),
  bg_class: computed('model.background.position', function() {
    return computeBgClass(this.model);
  }),
  bg_style: computed(
    'model.background.image',
    'model.grid.rows',
    'model.grid.columns',
    'model.background.position',
    'model.background.color',
    function() { return computeBgStyle(this.model); }
  ),
  bg_img_style: computed(
    'model.background.image',
    'model.grid.rows',
    'model.grid.columns',
    'model.background.position',
    function() { return computeBgImgStyle(this.model); }
  ),
  redraw_if_needed: function() {
    var now = (new Date()).getTime();
    if(now - last_redraw > 100) {
      this.redraw();
    }
  },
  redraw: observer(
    'model.id',
    'extra_pad',
    'inner_pad',
    'base_text_height',
    'text_style',
    'text_position',
    'ordered_buttons',
    'border_style',
    'height',
    'width',
    'button_style',
    'appState.edit_mode',
    'nothing_visible',
    'appState.currentUser.preferences.stretch_buttons',
    function(klass, change, redraw_button_id) {
      LingoLinq.log.track('redrawing');
      var foundy = Math.round(10 * Math.random());
      var draw_id = redraw_button_id ? this.get('last_draw_id') : Math.random();
      this.set('last_draw_id', draw_id);
      var grid = this.get('current_grid');
      var ob = this.get('ordered_buttons');
      if(!grid || !ob || !Array.isArray(ob) || !ob.length) {
        return;
      }
      last_redraw = (new Date()).getTime();

      var starting_height = Math.floor((this.get('height') / (grid.rows || 2)) * 100) / 100;
      var starting_width = Math.floor((this.get('width') / (grid.columns || 2)) * 100) / 100;
      var extra_pad = this.get('extra_pad');
      var inner_pad = this.get('inner_pad');
      var double_pad = inner_pad * 2;
      var radius = 4;
      var context = null;
      var style = Button.style(this.get('button_style'));

      var currentLabelHeight = this.get('base_text_height') - 3;
      this.set('model.text_size', 'normal');
      if(starting_height < 35) {
        this.set('model.text_size', 'really_small_text');
        // Scale label down so images stay visible on dense grids
        currentLabelHeight = Math.min(currentLabelHeight, Math.max(Math.floor(starting_height * 0.25), 8));
      } else if(starting_height < 75) {
        this.set('model.text_size', 'small_text');
        // Scale label down so images stay visible on dense grids
        currentLabelHeight = Math.min(currentLabelHeight, Math.max(Math.floor(starting_height * 0.3), 10));
      }

      var $canvas = $("#board_canvas");
      // TODO: I commented out the canvas element because, while it was a few
      // seconds faster rendering a large board, it also causes a lot of headaches with
      // things like tabindex, edit mode, switch access, etc.
      if($canvas[0]) {
        if(parseInt($canvas.attr('width'), 10) != this.get('width') * 3) {
          $canvas.attr('width', this.get('width') * 3);
        }
        if(parseInt($canvas.attr('height'), 10) != this.get('height') * 3) {
          $canvas.attr('height', this.get('height') * 3);
        }
        $canvas.css({width: this.get('width'), height: this.get('height')});
        context = $canvas[0].getContext('2d');
        var width = $canvas[0].width;
        var height = $canvas[0].height;
        if(!redraw_button_id) {
          context.clearRect(0, 0, width, height);
        }
      }


      var _this = this;
      var stretchable = !_this.appState.get('edit_mode') && _this.appState.get('currentUser.preferences.stretch_buttons') && _this.appState.get('currentUser.preferences.stretch_buttons') != 'none'; // not edit mode and user-enabled
      var buttons = ob;

      var img_checker = function(url, callback) {
        if(cached_images[url]) {
          callback(cached_images[url]);
        } else {
          var img = new Image();
          img.draw_id = draw_id;
          img.src = url;
          img.onload = function() {
            cached_images[url] = img;
            if(_this.get('last_draw_id') == img.draw_id) {
              callback(img);
            }
          };
        }
      };
      var directions = function(ob, i, j) {
        var res = {};
        res.up = ob[i - 1] && ob[i - 1][j] && ob[i - 1][j].get('empty_or_hidden');
        res.upleft = ob[i - 1] && ob[i - 1][j - 1] && ob[i - 1][j - 1].get('empty_or_hidden');
        res.left = ob[i][j - 1] && ob[i][j - 1].get('empty_or_hidden');
        res.right = ob[i][j + 1] && ob[i][j + 1].get('empty_or_hidden');
        res.upright = ob[i - 1] && ob[i - 1][j + 1] && ob[i - 1][j + 1].get('empty_or_hidden');
        res.down = ob[i + 1] && ob[i + 1][j] && ob[i + 1][j].get('empty_or_hidden');
        res.downleft = ob[i + 1] && ob[i + 1][j - 1] && ob[i + 1][j - 1].get('empty_or_hidden');
        res.downright = ob[i + 1] && ob[i + 1][j + 1] && ob[i + 1][j + 1].get('empty_or_hidden');
        return res;
      };

      LingoLinq.log.track('computing dimensions');
      ob.forEach(function(row, i) {
        row.forEach(function(button, j) {
          var button_height = starting_height - (extra_pad * 2);
          if(button_height > 30) {
  //          button_height = button_height;
          }
          var button_width = starting_width - (extra_pad * 2);
          if(button_width > 30) {
  //          button_width = button_width;
          }
          var top = extra_pad + (i * starting_height);
          var left = extra_pad + (j * starting_width) - 2;

          if(stretchable) {
            var can_go = directions(ob, i, j);
            var went_up = false;
            var went_left = false;
            if(can_go.up) {
              if(stretchable == 'prefer_tall' || (can_go.upleft && can_go.upright)) {
                top = top - (extra_pad + (button_height / 2));
                button_height = button_height + extra_pad + (button_height / 2);
                went_up = true;
                var upper_can_go = directions(ob, i - 1, j);
                if(upper_can_go.up !== false && stretchable == 'prefer_tall' && !can_go.upright && !can_go.upleft) {
                  top = top - (extra_pad + (button_height / 2)) + (starting_height / 4);
                  button_height = button_height + extra_pad + (button_height / 2) - (starting_height / 4);
                }
              }
            }
            if(can_go.down) {
              if(stretchable == 'prefer_tall' || (can_go.downleft && can_go.downright)) {
                button_height = button_height + extra_pad + (button_height / 2);
                if(went_up) {
                  button_height = button_height - (starting_height / 4);
                }
                var lower_can_go = directions(ob, i + 1, j);
                if(lower_can_go.down !== false && stretchable == 'prefer_tall' && !can_go.downright && !can_go.downleft) {
                  button_height = button_height + extra_pad + (button_height / 2) - (starting_height / 4);
                }
              }
            }
            if(can_go.left) {
              if(stretchable == 'prefer_wide' || (can_go.upleft && can_go.downleft)) {
                left = left - (extra_pad + (button_width / 2));
                button_width = button_width + extra_pad + (button_width / 2);
                went_left = true;
                var lefter_can_go = directions(ob, i, j - 1);
                if(lefter_can_go.left !== false && stretchable == 'prefer_wide' && !can_go.upleft && !can_go.downleft) {
                  left = left - (extra_pad + (button_width / 2)) + (starting_width / 4);
                  button_width = button_width + extra_pad + (button_width / 2) - (starting_width / 4);
                }
              }
            }
            if(can_go.right) {
              if(stretchable == 'prefer_wide' || (can_go.upright && can_go.downright)) {
                button_width = button_width + extra_pad + (button_width / 2);
                if(went_left) {
                  button_width = button_width - (starting_width / 4);
                }
                var righter_can_go = directions(ob, i, j + 1);
                if(righter_can_go.right !== false && stretchable == 'prefer_wide' && !can_go.upright && !can_go.downright) {
                  button_width = button_width + extra_pad + (button_width / 2) - (starting_width / 4);
                }
              }
            }
          }
          var image_height = (button_height - currentLabelHeight - LingoLinq.boxPad - (inner_pad * 2) + 8) * 0.9;
          var image_width = (button_width - LingoLinq.boxPad - (inner_pad * 2) + 8) * 0.9;

          var top_margin = currentLabelHeight + LingoLinq.labelHeight - 8;
          if(_this.get('model.text_size') == 'really_small_text') {
            if(currentLabelHeight > 0) {
              image_height = image_height + currentLabelHeight - LingoLinq.labelHeight + 25;
              top_margin = 0;
            }
          } else if(_this.get('model.text_size') == 'small_text') {
            if(currentLabelHeight > 0) {
              image_height = image_height + currentLabelHeight - LingoLinq.labelHeight + 10;
              top_margin = top_margin - 10;
            }
          }
          if(button_height < 50) {
            image_height = image_height + (inner_pad * 2);
          }
          if(button_width < 50) {
            image_width = image_width + (inner_pad * 2) + (extra_pad * 2);
          }
          if(currentLabelHeight === 0 || _this.get('text_position') != 'text_position_top') {
            top_margin = 0;
          }
          button.set('positioning', {
            top: top,
            left: left, // - inner_pad - inner_pad,
            width: Math.floor(button_width), 
            // decimal widths cause layout quirks in safari, 
            // i.e. the folder corner can't line up against the edge, 
            // you get a thin line between the corner and border
            height: Math.floor(button_height),
            image_height: image_height,
            image_width: image_width,
            font_family: style.font_family,
            image_square: Math.max(Math.min(image_height, image_width), 0),
            image_top_margin: top_margin,
            border: inner_pad
          });
          button.get('fast_html');

          if(context) {
            if(!button.get('empty_or_hidden') && (!redraw_button_id || redraw_button_id == button.id)) {
              var image_left = (button_width - image_height) / 2 - inner_pad;
              var image_top = inner_pad + 2;
              var text_top = image_height + image_top + 3;

              var w = (button_width - double_pad) * 3 + 3.5; // FIX: added 3.5 here
              var h = (button_height - double_pad) * 3 + 2; // FIX: added 2 here
              var x = left * 3 - 1.5; // FIX: minused 1.5 here
              var y = top * 3 + 8; // FIX: added 8 here to make it work
              var r = radius * 3 ;

              if(redraw_button_id) {
                context.clearRect(x - 9, y - 9, w + 18, h + 18);
              }

              context.beginPath();
              context.strokeStyle = button.get('border_color') || '#ccc';
              context.fillStyle = button.get('background_color') || '#fff';
              context.lineWidth = 3;
              var extra = 0;
              if(button.get('touched')) {
                context.fillStyle = button.get('dark_background_color');
                context.strokeStyle = button.get('dark_border_color');
                context.lineWidth = 9;
                extra = 3;
              } else if(button.get('hover')) {
                console.log(button.get('dark_background_color'));
                context.fillStyle = button.get('dark_background_color');
                context.strokeStyle = button.get('dark_border_color');
                context.lineWidth = 6;
                extra = 3;
              }

              context.moveTo(x + r - extra, y - extra);
              context.lineTo(x + w - r + extra, y - extra);
              context.quadraticCurveTo(x + w + extra, y - extra, x + w + extra, y + r - extra);
              context.lineTo(x + w + extra, y + h - r + extra);
              context.quadraticCurveTo(x + w + extra, y + h + extra, x + w - r + extra, y + h + extra);
              context.lineTo(x + r - extra, y + h + extra);
              context.quadraticCurveTo(x - extra, y + h + extra, x - extra, y + h - r + extra);
              context.lineTo(x - extra, y + r - extra);
              context.quadraticCurveTo(x - extra, y - extra, x + r - extra, y - extra);
              context.closePath();

      //           context.rect(left * 3, top * 3, width * 3, height * 3);
              if(foundy == j) {
    //            context.fillStyle = 'rgb(255, 255, 170)';
              }
              context.fill();
              context.stroke();
              context.lineWidth = 3;

              context.save();
              context.textAlign = 'center';
              context.textBaseline = 'top';
              context.font = "36px serif";
              context.rect(left * 3, (top + text_top) * 3, button_width * 3, 60);
              context.clip();

              context.fillStyle = button.get('text_color') || '#000';
              context.fillText(button.get('label'), (left + (button_width / 2) - inner_pad) * 3, (top + text_top) * 3 - 8); //FIX: minused 8

              context.restore();

              context.beginPath();
              context.rect((left + image_left) * 3, (top + image_top) * 3, image_height * 3, image_height * 3);
              context.fillStyle = '#fff';
              context.closePath();
              context.fill();

              var draw_action = function() {
                if(button.get('action_image') && !button.get('talkAction')) {
                  img_checker(button.get('action_image'), function(img) {
                    context.drawImage(img, x + w - 60 - 6, y, 60, 60);
                  });
                }
              };
              draw_action();

              var url = button.get('image.best_url');
              img_checker(url, function(img) {
                // TODO: proportionally-fit centered in square area
                context.drawImage(img, (left + image_left) * 3 - 1, (top + image_top) * 3 + 3, image_height * 3 + 1.5, image_height * 3); // FIX: added 2 here
                draw_action();
              });
            }
          }
        });
      });
      this.appState.set('board_virtual_dom.ordered_buttons', ob);
      this.appState.align_button_list();
      LingoLinq.log.track('done computing dimensions');
    }
  ),
  long_description: computed('model.description', 'model.name', function() {
    var desc = "";
    if(this.get('model.name') && this.get('model.name') != 'Unnamed Board') {
      desc = this.get('model.name');
      if(this.get('model.copy_version')) {
        desc = desc + " (" + this.get('model.copy_version') + ")";
      }
      if(this.get('model.description')) {
        desc = desc + " - ";
      }
    }
    if(this.get('model.description')) {
      desc = desc + this.get('model.description');
    }
    return desc;
  }),
  cc_license: computed('model.license.type', function() {
    return (this.get('model.license.type') || "").match(/^CC\s/);
  }),
  pd_license: computed('model.license.type', function() {
    return this.get('model.license.type') == 'public domain';
  }),
  starImage: computed('model.starred', function() {
    var prefix = capabilities.browserless ? "" : "/";
    return prefix + (this.get('model.starred') ? 'images/star.png' : 'images/star_gray.png');
  }),
  starAlt: computed('model.starred', function() {
    return this.get('model.starred') ? i18n.t('already_starred', "Already liked") : i18n.t('star_this_board', "Like this board");
  }),
  current_level: computed(
    'model.default_level',
    'stashes.board_level',
    'preview_level',
    function() {
      return this.get('preview_level') || this.stashes.get('board_level') || this.get('model.default_level') || 10;
    }
  ),
  button_levels: computed('ordered_buttons.@each.level_modifications', 'levels_change', function() {
    var levels = [];
    (this.get('ordered_buttons') || []).forEach(function(row) {
      (row || []).forEach(function(button) {
        var mods = button.get('level_modifications') || {};
        for(var idx in mods) {
          var lvl = parseInt(idx, 10);
          if(lvl > 0 && levels.indexOf(lvl) == -1) {
            levels.push(lvl);
          }
        }
      });
    });
    this.clear_levels_change();
    return [...new Set(levels)].sort(function(a, b) { return a - b; });
  }),
  clear_levels_change() {
    this.set('levels_change', false);
  },
  preview_levels: computed('appState.edit_mode', 'preview_levels_mode', function() {
    return this.get('appState.edit_mode') && this.get('preview_levels_mode');
  }),
  noUndo: true,
  noRedo: true,
  paint_mode: false,
  paintColor: computed('paint_mode', function() {
    var mode = this.get('paint_mode');
    if(mode) {
      if(mode.hidden === true) {
        return htmlSafe("<span class='glyphicon glyphicon-minus-sign'></span>");
      } else if(mode.hidden === false) {
        return htmlSafe("<span class='glyphicon glyphicon-ok-sign'></span>");
      } else if(mode.close_link === true) {
        return htmlSafe("<span class='glyphicon glyphicon-remove-sign'></span>");
      } else if(mode.close_link === false) {
        return htmlSafe("<span class='glyphicon glyphicon-plus-sign'></span>");
      } else if(mode.level) {
        return htmlSafe("<span class='glyphicon glyphicon-signal'></span>");
      } else {
        return htmlSafe("<span class='swatch' style='width: 14px; height: 14px; border-color: " + mode.border + "; background-color: " + mode.fill + ";'></span>");
      }
    } else {
      return '';
    }
  }),
  current_grid: computed('ordered_buttons', function() {
    var ob = this.get('ordered_buttons');
    if(!ob || !Array.isArray(ob) || !ob.length) {
      return { rows: 0, columns: 0 };
    }
    return {
      rows: ob.length,
      columns: (ob[0] && Array.isArray(ob[0]) && ob[0].length) || 0
    };
  }),
  extra_pad: computed(
    'appState.currentUser.preferences.device.button_spacing',
    'appState.window_inner_width',
    'current_grid.columns',
    'model.grid.columns',
    function() {
      // Board-alt grid gap. Reads from the canonical display-prefs map in
      // utils/display_prefs.js so the SAME user preference produces the SAME
      // visual gap on both board-alt and board-detail. `buttonSpacingScaledHalfPx`
      // returns half the canonical px (each button on board-alt has `extra_pad`
      // of empty space on every side — position math at ~line 700 — so adjacent
      // buttons add up to 2 * extra_pad of rendered gap), but caps it at
      // GAP_BUTTON_FRACTION of the button width so the gap scales DOWN when the
      // buttons are small (small screens or many columns) instead of leaving too
      // much space between them. column_width (full width / columns) is the same
      // button-size proxy skinny_sidebar uses; board-detail applies the identical
      // cap in CSS via `100% / --board-columns`.
      var spacing = this.appState.get('currentUser.preferences.device.button_spacing') || (window.user_preferences && window.user_preferences.device && window.user_preferences.device.button_spacing);
      var inner_width = this.appState.get('window_inner_width') || window.innerWidth;
      var columns = this.get('current_grid.columns') || this.get('model.grid.columns') || 1;
      return buttonSpacingScaledHalfPx(spacing, inner_width / columns);
    }
  ),
  inner_pad: computed(
    'appState.currentUser.preferences.device.button_border',
    'window_inner_width',
    function() {
      var spacing = this.appState.get('currentUser.preferences.device.button_border') || (window.user_preferences && window.user_preferences.device && window.user_preferences.device.button_border);
      if(spacing == "none") {
        return 0;
      } else if(this.appState.get('window_inner_width') < 600) {
        return 1;
      } else if(spacing == "medium" || this.appState.get('window_inner_width') < 750) {
        return 2;
      } else if(spacing == "large") {
        return 5;
      } else if(spacing == "huge") {
        return 10;
      } else {
        return 1;
      }
    }
  ),
  base_text_height: computed(
    'appState.currentUser.preferences.device.button_text',
    'appState.referenced_user.preferences.device.button_text',
    'appState.referenced_user.preferences.device.button_text_position',
    function() {
      var user = this.appState.get('speak_mode') ? this.appState.get('referenced_user') : this.appState.get('currentUser');
      var text = (user && user.get && user.get('preferences.device.button_text')) || (window.user_preferences && window.user_preferences.device && window.user_preferences.device.button_text);
      var position = (user && user.get && user.get('preferences.device.button_text_position')) || (window.user_preferences && window.user_preferences.device && window.user_preferences.device.button_text_position);
      if(text == "small") {
        return 14;
      } else if(text == "none" || position == "none") {
        return 0;
      } else if(text == "large") {
        return 22;
      } else if(text == "huge") {
        return 35;
      } else {
        return 18;
      }
    }
  ),
  text_style: computed(
    'appState.currentUser.preferences.device.button_text',
    'appState.currentUser.preferences.device.button_text_position',
    'appState.referenced_user.preferences.device.button_text',
    'appState.referenced_user.preferences.device.button_text_position',
    'appState.speak_mode',
    function() {
      var user = this.appState.get('speak_mode') ? this.appState.get('referenced_user') : this.appState.get('currentUser');
      var size = (user && user.get && user.get('preferences.device.button_text')) || (window.user_preferences && window.user_preferences.device && window.user_preferences.device.button_text);
      var position = (user && user.get && user.get('preferences.device.button_text_position')) || (window.user_preferences && window.user_preferences.device && window.user_preferences.device.button_text_position);
      if(position == 'none') {
        size = 'none';
      }
      if(size != 'none') {
        if(this.appState.get('window_inner_width') < 600) {
          size = 'small';
        } else if(this.appState.get('window_inner_width') < 750 && size != 'small') {
          size = 'medium';
        }
      }
      return "text_" + size;
    }
  ),
  text_position: computed(
    'model.text_only',
    'appState.currentUser.preferences.device.button_text_position',
    'appState.referenced_user.preferences.device.button_text_position',
    'appState.speak_mode',
    function() {
      if(this.get('model.text_only')) {
        return 'text_position_text_only';
      }
      var user = this.appState.get('speak_mode') ? this.appState.get('referenced_user') : this.appState.get('currentUser');
      var position = (user && user.get && user.get('preferences.device.button_text_position')) || (window.user_preferences && window.user_preferences.device && window.user_preferences.device.button_text_position);
      return "text_position_" + (position || 'top');
    }
  ),
  border_style: computed('appState.currentUser.preferences.device.button_border', function() {
    var spacing = this.appState.get('currentUser.preferences.device.button_border') || (window.user_preferences && window.user_preferences.device && window.user_preferences.device.button_border);
    return "border_" + spacing;
  }),
  button_style: computed('appState.currentUser.preferences.device.button_style', function() {
    return this.appState.get('currentUser.preferences.device.button_style');
  }),
  editModeNormalText: computed('appState.edit_mode', 'model.text_size', function() {
    return this.appState.get('edit_mode') && this.get('model.text_size') != 'really_small_text';
  }),
  nothing_visible: computed('model.nothing_visible', function() {
    return this.get('model.nothing_visible');
  }),
  nothing_visible_not_edit: computed('nothing_visible', 'appState.edit_mode', function() {
    return this.get('nothing_visible') && !this.appState.get('edit_mode');
  }),
  display_class: computed(
    'stashes.all_buttons_enabled',
    'stashes.current_mode',
    'paint_mode', 'board_saving',
    'appState.edit_mode',
    'border_style',
    'text_style',
    'model.finding_target',
    'model.hide_empty',
    'appState.currentUser.preferences.hidden_buttons',
    'appState.currentUser.hide_symbols',
    'appState.referenced_user.hide_symbols',
    'appState.speak_mode',
    'appState.currentUser.preferences.folder_icons',
    'appState.currentUser.preferences.stretch_buttons',
    'appState.eval_mode',
    'eval_intro_active',
    'high_contrast_class',
    'symbol_background_class',
    function() {
      var res = "board advanced_selection "; if(this.get('board_saving')) { res = res + "md-board-detail-grid--hidden "; } // as Modern while saving: hides the grid and takes its keyboard-reachable buttons out of the tab order (start_basic_save)
      if(this.appState.get('edit_mode')) {
        res = res + "edit ";
      }
      if(!this.appState.get('currentUser.preferences.folder_icons')) {
        res = res + "colored_icons ";
      }
      if(this.get('high_contrast_class')) {
        res = res + this.get('high_contrast_class') + " ";
      }
      if(this.get('model.finding_target')) {
        res = res + "finding_target ";
      }
      if(this.get('stashes.current_mode')) {
        res = res + this.get('stashes.current_mode')  + " ";
      }
      var stretchable = !this.appState.get('edit_mode') && this.appState.get('currentUser.preferences.stretch_buttons') && this.appState.get('currentUser.preferences.stretch_buttons') != 'none'; // not edit mode and user-enabled
      if(!this.appState.get('eval_mode')) {
        if(this.get('stashes.all_buttons_enabled')) {
          res = res + 'show_all_buttons ';
        } else if(!stretchable && this.appState.get('currentUser.preferences.hidden_buttons') == 'hint' && !this.get('model.hide_empty')) {
          res = res + 'hint_hidden_buttons ';
        } else if(!stretchable && this.appState.get('currentUser.preferences.hidden_buttons') == 'grid' && !this.get('model.hide_empty')) {
          res = res + 'grid_hidden_buttons ';
        } else if(!stretchable && this.appState.get('currentUser.preferences.hidden_buttons') == 'hide' && !this.get('model.hide_empty')) {
          res = res + 'hide_hidden_buttons ';
        }
      }
      var displayUser = this.appState.get('speak_mode') ? this.appState.get('referenced_user') : this.appState.get('currentUser');
      if((displayUser && displayUser.get && displayUser.get('hide_symbols'))) {
        res = res + 'show_labels ';
      }
      if(this.get('paint_mode')) {
        res = res + "paint ";
      }
      if(this.get('border_style')) {
        res = res + this.get('border_style') + " ";
      }
      if(this.get('text_style')) {
        res = res + this.get('text_style') + " ";
      }
      if(this.get('text_position')) {
        res = res + this.get('text_position') + " ";
      }
      if(this.get('symbol_background_class')) {
        res = res + this.get('symbol_background_class') + " ";
      }
      if(this.get('button_style')) {
        var style = Button.style(this.get('button_style'));
        if(style.upper) {
          res = res + "upper ";
        } else if(style.lower) {
          res = res + "lower ";
        }
        if(style.font_class) {
          res = res + style.font_class + " ";
        }
      }
      if(this.appState.get('eval_mode')) {
        res = res + 'eval_mode ';
      }
      if(this.appState.get('eval_mode') && this.get('eval_intro_active')) {
        res = res + 'eval_intro ';
      }
      return res;
    }
  ),
  /* Bespoke modern eval intro screen: active when in eval mode and the
     current step is an intro (the board-grid render is replaced by the
     <eval-intro> component — see templates/board/index.hbs). Keyed on the
     board key so it recomputes as the eval flow jumps between boards. */
  eval_intro_active: computed('appState.eval_mode', 'appState.currentBoardState.key', function() {
    if(!this.appState.get('eval_mode')) { return false; }
    var ev = obf.eval;
    return !!(ev && ev.current_intro && ev.current_intro());
  }),
  eval_intro_text: computed('appState.eval_mode', 'appState.currentBoardState.key', function() {
    var ev = obf.eval;
    var intro = ev && ev.current_intro && ev.current_intro();
    return intro ? intro.text : '';
  }),
  /* Whether the header Skip control is available for this intro step
     (section intros can be skipped; the welcome intro can't). Mirrors the
     application controller's eval_intro_header_show_skip so the bespoke
     screen shows Skip exactly when the toolbar does. */
  eval_intro_show_skip: computed('appState.eval_mode', 'appState.currentBoardState.key', function() {
    if(!this.appState.get('eval_mode')) { return false; }
    var ev = obf.eval;
    if(!ev || !ev.intro_header_visibility) { return false; }
    return !!ev.intro_header_visibility().showSkip;
  }),
  /* The welcome intro ('intro') is the combined first screen — it shows the
     succinct checklist (no section nav) and starts the actual evaluation.
     Section intros (diff_target, symbols, …) are mid-evaluation and keep the
     lead text + Back/Skip/Next nav. */
  eval_intro_is_welcome: computed('appState.eval_mode', 'appState.currentBoardState.key', function() {
    var ev = obf.eval;
    var intro = ev && ev.current_intro && ev.current_intro();
    return !!(intro && intro.intro === 'intro');
  }),
  suggestion_class: computed(
    'button_style',
    'text_style',
    'appState.currentUser.preferences.word_suggestion_images',
    'appState.currentUser.preference.high_contrast',
    function() {
      var res = "advanced_selection ";
      if(this.get('text_style')) {
        res = res + this.get('text_style') + " ";
      }
      if(this.get('text_position')) {
        res = res + this.get('text_position') + " ";
      }
      if(this.get('button_style')) {
        var style = Button.style(this.get('button_style'));
        if(style.upper) {
          res = res + "upper ";
        } else if(style.lower) {
          res = res + "lower ";
        }
        if(style.font_class) {
          res = res + style.font_class + " ";
        }
      }
      if(this.get('appState.currentUser.preferences.high_contrast')) {
        res = res + "high_contrast ";
      }

      if(this.get('appState.currentUser.preferences.word_suggestion_images')) {
        res = res + "with_images ";
      }
      return res;
    }
  ),
  update_button_symbol_class: observer(
    'model.text_only',
    'appState.currentUser.hide_symbols',
    'appState.currentUser.preferences.device.button_text_position',
    'appState.referenced_user.hide_symbols',
    'appState.referenced_user.preferences.device.button_text_position',
    'appState.speak_mode',
    function() {
      var res = "button-label-holder ";
      var displayUser = this.appState.get('speak_mode') ? this.appState.get('referenced_user') : this.appState.get('currentUser');
      if((displayUser && displayUser.get && displayUser.get('hide_symbols')) || this.get('model.text_only')) {
        res = res + "no_image ";
      }
      var devicePrefs = displayUser && displayUser.get && displayUser.get('preferences.device');
      var position = (devicePrefs && devicePrefs.button_text_position) || (window.user_preferences && window.user_preferences.device && window.user_preferences.device.button_text_position);
      if(position == 'top' && !this.get('model.text_only')) {
        res = res + "top ";
      }
      this.appState.set('button_symbol_class', res);
      this.set('button_symbol_class', res);
      this.set('text_only_button_symbol_class', (res + " no_image").replace(/top/, ''));
      this.appState.set('text_only_button_symbol_class', this.get('text_only_button_symbol_class'));
      return res;
    }
  ),
  reload_on_connect: observer('persistence.online', function() {
    runReloadOnConnect(this, this.persistence);
  }),

  _extractButtonId: function(id, event) {
    if (id && typeof id === 'object' && id.target) {
      event = id;
      id = $(id.target).closest('.button').attr('data-id') || $(id.target).attr('id');
    }
    return { id: id, event: event };
  },

  boardMenuOpen: false,
  init() {
    this._super(...arguments);
    var self = this;
    /* For <ButtonListener>, whose `buttonEvent` is called as
       `buttonEvent('speakMenuSelect'|'buttonSelect', button_id, event)` — the event is a
       real THIRD PARAMETER, not trailing noise, and `button_event` forwards it on to the
       action (`this.send(action, a, b)` below). `ctrlAction` inspects the last argument and
       pops anything event-shaped, which is right for `{{on "click"}}` and wrong here: it
       left `b` undefined, so controllers/application.js's swipe handling
       (`options.event.swipe_direction`, :1916) never saw a direction and swipe inflections
       could not fire from this board view. */
    this.eventAction = buildEventAction(self);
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
    this.ctrlActionNoBubble = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function(event) {
        if (event && event.stopPropagation) { event.stopPropagation(); }
        if (event && event.preventDefault) { event.preventDefault(); }
        self.send.apply(self, [actionName].concat(bound));
      };
    };
  },


  actions: {
    error_go_home: function() {
      this.get('appState').jump_to_root_board({index_as_fallback: true});
    },
    error_go_back: function() {
      this.get('appState').back_one_board();
    },
    error_exit_speak_mode: function() {
      var appState = this.get('appState');
      var ready = appState.open_speak_mode_exit_pin('none');
      ready.then(function(res) {
        if(!res || !res.correct_pin) { return; }
        appState.toggle_speak_mode('off');
      }, function() { });
    },
    // Persist the user's preferred board UI shell. 'classic' = this
    // board-alt grid, 'modern' = board-detail. Saves only — navigation
    // is the separate go_to_modern_edit action so flipping the
    // preference doesn't yank the user away mid-edit. Same dirty-bit
    // trick board-detail uses: poke preferences.device.updated so
    // Ember Data ships the full raw preferences blob.
    set_board_view_style: function(style) {
      if(style !== 'modern' && style !== 'classic') { return; }
      /* The record whose view is ON SCREEN, not the session account. While a supervisor
         models for a communicator those differ, and writing `currentUser` there would
         store the change against the supervisor while the page kept rendering the
         communicator's shell -- the control would look dead. See
         app-state#effective_view_user. */
      var user = this.get('appState.effective_view_user');
      if(!user) { return; }
      /* Ask first when the view being changed belongs to someone else. */
      var _this = this;
      confirm_view_style_change(this.get('appState'), style).then(function(ok) {
        if(!ok) { return; }
        user.set('preferences.board_view_style', style);
        _this.notifyPropertyChange('board_view_style');
        if(user.save) {
          user.set('preferences.device.updated', true);
          user.save();
        }
      });
    },

    // "Take me to the Modern View (in edit mode)". board-detail HAS a
    // dedicated /edit subroute, so we transition straight into it.
    go_to_modern_edit: function() {
      var board = this.get('model');
      var key = board && board.get && board.get('key');
      var key_parts = key ? key.split('/') : [];
      // board-detail fetches /api/v1/boards/<user_name>/<boardname>, so
      // user_name MUST be the board's OWNER (key prefix), not the
      // session/communicator user — otherwise a board owned by another
      // user (seeded/shared boards) 404s. Mirrors style-switcher.js.
      var user_name = (key_parts.length > 1 ? key_parts[0] : null) ||
        this.get('appState.sessionUser.user_name') || this.get('appState.currentUser.user_name');
      var boardname = key_parts.length > 1 ? key_parts.slice(1).join('/') : null;
      if(!user_name || !boardname) { return; }
      this.get('router').transitionTo('user.board-detail.edit', user_name, boardname);
    },

    // Normal-mode "Card View" button: persist the user's preference
    // to 'modern' (so future logins land in the modern view) AND then
    // take them straight to the modern (board-detail) view.
    go_to_modern: function() {
      /* Guarded like every other view write: if this board's view belongs to a communicator,
         ask before changing their stored default, and on a cancel do not navigate either. */
      var _gm = this;
      confirm_view_style_change(this.get('appState'), 'modern').then(function(ok) {
        if(ok) { _gm.send('_go_to_modern_confirmed'); }
      });
    },

    _go_to_modern_confirmed: function() {
      /* The record whose view is ON SCREEN, not the session account. While a supervisor
         models for a communicator those differ, and writing `currentUser` there would
         store the change against the supervisor while the page kept rendering the
         communicator's shell -- the control would look dead. See
         app-state#effective_view_user. */
      var user = this.get('appState.effective_view_user');
      if(user) {
        user.set('preferences.board_view_style', 'modern');
        this.notifyPropertyChange('board_view_style');
        if(user.save) {
          user.set('preferences.device.updated', true);
          user.save();
        }
      }
      var board = this.get('model');
      var key = board && board.get && board.get('key');
      var key_parts = key ? key.split('/') : [];
      // board-detail fetches /api/v1/boards/<user_name>/<boardname>, so
      // user_name MUST be the board's OWNER (key prefix), not the
      // session/communicator user — otherwise a board owned by another
      // user (seeded/shared boards) 404s. Mirrors style-switcher.js.
      var user_name = (key_parts.length > 1 ? key_parts[0] : null) ||
        this.get('appState.sessionUser.user_name') || this.get('appState.currentUser.user_name');
      var boardname = key_parts.length > 1 ? key_parts.slice(1).join('/') : null;
      if(!user_name || !boardname) { return; }
      // Anti-flash: board-detail's route model hook does an async /tree
      // fetch on cache-miss, and Ember keeps THIS classic route rendered
      // until it resolves — that's the visible flash of stale content.
      // We mask the flash with the shared view-switch overlay (see
      // utils/view_switch_overlay.js for full DOM + lifecycle notes).
      //
      // Theme detection: the destination (board-detail) defaults to
      // `dark_mode: true` (see controllers/user/board-detail.js:319), so
      // most users land on the dark variant unless they've explicitly
      // toggled to light. Assume dark and only flip to light when
      // appState gives us an EXPLICIT non-dark theme signal.
      var routerSvc = this.get('router');
      var appStateService = this.get('appState');
      var isDark = true;
      if (appStateService && typeof appStateService.get === 'function') {
        var themeMode = appStateService.get('themeMode');
        if (themeMode === 'light' || themeMode === 'midDay' || themeMode === 'default') {
          isDark = false;
        }
      }
      paint_view_switch_overlay({
        routerSvc: routerSvc,
        isDark: isDark,
        // Classic → Modern: keep the accent at its default (heavy)
        // weight. The Modern → Classic direction in
        // controllers/user/board-detail.js#go_to_classic sets
        // accentLight:true to render the parenthetical lighter.
        accentLight: false,
        transition: function() {
          return routerSvc.transitionTo('user.board-detail', user_name, boardname);
        }
      });
    },

    toggleBoardMenu: function() {
      this.toggleProperty('boardMenuOpen');
      if(this.get('boardMenuOpen')) {
        var _this = this;
        var handler = function(e) {
          if(!e.target.closest('.la-board-mobile-menu') && !e.target.closest('.la-board-hamburger')) {
            _this.set('boardMenuOpen', false);
            document.removeEventListener('click', handler, true);
          }
        };
        setTimeout(function() {
          document.addEventListener('click', handler, true);
        }, 10);
      }
    },
    boardDetails: function() {
      this.set('boardMenuOpen', false);
      modal.open('board-details', {board: this.get('model')});
    },
    buttonSelect: function(id, event) {
      var _this = this;
      var controller = this;
      var board = this.get('model');
      var extracted = this._extractButtonId(id, event);
      id = extracted.id;
      event = extracted.event;
      if(!id) { return; }
      if(_this.appState.get('edit_mode')) {
        if(editManager.finding_target()) {
          editManager.apply_to_target(id);
        } else {
          if(typeof(event) != 'string') {
            event = null;
          }
          var button = editManager.find_button(id);
          button.state = event || 'general';
          modal.open('button-settings', {button: button, board: board});
        }
      } else {
        var button = editManager.find_button(id); //(board.get('buttons') || []).find(function(b) { return b.id == id; });
        if(!button) { return; }
        var app = _this.appState.controller;
        app.activateButton(button, {board: board, event: event});
      }
    },
    buttonPaint: function(id) {
      id = this._extractButtonId(id).id;
      if(id) { editManager.paint_button(id); }
    },
    complete_word: function(word) {
      try {
        var _this = this;
        if(word && word.word && typeof word_suggestions.record_selection === 'function') {
          var button_list = _this.appState.get('button_list') || [];
          var last_button = button_list[button_list.length - 1];
          if(last_button && last_button.in_progress) {
            last_button = button_list[button_list.length - 2];
          }
          var prefix = ((last_button && (last_button.vocalization || last_button.label)) || '').toLowerCase();
          word_suggestions.record_selection(word.word, null, prefix, _this.word_prediction_locale());
        }
        var text = word.word;
        var button = editManager.fake_button();
        button.set('label', text);
        button.set('vocalization', ":complete");
        var list = _this.appState.get('button_list') || [];
        if(!emberGet(list[0] || {}, 'in_progress')) {
          button.set('vocalization', ":predict");
        }
        button.set('completion', text);
        if(word.original_image) {
          button.set('image', LingoLinq.store.createRecord('image'));
          button.set('image.url', word.original_image);
        }
        button.set('empty', false);

        var controller = this;
        var board = this.get('model');
        var app = _this.appState.controller;
        app.activateButton(button, {board: board, trigger_source: 'completion'});
      } catch(e) { debugger }
    },
    symbolSelect: function(id) {
      var _this = this;
      id = this._extractButtonId(id).id;
      if(!_this.appState.get('edit_mode') || !id) { return; }
      var button = editManager.find_button(id);
      if(!button) { return; }
      button.state = 'picture';
      modal.open('button-settings', {button: button, board: this.get('model')});
    },
    actionSelect: function(id) {
      var _this = this;
      id = this._extractButtonId(id).id;
      if(!_this.appState.get('edit_mode') || !id) { return; }
      var button = editManager.find_button(id);
      if(!button) { return; }
      button.state = 'action';
      modal.open('button-settings', {button: button, board: this.get('model')});
    },
    rearrangeButtons: function(dragId, dropId) {
      editManager.switch_buttons(dragId, dropId);
    },
    clear_button: function(id) {
      id = this._extractButtonId(id).id;
      if(id) { editManager.clear_button(id); }
    },
    stash_button: function(id) {
      id = this._extractButtonId(id).id;
      editManager.stash_button(id || editManager.stashed_button_id);
      modal.success(i18n.t('button_stashed', "Button stashed!"));
      var $stash_hover = $("#stash_hover");
      $stash_hover.removeClass('on_button').data('button_id', null);
    },
    word_data: function(id) {
      var _this = this;
      var button = editManager.find_button(id || editManager.stashed_button_id);
      if(button && (button.label || button.vocalization)) {
        modal.open('word-data', {word: (button.label || button.vocalization), button: button, usage_stats: null, user: _this.appState.get('currentUser')});
      }
      var $stash_hover = $("#stash_hover");
      $stash_hover.removeClass('on_button').data('button_id', null);
    },
    toggleEditMode: function(decision) {
      var _this = this;
      _this.appState.check_for_needing_purchase().then(function() {
        _this.appState.toggle_edit_mode(decision);
      }, function() { });
    },
    compute_height: function(force) {
      // ButtonListener asks for a height once the Basic board is in the page (and on resize), so the
      // header is rendered by now: start measuring the toolbar's wrap (#1480).
      this._watch_basic_toolbar();
      this.computeHeight(force);
    },
    redraw: function(id) {
      this.redraw(this, 'redraw_button', id);
    },
    button_event: function(action, a, b) {
      this.send(action, a, b);
    }
  },
  /* Whether the Modern (board-detail) view is on screen. This controller stays alive there:
     routes/user/board-detail.js calls controllerFor('board.index') and mirrors the board onto it,
     and `updateSuggestions` above watches the shared button list, so without this check every tap
     in the Modern view also ran a classic prediction lookup for a bar that view does not render.
     "Is board-detail active", NOT "is board.index active": this controller also serves
     user.board-alt.index, and an unknown route must keep prediction on. Read the way
     services/app-state.js resolve_board_from_controller reads the route.
     Below `actions` so the .eslint-todo rows above keep their lines. */
  modern_view_active: function() {
    var route_name = this.appState.get('router.currentRouteName') || this.appState.get('current_route') || '';
    return String(route_name).indexOf('board-detail') !== -1;
  },
  willDestroy() {
    this._super(...arguments);
    this.reset_header_measurement();
  },
  /* #1480: outside Speak Mode the Basic board's toolbar (#normal_mode, a wrapping flex row) wraps to
     more rows in a narrower window. The board's one-row offset is fixed (the
     `#within_ember.board-alt-view #content` padding in app.scss, and header_base in computeHeight),
     and both add `--speak-bar-extra` / `extra_header_height`, which only Speak Mode published. So the
     same #inner_header observer now publishes the toolbar's wrap there, which moves the board, its
     height and the sidebar (whose margin adds the same variable) down together.
     Below `actions` so the .eslint-todo rows above keep their lines. */
  _watch_basic_toolbar() {
    if (this.appState.get('speak_mode') || this.appState.get('current_route') !== 'user.board-alt.index') { return; }
    this._setupSpeakBarObserver();
  },
  _on_header_resize() {
    if (this.appState.get('speak_mode')) {
      this._updateFromSpeakBarResize();
    } else {
      this._updateFromToolbarWrap();
    }
  },
  // The toolbar's height past one row of its buttons: 0 when they fit on one row, the added rows and
  // their gaps when they wrap. Measured, so it follows the real toolbar whatever the width or button size.
  _updateFromToolbarWrap() {
    if (this.isDestroyed || this.isDestroying) { return; }
    if (this.appState.get('current_route') !== 'user.board-alt.index') { return; }
    var toolbar = document.getElementById('normal_mode');
    var extra = 0;
    if (toolbar) {
      var row = 0;
      for (var i = 0; i < toolbar.children.length; i++) {
        row = Math.max(row, toolbar.children[i].getBoundingClientRect().height);
      }
      extra = Math.max(0, Math.round(toolbar.getBoundingClientRect().height - row));
    }
    if ((this.appState.get('extra_header_height') || 0) === extra) { return; }
    this.appState.set('extra_header_height', extra);
    document.documentElement.style.setProperty('--speak-bar-extra', extra + 'px');
    this.computeHeight();
  }
});

/* After a Basic save, the in-memory board cache still holds the copy from before it. Both pages read that cache first on
   the next open and push its copy into the store (routes/user/board-alt.js:43-46, routes/user/board-detail.js:145-146),
   so the saved board would be replaced by the old one for up to 5 minutes. Drop the saved board, and each folder the
   server changed in the same save (cascade_invalidations, as the Modern save does at controllers/user/board-detail.js:
   6312-6319); the next open fetches them. Placed last so the lint baseline rows above keep their lines. */
function _drop_cached_copies(saved) {
  boardDetailCache.invalidate_board(saved);
  (saved.get('cascade_invalidations') || []).forEach(function(entry) { boardDetailCache.invalidate_board(entry); });
}
import boardDetailCache from '../../utils/board_detail_cache';
import { clear_if_server_answered } from '../../utils/old_copy_gate';

/* A Basic-page Save, from the press until the server answers (saveButtonChanges above). The person stays in edit mode
   behind the saving overlay (templates/board/index.hbs). board_saving is set before _save_button_changes runs
   editManager.process_for_saving, so a second Save cannot serialize again, and it is cleared on every way out: a throw,
   the copy-on-save branch, and finish_basic_save. Defined at the end of the file so the line numbers above, which
   .eslint-todo anchors, do not move. */
function start_basic_save(controller) {
  controller.set('board_saving', true);
  try {
    controller._save_button_changes();
  } catch(e) {
    controller.set('board_saving', false);
    throw e;
  }
}

/* The server answered. Leave edit mode only once it has the board, as Modern does (controllers/user/board-detail.js
   finish()). toggle_mode is a toggle (services/app-state.js toggle_mode), so only while still in edit mode. On a refusal
   the person stays in edit mode with the edit on screen and can Save again or Cancel; routes/user/board-alt/index.js
   willTransition keeps them on the board meanwhile. */
function finish_basic_save(controller, saved) {
  controller.set('board_saving', false);
  if(saved && controller.appState.get('edit_mode')) {
    controller.appState.toggle_mode('edit');
  }
}
