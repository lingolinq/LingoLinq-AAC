import Component from '@ember/component';
import { inject as service } from '@ember/service';
import { computed } from '@ember/object';
import modal from '../utils/modal';
import { copy_status_text } from '../utils/copy_status_text';
import { open_finished_copy } from '../utils/open_finished_copy';

/* THE DETAILS OF A COPY RUNNING IN THE DRAWER (KAN-31). Opened from the drawer's Details button
   (components/copy-progress-drawer.js). The window that started the copy is gone once the copy is sent to the drawer,
   so this reads the copy-progress service, the one place a backgrounded copy reports to: its percent, and what it is
   doing in words (utils/copy_status_text.js). When the copy ends it shows the result, with Open Board for a finished
   copy. Closing it ("Keep working", the X, Escape) leaves the copy running in the drawer. */
export default Component.extend({
  copy_progress: service('copy-progress'),
  appState: service('app-state'),
  router: service('router'),
  tagName: '',

  init() {
    this._super(...arguments);
    var self = this;
    // Assigned here, not in didInsertElement: <ModalDialog> reads @action on its first render.
    this.onClose = function() { modal.close(); };
    this.onOpen = function() {
      open_finished_copy(self.get('copy_progress'), self.get('router'), self.get('appState'));
      modal.close();
    };
    this.onOpening = function() { };
    this.onClosing = function() { };
  },

  status_text: computed('copy_progress.detail', function() {
    return copy_status_text(this.get('copy_progress.detail'));
  })
});
