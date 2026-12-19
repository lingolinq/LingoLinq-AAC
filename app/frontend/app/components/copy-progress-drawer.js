import Component from '@ember/component';
import { inject as service } from '@ember/service';
import { computed } from '@ember/object';
import { open_finished_copy } from '../utils/open_finished_copy';
import modal from '../utils/modal';

/**
 * Bottom-right surface for a board copy running in the background.
 *
 * Two states, same slot: a drawer while the copy runs (the user minimized the
 * "Copying Board" modal by clicking outside it), then — in place of the drawer —
 * a result card when the copy settles. Mounted once from application.hbs so it
 * survives the route transitions that clear the modal slot.
 *
 * Navigation lives here rather than in the copy-progress service: the service is
 * state only, and by the time the card is on screen the modal component that
 * started the copy is long gone.
 */
export default Component.extend({
  copy_progress: service('copy-progress'),
  appState: service('app-state'),
  // Same service as appState, under the name the template reads for the toast
  // collision check (`app_state.toast` → the --above-toast modifier).
  app_state: service('app-state'),
  router: service('router'),
  modal_service: service('modal'),
  tagName: '',

  // Shown while there is a copy to report, except a quiet one (services/copy-progress.js `quiet`) in Speak Mode.
  shown: computed('copy_progress.{status,quiet}', 'app_state.speak_mode', function() {
    if(!this.get('copy_progress.status')) { return false; }
    return !(this.get('copy_progress.quiet') && this.get('app_state.speak_mode'));
  }),

  /* Details opens a window, and opening a window replaces whatever window is open (utils/modal.js open). This drawer
     sits above every window and an open window does not make the page behind it inert, so Details is offered only
     when no window and no board preview (tracked apart from currentTemplate) is open: otherwise a click would throw
     that window away, unsaved input and all, or cut a second copy's copying window off from its result. */
  details_available: computed('modal_service.{currentTemplate,boardPreview}', function() {
    return !this.get('modal_service.currentTemplate') && !this.get('modal_service.boardPreview');
  }),

  init() {
    this._super(...arguments);
    // Bound in init (not passed as `this.dismiss`) so `this` is the component
    // when {{on}} invokes it — a bare method reference is called unbound.
    var self = this;
    this.onDismiss = function() {
      self.get('copy_progress').dismiss();
    };
    this.onOpen = function() {
      self.open_copy();
    };
    // Bring back the details of a copy still running (KAN-31): its progress and what it is doing, in words.
    this.onDetails = function() {
      modal.open('copy-progress-details');
    };
  },

  // Take the person to the finished copy (utils/open_finished_copy.js, shared with the details window).
  open_copy() {
    open_finished_copy(this.get('copy_progress'), this.get('router'), this.get('appState'));
  }
});
