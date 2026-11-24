import Component from '@ember/component';
import { getOwner } from '@ember/application';
import { computed } from '@ember/object';
import { inject as service } from '@ember/service';
import { is_classic } from '../utils/view_style';

/**
 * Reusable authenticated navbar inner: brand, search, identity (with optional
 * Modern Dashboard link). Use as the single baseline for the authenticated view
 * (index) and modern-dashboard. Pass showModernDashboardLink=true only on the
 * authenticated view page so the link appears there and not on modern-dashboard.
 */
export default Component.extend({
  tagName: '',
  appState: service('app-state'),
  router: service('router'),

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

  // The dashboard, at either of its addresses: an app start stays on '/' (index).
  onHomePage: computed('appState.current_route', function() {
    var route = this.get('appState.current_route');
    return route === 'user.home' || route === 'index';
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
    this.onCloseDrawerAndHomeTour = () => { send('closeDrawerAndHomeTour'); };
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
    // The navbar's guided-tour component starts the tour for this signal (components/guided-tour.js
    // #_manualStartWatcher), as it does for the Basic home page's own button. Modern's home tour is
    // registered for user.home only (utils/tours/registry.js), so from '/' go to that page first.
    closeDrawerAndHomeTour() {
      this.send('closeDrawer');
      var app_state = this.get('appState');
      var start = function() { app_state.set('start_home_tour', true); };
      if(app_state.get('current_route') !== 'index') { start(); return; }
      this.get('router').transitionTo('user.home', app_state.get('currentUser.user_name')).then(function() {
        window.setTimeout(start, 0); // once the page has rendered
      });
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
