import Controller from '@ember/controller';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import {
  later as runLater,
  cancel as runCancel
} from '@ember/runloop';
import { getOwner } from '@ember/application';
// import $ from 'jquery';
import scanner from './scanner';

var modal = EmberObject.extend({
  /**
   * Get the modal service instance
   * Uses Ember's getOwner to lookup the service
   */
  _getService: function() {
    // Try to get service from Ember application
    try {
      // First try using the route's owner (most reliable)
      if (this.route) {
        var owner = getOwner(this.route);
        if (owner) {
          var service = owner.lookup('service:modal');
          if (service) {
            return service;
          }
        }
      }
      // Fallback to window.LingoLinq
      if (typeof window !== 'undefined' && window.LingoLinq) {
        var owner = getOwner(window.LingoLinq);
        if (owner) {
          return owner.lookup('service:modal');
        }
      }
    } catch(e) {
      // Service not available yet or not initialized
    }
    return null;
  },

  // Looks up the app-state service so simple flash notifications can be routed
  // through the modern ll-toast component instead of the legacy flash-message
  // outlet. Sticky / action-bearing flashes still use the legacy path.
  _getAppState: function() {
    try {
      if (this.route) {
        var owner = getOwner(this.route);
        if (owner) {
          var service = owner.lookup('service:app-state');
          if (service) { return service; }
        }
      }
      if (typeof window !== 'undefined' && window.LingoLinq) {
        var owner = getOwner(window.LingoLinq);
        if (owner) { return owner.lookup('service:app-state'); }
      }
    } catch(e) {}
    return null;
  },
  
  setup: function(route) {
    if(this.last_promise) { this.last_promise.reject('closing due to setup'); }
    this.route = route;
    this.settings_for = {};
    this.controller_for = {};
    
    // Initialize service if available
    var service = this._getService();
    if (service) {
      // Service is ready - we can use it for new modals
    }
  },
  reset: function() {
    this.route = null;
  },
  open: function(template, options) {
    // On dashboard (index route), show supervision content inline in bento instead of popup
    if (template === 'supervision-settings' && this.route) {
      try {
        var owner = getOwner(this.route);
        if (owner) {
          var appState = owner.lookup('service:app-state');
          var router = owner.lookup('router:main');
          if (appState && router && router.get('currentRouteName') === 'index') {
            appState.set('requestedSupervisorsView', true);
            return RSVP.resolve();
          }
        }
      } catch (e) {
        // fall through to open modal
      }
    }

    var service = this._getService();
    var outlet = template;
    var render_template = template;
    if(template != 'highlight' && template != 'highlight-secondary') {
      outlet = 'modal';
    }
    if(outlet == 'highlight-secondary') {
      render_template = 'highlight2';
      options = options || {};
      options.secondary_highlight = true;
      options.clear_overlay = true;
    }

    // All modals use component-based rendering via the service (no outlet)
    var useComponentRendering = service && outlet == 'modal';

    // For modal outlet, handle entirely via service and skip outlet-based rendering
    // and skip all outlet-based rendering logic
    if (useComponentRendering) {
      // Update service state
      service.set('settingsFor', service.get('settingsFor') || {});
      service.settingsFor[render_template] = options;
      // Do NOT set currentTemplate here — service.open() will set it.
      // Setting it twice to the same value causes Ember to skip the re-render
      // because computed properties don't fire when a value doesn't change.
      service.set('currentOptions', options);

      // Handle scanner integration
      if(template != 'highlight' && template != 'highlight-secondary') {
        this.resume_scanning = true;
        scanner.stop();  
        runLater(function() {
          var targets = modal.scannable_targets();
          if(targets.length > 0 && options && options.scannable) {
            scanner.start(scanner.options);
          }
        });
      }
      
      // Replace existing modal: resolve old promise and clear state (service handles DOM via modal-container)
      if (this.last_template || this._component_based_template) {
        if (this.last_promise && this.last_promise.resolve) {
          this.last_promise.resolve({replaced: true});
        }
        this.last_promise = null;
        if (service) {
          service._resolveCurrentPromise({replaced: true});
        }
        this.last_template = null;
        this._component_based_template = null;
        this.component = null;
      }
      
      // Update state for tracking (but don't trigger outlet rendering)
      // IMPORTANT: Don't set last_template for component-based modals to prevent outlet conflicts
      // Use a separate flag to track component-based modals
      this.settings_for[render_template] = options;
      this.last_any_template = template;
      // DO NOT set this.last_template for component-based modals - it triggers outlet rendering
      // Instead, we'll track it separately
      this._component_based_template = template;
      
      // Get promise from service and return it
      var servicePromise = service.open(template, options);
      
      // Create promise wrapper for old system compatibility
      // The service returns a Promise, but we need to track it for the old system
      var promiseResolve, promiseReject;
      var wrappedPromise = new RSVP.Promise(function(resolve, reject) {
        promiseResolve = resolve;
        promiseReject = reject;
      });
      
      // When service promise resolves/rejects, update our wrapper
      servicePromise.then(function(result) {
        promiseResolve(result);
      }, function(err) {
        promiseReject(err);
      });
      
      // Store promise wrapper for old system
      this.last_promise = {
        resolve: promiseResolve,
        reject: promiseReject,
        promise: wrappedPromise
      };
      
      return wrappedPromise;
    }
    
    if(template != 'highlight' && template != 'highlight-secondary') {
      this.resume_scanning = true;
      scanner.stop();  
      runLater(function() {
        var targets = modal.scannable_targets();
        if(targets.length > 0 && options && options.scannable) {
          scanner.start(scanner.options);
        }
      });
    }
    var _this = this;
    // If there's an existing overlay (e.g. highlight), close it first
    if ((this.last_promise || this.last_template || this._component_based_template)) {
      this.close(null, outlet);
    }
    if(!this.route) { throw "must call setup before trying to open a modal"; }

    this.settings_for[render_template] = options;
    this.last_any_template = template;
    if(template != 'highlight' && template != 'highlight-secondary') {
      this.last_template = template;
    }
    if (template === 'highlight' || template === 'highlight-secondary') {
      var modelKey = template === 'highlight-secondary' ? 'highlight2Model' : 'highlightModel';
      var settingsKey = template === 'highlight-secondary' ? 'highlight2_settings' : 'highlight_settings';
      modal[settingsKey] = options;
      if (service) {
        service.set(modelKey, options);
      }
    } else {
      this.route.render(render_template, { into: 'application', outlet: outlet});
    }
    return new RSVP.Promise(function(resolve, reject) {
      if(template != 'highlight' && template != 'highlight-secondary') {
        _this.last_promise = {
          resolve: resolve,
          reject: reject
        };
        if (service) {
          service.set('currentPromise', { resolve, reject });
        }
      } else {
        resolve();
      }
    });
  },
  is_open: function(template) {
    var service = this._getService();
    if(template == 'highlight') {
      return !!this.highlight_controller;
    } else if(template == 'highlight-secondary') {
      return !!this.highlight2_controller;
    } else if(template) {
      // Outlet-based, legacy component flag, and service-backed modals
      return this.last_template == template ||
        this._component_based_template == template ||
        !!(service && service.get('currentTemplate') === template);
    } else {
      return !!this.last_template ||
        !!this._component_based_template ||
        !!(service && service.get('currentTemplate'));
    }
  },
  // The board preview is NOT tracked by `currentTemplate` — the service stores it
  // on its own `boardPreview` property (services/modal#_openBoardPreview), so
  // `is_open('board-preview')` cannot see it. Callers that need to know whether
  // the preview is still up must ask this.
  board_preview_open: function() {
    var service = this._getService();
    return !!(service && service.get('boardPreview'));
  },
  is_closeable: function() {
    var modal = document.querySelector(".modal");
    return modal && modal.getAttribute('data-uncloseable') != 'true';
  },
  scannable_targets: function() {
    if(modal.is_open()) {
      /* `.la-modal-close` is included unscoped, and deliberately: it is the close control
         on every modernised modal, and it is the one thing a switch or eye-gaze user must
         always be able to reach. Everything else here is scoped to a `.modal_targets`
         container, which means a modal whose body is EMPTY — an inbox with no alerts, a
         list with nothing in it — returned zero targets, and modal.js#open only restarts
         the scanner when this query is non-empty. Scanning therefore stopped on open and
         never resumed: the user was sealed in a modal with nothing to select and no way
         out until someone else clicked or pressed Escape. Matching the close button
         guarantees at least one target for any modal that has one. */
      /* NOTE: services/modal.js#scannableTargets carries a near-copy of this selector.
         THIS is the live one — scanner.js:210 calls modal.scannable_targets() — and the two
         have already drifted (only this one matches .la-modal-close). Keep additions here;
         adding them only to the service is a silent no-op for scanning. */
      /* `.md-speak-menu__scroll-btn` is the Speak Options header's Up/Down pair. It MUST be
         listed here: raw_events matches a bare `button` for dwell (:2651) so eye gaze reaches
         it for free, but this query does not, and those controls exist precisely so a switch
         or gaze user on a short screen can reach the bottom of that modal. Omitting it would
         leave them scannable-invisible — visible, and useless to the people they are for. */
      return visible_scan_targets(document.querySelectorAll(".modal-dialog .modal_targets .btn, .modal-dialog .modal_targets a, .modal-dialog .modal_targets .speak_menu_button, .modal-dialog .modal_targets .md-speak-menu__btn, .modal-dialog .modal_targets .md-speak-menu__bottom-btn, .modal-dialog .modal_targets .md-speak-menu__phrase-page-btn, .modal-dialog .modal_targets .md-speak-menu__scroll-btn, .modal-dialog .modal_targets .la-share-text__contacts-more, .modal-dialog .la-modal-close"));
    } else {
      return document.querySelectorAll('nothing'); // Return empty NodeList equivalent
    }
  },
  queue: function(template) {
    // TODO: pretty sure this isn't used anywhere
    if(this.is_open()) {
      this.queued_template = template;
    } else {
      this.open(template);
    }
  },
  highlight: function($elems, options) {
    var defer = RSVP.defer();
    // Measure the target element and size the overlay masks around it. Extracted so
    // it can be re-run after the board's layout settles (see the re-measure below).
    var reposition = function(settings) {
      if(!settings) { return; }
      var rect = scanner.measure($elems);
      var minX = rect.left - 10, minY = rect.top - 10;
      var maxX = rect.left + rect.width + 10, maxY = rect.top + rect.height + 10;
      settings.setProperties({
        left: Math.floor(minX),
        top: Math.floor(minY),
        width: Math.ceil(maxX - minX),
        height: Math.ceil(maxY - minY),
        bottom: Math.floor(maxY),
      });
    };
    // This may just be necessary for UIWebKit, but
    // iOS is still struggling sometimes with find-a-button
    runLater(function() {
      var settings = modal.highlight_settings || EmberObject.create();
      reposition(settings);

      options = options || {};
      settings.set('overlay', options.overlay);
      if(settings.get('overlay') !== false) { settings.set('overlay', true); }
      settings.set('clear_overlay', options.clear_overlay);
      if(options.icon) {
        settings.set('icon_class', 'highlight_icon glyphicon glyphicon-' + options.icon);
      }
      settings.set('prevent_close', options.prevent_close);
      settings.set('select_anywhere', options.select_anywhere);
      settings.set('highlight_type', options.highlight_type);
      settings.set('defer', defer);
      var template = 'highlight';
      var controller_name = 'highlight_controller';
      var promise_name = 'highlight_promise';
      var settings_name = 'highlight_settings';
      if((options.highlight_type == 'model' || options.highlight_type == 'button_search') && scanner.scanning) {
        // If scanning, we can't use the primary
        // highlight mechanism
        template = 'highlight-secondary';
        controller_name = 'highlight2_controller';
        promise_name = 'highlight2_promise';
        settings_name = 'highlight2_settings';
      }
      var promise = settings.get('defer').promise;

      if(modal[controller_name]) {
        if(modal[promise_name]) {
          modal[promise_name].reject({reason: 'closing due to new highlight', highlight_close: true});
        }
        modal[controller_name].set('model', settings);
      } else {
        modal.close(null, template);
        runLater(function() {
          modal.open(template, settings);
        });
      }
      modal[promise_name] = settings.get('defer');
      modal[settings_name] = settings;
      var service = modal._getService();
      if (service) {
        var modelKey = template === 'highlight-secondary' ? 'highlight2Model' : 'highlightModel';
        service.set(modelKey, settings);
      }
      // A freshly-navigated board settles its layout AFTER first paint
      // (board/index.js computeHeight runs via runLater + a ResizeObserver), moving
      // the target button out from under the overlay measured at +100ms. Re-measure
      // once the layout has settled so the highlight tracks the button to its final
      // spot — fixes the find-a-button last-step highlight shifting off the word.
      // The compute_styles observer only fires on change, so this is a no-op when
      // the button hasn't moved.
      runLater(function() { reposition(settings); }, 400);
    }, 100);
    return defer.promise;
  },
  close_highlight: function() {
    if(this.highlight_controller) {
      modal.close(null, 'highlight');
      modal.close(null, 'highlight-secondary');
    }
    // Clear highlight settings even without controller
    this.highlight_settings = null;
    this.highlight2_settings = null;
    var service = this._getService();
    if (service) {
      service.set('highlightModel', null);
      service.set('highlight2Model', null);
    }
  },
  close: function(success, outlet) {
    outlet = outlet || 'modal'; if(success === undefined && this.dialog_ate_escape && outlet != 'highlight' && outlet != 'highlight-secondary') { success = false; }
    var service = this._getService();
    // Component-based modals run through the modal service; allow closing even if
    // the legacy route hook is missing so we still resolve promises and clear state.
    if (!this.route && !service) {
      return;
    }
    
    if(this.last_promise && outlet != 'highlight' && outlet != 'highlight-secondary') {
      // Treat null, undefined, or any truthy value as success
      // Only reject if explicitly passed false
      if(success === false) {
        if (this.last_promise.reject) {
          this.last_promise.reject({reason: 'force close'});
        }
      } else {
        if (this.last_promise.resolve) {
          this.last_promise.resolve(success);
        }
      }
      this.last_promise = null;
      
      // Also resolve service promise if it exists
      if (service) {
        service._resolveCurrentPromise(success);
        service.set('currentTemplate', null);
        service.set('currentOptions', null);
        service.set('currentComponent', null);
        service.set('currentController', null);
        service.set('currentPromise', null);
      }
    } else if (service && outlet != 'highlight' && outlet != 'highlight-secondary' && (outlet === 'modal' || !outlet)) {
      // Service-backed modal is open but legacy last_promise was cleared (race / partial
      // migration). Still resolve so modal.open() callers and the service unmount cleanly.
      if (service.get('currentTemplate') && service.get('currentPromise')) {
        service._resolveCurrentPromise(success === false ? false : success);
        service.set('currentPromise', null);
        service.set('currentOptions', null);
        service.set('currentComponent', null);
        service.set('currentController', null);
      }
    }
    if(this.highlight_promise && outlet == 'highlight') {
      this.highlight_promise.reject({reason: 'force close'});
      this.highlight_promise = null;
    }
    if(this.highlight2_promise && outlet == 'highlight-secondary') {
      this.highlight2_promise.reject({reason: 'force close'});
      this.highlight2_promise = null;
    }
    if(this.resume_scanning) {
      var _this = this;
      runLater(function() {
        if(!modal.is_open()) {
          _this.resume_scanning = false;
          scanner.start(scanner.options);
        }
      });
    }
    if(outlet != 'highlight' && outlet != 'highlight-secondary') {
      // Clear outlet-based template
      this.last_template = null;
      this.component = null; // Clear component reference when closing
      
      // Clear component-based template flag (prevents outlet system from trying to render)
      this._component_based_template = null;
      
      // Also clear in service (modal-container will unmount component)
      if (service) {
        service.set('currentTemplate', null);
        service.set('currentComponent', null);
      }
      
      runLater(function() {
        modal.close(null, 'highlight');
        modal.close(null, 'highlight-secondary');
      });
    }
    // For non-modal outlets (e.g. flash-message, board-preview), clear outlet DOM
    if (outlet !== 'modal') {
      var _this = this;
      runLater(function() {
        var outletElement = document.querySelector('[data-ember-outlet="' + outlet + '"]') ||
                           document.querySelector('[id="' + outlet + '"]') ||
                           document.querySelector('.ember-view[data-outlet-name="' + outlet + '"]') ||
                           document.querySelector('[data-outlet-name="' + outlet + '"]');
        if(outletElement) {
          outletElement.innerHTML = '';
        }
      }, 0);
    }
    // Call closing callbacks if needed
    if(outlet == 'highlight') {
      if(this.highlight_controller && this.highlight_controller.closing) {
        this.highlight_controller.closing();
      }
      this.highlight_settings = null;
      if (service) {
        service.set('highlightModel', null);
      }
    } else if(outlet == 'highlight-secondary') {
      if(this.highlight2_controller && this.highlight2_controller.closing) {
        this.highlight2_controller.closing();
      }
      this.highlight2_settings = null;
      if (service) {
        service.set('highlight2Model', null);
      }
    } else {
      if(this.last_controller && this.last_controller.closing) {
        this.last_controller.closing();
      }
    }
    if(this.queued_template) {
      runLater(function() {
        if(!modal.is_open()) {
          modal.open(modal.queued_template);
          modal.queued_template = null;
        }
      }, 2000);
    }
    /* `body.modal-open` is DERIVED from service.isOpen(), and the service syncs
       it on its own open/close (services/modal.js:111,273). This util path
       clears the service's state by hand instead of calling service.close(), so
       it never synced — and ~36 components close through here (pick-avatar,
       tour-board-picker, new-user, …). The class stayed on <body> after the
       modal unmounted, and Bootstrap's `.modal-open { overflow: hidden }` kept
       page scroll locked until some later service-path modal happened to close.
       Sync AFTER every branch above has finished clearing, so isOpen() is
       reading the settled state. */
    if (service && typeof service._syncBodyModalOpen === 'function') {
      service._syncBodyModalOpen();
    }
  },
  flash: function(text, type, below_header, sticky, opts) {
    if(!this.route) { throw "must call setup before trying to show a flash message"; }
    type = type || 'notice';
    opts = opts || {};
    // Route simple (non-sticky, no-action, no-redirect) flashes through the
    // modern ll-toast component so every lightweight "Saved!" / "Failed" /
    // "Heads up!" notice matches the logging-enabled toast style.
    if(!sticky && !opts.action && !opts.redirect) {
      var appState = this._getAppState();
      if(appState && typeof appState.show_toast === 'function') {
        // Map legacy flash type → toast kind.
        var kind = type;
        if(kind === 'notice') { kind = 'info'; }
        var duration = opts.timeout || (below_header ? 3500 : 3000);
        appState.show_toast(text, kind, duration);
        return;
      }
    }
    this.settings_for['flash'] = {type: type, text: text, sticky: sticky, action: opts.action};
    if(below_header) {
      this.settings_for['flash'].below_header = below_header;
    }
    var redirectHash;
    if(opts.redirect) {
      redirectHash = {};
      redirectHash[opts.redirect] = true;
      this.settings_for['flash'].redirect = redirectHash;
    }
    var service = this._getService();
    if(service) {
      var serviceOpts = Object.assign({}, opts, redirectHash ? { redirect: redirectHash } : {});
      service.flash(text, type, below_header, sticky, serviceOpts);
      var _this = this;
      if(!sticky) {
        runLater(function() {
          _this.fade_flash();
        }, below_header ? 3500 : (opts.timeout || 1500));
      }
      return;
    }
    if(this.route) {
      this.route.render('flash-message', { into: 'application', outlet: 'flash-message' });
    }
  },
  fade_flash: function() {
    var flash = document.querySelector('.flash');
    if(flash) { flash.classList.add('fade'); }
  },
  warning: function(text, below_header, sticky, opts) {
    modal.flash(text, 'warning', below_header, sticky, opts);
  },
  error: function(text, below_header, sticky, opts) {
    modal.flash(text, 'error', below_header, sticky, opts);
  },
  notice: function(text, below_header, sticky, opts) {
    modal.flash(text, 'notice', below_header, sticky, opts);
  },
  success: function(text, below_header, sticky, opts) {
    modal.flash(text, 'success', below_header, sticky, opts);
  },
  board_preview: function(board, locale, allow_style, callback, opts) {
    var service = this._getService();
    var remove = (board && board.preview_remove) || null;
    if (service) {
      service.open('board-preview', {
        board: board,
        locale: locale || (board.get ? board.get('preview_locale') : board.preview_locale),
        // `preview_option` is always assigned as a PLAIN property, even onto Ember
        // Data records (button-settings.js:1392, board-icon.js:318/399) — it is not
        // a board attr. Read it back the same way it was written, branching on the
        // receiver rather than on the value: the previous form,
        // `board.preview_option || board.get ? board.get(...) : undefined`, parsed
        // as `(board.preview_option || board.get) ? ... : ...` because `||` binds
        // tighter than `?:`, so a plain-object board carrying a truthy
        // preview_option took the true branch and threw "board.get is not a
        // function". Ember-record callers are unaffected either way.
        option: board.get ? board.get('preview_option') : board.preview_option,
        allow_style: allow_style,
        callback: callback,
        remove: remove,
        // opts.recommend marks this as a RECOMMENDED-board preview, which swaps the
        // footer to the single "Pick this Board" CTA that assigns the board to
        // `setup_user || currentUser` (board-preview.js#pick_for_home_mode →
        // board-preview-overlay#pick_for_home). Used by the eval report's
        // "Preview & choose for <user>" card via utils/recommended_home_board.
        recommend: !!(opts && opts.recommend),
        // The board picker's "Assign a Home Board For Me" (utils/recommended_home_board.js): its pick CTA keeps
        // "Set as Home Board" (board-preview.js#pick_copies, #1032).
        assign_for_me: !!(opts && opts.assign_for_me)
      });
    }
  },
  cancel_auto_close: function() {
    try {
      modal.auto_close = false;
    } catch(e) { }
    if(modal.component) {
      modal.component.set('auto_close', false);      
    }
    // Also cancel in service if available
    var service = this._getService();
    if (service) {
      service.cancelAutoClose();
    }
  },
  close_board_preview: function() {
    var service = this._getService();
    if (service) {
      service.close(null, 'board-preview');
    } else {
      this.close(null, 'board-preview');
    }
  }
}).create();

modal.ModalController = Controller.extend({
  actions: {
    opening: function() {
      var template = modal.last_any_template;
      if(!template) { console.error("can't find template name"); }
      var settings = modal.settings_for[template] || {};
      var controller = this;
      if(modal.last_any_template != 'highlight' && modal.last_any_template != 'highlight-secondary') {
        modal.last_controller = controller;
        // Set controller in service if available
        var service = modal._getService();
        if (service) {
          service.setController(controller);
        }
      }
      var tooltip = document.querySelector('body > .tooltip');
      if(tooltip) {
        tooltip.parentElement.removeChild(tooltip);
      }
  
      controller.set('model', settings);
      if(modal.auto_close_timer) {
        runCancel(modal.auto_close_timer);
      }
      modal.auto_close_callback = null;
      modal.auto_close_timer = null;
      
      // Also cancel service auto-close if available
      var service = modal._getService();
      if (service) {
        service.cancelAutoClose();
      }
      
      if(settings && settings.inactivity_timeout) { var close_for = service; // the modal service this auto-close belongs to, if any
        modal.auto_close_callback = function() {
          if(owner_gone(close_for)) { return; } if(modal.auto_close && modal.component && modal.component.element && modal.component.element.querySelectorAll(".modal-content.auto_close").length) {
            modal.close();
            modal.auto_close = false;
          }
        }
        modal.auto_close = true;
        var duration = 20 * 1000;
        // After 20 seconds with no interaction, close this modal
        if(scanner.options && scanner.options.interval && scanner.options.auto_start) {
          // If scanning, wait until 2 times through the list to auto-close
          runLater(function() {
            if(owner_gone(close_for)) { return; } var targets = Math.max(5, modal.scannable_targets().length);
            duration = Math.max(duration, scanner.options.interval * targets * 2);
            if(modal.auto_close) {
              modal.auto_close_timer = runLater(modal.auto_close_callback, duration);
              // Also set in service
              if (service) {
                service.set('autoClose', true);
                service.set('autoCloseTimer', modal.auto_close_timer);
                service.set('autoCloseCallback', modal.auto_close_callback);
              }
            }
          }, 500);
        } else {
          modal.auto_close_timer = runLater(modal.auto_close_callback, duration);
          // Also set in service
          if (service) {
            service.set('autoClose', true);
            service.set('autoCloseTimer', modal.auto_close_timer);
            service.set('autoCloseCallback', modal.auto_close_callback);
          }
        }
      }
      if(controller.opening) {
        controller.opening();
      }
    },
    closing: function() {
      if(this.closing) {
        this.closing();
      }
    },
    close: function() {
      modal.close();
    }
  }
});

// global var required for speech.js library
// TODO: fix speech.js library to not need to have global var
window.modal = modal;

export default modal;
// Placed last so the baselined lint rows above keep their line numbers (.eslint-todo).
import { owner_gone } from './live_service';

// Escape dismissal. modal-dialog keyDown (components/modal-dialog.js) marks the key
// before it closes, and the document listener (utils/raw_events.js) asks
// claim_document_escape. Returning false with skip_clear_for_escape set means the
// dialog already dismissed this key: do not close again, and do not fall through
// to the speak-mode :clear branch. A no-argument close() stays a resolve unless
// that mark is set. Appended here so the .eslint-todo rows above keep their lines.
modal.mark_dialog_escape = function() {
  this.dialog_ate_escape = true;
  var service = this._getService();
  if (service) { service.set('dialog_ate_escape', true); }
};
modal.claim_document_escape = function() {
  var service = this._getService();
  if (this.dialog_ate_escape) {
    this.dialog_ate_escape = false;
    if (service) { service.set('dialog_ate_escape', false); }
    this.skip_clear_for_escape = true;
    // The service close clears _component_based_template (services/modal.js
    // _clearOpenedThroughUtils); clearing it here as well keeps is_open() false and
    // scanning can restart. If the action has not closed yet, close once
    // below as a rejection (raw_events.js calls close(false) when this
    // returns true).
    if (service && service.get('currentTemplate')) {
      return true;
    }
    this._component_based_template = null;
    this.last_template = null;
    return false;
  }
  this.skip_clear_for_escape = false;
  return !!(this.is_open() && this.is_closeable());
};

// Defined at the end of the module so the line numbers above, which .eslint-todo anchors, do not
// move. A control inside a `[hidden]` element is never visible, so it is never a scan target: the GIF
// modal keeps its search row in the DOM with `hidden` (components/gif.hbs), and its Search button
// made every scan cycle stop on an invisible step that re-ran the search when selected.
// scannable_targets' callers use only `.length` and `.forEach`, which the array has.
function visible_scan_targets(node_list) {
  return Array.from(node_list).filter(function(elem) {
    return !elem.closest('[hidden]');
  });
}
