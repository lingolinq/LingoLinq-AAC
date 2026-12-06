import Component from '@ember/component';
import { getOwner } from '@ember/application';
import { computed } from '@ember/object';
import { inject as service } from '@ember/service';
import { is_classic } from '../utils/view_style';
import { tourBuilderFor } from '../utils/tours/registry';

/**
 * Reusable authenticated navbar inner: brand, search, identity (with optional
 * Modern Dashboard link). Use as the single baseline for the authenticated view
 * (index) and modern-dashboard. Pass showModernDashboardLink=true only on the
 * authenticated view page so the link appears there and not on modern-dashboard.
 */
export default Component.extend({
  tagName: '',
  appState: service('app-state'),

  /* True when the user is in Classic. The tour trigger and the Display Style
     selector are BOTH Card-View concepts and are hidden in Classic:
       - Classic has its own "Take a tour" row in the rail, so the navbar disc
         would be a second trigger for the same tour.
       - Display Style chooses Gentle vs Focused, which are arrangements of the
         CARD grid. Classic has no card grid, so the control has nothing to act on.
     Reads through utils/view_style so the preference key has one reader. */
  isClassic: computed('appState.effective_view_user.preferences.board_view_style', function() {
    return is_classic(this.get('appState.effective_view_user'));
  }),

  /* Whether the drawer offers "Take a tour" (2026-12-04). On phones the navbar's tour disc is
     hidden to make room for the View button, and this drawer entry replaces it, so it carries
     the same gates as that disc: the `home_tour` flag and `empty_header` that mount the
     component (template above), the Classic suppression (`@triggerless`), and in
     components/guided-tour.js the communicator gate (`showTrigger`) and a tour existing for
     this page (`hasTour`, the same registry call, which resolves the layout itself). */
  showDrawerTour: computed('appState.feature_flags.home_tour', 'appState.empty_header', 'isClassic',
    'appState.currentUser.supporter_role', 'appState.current_route',
    'appState.currentUser.preferences.dashboard_layout', 'appState.edit_mode', function() {
    if (!this.get('appState.feature_flags.home_tour') || !this.get('appState.empty_header')) { return false; }
    if (this.get('isClassic') || this.get('appState.currentUser.supporter_role')) { return false; }
    return !!tourBuilderFor(this.get('appState.current_route'), this.get('appState.currentUser.preferences.dashboard_layout'), this.get('appState.edit_mode'), false);
  }),

  /* The landing-alt page, where the drawer leaves out its help/feedback/admin items. One reader, so
     the alphabetised drawer can gate each of those items on its own. */
  isLandingAlt: computed('appState.current_route', function() {
    return this.get('appState.current_route') === 'landing-alt';
  }),

  /** When true, the mobile drawer (same structure as landing la-mobile-drawer) is open. */
  isDrawerOpen: false,

  /** When true, the LingoLinq company links sidebar (About, Pricing, etc.) is open. */
  isCompanySidebarOpen: false,

  application: computed(function() {
    return getOwner(this).lookup('controller:application');
  }),

  init() {
    this._super(...arguments);
    var self = this;
    var send = function(name) {
      var args = Array.prototype.slice.call(arguments, 1);
      self.send.apply(self, [name].concat(args));
    };
    this.onSearchBoardsSubmit = (event) => {
      if (event && event.preventDefault) { event.preventDefault(); }
      send('searchBoards');
    };
    this.onSearchBoards = () => { send('searchBoards'); };
    this.onHandleSearchInput = (event) => {
      send('handleSearchInput', event && event.target ? event.target.value : '');
    };
    this.onOpenSupport = (event) => {
      if (event && event.preventDefault) { event.preventDefault(); }
      send('openSupport');
    };
    this.onOpenCompanySidebar = (event) => {
      if (event && event.preventDefault) { event.preventDefault(); }
      send('openCompanySidebar');
    };
    this.onOpenLanguage = (event) => {
      if (event && event.preventDefault) { event.preventDefault(); }
      send('openLanguage');
    };
    this.onSelectThemeModeLight = () => { send('selectThemeMode', 'light'); };
    this.onSelectThemeModeMidDay = () => { send('selectThemeMode', 'midDay'); };
    this.onSelectThemeModeDark = () => { send('selectThemeMode', 'dark'); };
    this.onSelectThemeModeDefault = () => { send('selectThemeMode', 'default'); };
    this.onInvalidateSession = (event) => {
      if (event && event.preventDefault) { event.preventDefault(); }
      send('invalidateSession');
    };
    this.onStopMasquerading = (event) => {
      if (event && event.preventDefault) { event.preventDefault(); }
      send('stopMasquerading');
    };
    this.onToggleDrawer = () => { send('toggleDrawer'); };
    this.onCloseDrawer = () => { send('closeDrawer'); };
    /* Dropdown twin of `onCloseDrawerAndNewBoard`. The drawer version has to shut the
       drawer first; the dropdown closes itself on click, so this one only forwards. Both
       land on the application route's `newBoard`, which runs the purchase check before
       transitioning -- which is why neither is a plain LinkTo. */
    this.onNewBoard = (event) => {
      if (event && event.preventDefault) { event.preventDefault(); }
      send('newBoard');
    };
    this.onCloseDrawerAndNewBoard = (event) => {
      if (event && event.preventDefault) { event.preventDefault(); }
      send('closeDrawerAndSend', 'newBoard');
    };
    this.onCloseDrawerAndStopMasquerading = () => { send('closeDrawerAndSend', 'stopMasquerading'); };
    this.onCloseDrawerAndGoUpgrade = () => { send('closeDrawerAndSend', 'goUpgrade'); };
    this.onCloseDrawerAndSupport = () => { send('closeDrawerAndSend', 'support'); };
    this.onCloseDrawerAndOpenBetaFeedback = () => { send('closeDrawerAndSend', 'openBetaFeedback'); };
    this.onCloseDrawerAndLanguage = () => { send('closeDrawerAndSend', 'language'); };
    this.onCloseDrawerAndInvalidateSession = (event) => {
      if (event && event.preventDefault) { event.preventDefault(); }
      send('closeDrawerAndSend', 'invalidateSession');
    };
    this.onCloseDrawerAndDisplayStyle = () => { send('closeDrawerAndDisplayStyle'); };
    this.onCloseDrawerAndStartTour = () => { send('closeDrawerAndStartTour'); };
    this.onCloseCompanySidebar = () => { send('closeCompanySidebar'); };
  },

  actions: {
    openSupport() {
      var fn = this.get('onSupport');
      if (fn && typeof fn === 'function') {
        fn();
      }
    },
    openBetaFeedback() {
      this.get('application').send('openBetaFeedback');
    },
    openLanguage() {
      this.get('application').send('language');
    },
    // Open the Dashboard Design / Display Style flow from the mobile drawer —
    // mirrors dashboard/authenticated-view's `editDashboard`: prefer the direct
    // opener the (still-mounted) display-style component registers on appState,
    // falling back to the appState signal it also observes. The disc itself is
    // hidden in the inner header at <=640px; this is its drawer replacement.
    openDisplayStyle() {
      var opener = this.get('appState.dashboard_design_opener');
      if (opener) {
        // The style-chooser page was removed 2026-09-20 (components/display-style.js);
        // this opener now lands on the customize page, which is the whole flow.
        opener('display_style_layout');
      } else {
        this.get('appState').set('open_dashboard_design', 'display');
      }
    },
    closeDrawerAndDisplayStyle() {
      this.send('closeDrawer');
      this.send('openDisplayStyle');
    },
    // The navbar's <GuidedTour /> consumes `start_home_tour` (_manualStartWatcher) and starts
    // this page's tour; the same manual signal the Basic home page's tour row raises
    // (components/dashboard/classic-view.js#start_tour).
    closeDrawerAndStartTour() {
      this.send('closeDrawer');
      this.get('appState').set('start_home_tour', true);
    },
    openCompanySidebar() {
      this.set('isCompanySidebarOpen', true);
    },
    closeCompanySidebar() {
      this.set('isCompanySidebarOpen', false);
    },
    toggleDrawer() {
      this.toggleProperty('isDrawerOpen');
    },
    closeDrawer() {
      /* Closed after the click, not during it (2026-10-02): the drawer's LinkTos call this before
         LinkTo's own handler, and closing synchronously re-rendered the link away first, so every
         drawer link reloaded the page. See closeLandingDrawer in components/app-navbar.js. */
      var _this = this;
      window.setTimeout(function() {
        if(!_this.isDestroyed && !_this.isDestroying) { _this.set('isDrawerOpen', false); }
      }, 0);
      this.get('application').send('closeThemePicker');
    },
    closeDrawerAndSend(signal) {
      this.send('closeDrawer');
      this.get('application').send(signal);
    },
    goUpgrade() {
      this.get('application').send('goUpgrade');
    },
    toggleThemePicker() {
      this.get('application').send('toggleThemePicker');
    },
    selectThemeMode(mode) {
      this.get('application').send('selectThemeMode', mode);
    },
    closeThemePicker() {
      this.get('application').send('closeThemePicker');
    },
    searchBoards() {
      this.get('application').send('searchBoards');
    },
    newBoard() {
      this.get('application').send('newBoard');
    },
    invalidateSession() {
      this.get('application').send('invalidateSession');
    },
    stopMasquerading() {
      this.get('application').send('stopMasquerading');
    },
    updateSearchString(value) {
      this.get('application').set('searchString', value);
    },
    handleSearchInput(event) {
      this.send('updateSearchString', event.target.value);
    }
  }
});
