import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { alias } from '@ember/object/computed';
import { A } from '@ember/array';
import { later as runLater } from '@ember/runloop';
import i18n from '../../utils/i18n';
import app_state from '../../utils/app_state';
import utterance from '../../utils/utterance';
import capabilities from '../../utils/capabilities';
import buttonTracker from '../../utils/raw_events';
import modal from '../../utils/modal';
import speecher from '../../utils/speecher';
import persistence from '../../utils/persistence';
import Button from '../../utils/button';
import { set as emberSet } from '@ember/object';
import LingoLinq from '../../app';
import { observer } from '@ember/object';
import { computed } from '@ember/object';
import { htmlSafe } from '@ember/template';
import editManager from '../../utils/edit_manager';
import { art50DisclosureUrl, needsAiConsent } from '../../utils/article50_gate';

var sidebarActionCodeTemplates = {
  ':timer': ':timer(30s)',
  ':say': ':say(Hello)',
  ':volume': ':volume(up)',
  ':inflection': ':inflection(noun)',
  ':app': ':app(com.example.app)'
};

function buildSidebarActionPickerOptions() {
  if(!LingoLinq.special_actions) { Button.load_actions(); }
  var options = [{name: i18n.t('sidebar_action_picker_prompt', "Choose an action..."), id: '', disabled: true}];
  var simple = [];
  var parameterized = [];
  var seen = {};
  (LingoLinq.special_actions || []).forEach(function(act) {
    if(act.completion || act.modifier || act.inline) { return; }
    var template = sidebarActionCodeTemplates[act.action];
    var code = template || (!act.match && act.action);
    if(!code || seen[code]) { return; }
    seen[code] = true;
    var label = act.description || code;
    var item = {id: code, name: code + ' — ' + label};
    if(template || act.match) {
      parameterized.push(item);
    } else {
      simple.push(item);
    }
  });
  var byCode = function(a, b) {
    if(a.id < b.id) { return -1; }
    if(a.id > b.id) { return 1; }
    return 0;
  };
  simple.sort(byCode);
  parameterized.sort(byCode);
  if(simple.length > 0) {
    options.push({divider: true, label: i18n.t('sidebar_actions_simple', "Actions")});
    options = options.concat(simple);
  }
  if(parameterized.length > 0) {
    options.push({divider: true, label: i18n.t('sidebar_actions_parameterized', "Actions with settings (edit values before adding)")});
    options = options.concat(parameterized);
  }
  return options;
}

function sidebarBoardIdentity(board) {
  if(board?.alert) { return 'alert'; }
  if(board?.sidebar_button_id) { return 'button:' + board.sidebar_button_id; }
  if(board?.special) { return JSON.stringify([board.action, board.arg]); }
  return board && board.key;
}

function defaultActiveSidebarBoards(defaults) {
  defaults = defaults || (window.user_preferences && window.user_preferences.any_user && window.user_preferences.any_user.default_active_sidebar_boards) || [];
  if(defaults.length) { return defaults.slice(); }
  var inactive = {'lingolinq/senner-baud': true};
  return (window.user_preferences && window.user_preferences.any_user && window.user_preferences.any_user.default_sidebar_boards || []).filter(function(b) {
    return !inactive[b.key];
  });
}

function sidebarAutoAddKeys(defaults) {
  return (defaults || []).filter(function(board) {
    return board && board.key && board.key.split('/').pop() === 'crisis-vocabulary';
  }).map(function(board) {
    return board.key;
  });
}

function mergeMissingDefaultSidebarBoards(stored, defaults) {
  defaults = defaults || (window.user_preferences && window.user_preferences.any_user && window.user_preferences.any_user.default_sidebar_boards) || [];
  if(!stored || stored.length === 0) {
    return defaultActiveSidebarBoards(defaults);
  }
  var storedById = {};
  stored.forEach(function(b) {
    var id = sidebarBoardIdentity(b);
    if(id) { storedById[id] = b; }
  });
  var storedIds = Object.keys(storedById);
  var defaultIds = defaults.map(sidebarBoardIdentity);
  if(!storedIds.some(function(id) { return defaultIds.indexOf(id) !== -1; })) {
    return stored.slice();
  }
  var autoAddKeys = sidebarAutoAddKeys(defaults);
  var missingAutoAdd = autoAddKeys.filter(function(key) { return storedIds.indexOf(key) === -1; });
  if(missingAutoAdd.length === 0) {
    return stored.slice();
  }
  var result = [];
  defaults.forEach(function(defaultItem) {
    var id = sidebarBoardIdentity(defaultItem);
    var key = defaultItem.key;
    if(storedById[id]) {
      result.push(storedById[id]);
    } else if(key && missingAutoAdd.indexOf(key) !== -1) {
      result.push(defaultItem);
    }
  });
  stored.forEach(function(b) {
    var id = sidebarBoardIdentity(b);
    if(defaultIds.indexOf(id) === -1 && result.indexOf(b) === -1) {
      result.push(b);
    }
  });
  return result;
}

export default Controller.extend({
  appState: service('app-state'),
  session: service('session'),
  // Ember Data 5.x removed automatic `store` injection into controllers.
  store: service('store'),
  // Alias for template compatibility (template uses this.app_state)
  app_state: alias('appState'),
  router: service('router'),

  // EU AI Act Article 50(1) notice URL for the passive Preferences affordance
  // (03-UI-SPEC 7.3). A plain link, NOT the ai-disclosure modal: that modal is
  // uncloseable BLOCK mode and would trap a user who opened it just to re-read
  // the notice. Version and locale single-sourced from utils/article50_gate;
  // assigned in init() rather than at module load because the locale is not
  // resolved until initializers/attempt_lang has run.
  article_50_disclosure_url: null,

  init() {
    this._super(...arguments);
    this.set('article_50_disclosure_url', art50DisclosureUrl());
    var self = this;
    this.ctrlAction = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function(event) {
        if (event && event.preventDefault) { event.preventDefault(); }
        self.send.apply(self, [actionName].concat(bound));
      };
    };
    // AI enable checkboxes: read click before the toggle; when EU consent is
    // required, preventDefault and open the parental-consent modal instead.
    this.onAiFeatureClick = function(prefKey) {
      return function(event) {
        self.send('ai_feature_click', prefKey, event);
      };
    };
    this.onSavePreferences = function(event) {
      if (event && event.preventDefault) { event.preventDefault(); }
      self.send('savePreferences');
    };
  },

  notification_frequency_options: [
    {name: i18n.t('no_notifications', "Don't Email Me Communicator Reports"), id: ''},
    {name: i18n.t('weekly_notifications', "Email Me Weekly Communicator Reports"), id: '1_week'},
    {name: i18n.t('bi_weekly_reports', "Email Me Communicator Reports Every Two Weeks"), id: '2_weeks'},
    {name: i18n.t('monthly_reports', "Email Me Monthly Communicator Reports"), id: '1_month'}
  ],
  goal_notification_options: [
    {name: i18n.t('email_goal_completion', "Email Me When Goals are Completed or Badges are Earned"), id: 'enabled'},
    {name: i18n.t('dont_email_goal_completion', "Don't Email Me When Goals are Completed or Badges are Earned"), id: 'disabled'}
  ],
  allow_shares_options: [
    {name: i18n.t('email_shares', "Email"), id: 'email'},
    {name: i18n.t('text_shares', "Text Message"), id: 'text'},
    {name: i18n.t('app_shares', "In-App Notification"), id: 'app'}
  ],
  setup: function() {
    var str = JSON.stringify(this.get('model.preferences'));
    this.set('pending_preferences', JSON.parse(str));
    this.set('original_preferences', JSON.parse(str));
    // Word prediction is OFF by default for every account: the server does not
    // seed word_suggestions at registration (user.rb generate_defaults), and a
    // null value is OFF because the speak page and the toggle treat null as off
    // (=== true). So DON'T seed word_suggestions here; let the checkbox render
    // unchecked so the form matches the actual (off) behavior and isn't
    // falsely marked dirty. The position selector still needs a value to render,
    // so seed side_rail for it only.
    if(!this.get('pending_preferences.word_suggestion_position')) {
      this.set('pending_preferences.word_suggestion_position', 'side_rail');
      this.set('original_preferences.word_suggestion_position', 'side_rail');
    }
    this.set('phrase_categories_string', (this.get('pending_preferences.phrase_categories') || []).join(', '));
    this.set('_substitution_string', undefined);
    this.set('advanced', true);
    this.set('skip_save_on_transition', false);
    this.set('eu_ai_parent_email', this.get('model.eu_ai_parental_consent_parent_email') || '');
    this.set('euAiConsentSendSuccess', false);
    var _this = this;
    _this.set('weblinger_enabled', !!window.weblinger);
    _this.set('weblinger_load_state', capabilities.weblinger_load_status());
    _this._weblinger_load_listener = function() {
      _this.set('weblinger_enabled', !!window.weblinger);
      _this.set('weblinger_load_state', capabilities.weblinger_load_status());
      _this.check_calibration();
    };
    _this._weblinger_fail_listener = function() {
      _this.set('weblinger_load_state', capabilities.weblinger_load_status());
    };
    document.addEventListener('weblinger-script-load', _this._weblinger_load_listener);
    document.addEventListener('weblinger-script-load-failed', _this._weblinger_fail_listener);
    document.addEventListener('weblinger-tracking-fail', _this._weblinger_fail_listener);
    if(!window.weblinger && !window.weblinger_load_failed) {
      _this._weblinger_load_poll = setInterval(function() {
        if(window.weblinger || window.weblinger_load_failed) {
          clearInterval(_this._weblinger_load_poll);
          _this._weblinger_load_poll = null;
          _this.set('weblinger_enabled', !!window.weblinger);
          _this.set('weblinger_load_state', capabilities.weblinger_load_status());
          if(window.weblinger) {
            _this.check_calibration();
          }
        }
      }, 250);
      runLater(function() {
        if(_this._weblinger_load_poll && !window.weblinger && !window.weblinger_load_failed) {
          clearInterval(_this._weblinger_load_poll);
          _this._weblinger_load_poll = null;
          window.weblinger_load_status = 'unavailable';
          _this.set('weblinger_load_state', 'unavailable');
        }
      }, 15000);
    }

    // If arriving from the Voice & Output modal's "More options" link,
    // auto-expand the Voice Settings section and scroll to it.
    if(app_state.get('open_voice_settings')) {
      app_state.set('open_voice_settings', false);
      this.set('auto_open_voice', true);
      runLater(function() {
        var el = document.getElementById('voice-settings-box');
        if(el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      }, 300);
    } else {
      this.set('auto_open_voice', false);
    }
  },
  speecher: speecher,
  buttonSpacingList: [
    {name: i18n.t('minimal_1', "Minimal (1px)"), id: "minimal"},
    {name: i18n.t('extra_small_2', "Extra-Small (2px)"), id: "extra-small"},
    {name: i18n.t('small_5', "Small (5px)"), id: "small"},
    {name: i18n.t('medium_10', "Medium (10px)"), id: "medium"},
    {name: i18n.t('larg_20e', "Large (20px)"), id: "large"},
    {name: i18n.t('huge_45', "Huge (45px)"), id: "huge"},
    {name: i18n.t('none_upper', "None"), id: "none"}
  ],
  buttonBorderList: [
    {name: i18n.t('none_upper', "None"), id: "none"},
    {name: i18n.t('small_1', "Small (1px)"), id: "small"},
    {name: i18n.t('medium_2', "Medium (2px)"), id: "medium"},
    {name: i18n.t('thick_5', "Thick (5px)"), id: "large"},
    {name: i18n.t('huge_10', "Huge (10px)"), id: "huge"}
  ],
  buttonTextList: [
    {name: i18n.t('small_14', "Small (14px)"), id: "small"},
    {name: i18n.t('medium_18', "Medium (18px)"), id: "medium"},
    {name: i18n.t('large_22', "Large (22px)"), id: "large"},
    {name: i18n.t('huge_35', "Huge (35px)"), id: "huge"}
  ],
  buttonTextPositionList: [
    {name: i18n.t('no_text', "No Text (Images Only)"), id: "none"},
    {name: i18n.t('on_top', "Text Above Images"), id: "top"},
    {name: i18n.t('on_bottom', "Text Below Images"), id: "bottom"},
    {name: i18n.t('text_only', "Text Only (No Images)"), id: "text_only"}
  ],
  hiddenButtonsList: [
    {name: i18n.t('show_grid', "Show Grid Lines"), id: "grid"},
    {name: i18n.t('show_dim', "Show as Dimmed Out"), id: "hint"},
    {name: i18n.t('hide_complete', "Hide Completely"), id: "hide"}
  ],
  // Where word prediction renders in board-detail speak mode.
  /* Must stay in step with word_prediction_position_options in controllers/user/board-detail.js
     — the same preference is offered in both places, and board-detail is what actually reads
     it. 'auto' was removed from both: it varied placement by viewport, which read as the
     setting doing nothing. A stored 'auto' resolves to the default in board-detail. */
  wordPredictionPositionList: [
    {name: i18n.t('word_prediction_pos_speak_bar', "Inside the speak bar"), id: "speak_bar"},
    {name: i18n.t('word_prediction_pos_below_bar', "Below speak bar"), id: "below_bar"},
    {name: i18n.t('word_prediction_pos_side_rail', "To the right of the board"), id: "side_rail"}
  ],
  // EU under-16 users need parental consent before any AI prefs can stay ON.
  euAiConsentRequired: computed('model.eu_under_16', 'model.eu_ai_parental_consent_active', function() {
    return !!this.get('model.eu_under_16') && !this.get('model.eu_ai_parental_consent_active');
  }),
  dimLevelList: [
    {name: i18n.t('default_dimmed', "Default Dimmed"), id: "default_dim"},
    {name: i18n.t('barely_dimmed', "Barely Dimmed"), id: "barely_dim"},
    {name: i18n.t('semi_dimmed', "Semi-Dimmed"), id: "mid_dim"},
    {name: i18n.t('extra_dimmed', "Extra-Dimmed"), id: "extra_dim"},
  ],
  externalLinksList: [
    {name: i18n.t('allow_external_buttons', "Allow Opening Externally-Linked Buttons"), id: "allow"},
    {name: i18n.t('confirm_custom_external_buttons', "Confirm Before Opening Unrecognized Externally-Linked Buttons"), id: "confirm_custom"},
    {name: i18n.t('confirm_all_external_buttons', "Confirm Before Opening Any Externally-Linked Buttons"), id: "confirm_all"},
    {name: i18n.t('prevent_external_buttons', "Do Not Allow Opening Externally-Linked Buttons"), id: "prevent"}
  ],
  cutoffsList: [
    {name: i18n.t('limit_logging_by_cutoff', "[ Limit Log Access By Time ]"), id: ""},
    {name: i18n.t('', "Don't Show Any Logs"), id: "0"},
    {name: i18n.t('', "Show the Last 12 Hours of Logs"), id: "12"},
    {name: i18n.t('', "Show the Last 24 Hours of Logs"), id: "24"},
    {name: i18n.t('', "Show the Last 3 Days of Logs"), id: "72"},
    {name: i18n.t('', "Show the Last 1 Week of Logs"), id: "168"},
    {name: i18n.t('', "Show the Last 2 Weeks of Logs"), id: "336"},
    {name: i18n.t('', "Show All Logs"), id: "none"},
  ],
  highlighted_buttons_list: [
    {name: i18n.t('dont_highlight', "Don't Highlight Buttons on Selection"), id: "none"},
    {name: i18n.t('highlight_all', "Highlight All Buttons on Selection"), id: "all"},
    {name: i18n.t('highlight_spoken', "Highlight Spoken Buttons on Selection"), id: "spoken"},
  ],
  skin_options: computed(function() {
    return [
      {label: i18n.t('default_skin_tones', "Original Skin Tone"), id: 'default', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f468-varxxxUNI-200d-1f9b2.svg'},
      {label: i18n.t('mix_of_skin_tones', "Mix of Skin Tones"), id: 'mix', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f308.svg'},
      {label: i18n.t('dark_skin_tone', "Dark Skin Tone"), id: 'dark', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f468-1f3ff-200d-1f9b2.svg'},
      {label: i18n.t('medium_dark_skin_tone', "Medium-Dark Skin Tone"), id: 'medium-dark', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f468-1f3fe-200d-1f9b2.svg'},
      {label: i18n.t('medium_skin_tone', "Medium Skin Tone"), id: 'medium', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f468-1f3fd-200d-1f9b2.svg'},
      {label: i18n.t('medium_light_skin_tone', "Medium-Light Skin Tone"), id: 'medium-light', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f468-1f3fc-200d-1f9b2.svg'},
      {label: i18n.t('light_skin_tone', "Light Skin Tone"), id: 'light', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f468-1f3fb-200d-1f9b2.svg'},
      {label: i18n.t('limit_tones_to', "Limit Tones To..."), id: 'mix_only', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/2705.svg'},
      {label: i18n.t('show_tones_preference_for', "Show Preference For..."), id: 'mix_prefer', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f49f.svg'},
    ];
  }),
  current_skin: computed('pending_preferences.skin', function() {
    var options = this.get('skin_options');
    var pref = this.get('pending_preferences.skin') || 'default';
    var parts = pref.split(/::/);
    var option = options.find(function(o) { return o.id == parts[0]; });
    option = option || options[0];
    var res = {
      label: option.label,
      image_urls: [option.image_url]
    };
    if(parts[0] == 'mix_only' || parts[0] == 'mix_prefer') {
      res.options = A([
        {label: i18n.t('default_skin_tones', "Original Skin Tone"), id: 'default', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f469-varxxxUNI.svg'},
        {label: i18n.t('dark_skin_tone', "Dark Skin Tone"), id: 'dark', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f469-1f3ff.svg'},
        {label: i18n.t('medium_dark_skin_tone', "Medium-Dark Skin Tone"), id: 'medium_dark', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f469-1f3fe.svg'},
        {label: i18n.t('medium_skin_tone', "Medium Skin Tone"), id: 'medium', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f469-1f3fd.svg'},
        {label: i18n.t('medium_light_skin_tone', "Medium-Light Skin Tone"), id: 'medium_light', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f469-1f3fc.svg'},
        {label: i18n.t('light_skin_tone', "Light Skin Tone"), id: 'light', image_url: 'https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/1f469-1f3fb.svg'},
      ]);
      if(parts[2]) {
        var rules = parts[2].split(/-/).pop();
        for(var idx = 0; idx < 6; idx++) {
          var val =  parseInt(rules[idx] || '0', 10)
          if(parts[0] == 'mix_only') {
            res.options[idx].checked = val > 0;
          } else if(parts[0] == 'mix_prefer') {
            res.options[idx].checked = val > 1;
          }
        }
      }
    }
    return res;
  }),
  premium_symbol_library: computed('pending_preferences.preferred_symbols', function() {
    return ['lessonpix', 'pcs', 'symbolstix'].indexOf(this.get('pending_preferences.preferred_symbols')) != -1;
  }),
  update_current_skin: observer('current_skin.options.@each.checked', function() {
    if(this.get('current_skin.options') && this.get('pending_preferences.skin')) {
      var parts = this.get('pending_preferences.skin').split(/::/);
      this.send('choose_skin', parts[0]);
    }
  }),
  some_highlighted_buttons: computed('pending_preferences.highlighted_buttons', function() {
    return this.get('pending_preferences.highlighted_buttons') && this.get('pending_preferences.highlighted_buttons') != 'none';
  }),
  cant_change_private_logging: computed('limited_logging', 'model.permissions.delete', function() {
    return !this.get('model.permissions.delete');
  }),
  // Don't hate on me, Comic Sans is not my fave, but it's the only web safe font I could find
  // that had the handwritten "a", which could be important for emergent readers.
  buttonStyleList: [
    {name: i18n.t('architects_daughter',       "Architect's Daughter"),                   id: "architects_daughter"},
    {name: i18n.t('architects_daughter_small', "Architect's Daughter, All Lowercase"),    id: "architects_daughter_small"},
    {name: i18n.t('architects_daughter_caps',  "Architect's Daughter, All Uppercase"),    id: "architects_daughter_caps"},
    {name: i18n.t('arial',                     "Arial"),                                  id: "arial"},
    {name: i18n.t('arial_small',               "Arial, All Lowercase"),                   id: "arial_small"},
    {name: i18n.t('arial_caps',                "Arial, All Uppercase"),                   id: "arial_caps"},
    {name: i18n.t('comic_sans',                "Comic Sans"),                             id: "comic_sans"},
    {name: i18n.t('comic_sans_small',          "Comic Sans, All Lowercase"),              id: "comic_sans_small"},
    {name: i18n.t('comic_sans_caps',           "Comic Sans, All Uppercase"),              id: "comic_sans_caps"},
    {name: i18n.t('default_font',              "Default Font"),                           id: "default"},
    {name: i18n.t('default_font_small',        "Default Font, All Lowercase"),            id: "default_small"},
    {name: i18n.t('default_font_caps',         "Default Font, All Uppercase"),            id: "default_caps"},
    {name: i18n.t('open_dyslexic',             "OpenDyslexic"),                           id: "open_dyslexic"},
    {name: i18n.t('open_dyslexic_small',       "OpenDyslexic, All Lowercase"),            id: "open_dyslexic_small"},
    {name: i18n.t('open_dyslexic_caps',        "OpenDyslexic, All Uppercase"),            id: "open_dyslexic_caps"},
    {divider: true, label: i18n.t('system_fonts_group', "System Fonts")},
    {name: i18n.t('font_brush_script',    "Brush Script MT"),    id: "brush_script"},
    {name: i18n.t('font_calibri',         "Calibri"),            id: "calibri"},
    {name: i18n.t('font_cambria',         "Cambria"),            id: "cambria"},
    {name: i18n.t('font_chalkboard',      "Chalkboard SE"),      id: "chalkboard"},
    {name: i18n.t('font_consolas',        "Consolas"),           id: "consolas"},
    {name: i18n.t('font_courier_new',     "Courier New"),        id: "courier_new"},
    {name: i18n.t('font_garamond',        "Garamond"),           id: "garamond"},
    {name: i18n.t('font_georgia',         "Georgia"),            id: "georgia"},
    {name: i18n.t('font_helvetica',       "Helvetica"),          id: "helvetica"},
    {name: i18n.t('font_impact',          "Impact"),             id: "impact"},
    {name: i18n.t('font_lucida_sans',     "Lucida Sans"),        id: "lucida_sans"},
    {name: i18n.t('font_marker_felt',     "Marker Felt"),        id: "marker_felt"},
    {name: i18n.t('font_monaco',          "Monaco"),             id: "monaco"},
    {name: i18n.t('font_optima',          "Optima"),             id: "optima"},
    {name: i18n.t('font_palatino',        "Palatino"),           id: "palatino"},
    {name: i18n.t('font_segoe_ui',        "Segoe UI"),           id: "segoe_ui"},
    {name: i18n.t('font_snell_roundhand', "Snell Roundhand"),    id: "snell_roundhand"},
    {name: i18n.t('font_tahoma',          "Tahoma"),             id: "tahoma"},
    {name: i18n.t('font_times_new_roman', "Times New Roman"),    id: "times_new_roman"},
    {name: i18n.t('font_trebuchet',       "Trebuchet MS"),       id: "trebuchet"},
    {name: i18n.t('font_verdana',         "Verdana"),            id: "verdana"}
  ],
  audioOutputList: [
    {name: i18n.t('default_audio', "Play on Default Audio"), id: "default"},
    {name: i18n.t('headset', "Play on Headset if Connected"), id: "headset"},
    {name: i18n.t('speaker', "Play on Speaker even with Headset Connected"), id: "speaker"},
    {name: i18n.t('headset_or_earpiece', "Play on Headset or Earpiece"), id: "headset_or_earpiece"},
    {name: i18n.t('earpiece', "Play on Earpiece"), id: "earpiece"},
  ],
  update_flipped_settings: observer('pending_preferences.device.flipped_override', function() {
    if(this.get('pending_preferences.device.flipped_override')) {
      this.set('pending_preferences.device.flipped_text', this.get('pending_preferences.device.flipped_text') || this.get('pending_preferences.device.button_text'));
      this.set('pending_preferences.device.flipped_height', this.get('pending_preferences.device.flipped_height') || this.get('pending_preferences.device.vocalization_height'));
    }
  }),
  text_sample_class: computed('pending_preferences.device.button_style', function() {
    var res = "text_sample ";
    var style = Button.style(this.get('pending_preferences.device.button_style'));
    if(style.upper) {
      res = res + "upper ";
    } else if(style.lower) {
      res = res + "lower ";
    }
    if(style.font_class) {
      res = res + style.font_class + " ";
    }
    return res;
  }),
  activationLocationList: computed('model.feature_flags.inflections_overlay', function() {
    var res = [
      {name: i18n.t('pointer_release', "Where I Release My Pointer"), id: "end"},
      {name: i18n.t('pointer_start', "Where I First Press"), id: "start"},
    ]
    if(this.get('model.feature_flags.inflections_overlay')) {
      res.push({name: i18n.t('tap_and_swipe_inflections', "Tap to Select, Swipe for Inflections"), id: "swipe"});
    }
    return res;
  }),
  buttonSpaceList: [
    {name: i18n.t('dont_stretch', "Don't Stretch Buttons"), id: "none"},
    {name: i18n.t('prefer_tall', "Stretch Buttons, Taller First"), id: "prefer_tall"},
    {name: i18n.t('prefer_wide', "Stretch Buttons, Wider First"), id: "prefer_wide"},
  ],
  symbolBackgroundList: [
    {name: i18n.t('clear', "Clear"), id: "clear"},
    {name: i18n.t('white', "White"), id: "white"},
    {name: i18n.t('black', "Black"), id: "black"},
  ],
  buttonBackgroundList: [
    {name: i18n.t('white', "White"), id: "white"},
    {name: i18n.t('black', "Black"), id: "black"}
  ],
  dashboardViewList: [
    {name: i18n.t('communicator_view', "Communicator Account"), id: 'communicator'},
    {name: i18n.t('supporter_view', "Therapist/Parent/Supporter Account"), id: 'supporter'}
  ],
  device_type_list: [
    {name: i18n.t('communicator_device', "For Communication"), id: 'communicator'},
    {name: i18n.t('supporter_device', "For Supporting the Communicator"), id: 'supporter'}
  ],
  symbolsList: computed(function() {
    var list = [
      {name: i18n.t('original_symbols', "Default symbols"), id: 'original'},
      {name: i18n.t('use_opensymbols', "Opensymbols.org"), id: 'opensymbols'},

      {name: i18n.t('use_lessonpix', "LessonPix symbol library"), id: 'lessonpix'},
      {name: i18n.t('use_symbolstix', "SymbolStix Symbols"), id: 'symbolstix'},
      {name: i18n.t('use_pcs', "PCS Symbols by Tobii Dynavox"), id: 'pcs'},

      {name: i18n.t('use_twemoji', "Emoji icons (authored by Twitter)"), id: 'twemoji'},
      {name: i18n.t('use_noun-project', "Noun Project black outlines"), id: 'noun-project'},
      {name: i18n.t('use_arasaac', "ARASAAC free symbols"), id: 'arasaac'},
      {name: i18n.t('use_tawasol', "Tawasol"), id: 'tawasol'},
    ];
    return list;
  }),
  localeList: computed(function() {
    var list = i18n.get('locales');
    var res = [{name: i18n.t('english_default', "English (default)"), id: 'en'}];
    for(var key in list) {
      if(!key.match(/-|_/)) {
        var str = /* i18n.locales_localized[key] ||*/ i18n.locales[key] || key;
        res.push({name: str, id: key});
      }
    }
    return res; //.sort(function(a, b) { return a.name.localeCompare(b.name)});
  }),
  scanningModeList: [
    {name: i18n.t('row_based', "Row-Based Scanning"), id: "row"},
    {name: i18n.t('column_based', "Column-Based Scanning"), id: "column"},
    {name: i18n.t('button_based', "Button-Based Scanning"), id: "button"},
    {name: i18n.t('region_based', "Region-Based Scanning"), id: "region"},
    {name: i18n.t('axis_based', "Axis-Based Scanning"), id: 'axes'}
  ],
  scanningAxisSpeedList: [
    {name: i18n.t('moderate_3', "Moderate (3-second sweep)"), id: 'moderate'},
    {name: i18n.t('quick_2', "Quick (2-second sweep)"), id: 'quick'},
    {name: i18n.t('Speedy_1', "Speedy (1-second sweep)"), id: 'speedy'},
    {name: i18n.t('slow_5', "Slow (5-second sweep)"), id: 'slow'},
    {name: i18n.t('really_slow_8', "Really Slow (8-second sweep)"), id: 'really_slow'},
  ],
  dwellList: computed('head_tracking_capable', 'eyegaze_capable', 'model.feature_flags.ios_head_tracking', function() {
    var res = [
      {name: i18n.t('eye_gaze', "Eye Gaze Tracking"), id: 'eyegaze'},
      {name: i18n.t('mouse_dwell', "Cursor-Based Dwell Tracking"), id: 'mouse_dwell'},
      {name: i18n.t('joystick_key_dwell', "Joystick/Key-Based Dwell Tracking"), id: 'arrow_dwell'}
    ];
    if(this.get('head_tracking_capable')) {
      if(this.get('model.feature_flags.ios_head_tracking') && (capabilities.default_orientation == 'horizontal' || this.get('model.feature_flags.vertical_ios_head_tracking'))) {
        if(capabilities.system == 'iOS' && this.get('native_eyegaze_capable')) {
          var eyes = res.find(function(i) { return i.id == 'eyegaze'; })
          if(eyes) {
            eyes.name = i18n.t('eye_plus_head', "Eye-Gaze-Plus-Head Tracking")
          }  
          if(capabilities.eye_gaze.hardware_possible) {
            res.push({name: i18n.t('external_gaze_hardware', "External Gaze Tracking Hardware"), id: 'eyegaze_external'});
          }
        }
      }
      res.push({name: i18n.t('head_dwell', "Head Tracking"), id: 'head'});
    }
    return res;
  }),
  arrowSpeedList: [
    {name: i18n.t('moderate', "Moderate"), id: 'moderate'},
    {name: i18n.t('slow', "Slow"), id: 'slow'},
    {name: i18n.t('quick', "Quick"), id: 'quick'},
    {name: i18n.t('Speedy', "Speedy"), id: 'speedy'},
    {name: i18n.t('really_slow', "Really Slow"), id: 'really_slow'},
  ],
  dwellIconList: [
    {name: i18n.t('dot', "A Small Dot"), id: 'dot'},
    {name: i18n.t('red_circle', "A Red Circle"), id: 'red_circle'},
    {name: i18n.t('arrow', "An Arrow Cursor"), id: 'arrow'},
    {name: i18n.t('medium_circle', "A Medium Circle"), id: 'circle'},
    {name: i18n.t('large_circle', "A Large Circle"), id: 'ball'}
  ],
  dwellTiltList: [
    {name: i18n.t('normal', "Normal"), id: 'normal'},
    {name: i18n.t('more_sensitive', "More Sensitive (Less Movement Required)"), id: 'sensitive'},
    {name: i18n.t('even_more_sensitive', "Even More Sensitive (Minimal Movement Required)"), id: 'extra_sensitive'},
    {name: i18n.t('less_sensitive', "Less Sensitive (Extra Movement Required)"), id: 'less_sensitive'}
  ],
  dwellSelectList: computed('head_tracking_capable', 'pending_preferences.device.dwell', 'pending_preferences.device.dwell_type', function() {
    var res = [
      {name: i18n.t('time_on_target', "Select by Looking/Dwelling on a Target"), id: 'dwell'},
      {name: i18n.t('button_select', "Select by Hitting a Switch or Button"), id: 'button'}
    ];
    if(this.get('head_tracking_capable')) {
      if(this.get('pending_preferences.device.dwell') && (this.get('pending_preferences.device.dwell_type') == 'eyegaze_external')) {
        // facial expressions not possible with third-party tracking currently
      } else {
        res.push({name: i18n.t('expression', "Select by Facial Expression"), id: 'expression'});
      }

    }
    return res;
  }),
  expressionList: computed('head_tracking_capable', 'weblinger_enabled', function() {
    var res = [];
    if(capabilities.system == 'iOS' && this.get('head_tracking_capable')) {
      res.push({name: i18n.t('smile', "Smiling"), id: 'smile'});
      res.push({name: i18n.t('mouth_open', "Opening your Mouth"), id: 'mouth_open'});
      res.push({name: i18n.t('kiss', "Puckering your Lips (kiss)"), id: 'kiss'});
      // No "tongue" or "puff": head tracking always listens through the webcam tracker, which detects neither
      // (public/weblinger/weblinger.js). A saved one shows `expression_needs_choice` below.
      res.push({name: i18n.t('wink', "Winking One Eye"), id: 'wink'});
      res.push({name: i18n.t('smirk', "Smirking One Side of your Mouth"), id: 'smirk'});
      res.push({name: i18n.t('eyebrows', "Raising Both Eyebrows"), id: 'eyebrows'});
    } else if(capabilities.system == 'Android' && this.get('head_tracking_capable')) {
      res.push({name: i18n.t('smile', "Smiling"), id: 'smile'});
      res.push({name: i18n.t('mouth_open', "Opening your Mouth"), id: 'mouth_open'});
      res.push({name: i18n.t('kiss', "Puckering your Lips (kiss)"), id: 'kiss'});
      // res.push({name: i18n.t('wink', "Winking One Eye"), id: 'wink'});
      res.push({name: i18n.t('smirk', "Smirking One Side of your Mouth"), id: 'smirk'});
      res.push({name: i18n.t('eyebrows', "Raising Both Eyebrows"), id: 'eyebrows'});
    } else if(window.weblinger) {
      res.push({name: i18n.t('smile', "Smiling"), id: 'smile'});
      res.push({name: i18n.t('mouth_open', "Opening your Mouth"), id: 'mouth_open'});
      res.push({name: i18n.t('kiss', "Puckering your Lips (kiss)"), id: 'kiss'});
      res.push({name: i18n.t('wink', "Winking One Eye"), id: 'wink'});
      res.push({name: i18n.t('smirk', "Smirking One Side of your Mouth"), id: 'smirk'});
      res.push({name: i18n.t('eyebrows', "Raising Both Eyebrows"), id: 'eyebrows'});
    }
    return res;
  }),
  dwellReleaseDistanceList: [
    {name: i18n.t('small_10', "Small (10px)"), id: 10},
    {name: i18n.t('medium_30', "Medium (30px)"), id: 30},
    {name: i18n.t('large_50', "Large (50px)"), id: 50}
  ],
  targetingList: [
    {name: i18n.t('spinning_pie', "Spinning-Pie Animation"), id: 'pie'},
    {name: i18n.t('shrinking_dot', "Shrinking-Dot Animation"), id: 'shrink'}
  ],
  scan_pseudo_options: [
    {name: i18n.t('select', "Select"), id: "select"},
    {name: i18n.t('next', "Next"), id: "next"}
  ],
  vocalizationHeightList: [
    {name: i18n.t('small_90', "Small (90px)"), id: "small"},
    {name: i18n.t('medium_100', "Medium (100px)"), id: "medium"},
    {name: i18n.t('large_150', "Large (150px)"), id: "large"},
    {name: i18n.t('huge_200', "Huge (200px)"), id: "huge"}
  ],
  title: computed('model.user_name', function() {
    return "Preferences for " + this.get('model.user_name');
  }),
  ios_app: computed(function() {
    return capabilities.system == 'iOS' && capabilities.installed_app && !!((capabilities.eye_gaze.available && capabilities.eye_gaze.native) || capabilities.head_tracking.available); // the Face ID notes, only with a native tracker (none yet); below, any iOS app
  }), in_ios_app: computed(function() { return !!capabilities.ios_app; }), // the Apple speech notes and no "Windows app" note, iPhone and iPad (utils/platform_detect.js)
  raw_core_word_list: computed('core_lists.for_user', function() {
    var list = this.get('core_lists.for_user') || [];
    var div = document.createElement('div');
    var arr = list.slice ? list.slice() : (Array.isArray(list) ? list : []);
    arr.forEach(function(w) {
      var span = document.createElement('span');
      span.innerText = w + ' ';
      div.appendChild(span);
    });
    return htmlSafe(div.innerHTML);
  }),
  // Writable: the Phrase Substitutions textarea two-way-binds @value to this
  // property. A get-only computed crashes on every keystroke in Ember 5 (setting
  // a setter-less computed throws; pre-4.0 it silently clobbered the computed,
  // which is how this originally worked). Same pattern as
  // organization/settings.js home_board_key_lines.
  substitution_string: computed('pending_preferences.substitutions', {
    get() {
      var cached = this.get('_substitution_string');
      if(cached !== undefined && cached !== null) {
        return cached;
      }
      return editManager.stringify_rules(this.get('pending_preferences.substitutions') || []);
    },
    set(key, value) {
      this.set('_substitution_string', value);
      return value;
    }
  }),
  set_auto_sync: observer('model.id', 'model.auto_sync', function() {
    if(this.get('pending_preferences.device')) {
      this.set('pending_preferences.device.auto_sync', this.get('model.auto_sync'));
    }
  }),
  teardownWeblingerListeners: function() {
    if(this._weblinger_load_poll) {
      clearInterval(this._weblinger_load_poll);
      this._weblinger_load_poll = null;
    }
    if(this._weblinger_load_listener) {
      document.removeEventListener('weblinger-script-load', this._weblinger_load_listener);
      this._weblinger_load_listener = null;
    }
    if(this._weblinger_fail_listener) {
      document.removeEventListener('weblinger-script-load-failed', this._weblinger_fail_listener);
      document.removeEventListener('weblinger-tracking-fail', this._weblinger_fail_listener);
      this._weblinger_fail_listener = null;
    }
  },
  check_calibration: function() {
    var _this = this;
    capabilities.eye_gaze.calibratable(function(res) {
      _this.set('calibratable', !!res);
    });
  },
  check_core_words: function() {
    var _this = this;
    _this.set('core_lists', {loading: true});
    persistence.ajax('/api/v1/users/' + this.get('model.id') + '/core_lists', {type: 'GET'}).then(function(res) {
      _this.set('core_lists', res);
      _this.set('model.core_lists', res);
    }, function(err) {
      _this.set('core_lists', {error: true});
    });
  },
  requested_phrases: computed(
    'core_lists.requested_phrases_for_user',
    'pending_preferences.requested_phrase_changes',
    function() {
      var list = [].concat(this.get('core_lists.requested_phrases_for_user') || []);
      var changes = this.get('pending_preferences.requested_phrase_changes') || [];
      changes.forEach(function(change) {
        var str = change.replace(/^(add:|remove:)/, '');
        if(change.match(/^add:/)) {
          list.push({text: str});
        } else if(change.match(/^remove:/)) {
          list = list.filter(function(w) { return w.text != str; });
        }
      });
      return list;
    }
  ),
  check_voices_available: function() {
    var _this = this;
    if(capabilities.installed_app) {
      capabilities.tts.status().then(function() {
        _this.set('more_voices_available', true);
      }, function() {
        _this.set('more_voices_available', false);
      });
    } else {
      _this.set('more_voices_available', false);
    }
  },
  text_only_button_text_position: computed('pending_preferences.device.button_text_position', function() {
    return this.get('pending_preferences.device.button_text_position') == 'text_only';
  }),
  non_communicator: computed('pending_preferences.role', function() {
    return this.get('pending_preferences.role') != 'communicator';
  }),
  region_scanning: computed('pending_preferences.device.scanning_mode', function() {
    return this.get('pending_preferences.device.scanning_mode') == 'region';
  }),
  axes_scanning: computed('pending_preferences.device.scanning_mode', function() {
    return this.get('pending_preferences.device.scanning_mode') == 'axes';
  }),
  arrow_or_head_dwell: computed('pending_preferences.device.dwell_type', function() {
    return this.get('pending_preferences.device.dwell_type') == 'arrow_dwell' || this.get('pending_preferences.device.dwell_type') == 'head';
  }),
  head_dwell: computed('pending_preferences.device.dwell_type', function() {
    return this.get('pending_preferences.device.dwell_type') == 'head';
  }),
  dwell_icon_class: computed('pending_preferences.device.dwell_icon', function() {
    if(this.get('pending_preferences.device.dwell_icon') == 'arrow') {
      return 'big';
    } else if(this.get('pending_preferences.device.dwell_icon') == 'circle') {
      return 'circle';
    } else if(this.get('pending_preferences.device.dwell_icon') == 'red_circle') {
      return 'red_circle';
    } else if(this.get('pending_preferences.device.dwell_icon') == 'ball') {
      return 'ball';
    } else {
      return '';
    }
  }),
  set_dwell_cursor_on_arrow_dwell: observer('arrow_or_head_dwell', function() {
    if(this.get('arrow_or_head_dwell')) {
      if(this.get('pending_preferences.device.dwell_type') == 'arrow_dwell') {
        this.set('pending_preferences.device.dwell_no_cutoff', true);
      }
      if(!this.get('pending_preferences.device.dwell_cursor')) {
        this.set('pending_preferences.device.dwell_cursor', true);
        this.set('pending_preferences.device.dwell_icon', 'arrow');  
      }
    } 
  }),
  button_dwell: computed('pending_preferences.device.dwell_selection', function() {
    return this.get('pending_preferences.device.dwell_selection') == 'button';
  }),
  expression_select: computed('pending_preferences.device.dwell_selection', function() {
    return this.get('pending_preferences.device.dwell_selection') == 'expression';
  }),
  native_keyboard_available: computed(function() {
    return capabilities.installed_app && (capabilities.system == 'iOS' || capabilities.system == 'Android') && window.Keyboard;
  }),
  enable_external_keyboard: observer('pending_preferences.device.prefer_native_keyboard', function() {
    if(this.get('pending_preferences.device.prefer_native_keyboard')) {
      this.set('pending_preferences.device.external_keyboard', true);
    }
  }),
  select_keycode_string: computed('pending_preferences.device.scanning_select_keycode', function() {
    if(this.get('pending_preferences.device.scanning_select_keycode')) {
      return (i18n.key_string(this.get('pending_preferences.device.scanning_select_keycode')) || 'unknown') + ' key';
    } else {
      return "";
    }
  }),
  next_keycode_string: computed('pending_preferences.device.scanning_next_keycode', function() {
    if(this.get('pending_preferences.device.scanning_next_keycode')) {
      return (i18n.key_string(this.get('pending_preferences.device.scanning_next_keycode')) || 'unknown') + ' key';
    } else {
      return "";
    }
  }),
  prev_keycode_string: computed('pending_preferences.device.scanning_prev_keycode', function() {
    if(this.get('pending_preferences.device.scanning_prev_keycode')) {
      return (i18n.key_string(this.get('pending_preferences.device.scanning_prev_keycode')) || 'unknown') + ' key';
    } else {
      return "";
    }
  }),
  cancel_keycode_string: computed('pending_preferences.device.scanning_cancel_keycode', function() {
    if(this.get('pending_preferences.device.scanning_cancel_keycode')) {
      return (i18n.key_string(this.get('pending_preferences.device.scanning_cancel_keycode')) || 'unknown') + ' key';
    } else {
      return "";
    }
  }),
  fullscreen_capable: computed(function() {
    return capabilities.fullscreen_capable();
  }),
  weblinger_load_state: 'loading',
  weblinger_status_message: computed('weblinger_load_state', 'weblinger_enabled', function() {
    var state = this.get('weblinger_load_state');
    if(state == 'ready' || this.get('weblinger_enabled')) {
      return i18n.t('weblinger_ready', "Webcam eye tracker is available.");
    }
    if(state == 'failed') {
      return i18n.t('weblinger_load_failed', "The webcam eye tracker library failed to load. Try refreshing the page or check your network connection.");
    }
    if(state == 'unavailable') {
      return i18n.t('weblinger_unavailable', "The webcam eye tracker library is not available in this browser.");
    }
    return i18n.t('weblinger_loading', "Loading webcam eye tracker...");
  }),
  weblinger_unavailable_for_eyegaze: computed(
    'weblinger_load_state',
    'weblinger_enabled',
    'pending_preferences.device.dwell',
    'pending_preferences.device.dwell_type',
    function() {
      return this.get('pending_preferences.device.dwell') &&
        (this.get('pending_preferences.device.dwell_type') == 'eyegaze') &&
        !this.get('weblinger_enabled') &&
        !capabilities.eye_gaze.available &&
        (this.get('weblinger_load_state') == 'failed' || this.get('weblinger_load_state') == 'unavailable');
    }
  ),
  eyegaze_capable: computed('weblinger_enabled', function() {
    return capabilities.eye_gaze.available || window.weblinger;
  }),
  native_eyegaze_capable: computed('weblinger_enabled', function() {
    return capabilities.eye_gaze.available && capabilities.eye_gaze.native;
  }),
  head_tracking_capable: computed('weblinger_enabled', function() {
    return capabilities.head_tracking.available || window.weblinger;
  }),
  eyegaze_or_dwell_capable: computed('pending_preferences.device.dwell', function() {
    return this.get('pending_preferences.device.dwell') || capabilities.eye_gaze.available || buttonTracker.mouse_used || capabilities.head_tracking.available || window.weblinger;
  }),
  eyegaze_type: computed(
    'pending_preferences.device.dwell',
    'pending_preferences.device.dwell_type',
    function() {
      return this.get('pending_preferences.device.dwell') && (this.get('pending_preferences.device.dwell_type') == 'eyegaze' || this.get('pending_preferences.device.dwell_type') == 'eyegaze_external');
    }
  ),
  head_tracking_type: computed(
    'pending_preferences.device.dwell',
    'pending_preferences.device.dwell_type',
    function() {
      return this.get('pending_preferences.device.dwell') && this.get('pending_preferences.device.dwell_type') == 'head';
    }
  ),
  update_dwell_defaults: observer('pending_preferences.device.dwell', function() {
    if(this.get('pending_preferences.device.dwell')) {
      if(!this.get('pending_preferences.device.dwell_type')) {
        this.set('pending_preferences.device.dwell_type', 'eyegaze');
      }
    }
  }),
  wakelock_capable: computed(function() {
    return capabilities.wakelock_capable();
  }),
  kindle_without_voice: computed('user_voice_list', function() {
    return (this.get('user_voice_list') || []).length == 0 && capabilities.system == 'Android' && capabilities.subsystem == 'Kindle';
  }),
  user_voice_list: computed(
    'speecher.voiceList',
    'model.premium_voices.claimed',
    'pending_preferences.device.voice.voice_uris',
    function() {
      var list = speecher.get('voiceList');
      var result = [];
      var premium_voice_ids = (this.get('model.premium_voices.claimed') || []).map(function(id) { return "extra:" + id; });
      list.forEach(function(voice) {
        if(voice.voiceURI && voice.voiceURI.match(/^extra/)) {
          if(premium_voice_ids.indexOf(voice.voiceURI) >= 0) {
            result.push(voice);
          }
        } else {
          result.push(voice);
        }
      });
      if(result.length > 1) {
        result.push({
          id: 'force_default',
          name: i18n.t('system_default_voice', "System Default Voice"),
        });
        result.unshift({
          id: 'default',
          name: i18n.t('select_a_voice', "[ Select A Voice ]")
        });
      }
      // this is a weird hack because the the voice uri needs to be set *after* the
      // voice list is generated in order to make sure the correct default is selected
      var val = this.get('pending_preferences.device.voice.voice_uri');
      this.set_voice_stuff(val);
      return result;
    }
  ),
  set_voice_stuff(val) {
    this.set('pending_preferences.device.voice.voice_uri', 'tmp_needs_changing');
    var _this = this;
    runLater(function() {
      _this.set('pending_preferences.device.voice.voice_uri', val);
    });
  },
  active_sidebar_options: computed(
    'pending_preferences.sidebar_boards',
    function() {
      var defaults = (window.user_preferences && window.user_preferences.any_user && window.user_preferences.any_user.default_sidebar_boards) || [];
      var res = mergeMissingDefaultSidebarBoards(
        this.get('pending_preferences.sidebar_boards'),
        defaults
      );
      res.forEach(function(b, idx) { b.idx = idx; });
      return res;
    }
  ),
  set_limited_logging: observer('model.has_logging_code', 'pending_preferences.logging_cutoff', 'pending_preferences.private_logging', function() {
    if(this.get('model.has_logging_code') || ((this.get('pending_preferences.logging_cutoff') || 'none') != 'none') || this.get('pending_preferences.private_logging')) {
      this.set('limited_logging', true);
    }
  }),
  uncomfirmed_pin: computed('model.has_logging_code', 'model.confirmed_logging_code', function() {
    return this.get('model.has_logging_code') && !this.get('model.confirmed_logging_code');
  }),
  logging_pin: computed('model.has_logging_code', function() {
    return this.get('model.has_logging_code');
  }),
  disabled_sidebar_options: computed(
    'pending_preferences.sidebar_boards',
    'include_prior_sidebar_buttons',
    'pending_preferences.prior_sidebar_boards',
    function() {
      var defaults = ((window.user_preferences && window.user_preferences.any_user && window.user_preferences.any_user.default_sidebar_boards) || []).slice();
      if(this.get('include_prior_sidebar_buttons')) {
        (this.get('pending_preferences.prior_sidebar_boards') || []).forEach(function(b) {
          if(!defaults.find(function(o) { return sidebarBoardIdentity(o) === sidebarBoardIdentity(b); })) {
            defaults.push(b);
          }
        });
      }
      var active = this.get('active_sidebar_options');
      var res = [];
      defaults.forEach(function(d) {
        if(!active.find(function(o) { return sidebarBoardIdentity(o) === sidebarBoardIdentity(d); })) {
          res.push(d);
        }
      });
      return res;
    }
  ),
  disabled_sidebar_options_or_prior_sidebar_boards: computed(
    'disabled_sidebar_options',
    'pending_preferences.prior_sidebar_boards',
    function() {
      return (this.get('disabled_sidebar_options') || []).length > 0 || (this.get('pending_preferences.prior_sidebar_boards') || []).length > 0;
    }
  ),
  sidebar_action_picker_options: computed(function() {
    return buildSidebarActionPickerOptions();
  }),
  logging_changed: observer('pending_preferences.logging', function() {
    var pending = this.get('pending_preferences');
    // setup() makes a new copy for each person, so this is a change made on the page, not another page being opened.
    var same_page = this._logging_set_on === pending;
    if(same_page && this.get('logging_set') === false && this.get('pending_preferences.logging')) {
      // The dialog edits this page's unsaved copy, not the account record: savePreferences skips what matches the copy
      // at load, so a choice put on the record could not be undone here.
      // Escape rejects the promise; there is nothing to do then.
      modal.open('enable-logging', {save: false, user: {preferences: pending}}).then(null, function() { });
    }
    this._logging_set_on = pending;
    this.set('logging_set', this.get('pending_preferences.logging'));
  }),
  buttons_stretched: computed('pending_preferences.stretch_buttons', function() {
    return this.get('pending_preferences.stretch_buttons') && this.get('pending_preferences.stretch_buttons') != 'none';
  }),
  enable_alternate_voice: observer(
    'pending_preferences.device.alternate_voice.enabled',
    'pending_preferences.device.alternate_voice.for_scanning',
    'pending_preferences.device.alternate_voice.for_fishing',
    'pending_preferences.device.alternate_voice.for_buttons',
    function() {
      var alt = this.get('pending_preferences.device.alternate_voice') || {};
      if(alt.enabled && alt.for_scanning === undefined && alt.for_fishing === undefined && alt.for_buttons === undefined) {
        emberSet(alt, 'for_scanning', true);
        emberSet(alt, 'for_messages', true);
      }
      if(alt.for_scanning || alt.for_fishing || alt.for_buttons) {
        emberSet(alt, 'enabled', true);
      }
      this.set('pending_preferences.device.alternate_voice', alt);
    }
  ),
  not_scanning: computed('pending_preferences.device.scanning', function() {
    return !this.get('pending_preferences.device.scanning');
  }),
  not_fishing: computed('pending_preferences.device.fishing', function() {
    return !this.get('pending_preferences.device.fishing');
  }),
  audio_switching_delays: computed(
    'pending_preferences.device.voice.target',
    'pending_preferences.device.alternate_voice.target',
    function() {
      if(this.get('audio_target_available') && capabilities.system == 'Android') {
        var res = {};
        if(['speaker', 'earpiece', 'headset_or_earpiece'].indexOf(this.get('pending_preferences.device.voice.target')) != -1) {
          res.primary = true;
        }
        if(['speaker', 'earpiece', 'headset_or_earpiece'].indexOf(this.get('pending_preferences.device.alternate_voice.target')) != -1) {
          res.alternate = true;
        }
      } else {
        return {};
      }
    }
  ),
  // Expression selection with no expression picked, or with "tongue" or "puff" (offered on iOS before; no tracker in the
  // app detects them), selects nothing. Say so beside the picker rather than switch the person's access method
  // silently. Not "missing from this device's list": Android leaves out wink, which the webcam tracker does detect.
  expression_needs_choice: computed('expression_select', 'pending_preferences.device.select_expression', function() {
    var expression = this.get('pending_preferences.device.select_expression');
    return !!this.get('expression_select') && (!expression || ['tongue', 'puff'].indexOf(expression) != -1);
  }),
  audio_target_available: computed(function() {
    return capabilities.installed_app && (capabilities.system == 'iOS' || capabilities.system == 'Android');
  }),
  premium_voices_supported: computed(function() {
    return capabilities.tts.premium_voices_supported();
  }),
  // A school handed this child back and no parent has consented (#1063). The server stores AI
  // prefs as off while this holds (User#process_params), applying the EU rule first, so the
  // EU consent step keeps priority here too.
  schoolHandoffAiBlocked: computed('model.school_handoff_ai_blocked', 'euAiConsentRequired', function() {
    return !!this.get('model.school_handoff_ai_blocked') && !this.get('euAiConsentRequired');
  }),
  update_can_record_tags: observer('model.id', function() {
    var _this = this;
    capabilities.nfc.available().then(function(res) {
      _this.set('can_record_tags', res);
    }, function() {
      _this.set('can_record_tags', false);
    });
  }),
  // "Keep me logged in on this private device" sets whether this device is trusted, which only the person may change
  // (app/models/user.rb process_params drops it from anyone else's save, an operator acting as them included). Shown in
  // Advanced on your own preferences only, and not while someone acts as you (session.as_user_id).
  show_session_timeout: computed('advanced', 'model', 'appState.sessionUser', 'session.as_user_id', function() {
    var me = this.get('appState.sessionUser');
    return !!this.get('advanced') && !this.get('session.as_user_id') && same_person(this.get('model'), me, me);
  }),
  actions: {
    plus_minus: function(direction, attribute) {
      if(attribute && attribute.indexOf('this.') === 0) {
        attribute = attribute.replace(/^this\./, '');
      }
      var default_value = 1.0;
      var step = 0.1;
      var max = 10;
      var min = 0.1;
      var empty_on_default = false;
      if(attribute.match(/volume/)) {
        max = 2.0;
      } else if(attribute.match(/pitch/)) {
        max = 2.0;
      } else if(attribute == 'pending_preferences.activation_cutoff') {
        min = 0;
        max = 5000;
        step = 100;
        default_value = 0;
        empty_on_default = true;
      } else if(attribute == 'pending_preferences.activation_minimum') {
        min = 0;
        max = 5000;
        step = 100;
        default_value = 0;
        empty_on_default = true;
      } else if(attribute == 'pending_preferences.device.eyegaze_dwell') {
        min = 0;
        max = 5000;
        step = 100;
        default_value = 1000;
        empty_on_default = true;
      } else if(attribute == 'pending_preferences.device.eyegaze_delay') {
        min = 0;
        max = 5000;
        step = 100;
        default_value = 100;
        empty_on_default = true;
      } else if(attribute == 'pending_preferences.device.dwell_duration') {
        min = 0;
        max = 20000;
        step = 100;
        default_value = 1000;
        empty_on_default = true;
      } else if(attribute == 'pending_preferences.board_jump_delay') {
        min = 100;
        max = 5000;
        step = 100;
        default_value = 500;
      } else if(attribute == 'pending_preferences.device.scanning_interval') {
        min = 0;
        max = 5000;
        step = 100;
        default_value = 1000;
      } else if(attribute == 'pending_preferences.device.scanning_region_columns' || attribute == 'pending_preferences.device.scanning_region_rows') {
        min = 1;
        max = 10;
        step = 1;
      } else if(attribute == 'pending_preferences.debounce') {
        min = 0;
        max = 5000;
        step = 100;
        default_value = 100;
      }
      var value = parseFloat(this.get(attribute), 10) || default_value;
      if(direction == 'minus') {
        value = value - step;
      } else {
        value = value + step;
      }
      value = Math.round(Math.min(Math.max(min, value), max) * 100) / 100;
      if(value == default_value && empty_on_default) {
        value = "";
      }
      this.set(attribute, value);
    },
    choose_skin: function(id) {
      var skin = id;
      if(id.match(/^mix/)) {
        skin = skin + '::' + this.get('model.id');
      }
      if(id == 'mix_only' || id == 'mix_prefer') {
        skin = skin + "::limit-";
        (this.get('current_skin.options') || []).forEach(function(opt) {
          if(opt.checked) {
            skin = skin + (id == 'mix_only' ? '1' : '3');
          } else {
            skin = skin + (id == 'mix_only' ? '0' : '1');
          }
        });
      }
      this.set('pending_preferences.skin', skin);
    },
    phrases: function() {
      this.set('model.preferences.phrase_categories', this.get('phrase_categories_string').split(/\s*,\s*/).filter(function(s) { return s; }));
      modal.open('modals/phrases', {user: this.get('model')})
    },
    clear_home: function() {
      this.set('pending_preferences.home_board', {id: 'none'});
    },
    savePreferences: function(skip_redirect) {
      this.set('skip_save_on_transition', true);
      var pitch = parseFloat(this.get('pending_preferences.device.voice.pitch'));
      if(isNaN(pitch)) { pitch = 1.0; }
      var volume = parseFloat(this.get('pending_preferences.device.voice.volume'));
      if(isNaN(volume)) { volume = 1.0; }
      this.set('pending_preferences.device.voice.pitch', pitch);
      this.set('pending_preferences.device.voice.volume', volume);
      if(this.get('phrase_categories_string')) {
        this.set('pending_preferences.phrase_categories', this.get('phrase_categories_string').split(/\s*,\s*/).filter(function(s) { return s; }));
      }
      if(!this.get('logging_pin')) {
        this.set('pending_preferences.logging_code', 'false');
      }
      this.set('pending_preferences.substitutions', editManager.parse_rules(this.get('substitution_string')));
      this.set('_substitution_string', undefined);
      this.set('phrase_categories_string', (this.get('pending_preferences.phrase_categories') || []).join(', '));

      // Persist the sidebar list the user sees (active options), not a stale raw pref.
      var activeSidebar = (this.get('active_sidebar_options') || []).map(function(b) {
        var item = {};
        Object.keys(b).forEach(function(k) {
          if(k !== 'idx') { item[k] = b[k]; }
        });
        return item;
      });
      this.set('pending_preferences.sidebar_boards', activeSidebar);

      var _this = this;
      // Defense: never persist AI enable prefs for EU under-16 without active consent, or for a
      // handed-back child before a parent consents.
      if(this.get('euAiConsentRequired') || this.get('schoolHandoffAiBlocked')) {
        ['ai_features_enabled', 'ai_board_generation', 'ai_word_prediction', 'ai_board_suggestions', 'ai_symbol_search'].forEach(function(key) {
          _this.set('pending_preferences.' + key, false);
        });
      }
      ['debounce', 'device.dwell_release_distance', 'device.scanning_next_keycode', 'device.scanning_prev_keycode', 'device.scanning_region_columns', 'device.scanning_region_rows', 'device.scanning_select_keycode', 'device.scanning_interval'].forEach(function(key) {
        var val = _this.get('pending_preferences.' + key);
        if(val && val.match && val.match(/\d/)) {
          var num = parseInt(val, 10);
          _this.set('pending_preferences.' + key, num);
        }
      });

      var user = this.get('model');
      var pending = this.get('pending_preferences');
      var orig = this.get('original_preferences');
      // The public data set choice is hidden while sharing is off, so it goes off with it.
      if(!pending.allow_log_reports && pending.allow_log_publishing) {
        this.set('pending_preferences.allow_log_publishing', false);
      }
      // What this page already put on the record. After a failed save the record keeps it, so going back to the value
      // at load is a change too.
      if(this._written_from !== pending) {
        this._written_from = pending;
        this._written = {};
      }
      var written = this._written;
      // check for values that have actually changed since page load
      for(var key in pending) {
        if(pending[key] == null) {
          if(orig[key] == null) { } else {
            user.set('preferences.' + key, pending[key]);
          }
        } else if(key == 'device') {
          for(var dkey in pending[key]) {
            if(['string', 'boolean', 'number'].indexOf(typeof(pending[key][dkey])) != -1) {
              var device_key = 'device.' + dkey;
              if(pending[key][dkey] != orig[key][dkey] || (device_key in written && pending[key][dkey] != written[device_key])) {
                written[device_key] = pending[key][dkey];
                user.set('preferences.' + device_key, pending[key][dkey]);
                // The person changed "Keep me logged in on this private device": stamp the explicit choice
                // (utils/trust_choice.js). The control is shown only on your own account; the server drops the
                // value from anyone else's save.
                if(dkey === 'long_token') { record_trust_choice(user, pending[key][dkey]); }
              }
            } else if(pending[key][dkey] == null) {
              if(orig[key][dkey] == null) { } else {
                user.set('preferences.device.' + dkey, pending[key][dkey]);
              }
            } else if(pending[key][dkey] != orig[key][dkey]) {
              user.set('preferences.device.' + dkey, pending[key][dkey]);
            }
          }
        } else if(['string', 'boolean', 'number'].indexOf(typeof(pending[key])) != -1) {
          var val = pending[key];
          var origVal = orig[key];
          if(key === 'cookies') {
            val = val === true || val === 'true';
            origVal = origVal === true || origVal === 'true';
          }
          if(val != origVal || (key in written && val != written[key])) {
            written[key] = val;
            user.set('preferences.' + key, val);
          }
        } else if(!(key === 'home_board' && same_board_ref(pending[key], orig[key]))) {
          user.set('preferences.' + key, pending[key]);
        }
      }
      // Ensure forced-off AI prefs are written even when orig was also false/nil.
      if(this.get('euAiConsentRequired') || this.get('schoolHandoffAiBlocked')) {
        ['ai_features_enabled', 'ai_board_generation', 'ai_word_prediction', 'ai_board_suggestions', 'ai_symbol_search'].forEach(function(key) {
          user.set('preferences.' + key, false);
        });
      }
      user.set('preferences.progress.preferences_edited', true);
      user.set('preferences.device.updated', true);
      _this.set('status', {saving: true});
      user.save().then(function(user) {
        _this.check_core_words();
        _this.set('status', null);
        if(user.get('id') == app_state.get('currentUser.id')) {
          app_state.set('currentUser', user);
        } else { reload_live_user_if_other_record(user, app_state); // the same person under the other record ('self' vs the real id, utils/backend_user_id.js)
        }
        if(!skip_redirect) {
          _this.router.transitionTo('user', user.get('user_name'));
        }
      }, function() {
        // The record still holds what was sent. Leaving now saves again (routes/user/preferences.js), even if the page
        // is back to its values at load, and cancelSave takes the values off the record.
        _this._save_failed_on = pending;
        _this.set('skip_save_on_transition', false);
        _this.set('status', {error: true});
      });
    },
    ai_feature_click: function(prefKey, event) {
      // Hand-back block: stop a turn-on and say why. A turn-off keeps its native toggle, since
      // cancelling the click would put the tick back.
      if(this.get('schoolHandoffAiBlocked')) {
        if(!this.get('pending_preferences.' + prefKey)) {
          if(event && event.preventDefault) { event.preventDefault(); }
          this.set('handoffAiRefused', true);
        }
        this.set('pending_preferences.' + prefKey, false);
        return;
      }
      // Without EU consent gate, allow the native checkbox toggle + sync Ember.
      if(!this.get('euAiConsentRequired')) {
        if(event && event.target && typeof event.target.checked === 'boolean') {
          this.set('pending_preferences.' + prefKey, !!event.target.checked);
        }
        return;
      }
      // Consent required: stop the toggle. If they were turning ON, open modal.
      if(event && event.preventDefault) { event.preventDefault(); }
      if(event && event.stopPropagation) { event.stopPropagation(); }
      var currentlyOn = !!this.get('pending_preferences.' + prefKey);
      if(!currentlyOn) {
        this.set('pending_preferences.' + prefKey, false);
        this.send('open_eu_ai_parental_consent_modal', prefKey);
      } else {
        this.set('pending_preferences.' + prefKey, false);
      }
    },
    open_eu_ai_parental_consent_modal: function(triggeredPref) {
      var _this = this;
      this.set('euAiConsentSendSuccess', false);
      modal.open('eu-ai-parental-consent', {
        user: this.get('model'),
        triggeredPref: triggeredPref || 'ai_features_enabled',
        parentEmail: this.get('eu_ai_parent_email') || this.get('model.eu_ai_parental_consent_parent_email') || ''
      }).then(function(result) {
        if(_this.isDestroyed || _this.isDestroying) { return; }
        if(result && result.sent) {
          _this.set('model.eu_ai_parental_consent_pending', true);
          _this.set('euAiConsentSendSuccess', true);
          if(result.parent_email) {
            _this.set('eu_ai_parent_email', result.parent_email);
            _this.set('model.eu_ai_parental_consent_parent_email', result.parent_email);
          }
        }
      }, function() {
        // Cancelled / force closed — leave prefs off.
      });
    },
    resend_eu_ai_parental_consent: function() {
      this.send('open_eu_ai_parental_consent_modal', 'ai_features_enabled');
    },
    // Opens the one-time AI notice, which also asks the account holder to agree to
    // the AI data-sharing disclosure (#1136). The model here can be a different record
    // from the session user's, so once the agreement is recorded (the notice clears
    // needsAiConsent on the session user) clear the line shown on this page too.
    open_ai_consent: function() {
      var _this = this;
      modal.open('ai-disclosure', { scannable: true }).then(function() {
        if(_this.isDestroyed || _this.isDestroying) { return; }
        if(!needsAiConsent(_this.get('appState'))) {
          _this.set('model.ai_consent_required', false);
        }
      }, function() { });
    },
    cancelSave: function() {
      this.set('advanced', false);
      var user = this.get('model');
      user.rollbackAttributes();
      if(this._save_failed_on && this._save_failed_on === this.get('pending_preferences')) {
        for(var key in this._written) {
          user.set('preferences.' + key, this.get('original_preferences.' + key));
          // The trust answer's time stamp goes with it (utils/trust_choice.js).
          if(key === 'device.long_token') { user.set('preferences.device.long_token_chosen_at', undefined); }
        }
      }
      this.set('skip_save_on_transition', true);
      this.router.transitionTo('user', user.get('user_name'));
    },
    check_logging_code: function() {
      var _this = this;
      _this.set('pin_status', {checking: true});
      var code = _this.get('logging_code_check');
      persistence.ajax('/api/v1/logs/code_check', {type: 'POST', data: {
        user_id: _this.get('model.id'),
        code: code
      }}).then(function(res) {
        if(res.valid) {
          _this.set('pin_status', null);
          _this.set('model.confirmed_logging_code', code);
        } else {
          _this.set('pin_status', {wrong: true})
        }
      }, function(err) {
        _this.set('pin_status', {error: true});
      })
    },
    sidebar_button_settings: function(button) {
      modal.open('sidebar-button-settings', {button: button});
    },
    include_prior_sidebar_buttons: function() {
      this.set('include_prior_sidebar_buttons', true);
    },
    move_sidebar_button: function(button, direction) {
      var active = this.get('active_sidebar_options');
      var disabled = this.get('disabled_sidebar_options');
      if(direction == 'up') {
        var pre = active.slice(0, Math.max(0, button.idx - 1));
        var swap = [button];
        if(active[button.idx - 1]) {
          swap.push(active[button.idx - 1]);
        }
        var post = active.slice(button.idx + 1);
        this.set('pending_preferences.sidebar_boards', pre.concat(swap, post));
      } else if(direction == 'down') {
        var pre = active.slice(0, Math.max(0, button.idx));
        var swap = [button];
        if(active[button.idx + 1]) {
          swap.unshift(active[button.idx + 1]);
        }
        var post = active.slice(button.idx + 2);
        this.set('pending_preferences.sidebar_boards', pre.concat(swap, post));
      } else if(direction == 'delete') {
        var pre = active.slice(0, button.idx);
        var post = active.slice(button.idx + 1);
        var prior = [].concat(this.get('pending_preferences.prior_sidebar_boards') || []);
        prior.push(button);
        // Ember's arg-less uniq() ignored the key fn even under 4.12 (prototype
        // extensions), so this has always deduped by identity — preserve that.
        prior = [...new Set(prior)];
        this.set('pending_preferences.prior_sidebar_boards', prior);
        this.set('pending_preferences.sidebar_boards', pre.concat(post));
      } else if(direction == 'restore') {
        this.set('pending_preferences.sidebar_boards', active.concat([button]));
      }
    },
    test_dwell: function() {
      this.set('testing_dwell', !this.get('testing_dwell'));
    },
    premium_voices: function() {
      var _this = this;
      modal.open('premium-voices', {user: _this.get('model')});
    },
    test_voice: function(which) {
      if(which == 'alternate') {
        utterance.test_voice(this.get('pending_preferences.device.alternate_voice.voice_uri'), this.get('pending_preferences.device.alternate_voice.rate'), this.get('pending_preferences.device.alternate_voice.pitch'), this.get('pending_preferences.device.alternate_voice.volume'), this.get('pending_preferences.device.alternate_voice.target'));
      } else {
        utterance.test_voice(this.get('pending_preferences.device.voice.voice_uri'), this.get('pending_preferences.device.voice.rate'), this.get('pending_preferences.device.voice.pitch'), this.get('pending_preferences.device.voice.volume'), this.get('pending_preferences.device.voice.target'));
      }
    },
    delete_logs: function() {
      modal.open('confirm-delete-logs', {user: this.get('model')});
    },
    toggle_advanced: function() {
      this.set('advanced', !this.get('advanced'));
    },
    modify_core: function() {
      var _this = this;
      modal.open('modify-core-words', {user: this.get('model')}).then(function() {
        _this.check_core_words();
      });
    },
    add_phrase: function() {
      var list = this.get('pending_preferences.requested_phrase_changes') || [];
      var str = this.get('new_phrase');
      list = list.filter(function(p) { return (p != "add:" + str) && (p != "remove:" + str); });
      list.push("add:" + str);
      this.set('pending_preferences.requested_phrase_changes', list);
    },
    calibrate: function() {
      var _this = this;
      capabilities.eye_gaze.calibratable(function(res) {
        if(res) {
          capabilities.eye_gaze.calibrate();
          _this.set('testing_dwell', true);
        } else {
          modal.error(i18n.t('cannot_calibrate', "Eye gaze cannot be calibrated at this time"));
        }
      });
    },
    remove_phrase: function(str) {
      var list = this.get('pending_preferences.requested_phrase_changes') || [];
      list = list.filter(function(p) { return (p != "add:" + str) && (p != "remove:" + str); });
      list.push("remove:" + str);
      this.set('pending_preferences.requested_phrase_changes', list);
    },
    program_tag: function() {
      modal.open('modals/program-nfc', {listen: true});
    },
    clear_nfc_tags: function() {
      this.set('pending_preferences.tag_ids', []);
    },
    edit_sidebar: function() {
      this.set('editing_sidebar', true);
    },
    pick_sidebar_action_code: function(code) {
      if(!code) { return; }
      this.set('new_sidebar_board', code);
    },
    add_sidebar_board: function(key) {
      var _this = this;
      _this.set('add_sidebar_board_error', null);
      if(!key) { return; }
      key = String(key).trim();
      var add_board = function(opts) {
        var boards = [].concat(_this.get('pending_preferences.sidebar_boards') || []);
        boards.unshift(opts);
        _this.set('pending_preferences.sidebar_boards', boards);
        _this.set('new_sidebar_board', null);
      };
      if(key.match(/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_:%-]+|\d+_\d+/)) {
        // try to find board, error if not available
        _this.store.findRecord('board', key).then(function(board) {
          add_board({
            name: board.get('name'),
            key: board.get('key'),
            image: board.get('image_url')
          });
        }, function(err) {
          _this.set('add_sidebar_board_error', i18n.t('board_not_found', "No board found with that key"));
        });
      } else if(key.match(/^:\w+/)) {
        var action = key.match(/^[^\(]+/)[0];
        var arg = null;
        if(key.indexOf('(') !== -1) {
          if(key.charAt(action.length) !== '(' || key.charAt(key.length - 1) !== ')') {
            _this.set('add_sidebar_board_error', i18n.t('bad_sidebar_board_key', "Unrecognized value, please enter a board key or action code"));
            return;
          }
          arg = key.slice(action.length + 1, key.length - 1);
        }
        var image_url = "https://d18vdu4p71yql0.cloudfront.net/libraries/noun-project/touch_437_g.svg";
        var special = LingoLinq.find_special_action(key);
        if(action == ':app') {
          if(!arg) {
            _this.set('add_sidebar_board_error', i18n.t('bad_sidebar_board_key', "Unrecognized value, please enter a board key or action code"));
            return;
          }
          var app_name = 'app';
          if(arg.match(/eyetech/)) {
            app_name = 'eyetech';
            image_url = "https://d18vdu4p71yql0.cloudfront.net/libraries/noun-project/Eye-c002f4a036.svg";
          }
          add_board({
            name: app_name,
            special: true,
            image: image_url,
            action: action,
            arg: arg
          });
        } else if(special && !special.completion && !special.modifier && !special.inline) {
          add_board({
            name: action.slice(1),
            special: true,
            image: image_url,
            action: key
          });
        } else {
          _this.set('add_sidebar_board_error', i18n.t('bad_sidebar_board_key', "Unrecognized value, please enter a board key or action code"));
        }
      } else {
        _this.set('add_sidebar_board_error', i18n.t('bad_sidebar_board_key', "Unrecognized value, please enter a board key or action code"));
      }

    }
  }
});
import { record_trust_choice } from '../../utils/trust_choice'; // at the end so the lint baseline rows keep their lines

import { reload_live_user_if_other_record, same_person } from '../../utils/backend_user_id';

/* The home board is written only when it was changed on this page (by id and key, not object identity): the page holds
   a snapshot of the preferences from when it opened, and the home board can change meanwhile (the sign-up copy
   replacing the library starter, utils/home_copy_follow.js). Placed last so the ESLint baseline rows keep their lines. */
function same_board_ref(a, b) {
  if(!a || !b) { return false; }
  return (a.id || null) === (b.id || null) && (a.key || null) === (b.key || null);
}
